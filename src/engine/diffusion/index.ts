/**
 * 拡散（仕様書 5.6 / 6.3）: 反応拡散系の拡散項を担う。
 * 陽的差分法では拡散係数とグリッド間隔から安定条件を満たす時間ステップを選ぶ。
 */
import type { ModelInfo } from '../types';

export const DIFFUSION_MODEL_INFO: ModelInfo = {
  name: 'diffusion',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: [],
};
