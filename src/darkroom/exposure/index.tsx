import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { ScalarField } from '../../engine/types';
import {
  DEFAULT_GRAIN_POPULATION,
  LATENT_IMAGE_MODEL_INFO,
  formLatentImage,
} from '../../engine/latent-image';
import { RAW_MODEL_INFO, decodeDng, decodeDngDownscaled } from '../../engine/raw';
import type { LinearImage, MosaicStats, RawMetadata } from '../../engine/raw';
import { useSession } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';

/** DNG 読み込み時に表示する情報 */
interface RawLoadInfo {
  metadata: RawMetadata;
  stats: MosaicStats;
  /** デコード後のグリッド寸法（縮小後） */
  gridWidth: number;
  gridHeight: number;
}

/** 画像の長辺の上限 [px]（縮小グリッド） */
const MAX_EDGE_PX = 256;
/** 露光面の幅の仮定 [mm]（36mm 判相当。候補値であり実測ではない） */
const FRAME_WIDTH_MM = 36;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** 描画済み ImageData から線形輝度フィールドを作る */
function luminanceFromImageData(imageData: ImageData): ScalarField {
  const { width, height } = imageData;
  const px = imageData.data;
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) {
    const o = i * 4;
    const r = srgbToLinear(px[o] / 255);
    const g = srgbToLinear(px[o + 1] / 255);
    const b = srgbToLinear(px[o + 2] / 255);
    data[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return { width, height, pixelSizeMm: FRAME_WIDTH_MM / width, data };
}

/**
 * 画像ファイル → 線形輝度フィールド（プレビュー用グリッド + フル解像度）。
 * フル解像度はプロシージャル書き出しの入力として保持する。
 */
async function loadLuminanceField(
  file: File,
): Promise<{ field: ScalarField; full: ScalarField }> {
  const bitmap = await createImageBitmap(file);
  const draw = (w: number, h: number): ScalarField => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(bitmap, 0, 0, w, h);
    return luminanceFromImageData(ctx.getImageData(0, 0, w, h));
  };
  const full = draw(bitmap.width, bitmap.height);
  const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const field = scale >= 1 ? full : draw(width, height);
  bitmap.close();
  return { field, full };
}

/** LinearImage（シーンリニア RGB）から輝度フィールドを作る */
function luminanceFromLinear(image: LinearImage): ScalarField {
  const { width, height, data } = image;
  const lum = new Float32Array(width * height);
  for (let i = 0; i < lum.length; i++) {
    const o = i * 3;
    const y = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
    lum[i] = y < 0 ? 0 : y;
  }
  return { width, height, pixelSizeMm: FRAME_WIDTH_MM / width, data: lum };
}

/**
 * DNG ファイル → 線形輝度フィールド。
 * 自前デコーダでシーンリニア RGB（linear sRGB）を得て、Rec.709 係数で
 * 輝度化する。sRGB への線形化は行わない（入力自体が線形のため）。
 * 色変換行列の都合で小さな負値が出ることがあるため 0 でクランプする。
 */
function loadDngField(
  buffer: ArrayBuffer,
): {
  field: ScalarField;
  info: RawLoadInfo;
  linear: LinearImage;
  fullLuminance: ScalarField;
} {
  const { image, stats } = decodeDngDownscaled(buffer, MAX_EDGE_PX);
  // フル解像度デコード（プロシージャル書き出しの入力として保持する）。
  // 縮小デコードとは別に、元の解像度のままデモザイクする。
  const full = decodeDng(buffer);
  return {
    field: luminanceFromLinear(image),
    info: {
      metadata: image.metadata,
      stats,
      gridWidth: image.width,
      gridHeight: image.height,
    },
    // デコード済みシーンリニア RGB は RAW 由来の物質としてセッションに
    // 保持する（仕様書 2.2）。輝度フィールドだけにして捨てない。
    linear: image,
    fullLuminance: luminanceFromLinear(full),
  };
}

function formatShutter(sec: number): string {
  if (sec < 1) return `1/${Math.round(1 / sec)} s`;
  return `${sec} s`;
}

/** 読み込み画像のプレビュー（見やすさのため √ 表示。本データは線形値） */
const sourceMapper: FieldMapper = (v) => {
  const g = Math.round(255 * Math.sqrt(clamp01(v)));
  return [g, g, g];
};

/** 潜像の可視化（淡い青灰色の濃淡。実際の潜像は肉眼では見えない） */
const latentMapper: FieldMapper = (v) => {
  const f = clamp01(v);
  return [
    Math.round(24 + 80 * f),
    Math.round(30 + 92 * f),
    Math.round(40 + 110 * f),
  ];
};

export function ExposureBench() {
  const session = useSession();
  const [ev, setEv] = useState(0);
  const [seed, setSeed] = useState(12345);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [rawInfo, setRawInfo] = useState<RawLoadInfo | null>(null);

  const onFile = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setError(null);
      setLoading(true);
      try {
        if (/\.dng$/i.test(file.name)) {
          const buffer = await file.arrayBuffer();
          const { field, info, linear, fullLuminance } = loadDngField(buffer);
          setRawInfo(info);
          session.setSource(file.name, field, {
            linearImage: linear,
            fullLuminance,
            kind: 'dng',
          });
        } else {
          const { field, full } = await loadLuminanceField(file);
          setRawInfo(null);
          session.setSource(file.name, field, {
            fullLuminance: full,
            kind: 'image',
          });
        }
      } catch (err) {
        setRawInfo(null);
        setError(
          err instanceof Error
            ? `読み込みに失敗しました: ${err.message}`
            : '画像の読み込みに失敗しました。JPEG / PNG / DNG ファイルを選んでください。',
        );
      } finally {
        setLoading(false);
      }
    },
    // session は毎レンダー新しい参照になりうるため、必要な関数だけに依存する
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const { sourceField, latent, sourceName, setLatent } = session;

  const expose = useCallback(() => {
    if (!sourceField) return;
    const gain = Math.pow(2, ev);
    const exposure: ScalarField = {
      width: sourceField.width,
      height: sourceField.height,
      pixelSizeMm: sourceField.pixelSizeMm,
      data: Float32Array.from(sourceField.data, (v) => v * gain),
    };
    setLatent(formLatentImage(exposure, DEFAULT_GRAIN_POPULATION, seed, { withClasses: true }));
    // 露光条件は手順記録の材料としてセッションに残す
    session.setExposureRecord({ ev, seed, withClasses: true });
  }, [sourceField, setLatent, ev, seed]);

  return (
    <section>
      <div className="room-header">
        <h2>Exposure Bench</h2>
        <p className="room-role">画像から仮想フィルムへの露光</p>
      </div>

      <p className="room-description">
        画像ファイルを読み込み、線形輝度フィールドとして仮想フィルムに露光します。
        対応形式は JPEG / PNG / DNG（RAW）です。DNG は端末内で自前デコーダにより
        シーンリニアへ変換します（サーバーへは送信しません）。対応する DNG は
        無圧縮ベイヤー形式のみで、圧縮 DNG は読み込めません。
      </p>

      <div className="bench-controls">
        <div className="control-row">
          <label htmlFor="exposure-file">画像ファイル（JPEG / PNG / DNG）</label>
          <input
            id="exposure-file"
            type="file"
            accept="image/jpeg,image/png,.dng"
            onChange={onFile}
          />
          {loading && <span className="control-note">読み込み中…</span>}
          {sourceName && <span className="control-note">{sourceName}</span>}
        </div>
        {error && <p className="control-error">{error}</p>}

        {rawInfo && (
          <div className="control-row">
            <span className="control-note">
              DNG: {[rawInfo.metadata.make, rawInfo.metadata.model]
                .filter(Boolean)
                .join(' ')}
              {rawInfo.metadata.iso != null && ` / ISO ${rawInfo.metadata.iso}`}
              {rawInfo.metadata.exposureTimeSec != null &&
                ` / ${formatShutter(rawInfo.metadata.exposureTimeSec)}`}
              {rawInfo.metadata.fNumber != null &&
                ` / F${rawInfo.metadata.fNumber}`}
              {rawInfo.metadata.focalLengthMm != null &&
                ` / ${rawInfo.metadata.focalLengthMm} mm`}
              {` / CFA ${rawInfo.metadata.cfaPattern ?? '—'}`}
              {` / Black ${rawInfo.metadata.blackLevel ?? '—'} / White ${rawInfo.metadata.whiteLevel ?? '—'}`}
              {` / 飽和 ${(rawInfo.stats.saturatedFraction * 100).toFixed(2)} %`}
            </span>
            <span className="accuracy-badge">
              精度分類: {RAW_MODEL_INFO.accuracy}（DNG デコード v{RAW_MODEL_INFO.version}）
            </span>
          </div>
        )}
        {rawInfo && (
          <p className="control-note">
            デコード前提: ガンマ補正・トーンマッピング・自動輝度調整は行わず、
            リニア値をそのまま使います。絶対露光量は未校正のため
            <strong>相対露光量</strong>として扱います。デモザイクは双一次補間、
            縮小は線形値の矩形平均です。
            色変換: {rawInfo.metadata.colorConversion ?? '—'}。
            {rawInfo.metadata.opcodeListsPresent &&
              'OpcodeList（レンズ補正等の GainMap）は未適用です。'}
          </p>
        )}

        <div className="control-row">
          <label htmlFor="exposure-ev">露光量 {ev.toFixed(1)} EV（stops）</label>
          <input
            id="exposure-ev"
            type="range"
            min={-3}
            max={3}
            step={0.1}
            value={ev}
            onChange={(e) => setEv(Number(e.target.value))}
          />
        </div>

        <div className="control-row">
          <label htmlFor="exposure-seed">乱数シード（再現性用）</label>
          <input
            id="exposure-seed"
            type="number"
            value={seed}
            onChange={(e) => setSeed(Number(e.target.value) || 0)}
          />
        </div>

        <div className="control-row">
          <button
            type="button"
            className="bench-button"
            onClick={expose}
            disabled={!sourceField}
          >
            露光する
          </button>
          <span className="accuracy-badge">
            精度分類: {LATENT_IMAGE_MODEL_INFO.accuracy}（潜像形成モデル・未校正の候補値）
          </span>
        </div>
        {session.negativeDensity && (
          <p className="control-note">
            確定済みのネガがあります。再露光すると、そのネガは破棄されず
            Archive に自動で保管されてから、新しい潜像が形成されます
            （仕様書 2.2: RAW・潜像・ネガは独立したオブジェクトとして保持）。
          </p>
        )}
      </div>

      {sourceField && (
        <div className="field-block">
          <h3>読み込んだ画像（線形輝度・表示は √ 補正）</h3>
          <FieldCanvas field={sourceField} map={sourceMapper} />
          <p className="control-note">
            プレビュー計算グリッド: {sourceField.width} × {sourceField.height} px
            {session.sourceFullLuminance && (
              <>
                {' / '}フル解像度データを保持: {session.sourceFullLuminance.width} ×{' '}
                {session.sourceFullLuminance.height} px
              </>
            )}
          </p>
          <p className="control-note">
            対話プレビューは縮小グリッドで計算します。現像条件は手順記録として
            保存され、書き出し時にフル解像度データへ同じ手順を再適用して
            一括計算します（プロシージャル方式）。プレビューと本計算の差は
            解像度だけです。
          </p>
        </div>
      )}

      {latent && (
        <div className="field-block">
          <h3>潜像（可視化）</h3>
          <FieldCanvas field={latent.developableFraction} map={latentMapper} />
          <p className="control-note">
            これは現像可能粒子の割合（0–1）を淡い濃淡で可視化したものです。
            <strong>実際の潜像は肉眼で見える像ではありません</strong>（仕様書 3.2）。
            このフィルムは Wet Bench へそのまま引き継がれます。
          </p>
        </div>
      )}

      <p className="room-status">
        latent-image model v{LATENT_IMAGE_MODEL_INFO.version} /{' '}
        {LATENT_IMAGE_MODEL_INFO.status}
      </p>
    </section>
  );
}
