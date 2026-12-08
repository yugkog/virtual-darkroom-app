import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TRIX400_D76_LARGETANK_CALIBRATION,
  simulateCharacteristicCurves,
} from '../../src/engine/chemistry/calibration';

/**
 * F-4017 実測特性曲線との照合（Phase 1 校正の検証）。
 *
 * 校正レコード（TRIX400_D76_LARGETANK_CALIBRATION）のパラメータで
 * 特性曲線をシミュレーションし、デジタイズ済み実測データ
 * （D-76, 20℃, Large Tank, 6/8/10/12 分 × 61 点 = 244 点）と比べる。
 *
 * 現行モデルでは残差がデジタイズ誤差（±0.03）をなお上回るため、
 * 精度分類は Calibrated とせず Experimental のままである
 * （research/calibration/f4017-calibration-report.md）。
 * このテストは「記録された一致水準が再現すること」の回帰ガードであり、
 * 閾値は現行の実測一致（RMSE 0.095 / 最大誤差 0.256）に余裕を持たせた値。
 * モデルを改訂したら閾値とレコードの両方を見直すこと。
 */
const CSV = join(
  process.cwd(),
  'research',
  'digitized-data',
  'f4017-trix400-d76-largetank-20c.csv',
);

interface Measured {
  timeMin: number;
  logE: number;
  density: number;
}

function loadMeasured(): Measured[] {
  const lines = readFileSync(CSV, 'utf8').trim().split('\n').slice(1);
  return lines.map((line) => {
    const [timeMin, logE, density] = line.split(',').map(Number);
    return { timeMin, logE, density };
  });
}

describe('F-4017 特性曲線との照合（TRI-X 400 + D-76 / 20℃ / Large Tank）', () => {
  const cal = TRIX400_D76_LARGETANK_CALIBRATION;
  const measured = loadMeasured();
  const logEs = [...new Set(measured.map((m) => m.logE))].sort((a, b) => a - b);
  const timesMin = [6, 8, 10, 12];
  const curves = simulateCharacteristicCurves(
    cal.parameters,
    cal.silverDensity,
    cal.photonsPerLuxSec,
    cal.thresholdPhotons,
    logEs,
    timesMin.map((m) => m * 60),
    293.15,
    {
      sensitivitySigma: cal.sensitivitySigma,
      fogFraction: cal.fogFraction,
      classKinetics: cal.parameters.classKinetics
        ? {
            rateExponent: cal.parameters.classKinetics.rateExponent,
            fogRateMultiplier: cal.parameters.classKinetics.fogRateMultiplier,
          }
        : undefined,
    },
  );

  function errors(): { rmse: number; maxAbs: number; perCurve: Map<number, number> } {
    let sum = 0;
    let maxAbs = 0;
    const perCurve = new Map<number, number>();
    for (const tMin of timesMin) {
      const sim = curves.get(tMin * 60);
      if (!sim) throw new Error(`curve missing for ${tMin} min`);
      let s2 = 0;
      let n = 0;
      for (const m of measured) {
        if (m.timeMin !== tMin) continue;
        const idx = logEs.indexOf(m.logE);
        const e = sim[idx] - m.density;
        s2 += e * e;
        n++;
        if (Math.abs(e) > maxAbs) maxAbs = Math.abs(e);
      }
      perCurve.set(tMin, Math.sqrt(s2 / n));
      sum += s2;
    }
    return { rmse: Math.sqrt(sum / measured.length), maxAbs, perCurve };
  }

  it('実測データは 244 点ある', () => {
    expect(measured.length).toBe(244);
    expect(logEs.length).toBe(61);
  });

  it('シミュレーション特性曲線が記録された一致水準を再現する', () => {
    const { rmse, maxAbs } = errors();
    // レコードに記録した指標と大きくずれていないこと
    expect(Math.abs(rmse - cal.fit.rmse)).toBeLessThan(0.02);
    expect(rmse).toBeLessThanOrEqual(0.11);
    expect(maxAbs).toBeLessThanOrEqual(0.3);
  });

  it('各現像時間の曲線が大きく外れていない', () => {
    const { perCurve } = errors();
    for (const tMin of timesMin) {
      expect(perCurve.get(tMin)).toBeLessThanOrEqual(0.16);
    }
  });

  it('精度分類は Calibrated と偽らない（Experimental のまま）', () => {
    expect(cal.accuracy).toBe('Experimental');
  });

  it('濃度は露光量に対して単調非減少である', () => {
    for (const tMin of timesMin) {
      const sim = curves.get(tMin * 60)!;
      for (let i = 1; i < sim.length; i++) {
        expect(sim[i]).toBeGreaterThanOrEqual(sim[i - 1] - 1e-6);
      }
    }
  });
});
