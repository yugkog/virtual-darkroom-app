/**
 * 濃度フィールドの画像書き出し。
 * ネガは透過率 τ = 10^(−D)、プリントは反射率 R = 10^(−D) を
 * 8bit グレースケール PNG にする。トーンカーブ等の加工は加えない。
 */
import type { ScalarField } from '../engine/types';

export async function densityToPngBlob(density: ScalarField): Promise<Blob> {
  const { width, height, data } = density;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  // 大きな画像でも一度に ImageData を作らず、帯状に描く。
  // バンドごとにイベントループへ制御を返し、UI を固めない。
  const bandRows = 256;
  for (let y0 = 0; y0 < height; y0 += bandRows) {
    if (y0 > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const rows = Math.min(bandRows, height - y0);
    const img = ctx.createImageData(width, rows);
    for (let i = 0; i < width * rows; i++) {
      const d = data[y0 * width + i];
      const t = Math.pow(10, -d);
      const g = Math.max(0, Math.min(255, Math.round(255 * t)));
      const o = i * 4;
      img.data[o] = g;
      img.data[o + 1] = g;
      img.data[o + 2] = g;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, y0);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('PNG 変換に失敗しました'))),
      'image/png',
    );
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
