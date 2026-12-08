/**
 * ネガの光学濃度（仕様書 5.9）
 *
 * D = −log₁₀(τ), τ = 10^(−D)
 *
 * 初期のモノクロモデルでは、ベース濃度・カブリ・現像銀量から光学濃度を
 * 求める校正関数を使用する。現像銀量と光学濃度の関係は単純な比例ではない。
 * H&D Curve は校正・検証専用であり、物理現像の後に重ねて適用してはならない。
 * 特性曲線を直接用いる経験的参照モデルは独立モジュールとして実装する。
 */
import type { ModelInfo, ScalarField } from '../types';

export const DENSITOMETRY_MODEL_INFO: ModelInfo = {
  name: 'optical-density',
  version: '0.0.0',
  accuracy: 'Approximation',
  status: 'skeleton',
  references: ['Kodak F-4017 (TRI-X 320/400), February 2016'],
};

/** 透過率 τ から光学濃度 D を求める */
export function densityFromTransmittance(tau: number): number {
  return -Math.log10(tau);
}

/** 光学濃度 D から透過率 τ を求める */
export function transmittanceFromDensity(d: number): number {
  return Math.pow(10, -d);
}

/** 銀量→濃度の校正関数パラメータ */
export interface SilverDensityCalibration {
  /** ベース濃度 + カブリ (Dmin) */
  basePlusFog: number;
  /** 銀量に対する濃度の応答係数（校正で決定する） */
  coveringPower: number;
}

/** 現像銀量フィールドから光学濃度フィールドを求める（未実装） */
export function densityFromSilver(
  _silver: ScalarField,
  _calibration: SilverDensityCalibration,
): ScalarField {
  throw new Error('densityFromSilver: not implemented');
}
