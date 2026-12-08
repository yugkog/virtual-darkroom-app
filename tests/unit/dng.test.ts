import { describe, expect, it } from 'vitest';
import { decodeDng, mosaicStats, parseDng } from '../../src/engine/raw/dng';

/**
 * 最小の合成 DNG（無圧縮ベイヤー）をメモリ上に構築するテストフィクスチャ。
 * 4×4, RGGB, 16bit, WhiteLevel=1023, BlackLevel は位置別 [10,20,20,30]。
 * モザイクは色ごとに一様な値にして、デモザイク結果が厳密に予測できるようにする。
 */

const TYPE_SIZE: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8,
};

interface EntrySpec {
  tag: number;
  type: number;
  /** エンコード済みの値バイト列 */
  bytes: Uint8Array;
}

function encShorts(v: number[]): Uint8Array {
  const b = new Uint8Array(v.length * 2);
  const dv = new DataView(b.buffer);
  v.forEach((x, i) => dv.setUint16(i * 2, x, true));
  return b;
}
function encLongs(v: number[]): Uint8Array {
  const b = new Uint8Array(v.length * 4);
  const dv = new DataView(b.buffer);
  v.forEach((x, i) => dv.setUint32(i * 4, x, true));
  return b;
}
function encBytes(v: number[]): Uint8Array {
  return new Uint8Array(v);
}
function encAscii(s: string): Uint8Array {
  return new Uint8Array([...s].map((c) => c.charCodeAt(0)));
}
function encRationals(v: Array<[number, number]>): Uint8Array {
  const b = new Uint8Array(v.length * 8);
  const dv = new DataView(b.buffer);
  v.forEach(([n, d], i) => {
    dv.setUint32(i * 8, n, true);
    dv.setUint32(i * 8 + 4, d, true);
  });
  return b;
}

/** IFD を startOffset に書き、IFD ブロック末尾のオフセットを返す */
function writeIfd(
  dv: DataView,
  buf: Uint8Array,
  startOffset: number,
  entries: EntrySpec[],
): number {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  dv.setUint16(startOffset, sorted.length, true);
  let ext = startOffset + 2 + sorted.length * 12 + 4;
  sorted.forEach((e, i) => {
    const at = startOffset + 2 + i * 12;
    dv.setUint16(at, e.tag, true);
    dv.setUint16(at + 2, e.type, true);
    dv.setUint32(at + 4, e.bytes.length / (TYPE_SIZE[e.type] ?? 1), true);
    if (e.bytes.length <= 4) {
      buf.set(e.bytes, at + 8);
    } else {
      dv.setUint32(at + 8, ext, true);
      buf.set(e.bytes, ext);
      ext += e.bytes.length;
      if (ext % 2 === 1) ext += 1;
    }
  });
  dv.setUint32(startOffset + 2 + sorted.length * 12, 0, true);
  return ext;
}

function buildSyntheticDng(compression = 1): ArrayBuffer {
  const W = 4;
  const H = 4;
  // 色ごとに一様: R=522, G=532, B=540（生値）
  const pattern = [0, 1, 1, 2]; // RGGB（plane color index）
  const rawByColor = [522, 532, 540];
  const pixels = new Uint8Array(W * H * 2);
  const pdv = new DataView(pixels.buffer);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = pattern[(y % 2) * 2 + (x % 2)];
      pdv.setUint16((y * W + x) * 2, rawByColor[c], true);
    }
  }

  const buf = new Uint8Array(8192);
  const dv = new DataView(buf.buffer);
  buf.set([0x49, 0x49], 0); // 'II'
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true); // IFD0 at 8

  // オフセット依存エントリ（ExifIFD ポインタ、StripOffsets）は
  // レイアウトが決まってから埋めるため、2回書きする。
  const makeEntries = (exifOff: number, stripOff: number): EntrySpec[] => [
    { tag: 256, type: 4, bytes: encLongs([W]) },
    { tag: 257, type: 4, bytes: encLongs([H]) },
    { tag: 258, type: 3, bytes: encShorts([16]) },
    { tag: 259, type: 3, bytes: encShorts([compression]) },
    { tag: 262, type: 3, bytes: encShorts([32803]) },
    { tag: 271, type: 2, bytes: encAscii('TestMake\0') },
    { tag: 272, type: 2, bytes: encAscii('TestCam\0') },
    { tag: 273, type: 4, bytes: encLongs([stripOff]) },
    { tag: 277, type: 3, bytes: encShorts([1]) },
    { tag: 278, type: 4, bytes: encLongs([H]) },
    { tag: 279, type: 4, bytes: encLongs([pixels.length]) },
    { tag: 33421, type: 3, bytes: encShorts([2, 2]) },
    { tag: 33422, type: 1, bytes: encBytes([0, 1, 1, 2]) },
    { tag: 34665, type: 4, bytes: encLongs([exifOff]) },
    { tag: 50706, type: 1, bytes: encBytes([1, 4, 0, 0]) },
    { tag: 50710, type: 1, bytes: encBytes([0, 1, 2]) },
    { tag: 50713, type: 3, bytes: encShorts([2, 2]) },
    { tag: 50714, type: 3, bytes: encShorts([10, 20, 20, 30]) },
    { tag: 50717, type: 4, bytes: encLongs([1023]) },
    { tag: 50728, type: 5, bytes: encRationals([[1, 1], [1, 1], [1, 1]]) },
  ];
  const exifEntries: EntrySpec[] = [
    { tag: 33434, type: 5, bytes: encRationals([[1, 125]]) },
    { tag: 33437, type: 5, bytes: encRationals([[28, 10]]) },
    { tag: 34855, type: 3, bytes: encShorts([400]) },
    { tag: 37386, type: 5, bytes: encRationals([[24, 1]]) },
  ];

  const ifdEnd = writeIfd(dv, buf, 8, makeEntries(0, 0));
  const exifEnd = writeIfd(dv, buf, ifdEnd, exifEntries);
  // 正しいオフセットで書き直す（サイズは変わらない）
  writeIfd(dv, buf, 8, makeEntries(ifdEnd, exifEnd));
  writeIfd(dv, buf, ifdEnd, exifEntries);
  buf.set(pixels, exifEnd);
  const total = exifEnd + pixels.length;
  return buf.buffer.slice(0, total) as ArrayBuffer;
}

describe('parseDng（合成DNG）', () => {
  it('メタデータと CFA・レベルを取得できる', () => {
    const s = parseDng(buildSyntheticDng());
    expect(s.width).toBe(4);
    expect(s.height).toBe(4);
    expect(s.cfaPattern).toBe('RGGB');
    expect(s.metadata.make).toBe('TestMake');
    expect(s.metadata.model).toBe('TestCam');
    expect(s.metadata.iso).toBe(400);
    expect(s.metadata.exposureTimeSec).toBeCloseTo(1 / 125, 10);
    expect(s.metadata.fNumber).toBeCloseTo(2.8, 10);
    expect(s.metadata.focalLengthMm).toBeCloseTo(24, 10);
    expect(s.metadata.whiteLevel).toBe(1023);
    // 位置別 Black Level: (0,0)=R→10, (1,0)=G→20, (0,1)=G→20, (1,1)=B→30
    expect(s.blackAt(0, 0)).toBe(10);
    expect(s.blackAt(1, 0)).toBe(20);
    expect(s.blackAt(0, 1)).toBe(20);
    expect(s.blackAt(1, 1)).toBe(30);
  });

  it('圧縮 DNG は明示的にエラーになる', () => {
    expect(() => parseDng(buildSyntheticDng(7))).toThrow(/未対応/);
  });
});

describe('decodeDng（合成DNG）', () => {
  it('一様モザイクは Black 引き・White 割りした一様 RGB になる', () => {
    const img = decodeDng(buildSyntheticDng());
    const expR = (522 - 10) / (1023 - 10);
    const expG = (532 - 20) / (1023 - 20);
    const expB = (540 - 30) / (1023 - 30);
    for (let i = 0; i < 16; i++) {
      expect(img.data[i * 3]).toBeCloseTo(expR, 5);
      expect(img.data[i * 3 + 1]).toBeCloseTo(expG, 5);
      expect(img.data[i * 3 + 2]).toBeCloseTo(expB, 5);
    }
    expect(img.absoluteExposureCalibrated).toBe(false);
  });

  it('モザイク統計が色ごとの正規化値と一致する', () => {
    const s = parseDng(buildSyntheticDng());
    const stats = mosaicStats(s);
    expect(stats.saturatedFraction).toBe(0);
    const byColor = Object.fromEntries(stats.perColor.map((p) => [p.color, p]));
    expect(byColor['R'].mean).toBeCloseTo((522 - 10) / (1023 - 10), 5);
    expect(byColor['G'].mean).toBeCloseTo((532 - 20) / (1023 - 20), 5);
    expect(byColor['B'].mean).toBeCloseTo((540 - 30) / (1023 - 30), 5);
  });
});
