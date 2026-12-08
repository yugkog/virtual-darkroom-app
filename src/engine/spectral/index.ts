/**
 * 分光露光モデル（仕様書 5.3）
 *
 * Hᵢ(x,y) = t ∫ E(x,y,λ) Sᵢ(λ) dλ
 *
 * モノクロ初期実装では校正されたRGB加重モデルを用いる。
 * カラー実装では Spectral Upsampling を導入するが、RGB→分光は一意でないため
 * 推定結果として扱う。
 */
import type { ModelInfo, SpectralGrid } from '../types';

export const SPECTRAL_MODEL_INFO: ModelInfo = {
  name: 'spectral-exposure',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: [
    'Jakob & Hanika (2019), A Low-Dimensional Function Space for Efficient Spectral Upsampling',
  ],
};

/** 初期候補の分光グリッド: 380–780nm / 10nm（仕様書 5.3） */
export const DEFAULT_SPECTRAL_GRID: SpectralGrid = {
  wavelengthStartNm: 380,
  wavelengthEndNm: 780,
  stepNm: 10,
};

/** 乳剤層の分光感度 S(λ) */
export interface SpectralSensitivity {
  grid: SpectralGrid;
  /** grid 上の感度値（相対値） */
  values: Float32Array;
}

/** RGB加重によるモノクロ有効露光量の推定（初期実装用） */
export interface RgbWeightingModel {
  weights: { r: number; g: number; b: number };
  /** 校正済みかどうか。未校正の重みは Experimental として扱う */
  calibrated: boolean;
}
