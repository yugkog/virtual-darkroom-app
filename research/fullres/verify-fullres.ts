/**
 * フル解像度検証（Node）: 実サンプル DNG（4000×3000）で
 * デコード・潜像形成がフル解像度で成立することと、現像の
 * フル解像度コストを実測する。
 *
 * 実行: node_modules/.bin/vite-node research/fullres/verify-fullres.ts
 * サンプルは本人の写真のためリポジトリに含めない（samples/ は gitignore）。
 * サンプルがない環境ではスキップして終了する。
 */
import { existsSync, readFileSync } from 'node:fs';
import { decodeDng } from '../../src/engine/raw/dng';
import { formLatentImage, DEFAULT_GRAIN_POPULATION } from '../../src/engine/latent-image';
import type { ScalarField } from '../../src/engine/types';
import type { DevelopmentProcedure } from '../../src/project/procedure';
import { runProcedureReplay } from '../../src/project/replay';
import { TRIX400_D76_LARGETANK_CALIBRATION } from '../../src/engine/chemistry/calibration';

const SAMPLE = new URL('../../samples/20261205_155158.DNG', import.meta.url).pathname;

function time<T>(label: string, fn: () => T): T {
  const t0 = performance.now();
  const out = fn();
  const sec = (performance.now() - t0) / 1000;
  console.log(`${label}: ${sec.toFixed(2)} s`);
  return out;
}

if (!existsSync(SAMPLE)) {
  console.log('サンプル DNG がないためスキップします:', SAMPLE);
  process.exit(0);
}

const buf = readFileSync(SAMPLE);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

const full = time('フル解像度デコード (decodeDng)', () => decodeDng(ab));
console.log(`  寸法: ${full.width} x ${full.height} / model: ${full.metadata.model}`);

const luminance: ScalarField = time('輝度フィールド化', () => {
  const lum = new Float32Array(full.width * full.height);
  const d = full.data;
  for (let i = 0; i < lum.length; i++) {
    const o = i * 3;
    const y = 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
    lum[i] = y < 0 ? 0 : y;
  }
  return { width: full.width, height: full.height, pixelSizeMm: 36 / full.width, data: lum };
});
console.log(
  `  輝度メモリ: ${(luminance.data.byteLength / 1e6).toFixed(1)} MB (Float32)`,
);

const latent = time('フル解像度潜像形成（クラス内訳つき）', () =>
  formLatentImage(luminance, DEFAULT_GRAIN_POPULATION, 12345, { withClasses: true }),
);
let classBytes = 0;
for (const f of latent.classes!.fractions) classBytes += f.data.byteLength;
console.log(
  `  潜像クラス内訳メモリ: ${(classBytes / 1e6).toFixed(1)} MB (${latent.classes!.fractions.length} クラス)`,
);

// 現像コスト: フル解像度の帯（4000×256）で 480 秒現像を実測し、全高へ外挿する
const bandRows = 256;
const band: ScalarField = {
  width: luminance.width,
  height: bandRows,
  pixelSizeMm: luminance.pixelSizeMm,
  data: luminance.data.subarray(0, luminance.width * bandRows) as Float32Array,
};
const procedure: DevelopmentProcedure = {
  id: 0,
  createdAtIso: new Date().toISOString(),
  sourceName: 'sample',
  sourceKind: 'dng',
  fullWidth: full.width,
  fullHeight: full.height,
  previewWidth: band.width,
  previewHeight: band.height,
  previewPixelSizeMm: band.pixelSizeMm,
  exposureEv: 0,
  seed: 12345,
  withClasses: true,
  population: { ...DEFAULT_GRAIN_POPULATION },
  temperatureK: 293.15,
  durationSec: 480,
  stepSec: 0.5,
  parameters: { ...TRIX400_D76_LARGETANK_CALIBRATION.parameters },
  initialBulkConcentration: 1,
  agitatedExchangeRatePerSec: 0.05,
  agitation: { intervalSec: 60, durationSec: 5, manual: [] },
  baths: { stopSec: 30, fixSec: 300, washSec: 300 },
  density: { ...TRIX400_D76_LARGETANK_CALIBRATION.silverDensity },
};
const bandSec = time(`帯 ${band.width}x${bandRows} の現像 480s + 浴工程`, () => {
  runProcedureReplay(band, procedure);
  return (performance.now() / 1000) as unknown as number;
});
void bandSec;
// time() の戻り値ではなく経過を再計測するため、上の time 出力を参照すること。
console.log(
  `  全高 ${full.height} 行への単純外挿: 帯の実測 × ${(full.height / bandRows).toFixed(1)} 倍`,
);
console.log(
  '注: 画素ピッチ 0.009mm では拡散の陽的差分の安定条件で内部サブステップが細かくなり、',
);
console.log('現像のフル解像度計算は対話用途には非現実的。書き出し時のバッチ計算専用とする。');
