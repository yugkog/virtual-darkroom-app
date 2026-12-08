/**
 * カラー処理（仕様書 5.13 / Phase 6）
 * カラー現像はモノクロモデルの単純なRGB3チャンネル化として実装しない。
 */
import type { ModelInfo } from '../types';

export const COLOR_MODEL_INFO: ModelInfo = {
  name: 'color-pipeline',
  version: '0.0.0',
  accuracy: 'Experimental',
  status: 'not-implemented',
  references: ['Spektrafilm: https://github.com/andreavolpato/spektrafilm'],
};
