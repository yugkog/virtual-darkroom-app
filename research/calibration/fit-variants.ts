/**
 * モデル形状のバリアント比較: 閾値 n、感度分布 σ、カブリ割合 f の
 * 組み合わせごとに座標降下フィットし、全 244 点 RMSE を比較する。
 *
 * 実行: node_modules/.bin/vite-node research/calibration/fit-variants.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { DevelopmentParameters } from '../../src/engine/chemistry';
import { DEFAULT_DEVELOPMENT_PARAMETERS } from '../../src/engine/chemistry';
import { simulateCharacteristicCurves } from '../../src/engine/chemistry/calibration';
import type { CharacteristicCurveOptions } from '../../src/engine/chemistry/calibration';
import type { SilverDensityCalibration } from '../../src/engine/densitometry';

const here = dirname(fileURLToPath(import.meta.url));
const csvPath = join(here, '..', 'digitized-data', 'f4017-trix400-d76-largetank-20c.csv');

const measuredAt = new Map<string, number>();
const allLogE: number[] = [];
{
  const lines = readFileSync(csvPath, 'utf8').trim().split('\n').slice(1);
  const set = new Set<number>();
  for (const line of lines) {
    const [t, logE, d] = line.split(',').map(Number);
    measuredAt.set(`${t}|${logE.toFixed(2)}`, d);
    set.add(logE);
  }
  allLogE.push(...[...set].sort((a, b) => a - b));
}
const timesMin = [6, 8, 10, 12];
const timesSec = timesMin.map((m) => m * 60);
const fitLogE = allLogE.filter((_, i) => i % 2 === 0);

interface V {
  logS: number;
  logK0: number;
  beta: number;
  gamma: number;
  alpha: number;
  basePlusFog: number;
  coveringPower: number;
  sigma: number;
  fog: number;
  kappa: number;
}

interface Variant {
  name: string;
  n: number;
  freeSigma: boolean;
  freeFog: boolean;
  freeKappa: boolean;
  init: Partial<V>;
}

function evaluate(v: V, n: number, logEs: readonly number[]): number {
  const params: DevelopmentParameters = {
    ...DEFAULT_DEVELOPMENT_PARAMETERS,
    k0: Math.pow(10, v.logK0),
    inhibitorStrength: v.beta,
    inhibitorGeneration: v.gamma,
    developerConsumption: v.alpha,
    autocatalysis: v.kappa,
  };
  const dens: SilverDensityCalibration = {
    basePlusFog: v.basePlusFog,
    coveringPower: v.coveringPower,
  };
  const options: CharacteristicCurveOptions = {
    sensitivitySigma: v.sigma,
    fogFraction: v.fog,
  };
  const curves = simulateCharacteristicCurves(
    params, dens, Math.pow(10, v.logS), n, logEs, timesSec, 293.15, options,
  );
  let sum = 0;
  let count = 0;
  let maxAbs = 0;
  for (const tMin of timesMin) {
    const sim = curves.get(tMin * 60)!;
    for (let i = 0; i < logEs.length; i++) {
      const m = measuredAt.get(`${tMin}|${logEs[i].toFixed(2)}`);
      if (m === undefined) continue;
      const e = sim[i] - m;
      sum += e * e;
      count++;
      if (Math.abs(e) > maxAbs) maxAbs = Math.abs(e);
    }
  }
  return logEs === allLogE ? Math.sqrt(sum / count) : Math.sqrt(sum / count);
}

function fitVariant(variant: Variant, maxEvaluations: number): { v: V; fullRmse: number } {
  const base: V = {
    logS: Math.log10(300),
    logK0: Math.log10(0.015),
    beta: 2.0,
    gamma: 0.1,
    alpha: 0.05,
    basePlusFog: 0.12,
    coveringPower: 2.5,
    sigma: 0,
    fog: 0,
    kappa: 0,
    ...variant.init,
  };
  const steps: Record<keyof V, number> = {
    logS: 0.15, logK0: 0.15, beta: 0.5, gamma: 0.05, alpha: 0.03,
    basePlusFog: 0.02, coveringPower: 0.4, sigma: 0.1, fog: 0.01, kappa: 1.0,
  };
  const keys = (Object.keys(steps) as (keyof V)[]).filter((k) => {
    if (k === 'sigma') return variant.freeSigma;
    if (k === 'fog') return variant.freeFog;
    if (k === 'kappa') return variant.freeKappa;
    return true;
  });
  let current = { ...base };
  let best = evaluate(current, variant.n, fitLogE);
  let evals = 1;
  outer: for (let round = 0; round < 40; round++) {
    let improved = false;
    for (const key of keys) {
      for (const dir of [1, -1] as const) {
        if (evals >= maxEvaluations) break outer;
        const trial = { ...current, [key]: current[key] + dir * steps[key] };
        if (trial.beta < 0 || trial.gamma < 0 || trial.alpha < 0) continue;
        if (trial.basePlusFog < 0.02 || trial.basePlusFog > 0.35) continue;
        if (trial.coveringPower < 0.3 || trial.coveringPower > 8) continue;
        if (trial.sigma < 0 || trial.sigma > 1.5) continue;
        if (trial.fog < 0 || trial.fog > 0.3) continue;
        if (trial.kappa < 0 || trial.kappa > 30) continue;
        const value = evaluate(trial, variant.n, fitLogE);
        evals++;
        if (value < best - 1e-6) {
          best = value;
          current = trial;
          improved = true;
        }
      }
    }
    if (!improved) {
      let allTiny = true;
      for (const key of keys) {
        steps[key] *= 0.5;
        if (steps[key] > 1e-4) allTiny = false;
      }
      if (allTiny) break;
    }
  }
  const fullRmse = evaluate(current, variant.n, allLogE);
  return { v: current, fullRmse };
}

const variants: Variant[] = [
  { name: 'H +sigma+fog+kappa n=4', n: 4, freeSigma: true, freeFog: true, freeKappa: true, init: { sigma: 0.8, fog: 0.03, kappa: 3, basePlusFog: 0.12 } },
  { name: 'I +sigma+fog+kappa n=3', n: 3, freeSigma: true, freeFog: true, freeKappa: true, init: { sigma: 0.8, fog: 0.03, kappa: 3, basePlusFog: 0.12 } },
  { name: 'J +sigma+fog+kappa n=2', n: 2, freeSigma: true, freeFog: true, freeKappa: true, init: { sigma: 0.8, fog: 0.03, kappa: 3, basePlusFog: 0.12 } },
  { name: 'K +kappa only n=4', n: 4, freeSigma: false, freeFog: false, freeKappa: true, init: { kappa: 3 } },
];

for (const variant of variants) {
  const started = Date.now();
  const { v, fullRmse } = fitVariant(variant, 450);
  console.log(
    `${variant.name}: full RMSE=${fullRmse.toFixed(4)} ` +
      `S=${Math.pow(10, v.logS).toFixed(1)} k0=${Math.pow(10, v.logK0).toFixed(5)} ` +
      `beta=${v.beta.toFixed(2)} gamma=${v.gamma.toFixed(3)} alpha=${v.alpha.toFixed(3)} ` +
      `bf=${v.basePlusFog.toFixed(3)} cp=${v.coveringPower.toFixed(2)} ` +
      `sigma=${v.sigma.toFixed(3)} fog=${v.fog.toFixed(4)} kappa=${v.kappa.toFixed(2)} (${Date.now() - started}ms)`,
  );
}
