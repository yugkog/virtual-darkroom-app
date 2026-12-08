/**
 * RAWデコード（仕様書 5.2）
 *
 * 経路は自前 DNG デコーダ（./dng.ts）。LibRaw-Wasm は Cross-Origin
 * Isolation が必要な pthread ビルドで、GitHub Pages では使えない見通しの
 * ため主経路にしない（経緯は research/raw-decode-libraw-wasm.md と
 * ./dng.ts 冒頭を参照）。
 * 自動輝度調整・ガンマ補正・トーンマッピング・過度なノイズ除去は行わない。
 * 出力はシーンリニア画像。絶対露光量は校正を前提とし、未校正時は相対露光量。
 */
import type { ModelInfo } from '../types';
import { decodeDng } from './dng';

export { decodeDng, decodeDngDownscaled, parseDng, mosaicStats } from './dng';
export type { DngStructure, MosaicStats, DownscaledDecode } from './dng';

export const RAW_MODEL_INFO: ModelInfo = {
  name: 'raw-decoder',
  version: '0.1.0',
  accuracy: 'Approximation',
  status: 'implemented-unverified',
  verifiedScope:
    'Xperia (Sony XQ-DE44) の無圧縮ベイヤー DNG について、Node 上でメタデータ取得とデコード成立・画素統計まで確認済み。ブラウザ実機での動作とリニア性の露光系列検証は未実施',
  references: [
    'Adobe DNG Specification (TIFF/EP 拡張・DNG タグ)',
    'research/raw-decode-libraw-wasm.md（Phase 0 調査: 候補C の自前パーサを採用）',
  ],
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
  /** 焦点距離 [mm] */
  focalLengthMm?: number;
  /** 撮影日時（EXIF の文字列形式のまま） */
  dateTimeOriginal?: string;
  /** Black Level の代表値（位置別値の先頭。生値スケール） */
  blackLevel?: number;
  /** White Level（生値スケール） */
  whiteLevel?: number;
  /** CFAパターン識別子（例: 'RGGB'） */
  cfaPattern?: string;
  bitsPerSample?: number;
  compression?: number;
  /** AsShotNeutral（カメラ RGB のホワイトバランス基準） */
  asShotNeutral?: [number, number, number];
  /** 採用した色変換経路の説明 */
  colorConversion?: string;
  /** OpcodeList（GainMap 等）が存在するか。現行デコーダは適用しない */
  opcodeListsPresent?: boolean;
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

/** RAWファイル（DNG）をデコードする */
export async function decodeRaw(file: ArrayBuffer): Promise<LinearImage> {
  return decodeDng(file);
}
