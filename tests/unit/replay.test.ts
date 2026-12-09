import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEVELOPMENT_PARAMETERS,
  beginProcessing,
  createDevelopmentState,
  finalizeNegative,
  stepDevelopment,
  stepDevelopmentAsync,
  stepFixing,
  stepStopBath,
  stepWashing,
  DEFAULT_BATH_PARAMETERS,
} from '../../src/engine/chemistry';
import { formLatentImage, DEFAULT_GRAIN_POPULATION } from '../../src/engine/latent-image';
import type { ScalarField } from '../../src/engine/types';
import type { DevelopmentProcedure } from '../../src/project/procedure';
import {
  advanceDevelopment,
  benchmarkDevelopmentOpsPerSecond,
  estimateReplaySeconds,
  estimateReplayWork,
  runProcedureReplay,
  runProcedureReplayAsync,
} from '../../src/project/replay';

function gradientField(width: number, height: number): ScalarField {
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data[y * width + x] = (x / (width - 1)) * 0.8 + (y / height) * 0.1;
    }
  }
  return { width, height, pixelSizeMm: 36 / width, data };
}

const PROCEDURE: DevelopmentProcedure = {
  id: 1,
  createdAtIso: '2026-12-09T00:00:00.000Z',
  sourceName: 'test',
  sourceKind: 'image',
  fullWidth: null,
  fullHeight: null,
  previewWidth: 24,
  previewHeight: 16,
  previewPixelSizeMm: 36 / 24,
  exposureEv: 0.5,
  seed: 42,
  withClasses: true,
  population: { ...DEFAULT_GRAIN_POPULATION },
  temperatureK: 293.15,
  durationSec: 120,
  stepSec: 0.5,
  parameters: { ...DEFAULT_DEVELOPMENT_PARAMETERS },
  initialBulkConcentration: 1,
  agitatedExchangeRatePerSec: 0.05,
  agitation: { intervalSec: 60, durationSec: 5, manual: [{ startSec: 30, durationSec: 5 }] },
  baths: { stopSec: 30, fixSec: 300, washSec: 300 },
  density: { basePlusFog: 0.1, coveringPower: 3 },
};

describe('手順記録のリプレイ', () => {
  it('手順記録からの再計算が、同じ条件の直接計算と一致する', () => {
    const luminance = gradientField(24, 16);
    const replay = runProcedureReplay(luminance, PROCEDURE);

    // 直接計算: 露光 → 潜像 → 固定ステップ現像 → 浴工程 → 確定
    const gain = Math.pow(2, PROCEDURE.exposureEv);
    const exposure: ScalarField = {
      ...luminance,
      data: Float32Array.from(luminance.data, (v) => v * gain),
    };
    const latent = formLatentImage(exposure, PROCEDURE.population, PROCEDURE.seed, {
      withClasses: true,
    });
    let dev = createDevelopmentState(latent, PROCEDURE.temperatureK, 1);
    dev = advanceDevelopment(
      dev,
      PROCEDURE.parameters,
      PROCEDURE.agitation,
      PROCEDURE.agitatedExchangeRatePerSec,
      PROCEDURE.durationSec,
      PROCEDURE.stepSec,
    );
    let proc = beginProcessing(dev);
    proc = stepStopBath(proc, PROCEDURE.parameters, DEFAULT_BATH_PARAMETERS, 30);
    proc = stepFixing(proc, DEFAULT_BATH_PARAMETERS, 300);
    proc = stepWashing(proc, DEFAULT_BATH_PARAMETERS, 300);
    const direct = finalizeNegative(proc, PROCEDURE.density, DEFAULT_BATH_PARAMETERS);

    let maxDiff = 0;
    for (let i = 0; i < direct.density.data.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(direct.density.data[i] - replay.density.data[i]));
    }
    expect(maxDiff).toBeLessThan(1e-6);
    expect(replay.fixedFraction).toBeCloseTo(direct.fixedFraction, 6);
  });

  it('同じ手順記録からは毎回同じ結果が得られる（決定性）', () => {
    const luminance = gradientField(24, 16);
    const a = runProcedureReplay(luminance, PROCEDURE);
    const b = runProcedureReplay(luminance, PROCEDURE);
    let maxDiff = 0;
    for (let i = 0; i < a.density.data.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(a.density.data[i] - b.density.data[i]));
    }
    expect(maxDiff).toBe(0);
  });

  it('バンド分割リプレイが一括計算とほぼ一致する（拡散ハローの近似範囲内）', () => {
    const luminance = gradientField(24, 16);
    const whole = runProcedureReplay(luminance, PROCEDURE);
    const banded = runProcedureReplay(luminance, PROCEDURE, {
      bandRows: 6,
      haloRows: 4,
    });
    // 潜像 jitter の実現がバンドごとに変わるため統計的な一致を見る
    const mean = (f: ScalarField) => {
      let s = 0;
      for (let i = 0; i < f.data.length; i++) s += f.data[i];
      return s / f.data.length;
    };
    expect(Math.abs(mean(whole.density) - mean(banded.density))).toBeLessThan(0.02);
  });

  it('倍速に相当する進め方の違いで結果が変わらない（固定ステップ）', () => {
    // advanceDevelopment は duration と stepSec だけで決まる。
    // 1 回で 120 秒進める場合と、12 回に分けて進める場合で一致すること。
    const luminance = gradientField(12, 8);
    const gain = Math.pow(2, PROCEDURE.exposureEv);
    const exposure: ScalarField = {
      ...luminance,
      data: Float32Array.from(luminance.data, (v) => v * gain),
    };
    const mk = () =>
      createDevelopmentState(
        formLatentImage(exposure, PROCEDURE.population, PROCEDURE.seed, {
          withClasses: true,
        }),
        PROCEDURE.temperatureK,
        1,
      );
    let oneShot = mk();
    oneShot = advanceDevelopment(
      oneShot,
      PROCEDURE.parameters,
      PROCEDURE.agitation,
      PROCEDURE.agitatedExchangeRatePerSec,
      120,
      0.5,
    );
    let chunked = mk();
    for (let i = 0; i < 12; i++) {
      chunked = advanceDevelopment(
        chunked,
        PROCEDURE.parameters,
        PROCEDURE.agitation,
        PROCEDURE.agitatedExchangeRatePerSec,
        10,
        0.5,
      );
    }
    let maxDiff = 0;
    for (let i = 0; i < oneShot.metallicSilver.data.length; i++) {
      maxDiff = Math.max(
        maxDiff,
        Math.abs(oneShot.metallicSilver.data[i] - chunked.metallicSilver.data[i]),
      );
    }
    expect(maxDiff).toBeLessThan(1e-6);
  });
});

describe('非同期リプレイ（書き出しのフリーズ対策）', () => {
  it('stepDevelopmentAsync は同期版と同一の結果を返す', async () => {
    const latent = formLatentImage(
      gradientField(16, 12),
      DEFAULT_GRAIN_POPULATION,
      7,
      { withClasses: true },
    );
    const mk = () => createDevelopmentState(latent, 293.15);
    const params = {
      ...DEFAULT_DEVELOPMENT_PARAMETERS,
      classKinetics: { thresholdPhotons: 4, rateExponent: 0.5, fogRateMultiplier: 0.2 },
    };
    const sync = stepDevelopment(mk(), params, 30);
    const asyncResult = await stepDevelopmentAsync(mk(), params, 30, { sliceMs: 0 });
    expect(asyncResult.metallicSilver.data).toEqual(sync.metallicSilver.data);
    expect(asyncResult.unreactedHalide.data).toEqual(sync.unreactedHalide.data);
    expect(asyncResult.timeSec).toBe(sync.timeSec);
  });

  it('非同期リプレイは同期リプレイと一致する（バンドなし・バンドあり）', async () => {
    const luminance = gradientField(24, 16);
    const syncPlain = runProcedureReplay(luminance, PROCEDURE);
    const asyncPlain = await runProcedureReplayAsync(luminance, PROCEDURE, {
      bandRows: 0,
    });
    expect(asyncPlain.density.data).toEqual(syncPlain.density.data);

    const syncBanded = runProcedureReplay(luminance, PROCEDURE, {
      bandRows: 8,
      haloRows: 64,
    });
    const asyncBanded = await runProcedureReplayAsync(luminance, PROCEDURE, {
      bandRows: 8,
      haloRows: 64,
    });
    expect(asyncBanded.density.data).toEqual(syncBanded.density.data);
  });

  it('進捗は単調に増えて 1 に達し、中止シグナルで AbortError になる', async () => {
    const luminance = gradientField(24, 16);
    const fractions: number[] = [];
    await runProcedureReplayAsync(luminance, PROCEDURE, {
      bandRows: 8,
      haloRows: 32,
      onProgress: (f) => fractions.push(f),
    });
    expect(fractions.length).toBeGreaterThan(0);
    for (let i = 1; i < fractions.length; i++) {
      expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1] - 1e-9);
    }
    expect(fractions[fractions.length - 1]).toBeCloseTo(1, 6);

    const controller = new AbortController();
    controller.abort();
    await expect(
      runProcedureReplayAsync(luminance, PROCEDURE, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('作業量の見積もり: ピクセルピッチが細かいほどサブステップが増える', () => {
    const coarse = gradientField(24, 16);
    const fine: ScalarField = { ...coarse, pixelSizeMm: 36 / 4000 };
    const wCoarse = estimateReplayWork(coarse, PROCEDURE);
    const wFine = estimateReplayWork(fine, PROCEDURE);
    expect(wFine.substeps).toBeGreaterThan(wCoarse.substeps * 50);
    expect(wFine.operations).toBe(wFine.substeps * wFine.pixels);
    expect(estimateReplaySeconds(wFine, 1e6)).toBeCloseTo(wFine.operations / 1e6, 6);
    expect(estimateReplaySeconds(wFine, 0)).toBe(Infinity);
  });

  it('ベンチマークが正の処理速度を返す', async () => {
    const rate = await benchmarkDevelopmentOpsPerSecond(PROCEDURE, 36 / 24);
    expect(rate).toBeGreaterThan(0);
    expect(Number.isFinite(rate)).toBe(true);
  });
});
