/**
 * ネガの光学濃度（仕様書 5.9）
 *
 * D = −log₁₀(τ), τ = 10^(−D)
 *
 * 初期のモノクロモデルでは、ベース濃度・カブリ・現像銀量から光学濃度を
 * 求める校正関数を使用する。現像銀量と光学濃度の関係は単純な比例ではない。
 * H&D Curve は校正・検証専用であり、物理現像の後に重ねて適用してはならない。
 * 特性曲線を直接用いる経験的参照モデルは独立モジュールとして実装する。
 *
 * 実装メモ（Phase 1 プロトタイプ）:
 *   D = basePlusFog + coveringPower · M
 * という線形の校正関数形を使う。係数は未校正の候補値であり、
 * 特定のフィルムの実測値ではない。
 */
import type { ModelInfo, ScalarField } from '../types';

export const DENSITOMETRY_MODEL_INFO: ModelInfo = {
  name: 'optical-density',
  version: '0.1.0',
  accuracy: 'Approximation',
  status: 'implemented-unverified',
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
  /**
   * 被覆力の現像進行度依存（任意、Phase 1 改訂の候補3）。
   * 現像銀の形態（フィラメント化）で被覆力が変わることを、
   * 有効被覆力 = coveringPower · (1 + gain · (M / A0)) として表す。
   * A0 は初期の現像可能銀塩量。未指定（0）なら従来の線形換算。
   */
  coveringPowerProgressGain?: number;
}

/**
 * 既定の校正パラメータ。未校正の候補値であり、特定のフィルムの
 * 実測値ではない。
 */
export const DEFAULT_SILVER_DENSITY_CALIBRATION: SilverDensityCalibration = {
  basePlusFog: 0.15,
  coveringPower: 1.2,
};

/**
 * 現像銀量フィールドから光学濃度フィールドを求める: D = basePlusFog + coveringPower · M。
 * initialHalide（初期の現像可能銀塩量 A0）を与え、coveringPowerProgressGain が
 * 設定されている場合は、有効被覆力を現像進行度 M/A0 で補正する。
 */
export function densityFromSilver(
  silver: ScalarField,
  calibration: SilverDensityCalibration,
  initialHalide?: ScalarField,
): ScalarField {
  const out = new Float32Array(silver.data.length);
  const { basePlusFog, coveringPower } = calibration;
  const gain = calibration.coveringPowerProgressGain ?? 0;
  for (let i = 0; i < silver.data.length; i++) {
    let cp = coveringPower;
    if (gain !== 0 && initialHalide) {
      const a0 = initialHalide.data[i];
      if (a0 > 1e-9) {
        let progress = silver.data[i] / a0;
        if (progress > 1) progress = 1;
        if (progress < 0) progress = 0;
        cp = coveringPower * (1 + gain * progress);
      }
    }
    const d = basePlusFog + cp * silver.data[i];
    out[i] = d > basePlusFog ? d : basePlusFog;
  }
  return {
    width: silver.width,
    height: silver.height,
    pixelSizeMm: silver.pixelSizeMm,
    data: out,
  };
}
