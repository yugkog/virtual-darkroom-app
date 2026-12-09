/**
 * フル解像度検証（Node）: 実サンプル DNG（4000×3000）で
 * デコード・潜像形成がフル解像度で成立することと、現像の
 * フル解像度コストを実測する。
 *
 * 実行: node_modules/.bin/vite-node research/fullres/verify-fullres.ts
 * サンプルは本人の写真のためリポジトリに含めない（samples/ は gitignore）。
 * サンプルがない環境ではスキップして終了する。
 *
 * 現像コストは小さい帯（4000×32、60 秒現像）で実測し、全量へ外挿する。
 * 帯 4000×256 × 480 秒の直接実行は、画素ピッチ 0.009mm での拡散の
 * 陽的差分の安定条件（内部サブステップ ≈ 0.008 秒）により
 * 非現実的な時間になることを確認済み（2026-12-09 の試行で
 * 50 分以上経過しても帯 1 本が終わらなかった）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { decodeDng } from '../../src/engine/raw/dng';
import { formLatentImage, DEFAULT_GRAIN_POPULATION } from '../../src/engine/latent-image';
import type { ScalarField } from '../../src/engine/types';
import type { DevelopmentProcedure } from '../../src/project/procedure';
import { runProcedureReplay } from '../../src/project/replay';
import { TRIX400_D76_LARGETANK_CALIBRATION } from '../../src/engine/chemistry/calibration';

const SAMPLE = new URL('../../samples/20261205_155158.DNG', import.meta.url).pathname;

function log(msg: string): void {
  process.stdout.write(msg + '\n');
}

function time<T>(label: string, fn: () => T): { out: T; sec: number } {
  const t0 = performance.now();
  const out = fn();
  const sec = (performance.now() - t0) / 1000;
  log(`${label}: ${sec.toFixed(2)} s`);
  return { out, sec };
}

if (!existsSync(SAMPLE)) {
  log('サンプル DNG がないためスキップします: ' + SAMPLE);
  process.exit(0);
}

const buf = readFileSync(SAMPLE);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

const { out: full, sec: decodeSec } = time('フル解像度デコード (decodeDng)', () =>
  decodeDng(ab),
);
log(`  寸法: ${full.width} x ${full.height} / model: ${full.metadata.model}`);

const { out: luminance } = time('輝度フィールド化', () => {
  const lum = new Float32Array(full.width * full.height);
  const d = full.data;
  for (let i = 0; i < lum.length; i++) {
    const o = i * 3;
    const y = 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
    lum[i] = y < 0 ? 0 : y;
  }
  return {
    width: full.width,
    height: full.height,
    pixelSizeMm: 36 / full.width,
    data: lum,
  } as ScalarField;
});
log(`  輝度メモリ: ${(luminance.data.byteLength / 1e6).toFixed(1)} MB (Float32)`);

const { sec: latentSec } = time('フル解像度潜像形成（クラス内訳つき）', () => {
  const latent = formLatentImage(luminance, DEFAULT_GRAIN_POPULATION, 12345, {
    withClasses: true,
  });
  let classBytes = 0;
  for (const f of latent.classes!.fractions) classBytes += f.data.byteLength;
  log(
    `  潜像クラス内訳メモリ: ${(classBytes / 1e6).toFixed(1)} MB (${latent.classes!.fractions.length} クラス)`,
  );
  return latent;
});

// 現像コスト: 帯 4000×32 で 60 秒現像を実測し外挿する
const bandRows = 32;
const band: ScalarField = {
  width: luminance.width,
  height: bandRows,
  pixelSizeMm: luminance.pixelSizeMm,
  data: new Float32Array(luminance.data.subarray(0, luminance.width * bandRows)),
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
  durationSec: 60,
  stepSec: 0.5,
  parameters: { ...TRIX400_D76_LARGETANK_CALIBRATION.parameters },
  initialBulkConcentration: 1,
  agitatedExchangeRatePerSec: 0.05,
  agitation: { intervalSec: 60, durationSec: 5, manual: [] },
  baths: { stopSec: 0, fixSec: 0, washSec: 0 },
  density: { ...TRIX400_D76_LARGETANK_CALIBRATION.silverDensity },
};
const { sec: bandSec } = time(`帯 ${band.width}x${bandRows} の現像 60s`, () => {
  runProcedureReplay(band, procedure);
  return null;
});
const fullEstimateSec = bandSec * (480 / 60) * (full.height / bandRows);
log(
  `  外挿: 480 秒現像 × 全 ${full.height} 行 ≈ ${(fullEstimateSec / 3600).toFixed(1)} 時間（この実行環境・単一スレッド）`,
);
log(`  デコード ${decodeSec.toFixed(1)} s / 潜像形成 ${latentSec.toFixed(1)} s は実用範囲。`);
log(
  '結論: デコードと潜像形成はフル解像度で成立する。現像は画素ピッチ 0.009mm での',
);
log(
  '拡散の陽的差分の安定条件が律速し、フル解像度のままでは書き出し計算でも',
);
log(
  '非現実的な時間がかかる。実用化には拡散のマルチスケール化または GPU 化',
);
log('（Phase 5）が必要であり、現時点のアプリのフル解像度書き出しは');
log('長時間計算として進捗・中止つきで提供するに留める。');
