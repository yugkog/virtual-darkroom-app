/**
 * 現像モデルの校正（仕様書 5.9 / 9、docs/material-data-schema.md §3）
 *
 * 校正レコードは「フィルム × 現像液 × 工程条件」のレシピ単位で保持する。
 * ここでは TRI-X 400 + D-76（原液）/ Large Tank / 20℃ / 間欠撹拌（60 秒間隔）
 * について、Kodak F-4017 の実測特性曲線（D-76, 20℃, Large Tank, 6/8/10/12 分、
 * 244 点）に対して現像モデル（R = k(T)·C·A/(1+βB)）のパラメータを合わせた
 * 結果を記録する。
 *
 * 校正の範囲と限界:
 * - 温度は 20℃ 一点のみのデータで校正しているため、Arrhenius の活性化
 *   エネルギー Ea は同定できない。Ea は候補値のままで、20℃ 以外の温度での
 *   挙動は Approximation として扱う。
 * - アプリ内の露光は相対量であり、lux·s の絶対スケール（photonsPerLuxSec）と
 *   校正側の露光モデル（感度分布 σ、カブリ割合）はアプリの露光系には移せない。
 *   移せるのは現像側パラメータと濃度校正関数の係数だけである。
 * - 校正されていない条件（他の現像液・希釈・温度・タンク方式）へこの
 *   パラメータを流用する場合は精度分類を Approximation に落とすこと。
 * - 本レシピのフィットは物理的に妥当なパラメータ範囲では RMSE 0.156 に
 *   留まり、デジタイズ誤差（±0.03）の約 5 倍の残差が残る。制約なしでは
 *   RMSE 0.088 まで下がるが、カブリ割合 21% など非現実的な値が必要で
 *   採用しなかった。よって精度分類は Calibrated とせず Experimental の
 *   ままとする。分析とモデル修正案は
 *   research/calibration/f4017-calibration-report.md に記録した。
 */
import type { AccuracyClass } from '../types';
import type { LatentImage } from '../latent-image';
import { DEFAULT_GRAIN_POPULATION, poissonAtLeast } from '../latent-image';
import type { SilverDensityCalibration } from '../densitometry';
import { densityFromSilver } from '../densitometry';
import type { DevelopmentParameters } from './index';
import { createDevelopmentState, stepDevelopment } from './index';

/** 校正レコード（レシピ単位） */
export interface DevelopmentCalibration {
  /** 対象レシピ ID（src/materials/process-recipes） */
  recipeId: string;
  /** 校正済み現像パラメータ（20℃ 条件。Ea は未校正の候補値） */
  parameters: DevelopmentParameters;
  /** 銀量→濃度の校正関数係数 */
  silverDensity: SilverDensityCalibration;
  /**
   * 絶対露光スケール: logE [log lux·s] から平均吸収光子数 λ への換算
   * λ = 10^logE · photonsPerLuxSec。アプリの相対露光には移せない。
   */
  photonsPerLuxSec: number;
  /** 潜像核形成の閾値 n（校正時の前提） */
  thresholdPhotons: number;
  /** 校正側の露光モデル: 粒子感度の分布の広がり（対数正規 σ） */
  sensitivitySigma: number;
  /** 校正側の露光モデル: 未露光でも現像される粒子の割合（カブリ） */
  fogFraction: number;
  /** 実測曲線との一致指標（全 244 点） */
  fit: {
    points: number;
    rmse: number;
    maxAbsError: number;
  };
  /** 精度分類（校正が成立した範囲について） */
  accuracy: AccuracyClass;
  /** 適用条件と出典 */
  conditions: string;
  source: string;
}

/** 校正シミュレーションの撹拌条件（Wet Bench の有効混合モデルと同一） */
export const CALIBRATION_AGITATION = {
  intervalSec: 60,
  durationSec: 5,
  exchangeRatePerSec: 0.05,
} as const;

/** 均一フィールドシミュレーションのモデルオプション */
export interface CharacteristicCurveOptions {
  /**
   * 粒子感度の分布の広がり（対数正規の σ、無次元）。
   * 粒子径・感度に分布がある実フィルムでは、現像可能割合の立ち上がりは
   * 単一閾値のポアソンよりなだらかになる。0 で従来の単一感度モデル。
   */
  sensitivitySigma?: number;
  /**
   * 未露光でも現像される粒子の割合（カブリ）。
   * 実フィルムの Dmin は現像時間とともに増える（カブリの現像）が、
   * 露光由来の潜像だけでは再現できないため、独立の部分集団として扱う。
   */
  fogFraction?: number;
}

/** 対数正規分布の分位点（感度分布の平均化用、平均 1 に正規化） */
const LOGNORMAL_QUANTILES: { z: number; w: number }[] = [
  { z: -3.0, w: 0.0044 },
  { z: -2.5, w: 0.0175 },
  { z: -2.0, w: 0.054 },
  { z: -1.5, w: 0.1295 },
  { z: -1.0, w: 0.242 },
  { z: -0.5, w: 0.3521 },
  { z: 0, w: 0.3989 },
  { z: 0.5, w: 0.3521 },
  { z: 1.0, w: 0.242 },
  { z: 1.5, w: 0.1295 },
  { z: 2.0, w: 0.054 },
  { z: 2.5, w: 0.0175 },
  { z: 3.0, w: 0.0044 },
];

/**
 * 露光量に対する現像可能粒子の割合（感度分布とカブリを含む）。
 * λ = 10^logE · photonsPerLuxSec
 */
export function developableFractionForLogExposure(
  logE: number,
  photonsPerLuxSec: number,
  thresholdPhotons: number,
  options: CharacteristicCurveOptions = {},
): number {
  const lambda = Math.pow(10, logE) * photonsPerLuxSec;
  const sigma = options.sensitivitySigma ?? 0;
  let exposed: number;
  if (sigma > 0) {
    let wSum = 0;
    let acc = 0;
    for (const q of LOGNORMAL_QUANTILES) {
      const s = Math.exp(sigma * q.z - (sigma * sigma) / 2);
      acc += q.w * poissonAtLeast(lambda * s, thresholdPhotons);
      wSum += q.w;
    }
    exposed = acc / wSum;
  } else {
    exposed = poissonAtLeast(lambda, thresholdPhotons);
  }
  const fog = options.fogFraction ?? 0;
  const total = fog + (1 - fog) * exposed;
  return total > 1 ? 1 : total;
}

/**
 * 均一露光フィールドに対する特性曲線シミュレーション。
 *
 * 全露光量を 1 つの横長フィールド（幅 = 露光量の数、高さ = 1）に並べ、
 * 拡散係数を 0 にして一括で時間発展させる。各セルは空間的に一様な露光を
 * 表すため、拡散項は本来ゼロであり（勾配がない）、係数を 0 にしても
 * 均一フィールドの解は変わらない。これにより stepDevelopment の
 * 計算経路そのままに全露光量を同時に解ける。
 *
 * 撹拌は Wet Bench と同じ有効混合（60 秒間隔で 5 秒間だけ交換係数を
 * CALIBRATION_AGITATION.exchangeRatePerSec に上げる）で再現する。
 * 実レシピの「最初の 15〜30 秒の連続撹拌」はアプリ側モデルに存在しない
 * ため、ここでも再現しない（校正はアプリのモデルに対するものである）。
 *
 * @returns 現像時間 [s] ごとの濃度配列（logExposures と同じ順序）
 */
export function simulateCharacteristicCurves(
  params: DevelopmentParameters,
  silverDensity: SilverDensityCalibration,
  photonsPerLuxSec: number,
  thresholdPhotons: number,
  logExposures: readonly number[],
  timesSec: readonly number[],
  temperatureK = 293.15,
  options: CharacteristicCurveOptions = {},
): Map<number, Float32Array> {
  const width = logExposures.length;
  const fractions = new Float32Array(width);
  for (let i = 0; i < width; i++) {
    fractions[i] = developableFractionForLogExposure(
      logExposures[i],
      photonsPerLuxSec,
      thresholdPhotons,
      options,
    );
  }
  const latent: LatentImage = {
    developableFraction: {
      width,
      height: 1,
      pixelSizeMm: 0.01,
      data: fractions,
    },
    population: { ...DEFAULT_GRAIN_POPULATION, thresholdPhotons },
    seed: 0,
  };
  // 均一フィールドでは拡散項は恒等的にゼロ。係数を 0 にして一括計算する。
  const uniformParams: DevelopmentParameters = {
    ...params,
    developerDiffusionMm2PerSec: 0,
    inhibitorDiffusionMm2PerSec: 0,
  };
  let state = createDevelopmentState(latent, temperatureK);
  const maxTime = Math.max(...timesSec);
  const wanted = new Set(timesSec);
  const result = new Map<number, Float32Array>();
  const stepSec = 1;
  for (let t = 0; t < maxTime; t += stepSec) {
    const inAgitationWindow =
      t >= CALIBRATION_AGITATION.intervalSec &&
      t % CALIBRATION_AGITATION.intervalSec < CALIBRATION_AGITATION.durationSec;
    const p: DevelopmentParameters = {
      ...uniformParams,
      exchangeRatePerSec: inAgitationWindow
        ? CALIBRATION_AGITATION.exchangeRatePerSec
        : uniformParams.exchangeRatePerSec,
    };
    state = stepDevelopment(state, p, stepSec);
    const elapsed = t + stepSec;
    if (wanted.has(elapsed)) {
      const density = densityFromSilver(state.metallicSilver, silverDensity);
      result.set(elapsed, density.data);
    }
  }
  return result;
}

/**
 * TRI-X 400 + D-76（原液）/ Large Tank / 20℃ の校正レコード。
 * フィットの手順と検証結果は research/calibration/f4017-calibration-report.md。
 */
export const TRIX400_D76_LARGETANK_CALIBRATION: DevelopmentCalibration = {
  recipeId: 'trix400-d76-largetank-20c',
  parameters: {
    k0: 0.000794,
    activationEnergyJPerMol: 50000,
    referenceTemperatureK: 293.15,
    inhibitorStrength: 2.25,
    autocatalysis: 5.0,
    silverYield: 1.0,
    developerConsumption: 0.04,
    inhibitorGeneration: 0.305,
    inhibitorDecay: 0.00186,
    developerDiffusionMm2PerSec: 0.002,
    inhibitorDiffusionMm2PerSec: 0.001,
    exchangeRatePerSec: 0.0000632,
  },
  silverDensity: { basePlusFog: 0.199, coveringPower: 3.0 },
  photonsPerLuxSec: 399,
  thresholdPhotons: 4,
  sensitivitySigma: 1.29,
  fogFraction: 0.06,
  fit: { points: 244, rmse: 0.156, maxAbsError: 0.359 },
  accuracy: 'Experimental',
  conditions:
    'TRI-X 400 + D-76 原液 / Large Tank / 20℃ / 間欠撹拌 60 秒間隔（モデル上の有効混合）。F-4017 実測特性曲線へのフィット済みパラメータだが、残差（RMSE 0.156）がデジタイズ誤差を大きく上回るため Calibrated とはしない。温度依存（Ea）と拡散係数は未校正。',
  source:
    'Kodak F-4017 (February 2016) 特性曲線のデジタイズデータ research/digitized-data/f4017-trix400-d76-largetank-20c.csv（244 点）に対するフィット。手順と分析: research/calibration/f4017-calibration-report.md',
};
