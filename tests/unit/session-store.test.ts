import { describe, expect, it } from 'vitest';
import {
  deserializeSession,
  loadStoredSession,
  serializeSession,
  type SessionSnapshot,
} from '../../src/storage/session-store';
import { createDevelopmentState, beginProcessing } from '../../src/engine/chemistry';
import { formLatentImage, DEFAULT_GRAIN_POPULATION } from '../../src/engine/latent-image';
import type { ScalarField } from '../../src/engine/types';

function field(w: number, h: number, v: number): ScalarField {
  return { width: w, height: h, pixelSizeMm: 36 / w, data: new Float32Array(w * h).fill(v) };
}

function sampleSnapshot(): SessionSnapshot {
  const latent = formLatentImage(field(8, 6, 0.5), DEFAULT_GRAIN_POPULATION, 42, {
    withClasses: true,
  });
  const dev = createDevelopmentState(latent, 293.15);
  const proc = beginProcessing(dev);
  return {
    sourceName: 'sample.jpg',
    sourceKind: 'image',
    sourceField: field(8, 6, 0.25),
    fullSize: { width: 4000, height: 3000 },
    latent,
    exposureRecord: { ev: 0.5, seed: 42, withClasses: true },
    devState: dev,
    filmProcess: proc,
    negativeDensity: field(8, 6, 0.8),
    negativeInfo: {
      devTimeSec: 360,
      temperatureK: 293.15,
      stopSec: 30,
      fixSec: 300,
      washSec: 300,
      residualHalideMean: 0.001,
      fixedFraction: 0.997,
      residualChemistry: 0.08,
      warnings: [],
      fromArchive: false,
    },
    branchNegatives: [
      {
        id: 3,
        density: field(8, 6, 0.7),
        devTimeSec: 300,
        temperatureK: 293.15,
        meanDensity: 0.7,
        procedureId: 1,
      },
    ],
    procedures: [
      {
        id: 1,
        createdAtIso: '2026-12-09T00:00:00.000Z',
        sourceName: 'sample.jpg',
        sourceKind: 'image',
        fullWidth: 4000,
        fullHeight: 3000,
        previewWidth: 8,
        previewHeight: 6,
        previewPixelSizeMm: 36 / 8,
        exposureEv: 0.5,
        seed: 42,
        withClasses: true,
        population: { ...DEFAULT_GRAIN_POPULATION },
        temperatureK: 293.15,
        durationSec: 360,
        stepSec: 0.5,
        parameters: {
          k0: 0.015,
          activationEnergyJPerMol: 50000,
          referenceTemperatureK: 293.15,
          inhibitorStrength: 2,
          autocatalysis: 0,
          silverYield: 1,
          developerConsumption: 0.05,
          inhibitorGeneration: 0.1,
          inhibitorDecay: 0.01,
          developerDiffusionMm2PerSec: 0.002,
          inhibitorDiffusionMm2PerSec: 0.001,
          exchangeRatePerSec: 0.002,
        },
        initialBulkConcentration: 1,
        agitatedExchangeRatePerSec: 0.05,
        agitation: { intervalSec: 60, durationSec: 5, manual: [] },
        baths: { stopSec: 30, fixSec: 300, washSec: 300 },
        density: { basePlusFog: 0.1, coveringPower: 3 },
      },
    ],
    loadedIntoTank: true,
    prints: [],
    exposedPaper: null,
    paperDevState: null,
    paperProcess: null,
    nextBranchId: 4,
    nextPrintId: 2,
  };
}

describe('セッション永続化の serialize / deserialize', () => {
  it('往復で物質オブジェクト・手順記録・Archive が保持される', () => {
    const snap = sampleSnapshot();
    const restored = deserializeSession(serializeSession(snap));
    expect(restored).not.toBeNull();
    expect(restored!.sourceName).toBe('sample.jpg');
    expect(restored!.fullSize).toEqual({ width: 4000, height: 3000 });
    expect(restored!.sourceField!.data[0]).toBeCloseTo(0.25);
    expect(restored!.sourceField!.data).toBeInstanceOf(Float32Array);
    expect(restored!.latent!.seed).toBe(42);
    expect(restored!.latent!.classes!.fractions.length).toBe(
      snap.latent!.classes!.fractions.length,
    );
    expect(restored!.devState!.temperatureK).toBe(293.15);
    expect(restored!.devState!.halideClasses!.fields.length).toBe(
      snap.devState!.halideClasses!.fields.length,
    );
    expect(restored!.filmProcess!.phase).toBe('development');
    expect(restored!.negativeDensity!.data[0]).toBeCloseTo(0.8);
    expect(restored!.negativeInfo!.fixedFraction).toBeCloseTo(0.997);
    expect(restored!.branchNegatives).toHaveLength(1);
    expect(restored!.branchNegatives[0].density.data[0]).toBeCloseTo(0.7);
    expect(restored!.procedures).toHaveLength(1);
    expect(restored!.procedures[0].baths.fixSec).toBe(300);
    expect(restored!.nextBranchId).toBe(4);
    expect(restored!.loadedIntoTank).toBe(true);
  });

  it('serialize は元のオブジェクトを変更しない（コピーを返す）', () => {
    const snap = sampleSnapshot();
    const stored = serializeSession(snap);
    stored.negativeDensity!.data[0] = 999;
    expect(snap.negativeDensity!.data[0]).toBeCloseTo(0.8);
  });

  it('不正なデータ・別バージョンは null を返す', () => {
    expect(deserializeSession(null)).toBeNull();
    expect(deserializeSession('x')).toBeNull();
    expect(deserializeSession({ version: 99 })).toBeNull();
    const stored = serializeSession(sampleSnapshot());
    const broken = {
      ...stored,
      negativeDensity: { width: 8, height: 6, pixelSizeMm: 1, data: [1, 2, 3] },
    };
    expect(deserializeSession(broken)).toBeNull();
  });

  it('IndexedDB がない環境では load は null を返す（例外を投げない）', async () => {
    await expect(loadStoredSession()).resolves.toBeNull();
  });
});
