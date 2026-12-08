/**
 * フィルムグレイン（仕様書 5.10）
 *
 * 画面上に重ねる固定ノイズとして扱わない。粒子サイズ・密度・現像確率・
 * 光学解像度から生成し、物理寸法（μm / mm）を基準とする。
 * 固定乱数シードと物理座標により、再表示しても粒子配置は変わらない。
 * 校正ではメーカー RMS Granularity の測定条件も考慮する。
 */
import type { ModelInfo, RandomSeed, ScalarField } from '../types';

export const GRAIN_MODEL_INFO: ModelInfo = {
  name: 'film-grain',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: [
    'Newson et al. (2017), Realistic Film Grain Rendering, IPOL 7, 165–183. https://doi.org/10.5201/ipol.2017.192',
  ],
};

/** 粒状性の校正情報 */
export interface GranularityCalibration {
  /** メーカー公表 RMS Granularity（×1000 表記が一般的） */
  rmsGranularity?: number;
  /** 測定時の濃度条件など、RMS値の測定条件 */
  measurementConditions?: string;
}

/** 物理座標とシードから決定的にグレインを生成する（未実装） */
export function renderGrain(
  _density: ScalarField,
  _seed: RandomSeed,
): ScalarField {
  throw new Error('renderGrain: not implemented');
}
