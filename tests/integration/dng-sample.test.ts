import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeDngDownscaled,
  mosaicStats,
  parseDng,
} from '../../src/engine/raw/dng';

/**
 * 実サンプル DNG（本人の Xperia 撮影）での検証。
 * サンプルは .gitignore 対象（samples/）のため、無い環境ではスキップする。
 * 期待値は 2026-12-09 に Python で独立に集計したモザイク統計と突き合わせる:
 *   R  min 0 / max 1023 / mean 29.01
 *   G1 min 0 / max 1023 / mean 37.44, G2 mean 37.33
 *   B  min 0 / max 1023 / mean 36.07
 *   飽和（>=1023）の割合 0.004889
 */
const SAMPLE = join(process.cwd(), 'samples', '20261205_155158.DNG');
const hasSample = existsSync(SAMPLE);

function loadSample(): ArrayBuffer {
  const buf = readFileSync(SAMPLE);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe.skipIf(!hasSample)('実サンプル DNG（XQ-DE44）', () => {
  it('メタデータが実ファイルと一致する', () => {
    const s = parseDng(loadSample());
    expect(s.width).toBe(4000);
    expect(s.height).toBe(3000);
    expect(s.bitsPerSample).toBe(16);
    expect(s.cfaPattern).toBe('RGGB');
    expect(s.metadata.make).toBe('Sony');
    expect(s.metadata.model).toBe('XQ-DE44');
    expect(s.metadata.iso).toBe(200);
    expect(s.metadata.exposureTimeSec).toBeCloseTo(1 / 30, 6);
    expect(s.metadata.fNumber).toBeCloseTo(1.9, 6);
    expect(s.metadata.focalLengthMm).toBeCloseTo(6.08, 6);
    expect(s.metadata.blackLevel).toBe(0);
    expect(s.metadata.whiteLevel).toBe(1023);
    expect(s.metadata.opcodeListsPresent).toBe(true);
  });

  it(
    'モザイク統計が独立集計と一致する',
    () => {
      const s = parseDng(loadSample());
      const stats = mosaicStats(s);
      const byColor = Object.fromEntries(stats.perColor.map((p) => [p.color, p]));
      // 正規化後の平均 = 生平均 / 1023（Black Level は全チャンネル 0）
      expect(byColor['R'].mean).toBeCloseTo(29.01 / 1023, 3);
      expect(byColor['G'].mean).toBeCloseTo((37.44 + 37.33) / 2 / 1023, 3);
      expect(byColor['B'].mean).toBeCloseTo(36.07 / 1023, 3);
      expect(byColor['R'].max).toBeCloseTo(1, 5);
      expect(byColor['R'].min).toBe(0);
      expect(stats.saturatedFraction).toBeCloseTo(0.004889, 3);
    },
    120_000,
  );

  it(
    '縮小デコードが成立し、有限な線形値が得られる',
    () => {
      const { image, stats } = decodeDngDownscaled(loadSample(), 256);
      expect(image.width).toBe(256);
      expect(image.height).toBe(192);
      expect(image.absoluteExposureCalibrated).toBe(false);
      let sum = 0;
      for (let i = 0; i < image.data.length; i++) {
        expect(Number.isFinite(image.data[i])).toBe(true);
        sum += image.data[i];
      }
      const mean = sum / image.data.length;
      // 暗い会場写真（ISO 200, 1/30s, -1.33EV 補正）なので平均は小さい正の値
      expect(mean).toBeGreaterThan(0);
      expect(mean).toBeLessThan(0.5);
      expect(stats.saturatedFraction).toBeCloseTo(0.004889, 3);
    },
    300_000,
  );
});
