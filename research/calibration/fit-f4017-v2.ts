/**
 * F-4017 特性曲線に対する現像モデルの再フィット（Phase 1 改訂）。
 *
 * 実行: node_modules/.bin/vite-node research/calibration/fit-f4017-v2.ts
 *
 * v1（fit-f4017.ts）からの変更:
 * - 光子数クラス別 kinetics（修正案1）: 速度倍率 mult(k) = ((k+1)/(n+1))^p、
 *   カブリクラスは絶対倍率 fogRate。フィット対象に p と fogRate を追加。
 * - 被覆力の現像進行度依存（修正案3）: cpGain をフィット対象に追加。
 * - 初期値は v1 の採用パラメータ。σ の上限は 1.5 に緩めた（v1 は 1.3 で
 *   張り付いていたため。対数正規の感度分布として非常な値ではない）。
 * - フィットは logE 0.1 刻みの部分集合（124 点）、検証は全 244 点。
 * - 制約（退化防止）は v1 を踏襲: bf ≤ 0.20、fog ≤ 0.06。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { DevelopmentParameters } from '../../src/engine/chemistry';
import { DEFAULT_DEVELOPMENT_PARAMETERS } from '../../src/engine/chemistry';
import { simulateCharacteristicCurves } from '../../src/engine/chemistry/calibration';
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
  kappa: number;
  beta: number;
  gamma: number;
  alpha: number;
  logMu: number;
  logQ: number;
  basePlusFog: number;
  coveringPower: number;
  sigma: number;
  fog: number;
  rateExponent: number;
  logFogRate: number;
  cpGain: number;
}

function evaluate(v: V, logEs: readonly number[]): { rmse: number; maxAbs: number } {
  const params: DevelopmentParameters = {
    ...DEFAULT_DEVELOPMENT_PARAMETERS,
    k0: Math.pow(10, v.logK0),
    autocatalysis: v.kappa,
    inhibitorStrength: v.beta,
    inhibitorGeneration: v.gamma,
    developerConsumption: v.alpha,
    inhibitorDecay: Math.pow(10, v.logMu),
    exchangeRatePerSec: Math.pow(10, v.logQ),
  };
  const dens: SilverDensityCalibration = {
    basePlusFog: v.basePlusFog,
    coveringPower: v.coveringPower,
    coveringPowerProgressGain: v.cpGain,
  };
  const curves = simulateCharacteristicCurves(
    params, dens, Math.pow(10, v.logS), 4, logEs, timesSec, 293.15,
    {
      sensitivitySigma: v.sigma,
      fogFraction: v.fog,
      classKinetics: {
        rateExponent: v.rateExponent,
        fogRateMultiplier: Math.pow(10, v.logFogRate),
      },
    },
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
  return { rmse: Math.sqrt(sum / count), maxAbs };
}

const steps: Record<keyof V, number> = {
  logS: 0.08, logK0: 0.08, kappa: 0.8, beta: 0.3, gamma: 0.03, alpha: 0.015,
  logMu: 0.12, logQ: 0.12, basePlusFog: 0.012, coveringPower: 0.25,
  sigma: 0.06, fog: 0.006, rateExponent: 0.12, logFogRate: 0.15, cpGain: 0.15,
};
const keys = Object.keys(steps) as (keyof V)[];

function inBounds(v: V): boolean {
  return (
    v.kappa >= 0 && v.kappa <= 30 &&
    v.beta >= 0 && v.beta <= 20 &&
    v.gamma >= 0 && v.gamma <= 2 &&
    v.alpha >= 0 && v.alpha <= 0.5 &&
    v.basePlusFog >= 0.02 && v.basePlusFog <= 0.2 &&
    v.coveringPower >= 0.3 && v.coveringPower <= 8 &&
    v.sigma >= 0 && v.sigma <= 1.5 &&
    v.fog >= 0 && v.fog <= 0.06 &&
    v.rateExponent >= 0 && v.rateExponent <= 2.5 &&
    v.logFogRate >= -2 && v.logFogRate <= 0.5 &&
    v.cpGain >= -0.5 && v.cpGain <= 2
  );
}

// v1 採用パラメータを初期値とする
let current: V = {
  logS: Math.log10(399),
  logK0: Math.log10(7.94e-4),
  kappa: 5.0,
  beta: 2.25,
  gamma: 0.305,
  alpha: 0.04,
  logMu: Math.log10(1.86e-3),
  logQ: Math.log10(6.3e-5),
  basePlusFog: 0.199,
  coveringPower: 3.0,
  sigma: 1.29,
  fog: 0.06,
  rateExponent: 0.7,
  logFogRate: Math.log10(0.3),
  cpGain: 0,
};
let best = evaluate(current, fitLogE).rmse;
console.log(`initial subset RMSE = ${best.toFixed(4)}`);
let evals = 1;
const maxEvaluations = 900;
outer: for (let round = 0; round < 80; round++) {
  let improved = false;
  for (const key of keys) {
    for (const dir of [1, -1] as const) {
      if (evals >= maxEvaluations) break outer;
      const trial = { ...current, [key]: current[key] + dir * steps[key] };
      if (!inBounds(trial)) continue;
      const value = evaluate(trial, fitLogE).rmse;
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
      if (steps[key] > 2e-4) allTiny = false;
    }
    if (allTiny) break;
  }
  if (round % 5 === 0) {
    console.log(`round ${round}: subset RMSE=${best.toFixed(4)} evals=${evals}`);
  }
}

const full = evaluate(current, allLogE);
console.log('\n=== FINAL v2 ===');
console.log(
  JSON.stringify(
    {
      vector: current,
      derived: {
        S: Math.pow(10, current.logS),
        k0: Math.pow(10, current.logK0),
        mu: Math.pow(10, current.logMu),
        q: Math.pow(10, current.logQ),
        fogRate: Math.pow(10, current.logFogRate),
      },
      evaluations: evals,
      subsetRmse: best,
      fullRmse: full.rmse,
      fullMaxAbs: full.maxAbs,
    },
    null,
    2,
  ),
);
