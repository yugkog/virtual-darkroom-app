/**
 * RAWデコード（仕様書 5.2）
 *
 * LibRaw / WebAssembly を第一候補とする。
 * 自動輝度調整・ガンマ補正・トーンマッピング・過度なノイズ除去は行わない。
 * 出力はシーンリニア画像。絶対露光量は校正を前提とし、未校正時は相対露光量。
 */
import type { ModelInfo } from '../types';

export const RAW_MODEL_INFO: ModelInfo = {
  name: 'raw-decoder',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: ['LibRaw-Wasm: https://github.com/ybouane/LibRaw-Wasm'],
};

/** DNG / RAW の撮影メタデータ（保持対象。仕様書 5.2） */
export interface RawMetadata {
  make?: string;
  model?: string;
  iso?: number;
  /** 露光時間 [s] */
  exposureTimeSec?: number;
  /** 絞り値 (F値) */
  fNumber?: number;
  blackLevel?: number;
  whiteLevel?: number;
  /** CFAパターン識別子（例: 'RGGB'） */
  cfaPattern?: string;
}

/** デコード済みシーンリニア画像（RGB, 線形, 浮動小数） */
export interface LinearImage {
  width: number;
  height: number;
  /** ピクセルあたり3要素 (R,G,B) の線形データ */
  data: Float32Array;
  metadata: RawMetadata;
  /**
   * 絶対露光量として校正済みかどうか。
   * false の場合は相対露光量として扱う（仕様書 5.2）。
   */
  absoluteExposureCalibrated: boolean;
}

/** RAWファイルをデコードする（未実装: Phase 0 で LibRaw-Wasm を検証する） */
export async function decodeRaw(_file: ArrayBuffer): Promise<LinearImage> {
  throw new Error('decodeRaw: not implemented (Phase 0 spike)');
}
