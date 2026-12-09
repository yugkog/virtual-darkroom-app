/**
 * 引き伸ばし・印画紙（仕様書 5.11 / 5.12）
 *
 * E_paper(x,y) = L · τ_negative(x,y) · 光学系の減衰（絞り・倍率・周辺減光）
 * 覆い焼き・焼き込みは、幾何マスクによる局所的な露光時間の増減として
 * 実装する（投影光の遮光／追加露光であり、画像の明暗を直接いじる
 * ブラシ補正ではない）。
 * 印画紙はフィルムとは独立した感光材料としてモデル化する:
 * - 潜像形成は号数で変わる感度分布（対数正規）による現像可能割合
 * - 現像はフィルムと同じ反応エンジンに印画紙用パラメータを与える
 * - 濃度は反射濃度（紙白を基準）として換算する
 *
 * 露光量 H の単位は lux·s（紙面照度 [lux] × 時間 [s]）で統一する。
 * 印画紙の感度は Ilford 公表の ISO Speed / ISO Range（ISO 6846）に
 * アンカーしてある（材料データと PAPER 潜像パラメータのコメント参照）。
 * 引き伸ばし機の光源定数は実機の照度実測ではなく、標準的な露光時間の
 * 桁が公表感度と整合するよう置いた候補値であり、精度分類は Experimental。
 */
import type { ModelInfo, ScalarField } from '../types';
import type { LatentImage } from '../latent-image';
import { mulberry32 } from '../latent-image';
import {
  createDevelopmentState,
  stepDevelopment,
  type DevelopmentParameters,
  type DevelopmentState,
} from '../chemistry';
import type { SilverDensityCalibration } from '../densitometry';
import {
  ILFORD_MULTIGRADE_RC_DELUXE,
  gradeParameters,
} from '../../materials/papers/ilford-multigrade-rc-deluxe';

export const PRINTING_MODEL_INFO: ModelInfo = {
  name: 'enlarger-printing',
  version: '0.1.0',
  accuracy: 'Experimental',
  status: 'implemented-unverified',
  verifiedScope:
    '投影計算・印画紙潜像・印画紙現像の数値計算が単体テストで検証済み。印画紙の応答幅と感度点が Ilford 公表の ISO Range / ISO Speed（ISO 6846）に一致することをテストで確認している。実プリントとの照合は未実施',
  references: [
    'ILFORD MULTIGRADE RC PAPERS Technical Information (2020): ISO Range / ISO Speed tables for MULTIGRADE RC DELUXE',
    'ISO 6846: Photography — Black-and-white continuous-tone papers — Determination of ISO speed and ISO range',
    'Ansel Adams, The Print',
  ],
};

/** 引き伸ばし条件 */
export interface EnlargerSettings {
  /** 引き伸ばし機の高さ [mm]（ネガ面から印画紙面まで） */
  headHeightMm: number;
  /** レンズ焦点距離 [mm] */
  lensFocalLengthMm: number;
  /** 絞り (F値) */
  apertureFNumber: number;
  /** 投影倍率 */
  magnification: number;
  /** 露光時間 [s] */
  exposureTimeSec: number;
  /** ピントのずれ [mm]（0 = 合焦。ぼけとして投影に反映する） */
  focusErrorMm?: number;
  /** 光源の相対強度（1 = 基準） */
  lampIntensity?: number;
}

/** 時間変化する遮光マスク（フィールド形。内部計算用） */
export interface DodgeBurnMask {
  /** マスクの不透明度フィールド [0,1]（1 = 完全遮光） */
  opacity: ScalarField;
  /** マスクが有効な時間区間 [s] */
  activeIntervalSec: { from: number; to: number };
}

/** 印画紙側の手順記録（プロシージャル書き出しの対象） */
export interface PaperProcedure {
  /** 印画紙の材料 ID */
  paperId: string;
  /** 引き伸ばし条件 */
  enlarger: EnlargerSettings;
  /** 号数（コントラストグレード） */
  grade: number;
  /** 覆い焼き・焼き込みマスク（幾何マスク + 時間差） */
  masks: PrintMask[];
  /** 印画紙現像の条件 */
  development: {
    temperatureK: number;
    durationSec: number;
    stepSec: number;
  };
  /** 停止・定着・水洗の実施時間 [s] */
  baths: { stopSec: number; fixSec: number; washSec: number };
  /** 元ネガの手順記録 ID（フィルム側） */
  negativeProcedureId?: number;
}

/** 覆い焼き・焼き込みの幾何マスク（投影光への遮光／追加露光） */
export interface PrintMask {
  id: number;
  kind: 'dodge' | 'burn';
  /** 正規化座標の矩形（0..1、印画紙面基準） */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 羽ぼかし [正規化座標] */
  feather: number;
  /** 覆い焼き: 遮光する時間 [s] / 焼き込み: 追加露光する時間 [s] */
  timeSec: number;
}

/** 幾何マスクの不透明度（矩形 + 羽ぼかしの smoothstep） */
export function maskOpacityAt(mask: PrintMask, u: number, v: number): number {
  const fx = mask.feather > 0 ? mask.feather : 0.0001;
  const dx =
    u < mask.x
      ? (mask.x - u) / fx
      : u > mask.x + mask.width
        ? (u - (mask.x + mask.width)) / fx
        : 0;
  const dy =
    v < mask.y
      ? (mask.y - v) / fx
      : v > mask.y + mask.height
        ? (v - (mask.y + mask.height)) / fx
        : 0;
  const d = Math.max(dx, dy);
  if (d <= 0) return 1;
  if (d >= 1) return 0;
  const t = 1 - d;
  return t * t * (3 - 2 * t);
}

/** 1 次元ガウスぼかし（分離型、反射境界） */
function gaussianBlur1d(
  data: Float32Array,
  width: number,
  height: number,
  sigmaPx: number,
  horizontal: boolean,
): Float32Array {
  if (sigmaPx <= 0.01) return data;
  const radius = Math.max(1, Math.ceil(3 * sigmaPx));
  const kernel = new Float32Array(2 * radius + 1);
  let kSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) / (2 * sigmaPx * sigmaPx));
    kernel[i + radius] = w;
    kSum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kSum;
  const out = new Float32Array(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = horizontal ? x + k : x;
        let sy = horizontal ? y : y + k;
        sx = Math.max(0, Math.min(width - 1, sx));
        sy = Math.max(0, Math.min(height - 1, sy));
        acc += kernel[k + radius] * data[sy * width + sx];
      }
      out[y * width + x] = acc;
    }
  }
  return out;
}

export function gaussianBlur(field: ScalarField, sigmaPx: number): ScalarField {
  if (sigmaPx <= 0.01) return field;
  const step1 = gaussianBlur1d(field.data, field.width, field.height, sigmaPx, true);
  const step2 = gaussianBlur1d(step1, field.width, field.height, sigmaPx, false);
  return { ...field, data: step2 };
}

/**
 * 基準光源の照度スケール [lux]。
 * 紙面照度は E = ENLARGER_REFERENCE_ILLUMINANCE_LUX · lamp ·
 * τ / ((m+1)² · N²) で与える（(m+1)² は像倍率による照度低下、
 * N² は絞りによる減衰）。
 *
 * 値の根拠（候補値・Experimental）: 標準条件（倍率 4、F8、τ = 1）で
 * 紙面照度が約 2.2 lux になるよう置いた。MULTIGRADE RC DELUXE の
 * 感度点は H ≈ 4.2 lux·s（ISO Speed P240）であり、中濃度（D ≈ 0.7、
 * τ ≈ 0.2）のネガでは露光時間 10 秒前後で感度点付近に達する——
 * 家庭用引き伸ばし機の実務の桁（紙面照度は数 lux、露光は数秒〜
 * 数十秒）と一致する。実機の照度実測ではない。
 */
export const ENLARGER_REFERENCE_ILLUMINANCE_LUX = 3500;

/**
 * ネガ濃度から印画紙面の露光量 H(x,y) [lux·s] を投影計算する。
 *
 * 照度は E = L · τ / ((m+1)² · N²)（倍率と絞りによる減衰、単位は lux）。
 * 周辺減光は画角に対する cos⁴ 近似で与える。ピントのずれは
 * 透過率フィールドのガウスぼかしとして反映する（ぼけるのは投影光で
 * あって、完成画像への後処理ではない）。
 * 覆い焼き・焼き込みは局所露光時間の増減として積分する。
 */
export function projectNegative(
  negativeDensity: ScalarField,
  settings: EnlargerSettings,
  masks: PrintMask[] = [],
): ScalarField {
  const { width, height } = negativeDensity;
  const tauData = new Float32Array(width * height);
  for (let i = 0; i < tauData.length; i++) {
    tauData[i] = Math.pow(10, -negativeDensity.data[i]);
  }
  let tau: ScalarField = { ...negativeDensity, data: tauData };
  // ピントずれによる投影光のぼかし
  const focusError = settings.focusErrorMm ?? 0;
  if (focusError !== 0) {
    // 錯乱円の候補式: σ[mm] ≈ |Δ| / (2N)（印画紙面換算、候補値）
    const sigmaMm = Math.abs(focusError) / (2 * settings.apertureFNumber);
    const paperPixelMm = negativeDensity.pixelSizeMm / settings.magnification;
    tau = gaussianBlur(tau, sigmaMm / Math.max(1e-6, paperPixelMm));
  }
  const lamp = settings.lampIntensity ?? 1;
  const m = settings.magnification;
  const baseIlluminance =
    (lamp * ENLARGER_REFERENCE_ILLUMINANCE_LUX) /
    ((m + 1) * (m + 1) * settings.apertureFNumber * settings.apertureFNumber);
  // 周辺減光: 画像中心からの距離に対する cos⁴ 近似
  const negWidthMm = width * negativeDensity.pixelSizeMm;
  const negHeightMm = height * negativeDensity.pixelSizeMm;
  const halfDiagMm = 0.5 * Math.hypot(negWidthMm, negHeightMm) * m;
  const focal = settings.lensFocalLengthMm;
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const v = height > 1 ? y / (height - 1) : 0.5;
    for (let x = 0; x < width; x++) {
      const u = width > 1 ? x / (width - 1) : 0.5;
      const i = y * width + x;
      const rMm = Math.hypot((u - 0.5) * negWidthMm * m, (v - 0.5) * negHeightMm * m);
      // 周辺減光の角度は像面側の光線角度: tanθ = r / 像距離、像距離 = f(m+1)。
      // 以前は物体距離 f(m+1)/m で割っており、周辺減光が過大だった。
      const theta = Math.atan2(Math.min(rMm, halfDiagMm), focal * (m + 1));
      const cos = Math.cos(theta);
      const falloff = cos * cos * cos * cos;
      // 局所露光時間（覆い焼き・焼き込み）
      let tLocal = settings.exposureTimeSec;
      for (const mask of masks) {
        const o = maskOpacityAt(mask, u, v);
        if (o <= 0) continue;
        if (mask.kind === 'dodge') tLocal -= mask.timeSec * o;
        else tLocal += mask.timeSec * o;
      }
      if (tLocal < 0) tLocal = 0;
      out[i] = baseIlluminance * falloff * tau.data[i] * tLocal;
    }
  }
  return {
    width,
    height,
    pixelSizeMm: negativeDensity.pixelSizeMm / m,
    data: out,
  };
}

/** 対数正規分位点（校正モジュールと同じ 9 点。感度分布の平均化に使う） */
const LOGNORMAL_QUANTILES = [
  -1.645, -1.282, -0.842, -0.524, -0.253, 0, 0.253, 0.524, 0.842, 1.282, 1.645,
];

/** ポアソン P(N ≥ n) */
function poissonAtLeast(lambda: number, n: number): number {
  if (lambda <= 0) return 0;
  let term = Math.exp(-lambda);
  let sum = term;
  for (let k = 1; k < n; k++) {
    term *= lambda / k;
    sum += term;
  }
  return Math.min(1, Math.max(0, 1 - sum));
}

/** 印画紙の現像可能割合（感度分布で平均化した潜像形成） */
export function paperDevelopableFraction(
  logExposure: number,
  sigma: number,
  speedShiftLog: number,
  thresholdPhotons: number,
  photonsPerUnit: number,
): number {
  let acc = 0;
  for (const z of LOGNORMAL_QUANTILES) {
    const lambda =
      Math.pow(10, logExposure + speedShiftLog + sigma * z) * photonsPerUnit;
    acc += poissonAtLeast(lambda, thresholdPhotons);
  }
  return acc / LOGNORMAL_QUANTILES.length;
}

/**
 * 印画紙潜像の形成に使う換算係数と閾値。
 *
 * 露光量 H は lux·s で、λ（粒子あたり平均吸収光子数）= H ·
 * PAPER_PHOTONS_PER_UNIT とする。閾値 n = PAPER_THRESHOLD_PHOTONS は
 * 物理定数ではなく有効パラメータである: ポアソン閾値だけでも応答曲線は
 * なだらかになり（n = 3 では σ = 0 でも応答幅が約 0.96 logE)、Ilford
 * 公表の最も硬調な ISO Range（5 号で R 50 = 0.50 logE）を再現できない
 * ため、公表レンジ全号数が再現できる値として n = 12 を選んだ。
 *
 * PAPER_PHOTONS_PER_UNIT と号数ごとの σ・速度シフトは、Ilford 公表の
 * ISO Range R と ISO Speed P（材料データ参照）にモデルの応答が一致する
 * よう数値フィットで決めた導出値である。フィットのアンカーは次の通り:
 * - 感度点: 標準現像（60 秒）後の反射濃度がベース+カブリ+0.6 になる
 *   露光量が H = 1000 / P [lux·s]。モデルの現像変換率 κ ≈ 0.947
 *   （60 秒時点、エンジン実測）と被覆力 2.0 から、潜像の現像可能割合
 *   では f = 0.6 / (2.0 · 0.947) ≈ 0.317 が対応点になる。
 * - レンジ: ISO Range の定義点（濃度 ベース+カブリ+0.04 と
 *   Dmax の 90%）に対応する現像可能割合は f ≈ 0.021 と f ≈ 0.897 で、
 *   この 2 点間の log 露光範囲が R / 100 に一致するよう σ を決めた。
 * フィットの再現性は単体テスト（printing.test.ts）で検証している。
 */
export const PAPER_PHOTONS_PER_UNIT = 1.975;
export const PAPER_THRESHOLD_PHOTONS = 12;

/**
 * 印画紙の潜像を形成する。号数は感度分布の σ と速度シフトで表す
 * （二乳剤混合のネット応答の近似。精度分類 Experimental）。
 */
export function formPaperLatent(
  paperExposure: ScalarField,
  grade: number,
  seed: number,
): LatentImage {
  const gp = gradeParameters(grade);
  const out = new Float32Array(paperExposure.data.length);
  const rng = mulberry32(seed);
  for (let i = 0; i < out.length; i++) {
    const h = paperExposure.data[i];
    const logH = Math.log10(Math.max(h, 1e-9));
    const base = paperDevelopableFraction(
      logH,
      gp.sensitivitySigma,
      gp.speedShiftLog,
      PAPER_THRESHOLD_PHOTONS,
      PAPER_PHOTONS_PER_UNIT,
    );
    const jitter = 1 + (rng() * 2 - 1) * 0.03;
    out[i] = Math.min(1, Math.max(0, base * jitter));
  }
  const field: ScalarField = { ...paperExposure, data: out };
  return {
    developableFraction: field,
    population: {
      meanGrainDiameterUm: 0.5,
      grainDiameterSigma: gp.sensitivitySigma,
      grainDensityPerMm2: 1.0e6,
      thresholdPhotons: PAPER_THRESHOLD_PHOTONS,
    },
    seed,
  };
}

/**
 * 印画紙現像のパラメータ（速い kinetics。候補値・未校正）。
 * k0 は、Ilford 公表の標準現像時間（Multigrade 現像液 1+9、20℃、
 * 60 秒）で現像がほぼ完了する（変換率 κ ≈ 0.95、エンジン実測）よう
 * 桁を合わせた候補値。公表感度へのアンカー計算はこの κ を前提とする。
 */
export const PAPER_DEVELOPMENT_PARAMETERS: DevelopmentParameters = {
  k0: 0.05,
  activationEnergyJPerMol: 40000,
  referenceTemperatureK: 293.15,
  inhibitorStrength: 0.5,
  autocatalysis: 0,
  silverYield: 1.0,
  developerConsumption: 0.02,
  inhibitorGeneration: 0.1,
  inhibitorDecay: 0.01,
  developerDiffusionMm2PerSec: 0.002,
  inhibitorDiffusionMm2PerSec: 0.001,
  exchangeRatePerSec: 0.05,
};

/** 印画紙の反射濃度換算: D = −log10(R_base) + cp·M */
export const PAPER_DENSITY_CALIBRATION: SilverDensityCalibration = {
  basePlusFog: -Math.log10(ILFORD_MULTIGRADE_RC_DELUXE.baseReflectance),
  coveringPower: 2.0,
};

/**
 * 印画紙用の浴パラメータ（RC 紙は定着・水洗が速い。候補値）。
 * 定着速度は Ilford 公表の標準定着時間（Rapid Fixer 1+4 で約 30 秒、
 * RC 紙）からのアンカー: クリアリング（90% 溶解）を約 10 秒と置き、
 * k = ln(10) / 10 ≈ 0.23 とした。30 秒では溶解率 99.9% に達する。
 * 以前の 0.08 では 30 秒で 90.9% にしかならず、メーカー公表の標準
 * 手順そのものが「定着不十分」の警告対象になる矛盾があった。
 */
export const PAPER_BATH_PARAMETERS = {
  stopTimeConstantSec: 3,
  stopResidualRate: 0.02,
  fixRatePerSec: 0.23,
  washTimeConstantSec: 60,
  residualHalideDensity: 0.35,
};

/** 印画紙の現像状態を作る */
export function createPaperDevelopmentState(
  latent: LatentImage,
  temperatureK: number,
): DevelopmentState {
  return createDevelopmentState(latent, temperatureK, 1);
}

/** 印画紙現像を進める */
export function stepPaperDevelopment(
  state: DevelopmentState,
  dtSec: number,
): DevelopmentState {
  return stepDevelopment(state, PAPER_DEVELOPMENT_PARAMETERS, dtSec);
}
