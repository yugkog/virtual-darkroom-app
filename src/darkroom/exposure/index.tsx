import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { ScalarField } from '../../engine/types';
import {
  DEFAULT_GRAIN_POPULATION,
  LATENT_IMAGE_MODEL_INFO,
  formLatentImage,
} from '../../engine/latent-image';
import { useSession } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';

/** 画像の長辺の上限 [px]（縮小グリッド） */
const MAX_EDGE_PX = 256;
/** 露光面の幅の仮定 [mm]（36mm 判相当。候補値であり実測ではない） */
const FRAME_WIDTH_MM = 36;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** 画像ファイル → 線形輝度フィールド（sRGB を線形化し Rec.709 輝度を取る） */
async function loadLuminanceField(file: File): Promise<ScalarField> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const imageData = ctx.getImageData(0, 0, width, height);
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

  const onFile = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setError(null);
      setLoading(true);
      try {
        const field = await loadLuminanceField(file);
        session.setSource(file.name, field);
      } catch {
        setError('画像の読み込みに失敗しました。JPEG / PNG ファイルを選んでください。');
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
    setLatent(formLatentImage(exposure, DEFAULT_GRAIN_POPULATION, seed));
  }, [sourceField, setLatent, ev, seed]);

  return (
    <section>
      <div className="room-header">
        <h2>Exposure Bench</h2>
        <p className="room-role">画像から仮想フィルムへの露光</p>
      </div>

      <p className="room-description">
        画像ファイルを読み込み、線形輝度フィールドとして仮想フィルムに露光します。
        対応形式は JPEG / PNG です。
        <strong>DNG（RAW）は未対応です</strong>（LibRaw によるデコードを検証中のため）。
      </p>

      <div className="bench-controls">
        <div className="control-row">
          <label htmlFor="exposure-file">画像ファイル（JPEG / PNG）</label>
          <input
            id="exposure-file"
            type="file"
            accept="image/jpeg,image/png"
            onChange={onFile}
          />
          {loading && <span className="control-note">読み込み中…</span>}
          {sourceName && <span className="control-note">{sourceName}</span>}
        </div>
        {error && <p className="control-error">{error}</p>}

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
      </div>

      {sourceField && (
        <div className="field-block">
          <h3>読み込んだ画像（線形輝度・表示は √ 補正）</h3>
          <FieldCanvas field={sourceField} map={sourceMapper} />
          <p className="control-note">
            {sourceField.width} × {sourceField.height} px グリッド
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
