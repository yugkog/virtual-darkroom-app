/**
 * 化学現像（仕様書 5.6 / 5.7 / 5.8）— 本プロジェクトの中核。
 *
 * 反応拡散系として扱う。簡略化した反応速度:
 *   R = k(T) · C · A · (1 + κM) / (1 + βB)
 *   ∂A/∂t = −R
 *   ∂M/∂t = ηR
 *   ∂C/∂t = D_C∇²C − αR + q(C_bulk − C)
 *   ∂B/∂t = D_B∇²B + γR − μB
 *
 * (1 + κM) は金属銀による自己触媒の項: 現像銀のフィラメントが成長する
 * ほど還元が進みやすくなる効果と、粒子ごとの誘導期の分布を、場の量で
 * 近似したものである。一次反応だけでは実測特性曲線の時間発展
 * （6 分→12 分の濃度比が低・中露光部で 2 を超える）が再現できないため、
 * F-4017 校正の過程で導入した（research/calibration/ 参照）。κ = 0 で
 * 従来の候補式に戻る。
 *
 * 温度依存性は Arrhenius 型の相対式を使う:
 *   k(T) = k₀ · exp(−Eₐ/R · (1/T − 1/T_ref))
 *
 * 実装メモ（Phase 1 プロトタイプ）:
 * - 拡散は 4 近傍ラプラシアン（ノイマン境界）による陽的差分で近似する。
 *   安定性のため dt を内部でサブステップに分割する。
 * - C_bulk はタンク液量が十分大きいとして定数に保つ（簡略化）。
 * - stepDevelopment は入力 state を変更せず、新しい state を返す純関数。
 *
 * 注意: 上記は現像化学を簡略化した候補モデルであり、特定の現像液について
 * 確立された反応式ではない。パラメータはすべて未校正の候補値であり、
 * 文献調査と実測データによって修正・校正する。根拠のない数値を製品固有の
 * 実測値として扱わない。
 */
import type { ModelInfo, ScalarField } from '../types';
import type { LatentImage } from '../latent-image';

export const CHEMISTRY_MODEL_INFO: ModelInfo = {
  name: 'chemical-development',
  version: '0.1.0',
  accuracy: 'Experimental',
  status: 'implemented-unverified',
  references: [
    'Geigel & Musgrave (1997), A Model for Simulating the Photographic Development Process on Digital Images, SIGGRAPH 1997',
    'Filmulator: https://github.com/CarVac/filmulator-gui',
    'Haist (1979), Modern Photographic Processing, Vol. 1 & 2',
  ],
};

/** 気体定数 R [J/(mol·K)] */
export const GAS_CONSTANT_J_PER_MOL_K = 8.314;

/** 現像の状態変数（仕様書 5.6） */
export interface DevelopmentState {
  /** A: 現像可能な未反応銀塩量 */
  unreactedHalide: ScalarField;
  /** M: 生成された金属銀量 */
  metallicSilver: ScalarField;
  /** C: フィルム近傍の現像主薬濃度 */
  developerConcentration: ScalarField;
  /** B: 現像抑制物質の有効濃度 */
  inhibitorConcentration: ScalarField;
  /** C_bulk: タンク内のバルク現像液濃度 */
  bulkConcentration: number;
  /** T: 液温 [K] */
  temperatureK: number;
  /** t: 経過時間 [s]（シミュレーション時間） */
  timeSec: number;
}

/** 反応拡散モデルのパラメータ（すべて未校正の候補値として扱う） */
export interface DevelopmentParameters {
  /** k₀: 参照温度における反応速度定数 [1/s]（濃度は無次元化済み） */
  k0: number;
  /** Eₐ: 活性化エネルギー [J/mol] */
  activationEnergyJPerMol: number;
  /** T_ref: 参照温度 [K] */
  referenceTemperatureK: number;
  /** β: 抑制物質の効き */
  inhibitorStrength: number;
  /** κ: 金属銀による自己触媒の強さ（0 で無効） */
  autocatalysis: number;
  /** η: 銀生成の効率 */
  silverYield: number;
  /** α: 反応あたりの主薬消費 */
  developerConsumption: number;
  /** γ: 反応あたりの抑制物質生成 */
  inhibitorGeneration: number;
  /** μ: 抑制物質の減衰 */
  inhibitorDecay: number;
  /** D_C: 主薬の拡散係数 [mm²/s] */
  developerDiffusionMm2PerSec: number;
  /** D_B: 抑制物質の拡散係数 [mm²/s] */
  inhibitorDiffusionMm2PerSec: number;
  /** q: バルク液との交換係数 [1/s]（撹拌で増加する） */
  exchangeRatePerSec: number;
}

/**
 * 既定パラメータ。すべて未校正の候補値であり、特定の現像液・フィルムの
 * 実測値ではない。現像が数分スケールで進むよう桁だけを調整してある。
 */
export const DEFAULT_DEVELOPMENT_PARAMETERS: DevelopmentParameters = {
  k0: 0.015,
  activationEnergyJPerMol: 50000,
  referenceTemperatureK: 293.15,
  inhibitorStrength: 2.0,
  autocatalysis: 0,
  silverYield: 1.0,
  developerConsumption: 0.05,
  inhibitorGeneration: 0.1,
  inhibitorDecay: 0.01,
  developerDiffusionMm2PerSec: 0.002,
  inhibitorDiffusionMm2PerSec: 0.001,
  exchangeRatePerSec: 0.002,
};

/** 撹拌の指定（仕様書 5.7: 有効混合モデル。流体力学は初期段階では扱わない） */
export interface AgitationPattern {
  /** 撹拌方式 */
  method: 'continuous' | 'intermittent' | 'stand' | 'manual-inversion';
  /** 撹拌間隔 [s]（intermittent の場合） */
  intervalSec?: number;
  /** 1回の撹拌の継続時間 [s] */
  durationSec?: number;
}

/** Arrhenius 型の相対式による温度依存の反応速度定数 k(T) [1/s] */
export function rateConstantAt(
  params: DevelopmentParameters,
  temperatureK: number,
): number {
  const exponent =
    -(params.activationEnergyJPerMol / GAS_CONSTANT_J_PER_MOL_K) *
    (1 / temperatureK - 1 / params.referenceTemperatureK);
  return params.k0 * Math.exp(exponent);
}

/** 潜像から現像の初期状態を作る。C はバルク濃度で一様に初期化する。 */
export function createDevelopmentState(
  latent: LatentImage,
  temperatureK: number,
  bulkConcentration = 1,
): DevelopmentState {
  const f = latent.developableFraction;
  const make = (fill: number): ScalarField => ({
    width: f.width,
    height: f.height,
    pixelSizeMm: f.pixelSizeMm,
    data: new Float32Array(f.data.length).fill(fill),
  });
  return {
    unreactedHalide: {
      width: f.width,
      height: f.height,
      pixelSizeMm: f.pixelSizeMm,
      data: new Float32Array(f.data),
    },
    metallicSilver: make(0),
    developerConcentration: make(bulkConcentration),
    inhibitorConcentration: make(0),
    bulkConcentration,
    temperatureK,
    timeSec: 0,
  };
}

function cloneField(f: ScalarField, data: Float32Array): ScalarField {
  return { width: f.width, height: f.height, pixelSizeMm: f.pixelSizeMm, data };
}

/** 4近傍ラプラシアン（ノイマン境界: 端は隣接ピクセルで代用）を dst に書く */
function laplacian(src: Float32Array, w: number, h: number, dst: Float32Array): void {
  for (let y = 0; y < h; y++) {
    const yUp = y > 0 ? y - 1 : y;
    const yDown = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      const xLeft = x > 0 ? x - 1 : x;
      const xRight = x < w - 1 ? x + 1 : x;
      const i = y * w + x;
      dst[i] =
        src[yUp * w + x] + src[yDown * w + x] + src[y * w + xLeft] + src[y * w + xRight] -
        4 * src[i];
    }
  }
}

const lapC = { data: null as Float32Array | null };
const lapB = { data: null as Float32Array | null };

function scratch(n: number, slot: { data: Float32Array | null }): Float32Array {
  if (!slot.data || slot.data.length !== n) slot.data = new Float32Array(n);
  return slot.data;
}

/** 1 サブステップ分の陽的差分更新（新規配列を返す） */
function substep(
  state: DevelopmentState,
  params: DevelopmentParameters,
  dt: number,
): DevelopmentState {
  const { width: w, height: h, pixelSizeMm } = state.unreactedHalide;
  const A = state.unreactedHalide.data;
  const M = state.metallicSilver.data;
  const C = state.developerConcentration.data;
  const B = state.inhibitorConcentration.data;
  const n = A.length;

  const lapCData = scratch(n, lapC);
  const lapBData = scratch(n, lapB);
  laplacian(C, w, h, lapCData);
  laplacian(B, w, h, lapBData);

  const invDx2 = 1 / (pixelSizeMm * pixelSizeMm);
  const k = rateConstantAt(params, state.temperatureK);
  const q = params.exchangeRatePerSec;
  const cBulk = state.bulkConcentration;

  const aOut = new Float32Array(n);
  const mOut = new Float32Array(n);
  const cOut = new Float32Array(n);
  const bOut = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const a = A[i];
    const c = C[i];
    const b = B[i];
    // 反応速度 R = k(T) · C · A · (1 + κM) / (1 + βB)。A が尽きたら反応しない。
    const r =
      a > 0
        ? (k * c * a * (1 + params.autocatalysis * M[i])) /
          (1 + params.inhibitorStrength * b)
        : 0;
    const dA = r * dt;
    aOut[i] = a - dA > 0 ? a - dA : 0;
    mOut[i] = M[i] + params.silverYield * dA;
    const cNext =
      c +
      (params.developerDiffusionMm2PerSec * lapCData[i] * invDx2 -
        params.developerConsumption * r +
        q * (cBulk - c)) *
        dt;
    cOut[i] = cNext > 0 ? cNext : 0;
    const bNext =
      b +
      (params.inhibitorDiffusionMm2PerSec * lapBData[i] * invDx2 +
        params.inhibitorGeneration * r -
        params.inhibitorDecay * b) *
        dt;
    bOut[i] = bNext > 0 ? bNext : 0;
  }

  return {
    unreactedHalide: cloneField(state.unreactedHalide, aOut),
    metallicSilver: cloneField(state.metallicSilver, mOut),
    developerConcentration: cloneField(state.developerConcentration, cOut),
    inhibitorConcentration: cloneField(state.inhibitorConcentration, bOut),
    bulkConcentration: state.bulkConcentration,
    temperatureK: state.temperatureK,
    timeSec: state.timeSec + dt,
  };
}

/** 現像を dt だけ進める（安定性のため内部でサブステップに分割する） */
export function stepDevelopment(
  state: DevelopmentState,
  params: DevelopmentParameters,
  dtSec: number,
): DevelopmentState {
  if (dtSec <= 0) return state;
  const dx = state.unreactedHalide.pixelSizeMm;
  const dMax = Math.max(
    params.developerDiffusionMm2PerSec,
    params.inhibitorDiffusionMm2PerSec,
  );
  // 拡散の陽的差分の安定条件 D·dt/dx² ≤ 0.2、および反応の刻み上限 0.5s
  const diffusionLimit = dMax > 0 ? (0.2 * dx * dx) / dMax : Infinity;
  const maxSubDt = Math.min(0.5, diffusionLimit);
  const steps = Math.max(1, Math.ceil(dtSec / maxSubDt));
  const subDt = dtSec / steps;
  let current = state;
  for (let s = 0; s < steps; s++) {
    current = substep(current, params, subDt);
  }
  return current;
}
