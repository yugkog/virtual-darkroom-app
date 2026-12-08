/**
 * 潜像形成（仕様書 5.5）
 *
 * 光子吸収数をポアソン分布で近似し、閾値 n 以上の吸収で現像可能な
 * 潜像核が形成される確率モデル。n は普遍的な物理定数として扱わない。
 * 通常計算では統計的な粒子集団を扱い、全画面の個別粒子計算は行わない。
 *
 * 実装メモ（Phase 1 プロトタイプ）:
 * - 各ピクセルについて平均吸収光子数 λ = H · PHOTONS_PER_UNIT_EXPOSURE とし、
 *   現像可能粒子の割合を P(N ≥ n)（ポアソン分布の生存関数）で解析的に求める。
 * - 決定的シードの擬似乱数（mulberry32）で ±3% の粒子集団のばらつきを
 *   乗算し、同じシードでは必ず同じ潜像が再現されるようにする。
 * - PHOTONS_PER_UNIT_EXPOSURE は未校正の候補値であり、実測値ではない。
 */
import type { ModelInfo, RandomSeed, ScalarField } from '../types';

export const LATENT_IMAGE_MODEL_INFO: ModelInfo = {
  name: 'latent-image-formation',
  version: '0.1.0',
  accuracy: 'Approximation',
  status: 'implemented-unverified',
  references: ['James (1977), The Theory of the Photographic Process, 4th ed.'],
};

/** 銀塩粒子の統計集団パラメータ */
export interface GrainPopulation {
  /** 平均粒子径 [μm] */
  meanGrainDiameterUm: number;
  /** 粒子径の分布の広がり（対数正規の σ） */
  grainDiameterSigma: number;
  /** 単位面積あたりの粒子数 [grains/mm²] */
  grainDensityPerMm2: number;
  /** 潜像核形成の閾値 n（モデルパラメータであり物理定数ではない） */
  thresholdPhotons: number;
}

/**
 * 既定の粒子集団パラメータ（すべて未校正の候補値）。
 * 特定のフィルム製品の実測値ではない。
 */
export const DEFAULT_GRAIN_POPULATION: GrainPopulation = {
  meanGrainDiameterUm: 1.0,
  grainDiameterSigma: 0.3,
  grainDensityPerMm2: 1.0e6,
  thresholdPhotons: 4,
};

/**
 * 有効露光量 H=1 に対する平均吸収光子数 λ の換算係数。
 * 未校正の候補値であり、実測値ではない。
 */
export const PHOTONS_PER_UNIT_EXPOSURE = 12;

/** 潜像の状態: 各位置における現像可能粒子の割合 [0,1] */
export interface LatentImage {
  /** 現像可能粒子の割合フィールド */
  developableFraction: ScalarField;
  population: GrainPopulation;
  seed: RandomSeed;
}

/** 決定的シード付き擬似乱数（mulberry32） */
export function mulberry32(seed: RandomSeed): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ポアソン分布で P(N ≥ n) を返す（n が小さい前提の直接和） */
export function poissonAtLeast(lambda: number, n: number): number {
  if (n <= 0) return 1;
  if (lambda <= 0) return 0;
  // P(N < n) = Σ_{k=0}^{n-1} e^{-λ} λ^k / k!
  let term = Math.exp(-lambda);
  let sum = term;
  for (let k = 1; k < n; k++) {
    term *= lambda / k;
    sum += term;
  }
  const p = 1 - sum;
  return p < 0 ? 0 : p > 1 ? 1 : p;
}

/** 有効露光量 H から潜像を形成する */
export function formLatentImage(
  exposure: ScalarField,
  population: GrainPopulation,
  seed: RandomSeed,
): LatentImage {
  const { width, height, pixelSizeMm, data } = exposure;
  const out = new Float32Array(data.length);
  const rng = mulberry32(seed);
  const n = population.thresholdPhotons;
  for (let i = 0; i < data.length; i++) {
    const lambda = Math.max(0, data[i]) * PHOTONS_PER_UNIT_EXPOSURE;
    const p = poissonAtLeast(lambda, n);
    // 粒子集団のばらつき（決定的シードで再現可能）: ±3% の乗算ノイズ
    const jitter = 1 + (rng() * 2 - 1) * 0.03;
    const v = p * jitter;
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return {
    developableFraction: { width, height, pixelSizeMm, data: out },
    population,
    seed,
  };
}
