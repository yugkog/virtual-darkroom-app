/**
 * 露光（仕様書 5.3）: シーンリニア画像と材料の分光感度から、
 * 乳剤層ごとの有効露光量 H を求める段階の入口。
 */
import type { ModelInfo } from '../types';

export const EXPOSURE_MODEL_INFO: ModelInfo = {
  name: 'exposure',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: [],
};
