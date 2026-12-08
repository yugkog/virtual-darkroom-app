/**
 * 引き伸ばし・印画紙（仕様書 5.11 / 5.12）
 *
 * E_paper(x,y,λ) = OpticalProjection[ L(λ) · τ_negative(x,y,λ) · F(λ) ]
 *
 * 覆い焼き・焼き込みは、時間変化する遮光マスクによる露光積分として実装する。
 * 印画紙はフィルムとは独立した感光材料としてモデル化し、ネガ現像と混同しない。
 * 可変コントラスト紙は青・緑の分光感度とフィルターの組み合わせで階調が変わる。
 * 完成画像は、印画紙の反射特性を指定観察光源の下で表示したものとする。
 */
import type { ModelInfo, ScalarField } from '../types';

export const PRINTING_MODEL_INFO: ModelInfo = {
  name: 'enlarger-printing',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: [
    'ILFORD MULTIGRADE RC PAPERS Technical Information, March 2020',
    'Ansel Adams, The Print',
  ],
};

/** 引き伸ばし条件 */
export interface EnlargerSettings {
  /** 引き伸ばし機の高さ [mm] */
  headHeightMm: number;
  /** レンズ焦点距離 [mm] */
  lensFocalLengthMm: number;
  /** 絞り (F値) */
  apertureFNumber: number;
  /** 投影倍率 */
  magnification: number;
  /** 露光時間 [s] */
  exposureTimeSec: number;
}

/** 時間変化する遮光マスク（覆い焼き・焼き込み） */
export interface DodgeBurnMask {
  /** マスクの不透明度フィールド [0,1]（1 = 完全遮光） */
  opacity: ScalarField;
  /** マスクが有効な時間区間 [s] */
  activeIntervalSec: { from: number; to: number };
}

/** ネガ濃度から印画紙面の露光量を投影計算する（未実装） */
export function projectNegative(
  _negativeDensity: ScalarField,
  _settings: EnlargerSettings,
  _masks?: DodgeBurnMask[],
): ScalarField {
  throw new Error('projectNegative: not implemented');
}
