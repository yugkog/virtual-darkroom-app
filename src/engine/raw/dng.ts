/**
 * 自前 DNG デコーダ（仕様書 5.2 / Phase 0 調査 research/raw-decode-libraw-wasm.md 候補C）
 *
 * 採用理由:
 * - LibRaw-Wasm の同梱 WASM は USE_PTHREADS=1 ビルドで、初期化に
 *   SharedArrayBuffer（= Cross-Origin Isolation）が必要になる。公開先の
 *   GitHub Pages では COOP/COEP ヘッダを設定できないため、その環境では
 *   起動できない見通しである。加えて WASM バイナリ（約1.4MB）は
 *   本プロジェクトの配布経路（GitHub 連携の push）で扱えない。
 * - DNG は TIFF ベースで仕様が公開されており、Black Level（チャンネル別
 *   cblack を含む）・White Level・CFA・ColorMatrix 等をタグから直接、
 *   自前で制御できる（調査ノートのハイブリッド案の「自前パーサ」側を
 *   主経路に格上げしたもの）。
 *
 * 対応範囲（この版）:
 * - 無圧縮（Compression = 1）のベイヤー DNG、ストリップ／タイル格納
 * - BitsPerSample 8 / 10 / 12 / 14 / 16（16bit 以外はビット詰めとして読む）
 * - Black Level は BlackLevelRepeatDim による位置別（= チャンネル別）値を
 *   そのまま使う。White Level はスカラーまたはチャンネル別
 * - デモザイクは双一次（bilinear）補間。物理的に説明可能な最も単純な補間
 * - 色変換は DNG 仕様の経路: AsShotNeutral で割ってホワイトバランスし、
 *   ForwardMatrix（優先）または ColorMatrix の逆行列で CIE XYZ (D50) へ、
 *   Bradford 適応で D65 へ移して linear sRGB に変換する
 * - ガンマ補正・トーンマッピング・自動輝度調整・ノイズ除去は一切行わない
 *
 * 対応しないもの（明示的にエラーにする）:
 * - 圧縮 DNG（Lossless JPEG 等）。Xperia (XQ-DE44) の DNG は無圧縮で
 *   あることを実サンプルで確認済み
 * - LinearRaw（既デモザイク済み）DNG、浮動小数サンプル
 * - OpcodeList（GainMap 等）は適用しない（存在はメタデータに記録する）
 * - ColorMatrix の2光源補間は行わず、第1光源の行列を使う
 */
import type { LinearImage, RawMetadata } from './index';

// ---------------------------------------------------------------------------
// TIFF 読み取り
// ---------------------------------------------------------------------------

const TYPE_SIZE: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8,
};

interface TiffEntry {
  type: number;
  count: number;
  /** 数値型はすべて number 配列に正規化する（RATIONAL は商） */
  num: number[];
  /** ASCII 型の場合の文字列 */
  str?: string;
}

type Ifd = Map<number, TiffEntry>;

class TiffReader {
  readonly view: DataView;
  readonly littleEndian: boolean;

  constructor(buffer: ArrayBuffer) {
    if (buffer.byteLength < 8) throw new Error('DNG: ファイルが小さすぎます');
    this.view = new DataView(buffer);
    const b0 = this.view.getUint8(0);
    const b1 = this.view.getUint8(1);
    if (b0 === 0x49 && b1 === 0x49) this.littleEndian = true;
    else if (b0 === 0x4d && b1 === 0x4d) this.littleEndian = false;
    else throw new Error('DNG: TIFF ヘッダではありません（DNG/TIFF 形式ではないファイル）');
    if (this.u16(2) !== 42) throw new Error('DNG: TIFF magic が不正です');
  }

  u16(off: number): number {
    return this.view.getUint16(off, this.littleEndian);
  }
  u32(off: number): number {
    return this.view.getUint32(off, this.littleEndian);
  }

  firstIfdOffset(): number {
    return this.u32(4);
  }

  readIfd(offset: number): { ifd: Ifd; next: number } {
    const ifd: Ifd = new Map();
    const count = this.u16(offset);
    for (let i = 0; i < count; i++) {
      const e = offset + 2 + i * 12;
      const tag = this.u16(e);
      const type = this.u16(e + 2);
      const cnt = this.u32(e + 4);
      const size = (TYPE_SIZE[type] ?? 1) * cnt;
      const valueOff = size <= 4 ? e + 8 : this.u32(e + 8);
      ifd.set(tag, this.readEntry(type, cnt, valueOff));
    }
    return { ifd, next: this.u32(offset + 2 + count * 12) };
  }

  private readEntry(type: number, count: number, off: number): TiffEntry {
    const v = this.view;
    const le = this.littleEndian;
    const num: number[] = [];
    let str: string | undefined;
    switch (type) {
      case 2: {
        const bytes = new Uint8Array(v.buffer, v.byteOffset + off, count);
        str = String.fromCharCode(...bytes).replace(/\0+$/, '');
        break;
      }
      case 1:
      case 6:
      case 7:
        for (let i = 0; i < count; i++) num.push(v.getUint8(off + i));
        break;
      case 3:
        for (let i = 0; i < count; i++) num.push(v.getUint16(off + i * 2, le));
        break;
      case 8:
        for (let i = 0; i < count; i++) num.push(v.getInt16(off + i * 2, le));
        break;
      case 4:
        for (let i = 0; i < count; i++) num.push(v.getUint32(off + i * 4, le));
        break;
      case 9:
        for (let i = 0; i < count; i++) num.push(v.getInt32(off + i * 4, le));
        break;
      case 5:
        for (let i = 0; i < count; i++) {
          const n = v.getUint32(off + i * 8, le);
          const d = v.getUint32(off + i * 8 + 4, le);
          num.push(d !== 0 ? n / d : 0);
        }
        break;
      case 10:
        for (let i = 0; i < count; i++) {
          const n = v.getInt32(off + i * 8, le);
          const d = v.getInt32(off + i * 8 + 4, le);
          num.push(d !== 0 ? n / d : 0);
        }
        break;
      case 11:
        for (let i = 0; i < count; i++) num.push(v.getFloat32(off + i * 4, le));
        break;
      case 12:
        for (let i = 0; i < count; i++) num.push(v.getFloat64(off + i * 8, le));
        break;
      default:
        break;
    }
    return { type, count, num, str };
  }
}

function nums(ifd: Ifd, tag: number): number[] | undefined {
  const e = ifd.get(tag);
  return e && e.num.length > 0 ? e.num : undefined;
}

function num1(ifd: Ifd, tag: number): number | undefined {
  const v = nums(ifd, tag);
  return v ? v[0] : undefined;
}

function str(ifd: Ifd, tag: number): string | undefined {
  return ifd.get(tag)?.str;
}

// ---------------------------------------------------------------------------
// DNG 構造の抽出
// ---------------------------------------------------------------------------

export interface DngStructure {
  metadata: RawMetadata;
  width: number;
  height: number;
  bitsPerSample: number;
  /** CFA パターン（例 'RGGB'）。plane color の並びから作る */
  cfaPattern: string;
  /** 位置 (x%rw, y%rh) → CFA plane color index (0=R, 1=G, 2=B) */
  cfaColorAt: (x: number, y: number) => number;
  /** 位置別の Black Level（生値スケール） */
  blackAt: (x: number, y: number) => number;
  /** CFA 色ごとの White Level（生値スケール） */
  whiteForColor: (color: number) => number;
  /** AsShotNeutral（R,G,B。無い場合は undefined） */
  asShotNeutral?: [number, number, number];
  /** 生モザイク（生値スケール、width × height） */
  mosaic: Uint16Array;
}

const TAG = {
  imageWidth: 256,
  imageLength: 257,
  bitsPerSample: 258,
  compression: 259,
  photometric: 262,
  make: 271,
  model: 272,
  stripOffsets: 273,
  samplesPerPixel: 277,
  rowsPerStrip: 278,
  stripByteCounts: 279,
  tileWidth: 322,
  tileLength: 323,
  tileOffsets: 324,
  tileByteCounts: 325,
  subIfds: 330,
  cfaRepeatPatternDim: 33421,
  cfaPattern: 33422,
  exifIfd: 34665,
  exposureTime: 33434,
  fNumber: 33437,
  iso: 34855,
  dateTimeOriginal: 36867,
  focalLength: 37386,
  dngVersion: 50706,
  cfaPlaneColor: 50710,
  cfaLayout: 50711,
  blackLevelRepeatDim: 50713,
  blackLevel: 50714,
  whiteLevel: 50717,
  colorMatrix1: 50721,
  asShotNeutral: 50728,
  calibrationIlluminant1: 50778,
  activeArea: 50829,
  forwardMatrix1: 50964,
  opcodeList1: 51008,
  opcodeList2: 51009,
  opcodeList3: 51022,
} as const;

/** 生サンプル列を読む（ストリップ／タイル共通）。ビット詰めにも対応する */
function readSamples(
  view: DataView,
  littleEndian: boolean,
  offset: number,
  byteCount: number,
  bps: number,
  sampleCount: number,
  out: Uint16Array,
  outStart: number,
): void {
  if (bps === 16) {
    for (let i = 0; i < sampleCount; i++) {
      out[outStart + i] = view.getUint16(offset + i * 2, littleEndian);
    }
  } else if (bps === 8) {
    for (let i = 0; i < sampleCount; i++) out[outStart + i] = view.getUint8(offset + i);
  } else if (bps === 10 || bps === 12 || bps === 14) {
    // ビット詰め: セグメント内は連続して詰め込まれている前提で読む
    let bitPos = 0;
    const totalBits = byteCount * 8;
    for (let i = 0; i < sampleCount && bitPos + bps <= totalBits; i++) {
      const bytePos = offset + (bitPos >> 3);
      const shift = bitPos & 7;
      // 最大 14bit + 7bit オフセット → 3バイトあれば足りる
      let acc = 0;
      for (let b = 0; b < 3; b++) {
        const p = bytePos + b;
        acc = (acc << 8) | (p - offset < byteCount ? view.getUint8(p) : 0);
      }
      const bitsInAcc = 24 - shift;
      out[outStart + i] = (acc >> (bitsInAcc - bps)) & ((1 << bps) - 1);
      bitPos += bps;
    }
  } else {
    throw new Error(`DNG: BitsPerSample=${bps} は未対応です（8/10/12/14/16 のみ）`);
  }
}

/** IFD 群から CFA 画像を持つ IFD を探す */
function findRawIfd(reader: TiffReader): Ifd {
  const visited: Ifd[] = [];
  let offset = reader.firstIfdOffset();
  const queue: number[] = [];
  while (offset !== 0) {
    const { ifd, next } = reader.readIfd(offset);
    visited.push(ifd);
    const subs = nums(ifd, TAG.subIfds);
    if (subs) queue.push(...subs);
    offset = next;
  }
  for (const off of queue) {
    const { ifd } = reader.readIfd(off);
    visited.push(ifd);
    const subs = nums(ifd, TAG.subIfds);
    if (subs) {
      for (const o2 of subs) visited.push(reader.readIfd(o2).ifd);
    }
  }
  const cfa = visited.find((f) => num1(f, TAG.photometric) === 32803);
  if (cfa) return cfa;
  // CFA タグが無くても DNGVersion があり画素データを持つ IFD0 を raw とみなす
  const dng = visited.find(
    (f) => f.has(TAG.dngVersion) && (f.has(TAG.stripOffsets) || f.has(TAG.tileOffsets)),
  );
  if (dng) return dng;
  throw new Error('DNG: CFA 画像データが見つかりません（LinearRaw 等は未対応）');
}

export function parseDng(buffer: ArrayBuffer): DngStructure {
  const reader = new TiffReader(buffer);
  const raw = findRawIfd(reader);
  // メタデータは IFD0（先頭 IFD）から取る
  const { ifd: ifd0 } = reader.readIfd(reader.firstIfdOffset());

  const width = num1(raw, TAG.imageWidth);
  const height = num1(raw, TAG.imageLength);
  if (!width || !height) throw new Error('DNG: 画像寸法が取得できません');
  const bps = num1(raw, TAG.bitsPerSample) ?? 16;
  const compression = num1(raw, TAG.compression) ?? 1;
  if (compression !== 1) {
    throw new Error(
      `DNG: 圧縮形式 Compression=${compression} は未対応です（無圧縮のみ対応）`,
    );
  }
  const spp = num1(raw, TAG.samplesPerPixel) ?? 1;
  if (spp !== 1) throw new Error(`DNG: SamplesPerPixel=${spp} は未対応です（CFA のみ）`);

  // --- モザイク読み出し ---
  const mosaic = new Uint16Array(width * height);
  const stripOffsets = nums(raw, TAG.stripOffsets);
  if (stripOffsets) {
    const rowsPerStrip = num1(raw, TAG.rowsPerStrip) ?? height;
    const byteCounts = nums(raw, TAG.stripByteCounts) ?? [];
    for (let s = 0; s < stripOffsets.length; s++) {
      const y0 = s * rowsPerStrip;
      const rows = Math.min(rowsPerStrip, height - y0);
      if (rows <= 0) break;
      readSamples(
        reader.view,
        reader.littleEndian,
        stripOffsets[s],
        byteCounts[s] ?? width * rows * 2,
        bps,
        width * rows,
        mosaic,
        y0 * width,
      );
    }
  } else {
    const tileW = num1(raw, TAG.tileWidth);
    const tileH = num1(raw, TAG.tileLength);
    const tileOffsets = nums(raw, TAG.tileOffsets);
    const tileByteCounts = nums(raw, TAG.tileByteCounts) ?? [];
    if (!tileW || !tileH || !tileOffsets) {
      throw new Error('DNG: ストリップ／タイルの画素配置が取得できません');
    }
    const tilesX = Math.ceil(width / tileW);
    for (let t = 0; t < tileOffsets.length; t++) {
      const tx = (t % tilesX) * tileW;
      const ty = Math.floor(t / tilesX) * tileH;
      const tw = Math.min(tileW, width - tx);
      const th = Math.min(tileH, height - ty);
      const tmp = new Uint16Array(tileW * tileH);
      readSamples(
        reader.view,
        reader.littleEndian,
        tileOffsets[t],
        tileByteCounts[t] ?? tileW * tileH * 2,
        bps,
        tileW * tileH,
        tmp,
        0,
      );
      for (let y = 0; y < th; y++) {
        mosaic.set(tmp.subarray(y * tileW, y * tileW + tw), (ty + y) * width + tx);
      }
    }
  }

  // --- CFA ---
  const repeatDim = nums(raw, TAG.cfaRepeatPatternDim) ?? [2, 2];
  const repH = repeatDim[0] || 2;
  const repW = repeatDim[1] || 2;
  const patternBytes = nums(raw, TAG.cfaPattern);
  if (!patternBytes || patternBytes.length < repH * repW) {
    throw new Error('DNG: CFAPattern が取得できません');
  }
  const planeColor = nums(raw, TAG.cfaPlaneColor) ?? [0, 1, 2];
  const colorNames = ['R', 'G', 'B'];
  const cfaPattern = patternBytes
    .slice(0, repH * repW)
    .map((b) => colorNames[planeColor[b] ?? b] ?? '?')
    .join('');
  // CFAPattern は ActiveArea 左上を原点とする（DNG 仕様）。保存データ原点
  // からの位相ずれを ActiveArea で補正する。
  const active = nums(raw, TAG.activeArea);
  const activeTop = active ? active[0] : 0;
  const activeLeft = active ? active[1] : 0;
  const cfaColorAt = (x: number, y: number): number => {
    const px = (((x + activeLeft) % repW) + repW) % repW;
    const py = (((y + activeTop) % repH) + repH) % repH;
    const b = patternBytes[py * repW + px];
    return planeColor[b] ?? b;
  };

  // --- Black / White Level ---
  const blackRepeat = nums(raw, TAG.blackLevelRepeatDim) ?? [1, 1];
  const bRepH = blackRepeat[0] || 1;
  const bRepW = blackRepeat[1] || 1;
  const blackValues = nums(raw, TAG.blackLevel) ?? [0];
  const blackAt = (x: number, y: number): number => {
    const px = (((x + activeLeft) % bRepW) + bRepW) % bRepW;
    const py = (((y + activeTop) % bRepH) + bRepH) % bRepH;
    const idx = py * bRepW + px;
    return blackValues[Math.min(idx, blackValues.length - 1)] ?? 0;
  };
  const whiteValues = nums(raw, TAG.whiteLevel);
  const whiteScalar = whiteValues ? whiteValues[0] : (1 << bps) - 1;
  const whiteForColor = (color: number): number => {
    if (!whiteValues) return whiteScalar;
    if (whiteValues.length >= 4) {
      // 位置別（パターン順）の場合は該当色の最初の位置を使う
      for (let i = 0; i < repH * repW; i++) {
        const b = patternBytes[i];
        if ((planeColor[b] ?? b) === color) return whiteValues[i] ?? whiteScalar;
      }
      return whiteScalar;
    }
    if (whiteValues.length === 3) return whiteValues[color] ?? whiteScalar;
    return whiteScalar;
  };

  // --- メタデータ ---
  const metadata: RawMetadata = {};
  const make = str(ifd0, TAG.make);
  const model = str(ifd0, TAG.model);
  if (make) metadata.make = make;
  if (model) metadata.model = model;
  const exifOff = num1(ifd0, TAG.exifIfd);
  if (exifOff) {
    const { ifd: exif } = reader.readIfd(exifOff);
    const iso = num1(exif, TAG.iso);
    if (iso) metadata.iso = iso;
    const et = num1(exif, TAG.exposureTime);
    if (et) metadata.exposureTimeSec = et;
    const fn = num1(exif, TAG.fNumber);
    if (fn) metadata.fNumber = fn;
    const fl = num1(exif, TAG.focalLength);
    if (fl) metadata.focalLengthMm = fl;
    const dto = str(exif, TAG.dateTimeOriginal);
    if (dto) metadata.dateTimeOriginal = dto;
  }
  metadata.blackLevel = blackValues[0];
  metadata.whiteLevel = whiteScalar;
  metadata.cfaPattern = cfaPattern;
  metadata.bitsPerSample = bps;
  metadata.compression = compression;
  const neutral = nums(raw, TAG.asShotNeutral);
  const asShotNeutral: [number, number, number] | undefined =
    neutral && neutral.length >= 3
      ? [neutral[0], neutral[1], neutral[2]]
      : undefined;
  if (asShotNeutral) metadata.asShotNeutral = asShotNeutral;
  metadata.opcodeListsPresent =
    raw.has(TAG.opcodeList1) || raw.has(TAG.opcodeList2) || raw.has(TAG.opcodeList3);

  return {
    metadata,
    width,
    height,
    bitsPerSample: bps,
    cfaPattern,
    cfaColorAt,
    blackAt,
    whiteForColor,
    asShotNeutral,
    mosaic,
  };
}

// ---------------------------------------------------------------------------
// 色変換
// ---------------------------------------------------------------------------

type Mat3 = [number, number, number, number, number, number, number, number, number];

function invert3(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (det === 0 || !Number.isFinite(det)) return null;
  const s = 1 / det;
  return [
    A * s, (c * h - b * i) * s, (b * f - c * e) * s,
    B * s, (a * i - c * g) * s, (c * d - a * f) * s,
    C * s, (b * g - a * h) * s, (a * e - b * d) * s,
  ];
}

function applyMat3(m: Mat3, r: number, g: number, b: number): [number, number, number] {
  return [
    m[0] * r + m[1] * g + m[2] * b,
    m[3] * r + m[4] * g + m[5] * b,
    m[6] * r + m[7] * g + m[8] * b,
  ];
}

/** Bradford 適応 D50 → D65（標準値） */
const BRADFORD_D50_TO_D65: Mat3 = [
  0.9555766, -0.0230393, 0.0631636,
  -0.0282895, 1.0099416, 0.0210077,
  0.0122982, -0.020483, 1.3299098,
];

/** CIE XYZ (D65) → linear sRGB (D65)（IEC 61966-2-1 の行列） */
const XYZ_D65_TO_LINEAR_SRGB: Mat3 = [
  3.2404542, -1.5371385, -0.4985314,
  -0.969266, 1.8760108, 0.041556,
  0.0556434, -0.2040259, 1.0572252,
];

interface ColorRoute {
  /** バランス済みカメラ RGB → linear sRGB の合成行列。null は行列なし */
  matrix: Mat3 | null;
  description: string;
}

function colorRoute(rawIfdBuffer: ArrayBuffer): ColorRoute {
  // 行列タグは raw IFD 側にある。parseDng と二重読みになるが、IFD 読みは軽い。
  const reader = new TiffReader(rawIfdBuffer);
  const raw = findRawIfd(reader);
  const forward = nums(raw, TAG.forwardMatrix1);
  const colorM = nums(raw, TAG.colorMatrix1);
  let camToXyz: Mat3 | null = null;
  let route = '';
  if (forward && forward.length >= 9) {
    camToXyz = forward.slice(0, 9) as Mat3;
    route = 'ForwardMatrix1（第1光源）で XYZ (D50) へ';
  } else if (colorM && colorM.length >= 9) {
    camToXyz = invert3(colorM.slice(0, 9) as Mat3);
    route = 'ColorMatrix1（第1光源）の逆行列で XYZ (D50) へ';
  }
  if (!camToXyz) {
    return { matrix: null, description: '色行列タグなし（カメラ RGB をそのまま使用）' };
  }
  // 合成: sRGB = XYZ→sRGB ∘ Bradford ∘ camToXyz
  const tmp = applyMatToMat(BRADFORD_D50_TO_D65, camToXyz);
  const composed = applyMatToMat(XYZ_D65_TO_LINEAR_SRGB, tmp);
  return { matrix: composed, description: `${route}、Bradford 適応で D65 化し linear sRGB へ` };
}

function applyMatToMat(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9).fill(0) as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// デモザイクとデコード
// ---------------------------------------------------------------------------

/**
 * デモザイク用の事前計算。
 * 正規化（Black Level 引き・White Level 割り、0 側はクランプ、上は保持）
 * と CFA 色マップを一度だけ作り、画素ごとの関数呼び出しを避ける。
 */
interface PreparedMosaic {
  norm: Float32Array;
  colorOf: Uint8Array;
}

function prepare(s: DngStructure): PreparedMosaic {
  const total = s.width * s.height;
  const norm = new Float32Array(total);
  const colorOf = new Uint8Array(total);
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      const i = y * s.width + x;
      const c = s.cfaColorAt(x, y);
      colorOf[i] = c;
      const black = s.blackAt(x, y);
      const denom = s.whiteForColor(c) - black;
      const n = denom > 0 ? (s.mosaic[i] - black) / denom : 0;
      norm[i] = n < 0 ? 0 : n;
    }
  }
  return { norm, colorOf };
}

const AXIAL: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG: ReadonlyArray<readonly [number, number]> = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * 双一次デモザイクで (x, y) のカメラ RGB を返す。
 * 自分の色はそのまま、欠けた色はその色を持つ最近傍（軸方向→対角）の平均。
 */
function demosaicAt(
  p: PreparedMosaic,
  width: number,
  height: number,
  x: number,
  y: number,
  out: [number, number, number],
): void {
  const idx = y * width + x;
  const own = p.colorOf[idx];
  out[own] = p.norm[idx];
  for (let c = 0; c < 3; c++) {
    if (c === own) continue;
    let sum = 0;
    let n = 0;
    for (const [dx, dy] of AXIAL) {
      const nx = Math.min(width - 1, Math.max(0, x + dx));
      const ny = Math.min(height - 1, Math.max(0, y + dy));
      const ni = ny * width + nx;
      if (p.colorOf[ni] === c) {
        sum += p.norm[ni];
        n++;
      }
    }
    if (n === 0) {
      for (const [dx, dy] of DIAG) {
        const nx = Math.min(width - 1, Math.max(0, x + dx));
        const ny = Math.min(height - 1, Math.max(0, y + dy));
        const ni = ny * width + nx;
        if (p.colorOf[ni] === c) {
          sum += p.norm[ni];
          n++;
        }
      }
    }
    out[c] = n > 0 ? sum / n : out[own];
  }
}

/** カメラ RGB → 出力 RGB（WB → 色行列）。行列が無い場合は WB のみ */
function toOutputRgb(
  route: ColorRoute,
  neutral: [number, number, number] | undefined,
  rgb: [number, number, number],
  out: [number, number, number],
): void {
  const r = neutral ? rgb[0] / (neutral[0] || 1) : rgb[0];
  const g = neutral ? rgb[1] / (neutral[1] || 1) : rgb[1];
  const b = neutral ? rgb[2] / (neutral[2] || 1) : rgb[2];
  if (route.matrix) {
    const [x, y, z] = applyMat3(route.matrix, r, g, b);
    out[0] = x;
    out[1] = y;
    out[2] = z;
  } else {
    out[0] = r;
    out[1] = g;
    out[2] = b;
  }
}

/** フル解像度デコード（検証・小さい画像用） */
export function decodeDng(buffer: ArrayBuffer): LinearImage {
  const s = parseDng(buffer);
  const route = colorRoute(buffer);
  const p = prepare(s);
  const data = new Float32Array(s.width * s.height * 3);
  const rgb: [number, number, number] = [0, 0, 0];
  const outRgb: [number, number, number] = [0, 0, 0];
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      demosaicAt(p, s.width, s.height, x, y, rgb);
      toOutputRgb(route, s.asShotNeutral, rgb, outRgb);
      const o = (y * s.width + x) * 3;
      data[o] = outRgb[0];
      data[o + 1] = outRgb[1];
      data[o + 2] = outRgb[2];
    }
  }
  return finishImage(s, route, data, s.width, s.height);
}

/** モザイクのチャンネル別統計（正規化後の値で集計） */
export interface MosaicStats {
  /** CFA 色ごとの [min, max, mean]（正規化後 0..1 スケール） */
  perColor: Array<{ color: string; min: number; max: number; mean: number; count: number }>;
  /** White Level 以上に達した画素の割合（飽和率） */
  saturatedFraction: number;
}

export function mosaicStats(s: DngStructure): MosaicStats {
  const names = ['R', 'G', 'B'];
  const acc = [0, 1, 2].map(() => ({
    min: Infinity,
    max: -Infinity,
    sum: 0,
    count: 0,
  }));
  const p = prepare(s);
  let saturated = 0;
  const total = s.width * s.height;
  for (let i = 0; i < total; i++) {
    const c = p.colorOf[i];
    const v = p.norm[i];
    // 正規化値が 1 以上 = 生値が White Level 以上（飽和）
    if (v >= 1) saturated++;
    const a = acc[c];
    if (v < a.min) a.min = v;
    if (v > a.max) a.max = v;
    a.sum += v;
    a.count++;
  }
  return {
    perColor: acc.map((a, i) => ({
      color: names[i],
      min: a.count ? a.min : 0,
      max: a.count ? a.max : 0,
      mean: a.count ? a.sum / a.count : 0,
      count: a.count,
    })),
    saturatedFraction: total ? saturated / total : 0,
  };
}

export interface DownscaledDecode {
  image: LinearImage;
  stats: MosaicStats;
}

/**
 * 縮小デコード: デモザイクしながら矩形平均（ボックス平均）で縮小する。
 * フル解像度の RGB を保持しないため、大きな DNG でもメモリが膨らまない。
 * 縮小は線形値の平均であり、物理的に説明可能な方法として採用する。
 */
export function decodeDngDownscaled(buffer: ArrayBuffer, maxEdge: number): DownscaledDecode {
  const s = parseDng(buffer);
  const route = colorRoute(buffer);
  const scale = Math.min(1, maxEdge / Math.max(s.width, s.height));
  const outW = Math.max(1, Math.round(s.width * scale));
  const outH = Math.max(1, Math.round(s.height * scale));
  const data = new Float32Array(outW * outH * 3);
  const p = prepare(s);
  const rgb: [number, number, number] = [0, 0, 0];
  const outRgb: [number, number, number] = [0, 0, 0];
  for (let oy = 0; oy < outH; oy++) {
    const y0 = Math.floor((oy * s.height) / outH);
    const y1 = Math.max(y0 + 1, Math.floor(((oy + 1) * s.height) / outH));
    for (let ox = 0; ox < outW; ox++) {
      const x0 = Math.floor((ox * s.width) / outW);
      const x1 = Math.max(x0 + 1, Math.floor(((ox + 1) * s.width) / outW));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          demosaicAt(p, s.width, s.height, x, y, rgb);
          toOutputRgb(route, s.asShotNeutral, rgb, outRgb);
          r += outRgb[0];
          g += outRgb[1];
          b += outRgb[2];
          n++;
        }
      }
      const o = (oy * outW + ox) * 3;
      data[o] = r / n;
      data[o + 1] = g / n;
      data[o + 2] = b / n;
    }
  }
  return { image: finishImage(s, route, data, outW, outH), stats: mosaicStats(s) };
}

function finishImage(
  s: DngStructure,
  route: ColorRoute,
  data: Float32Array,
  width: number,
  height: number,
): LinearImage {
  const metadata: RawMetadata = {
    ...s.metadata,
    colorConversion: route.description,
  };
  return {
    width,
    height,
    data,
    metadata,
    // 絶対露光量の校正はしていないため相対露光量として扱う（仕様書 5.2）
    absoluteExposureCalibrated: false,
  };
}
