/**
 * 光学シミュレーション（仕様書 5.4）
 *
 * 乳剤内部の光散乱・吸収、層間透過、支持体反射、ハレーション、解像特性。
 * 初期実装は PSF 畳み込み。ハレーションは発光エフェクトではなく、
 * 反射・散乱光による乳剤への追加露光として扱う。
 * メーカーMTFが全体測定値の場合、個別現象との二重適用を避けるよう校正する。
 */
import type { ModelInfo, ScalarField } from '../types';

export const OPTICS_MODEL_INFO: ModelInfo = {
  name: 'emulsion-optics',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: ['James (1977), The Theory of the Photographic Process, 4th ed.'],
};

/** Point Spread Function（物理座標ベース） */
export interface PointSpreadFunction {
  /** カーネル半径 [mm] */
  radiusMm: number;
  kernel: Float32Array;
  kernelSizePx: number;
}

/** ハレーション: 支持体反射による追加露光モデル */
export interface HalationModel {
  /** 反射光が再露光する割合（未校正） */
  reflectanceRatio: number;
  /** 拡散の広がり [mm] */
  spreadMm: number;
}

/** 露光フィールドへ光学輸送を適用する（未実装） */
export function applyOpticalTransport(
  _exposure: ScalarField,
  _psf: PointSpreadFunction,
  _halation?: HalationModel,
): ScalarField {
  throw new Error('applyOpticalTransport: not implemented');
}
