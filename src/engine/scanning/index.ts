/**
 * スキャン / 表示（仕様書 5.1 パイプライン末端）
 * ポジ変換は焼き付けとは独立した工程として行う（仕様書 3.5）。
 */
import type { ModelInfo } from '../types';

export const SCANNING_MODEL_INFO: ModelInfo = {
  name: 'scanning',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'not-implemented',
  references: [],
};
