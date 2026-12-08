/**
 * 潜像形成（仕様書 5.5）
 *
 * 光子吸収数をポアソン分布で近似し、閾値 n 以上の吸収で現像可能な
 * 潜像核が形成される確率モデル。n は普遍的な物理定数として扱わない。
 * 通常計算では統計的な粒子集団を扱い、全画面の個別粒子計算は行わない。
 */
import type { ModelInfo, RandomSeed, ScalarField } from '../types';

export const LATENT_IMAGE_MODEL_INFO: ModelInfo = {
  name: 'latent-image-formation',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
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

/** 潜像の状態: 各位置における現像可能粒子の割合 [0,1] */
export interface LatentImage {
  /** 現像可能粒子の割合フィールド */
  developableFraction: ScalarField;
  population: GrainPopulation;
  seed: RandomSeed;
}

/** 有効露光量 H から潜像を形成する（未実装） */
export function formLatentImage(
  _exposure: ScalarField,
  _population: GrainPopulation,
  _seed: RandomSeed,
): LatentImage {
  throw new Error('formLatentImage: not implemented');
}
