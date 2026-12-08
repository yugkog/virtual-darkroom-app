import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRAIN_POPULATION,
  formLatentImage,
  poissonAtLeast,
} from '../../src/engine/latent-image';
import type { ScalarField } from '../../src/engine/types';

function field(values: number[]): ScalarField {
  return { width: values.length, height: 1, pixelSizeMm: 0.14, data: Float32Array.from(values) };
}

describe('formLatentImage', () => {
  it('同じシードでは同じ潜像が再現される（決定的）', () => {
    const exposure = field([0.1, 0.5, 1.0, 2.0]);
    const a = formLatentImage(exposure, DEFAULT_GRAIN_POPULATION, 123);
    const b = formLatentImage(exposure, DEFAULT_GRAIN_POPULATION, 123);
    expect(Array.from(a.developableFraction.data)).toEqual(
      Array.from(b.developableFraction.data),
    );
  });

  it('露光量が大きいほど現像可能割合が増え、[0,1] に収まる', () => {
    const exposure = field([0, 0.05, 0.2, 0.5, 1.0, 3.0]);
    const latent = formLatentImage(exposure, DEFAULT_GRAIN_POPULATION, 1);
    const d = latent.developableFraction.data;
    expect(d[0]).toBe(0);
    for (let i = 0; i < d.length; i++) {
      expect(d[i]).toBeGreaterThanOrEqual(0);
      expect(d[i]).toBeLessThanOrEqual(1);
      // ±3% の粒子集団ジッターの範囲内では単調増加する
      if (i > 0) expect(d[i]).toBeGreaterThan(d[i - 1] - 0.07);
    }
  });
});

describe('poissonAtLeast', () => {
  it('λ=0 では 0、大きな λ では 1 に近づく', () => {
    expect(poissonAtLeast(0, 4)).toBe(0);
    expect(poissonAtLeast(100, 4)).toBeGreaterThan(0.999);
    expect(poissonAtLeast(2, 1)).toBeCloseTo(1 - Math.exp(-2), 10);
  });
});
