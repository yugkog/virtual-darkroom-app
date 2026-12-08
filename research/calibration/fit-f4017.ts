/**
 * F-4017 特性曲線に対する現像モデルパラメータの最終フィット。
 *
 * 実行: node_modules/.bin/vite-node research/calibration/fit-f4017.ts
 *
 * 手順:
 * - 実測データ research/digitized-data/f4017-trix400-d76-largetank-20c.csv
 *   （D-76, 20℃, Large Tank, 6/8/10/12 分 × 61 点 = 244 点）。
 * - フィットは logE 0.1 刻みの部分集合（124 点）、検証は全 244 点。
 * - モデル: R = k(T)·C·A·(1+κM)/(1+βB)、潜像は感度分布（対数正規 σ）と
 *   カブリ割合 f を含む現像可能割合、濃度は D = basePlusFog + cp·M。
 * - フィット対象: S（露光スケール）, k0, κ, β, γ, α, μ, q,
 *   basePlusFog, coveringPower, σ, f。
 *   固定: Ea（20℃ 一点では同定不可）、η=1、閾値 n=4、拡散（均一場で無効）。
 * - 初期値は単一セル kinetics 走査（kinetics-scan.ts）で時間発展の形が
 *   実測含意値に合う領域（k0≈0.001, κ≈5）から取る。座標降下法は
 *   k0 と κ の強い相互作用を単独では探索できないため。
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
  };
  const curves = simulateCharacteristicCurves(
    params, dens, Math.pow(10, v.logS), 4, logEs, timesSec, 293.15,
    { sensitivitySigma: v.sigma, fogFraction: v.fog },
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
  logS: 0.1, logK0: 0.1, kappa: 1.0, beta: 0.4, gamma: 0.04, alpha: 0.02,
  logMu: 0.15, logQ: 0.15, basePlusFog: 0.015, coveringPower: 0.3,
  sigma: 0.08, fog: 0.008,
};
const keys = Object.keys(steps) as (keyof V)[];

function inBounds(v: V): boolean {
  // 物理的に妥当な範囲で制約する（同定可能性の確保）。
  // basePlusFog: TRI-X のベース+カブリは 0.1 前後。0.26 のような値は
  // 趾部の銀濃度を定数項で肩代わりした退化であり、採用しない。
  // fogFraction: 未露光で現像される粒子の割合が 2 割という値も同様に
  // 感度分布の裾の肩代わりであり、数 % 以下に制約する。
  return (
    v.kappa >= 0 && v.kappa <= 30 &&
    v.beta >= 0 && v.beta <= 20 &&
    v.gamma >= 0 && v.gamma <= 2 &&
    v.alpha >= 0 && v.alpha <= 0.5 &&
    v.basePlusFog >= 0.02 && v.basePlusFog <= 0.2 &&
    v.coveringPower >= 0.3 && v.coveringPower <= 8 &&
    v.sigma >= 0 && v.sigma <= 1.3 &&
    v.fog >= 0 && v.fog <= 0.06
  );
}

let current: V = {
  logS: Math.log10(150),
  logK0: Math.log10(0.001),
  kappa: 5,
  beta: 3,
  gamma: 0.3,
  alpha: 0.02,
  logMu: Math.log10(0.01),
  logQ: Math.log10(0.002),
  basePlusFog: 0.1,
  coveringPower: 3.0,
  sigma: 1.0,
  fog: 0.03,
};
let best = evaluate(current, fitLogE).rmse;
console.log(`initial subset RMSE = ${best.toFixed(4)}`);
let evals = 1;
const maxEvaluations = 3000;
outer: for (let round = 0; round < 60; round++) {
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
console.log('\n=== FINAL ===');
console.log(
  JSON.stringify(
    {
      vector: current,
      derived: {
        S: Math.pow(10, current.logS),
        k0: Math.pow(10, current.logK0),
        mu: Math.pow(10, current.logMu),
        q: Math.pow(10, current.logQ),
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
