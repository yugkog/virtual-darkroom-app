import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SILVER_DENSITY_CALIBRATION,
  densityFromSilver,
  densityFromTransmittance,
  transmittanceFromDensity,
} from '../../src/engine/densitometry';
import type { ScalarField } from '../../src/engine/types';

describe('densityFromSilver', () => {
  it('D = basePlusFog + coveringPower · M を返す', () => {
    const silver: ScalarField = {
      width: 2,
      height: 1,
      pixelSizeMm: 0.14,
      data: Float32Array.from([0, 0.5]),
    };
    const cal = DEFAULT_SILVER_DENSITY_CALIBRATION;
    const d = densityFromSilver(silver, cal);
    expect(d.data[0]).toBeCloseTo(cal.basePlusFog, 6);
    expect(d.data[1]).toBeCloseTo(cal.basePlusFog + cal.coveringPower * 0.5, 6);
  });

  it('τ と D は互いに逆変換になる', () => {
    expect(transmittanceFromDensity(densityFromTransmittance(0.1))).toBeCloseTo(0.1, 10);
    expect(densityFromTransmittance(0.1)).toBeCloseTo(1, 10);
  });
});
