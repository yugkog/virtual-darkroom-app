/**
 * 化学現像（仕様書 5.6 / 5.7 / 5.8）— 本プロジェクトの中核。
 *
 * 反応拡散系として扱う。簡略化した反応速度:
 *   R = k(T) · C · A / (1 + βB)
 *   ∂A/∂t = −R
 *   ∂M/∂t = ηR
 *   ∂C/∂t = D_C∇²C − αR + q(C_bulk − C)
 *   ∂B/∂t = D_B∇²B + γR − μB
 *
 * 注意: 上記は現像化学を簡略化した候補モデルであり、特定の現像液について
 * 確立された反応式ではない。文献調査と実測データによって修正・校正する。
 * 温度依存性は Arrhenius 式 k(T) = k₀ exp(−Eₐ/RT) を候補とする。
 * 根拠のない数値を製品固有の実測値として扱わない。
 */
import type { ModelInfo, ScalarField } from '../types';

export const CHEMISTRY_MODEL_INFO: ModelInfo = {
  name: 'chemical-development',
  version: '0.0.0',
  accuracy: 'Experimental',
  status: 'skeleton',
  references: [
    'Geigel & Musgrave (1997), A Model for Simulating the Photographic Development Process on Digital Images, SIGGRAPH 1997',
    'Filmulator: https://github.com/CarVac/filmulator-gui',
    'Haist (1979), Modern Photographic Processing, Vol. 1 & 2',
  ],
};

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
  /** k₀: 反応速度定数の前指数因子 */
  k0: number;
  /** Eₐ: 活性化エネルギー [J/mol] */
  activationEnergyJPerMol: number;
  /** β: 抑制物質の効き */
  inhibitorStrength: number;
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

/** 撹拌の指定（仕様書 5.7: 有効混合モデル。流体力学は初期段階では扱わない） */
export interface AgitationPattern {
  /** 撹拌方式 */
  method: 'continuous' | 'intermittent' | 'stand' | 'manual-inversion';
  /** 撹拌間隔 [s]（intermittent の場合） */
  intervalSec?: number;
  /** 1回の撹拌の継続時間 [s] */
  durationSec?: number;
}

/** 現像を dt だけ進める（未実装: Phase 1 で CPU 参照実装を行う） */
export function stepDevelopment(
  _state: DevelopmentState,
  _params: DevelopmentParameters,
  _dtSec: number,
): DevelopmentState {
  throw new Error('stepDevelopment: not implemented');
}
