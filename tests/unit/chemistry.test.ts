import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEVELOPMENT_PARAMETERS,
  createDevelopmentState,
  rateConstantAt,
  stepDevelopment,
} from '../../src/engine/chemistry';
import type { DevelopmentState } from '../../src/engine/chemistry';
import { DEFAULT_GRAIN_POPULATION, formLatentImage } from '../../src/engine/latent-image';
import type { ScalarField } from '../../src/engine/types';

function uniformField(width: number, height: number, value: number): ScalarField {
  return {
    width,
    height,
    pixelSizeMm: 0.14,
    data: new Float32Array(width * height).fill(value),
  };
}

function makeState(exposureValue = 0.5): DevelopmentState {
  const latent = formLatentImage(
    uniformField(16, 12, exposureValue),
    DEFAULT_GRAIN_POPULATION,
    42,
  );
  return createDevelopmentState(latent, 293.15);
}

function total(data: Float32Array): number {
  let s = 0;
  for (let i = 0; i < data.length; i++) s += data[i];
  return s;
}

describe('stepDevelopment', () => {
  it('時間発展で M が単調増加し A が単調減少する', () => {
    let state = makeState();
    let prevA = total(state.unreactedHalide.data);
    let prevM = total(state.metallicSilver.data);
    for (let i = 0; i < 20; i++) {
      state = stepDevelopment(state, DEFAULT_DEVELOPMENT_PARAMETERS, 5);
      const a = total(state.unreactedHalide.data);
      const m = total(state.metallicSilver.data);
      expect(a).toBeLessThan(prevA);
      expect(m).toBeGreaterThan(prevM);
      expect(a).toBeGreaterThanOrEqual(0);
      prevA = a;
      prevM = m;
    }
    expect(state.timeSec).toBeCloseTo(100, 6);
  });

  it('質量収支: A + M/η が近似的に保存される（拡散項は A・M に作用しない）', () => {
    const params = DEFAULT_DEVELOPMENT_PARAMETERS;
    let state = makeState(0.8);
    const initial =
      total(state.unreactedHalide.data) +
      total(state.metallicSilver.data) / params.silverYield;
    for (let i = 0; i < 10; i++) {
      state = stepDevelopment(state, params, 5);
    }
    const after =
      total(state.unreactedHalide.data) +
      total(state.metallicSilver.data) / params.silverYield;
    // A のクランプ（0 未満にしない）による誤差のみを許容する
    expect(Math.abs(after - initial) / initial).toBeLessThan(0.01);
  });

  it('入力 state を変更しない（純関数）', () => {
    const state = makeState();
    const before = Float32Array.from(state.unreactedHalide.data);
    stepDevelopment(state, DEFAULT_DEVELOPMENT_PARAMETERS, 5);
    expect(Array.from(state.unreactedHalide.data)).toEqual(Array.from(before));
    expect(state.timeSec).toBe(0);
  });

  it('高温ほど反応が速く進む（Arrhenius 依存）', () => {
    const params = DEFAULT_DEVELOPMENT_PARAMETERS;
    expect(rateConstantAt(params, 303.15)).toBeGreaterThan(rateConstantAt(params, 293.15));
    expect(rateConstantAt(params, 293.15)).toBeCloseTo(params.k0, 10);

    const latent = formLatentImage(
      uniformField(8, 8, 0.5),
      DEFAULT_GRAIN_POPULATION,
      7,
    );
    const cold = stepDevelopment(createDevelopmentState(latent, 288.15), params, 30);
    const warm = stepDevelopment(createDevelopmentState(latent, 303.15), params, 30);
    expect(total(warm.metallicSilver.data)).toBeGreaterThan(
      total(cold.metallicSilver.data),
    );
  });

  it('露光されていない（A=0）領域では銀が生成されない', () => {
    let state = makeState(0);
    state = stepDevelopment(state, DEFAULT_DEVELOPMENT_PARAMETERS, 60);
    expect(total(state.metallicSilver.data)).toBe(0);
  });

  it('クラス別 kinetics: 高光子数クラスほど速く現像され、合計が A と一致する', () => {
    const latent = formLatentImage(
      uniformField(8, 8, 0.5),
      DEFAULT_GRAIN_POPULATION,
      7,
      { withClasses: true },
    );
    expect(latent.classes).toBeDefined();
    // クラス内訳の合計が developableFraction に一致する
    const classes = latent.classes!;
    for (let i = 0; i < latent.developableFraction.data.length; i++) {
      let sum = 0;
      for (const f of classes.fractions) sum += f.data[i];
      expect(sum).toBeCloseTo(latent.developableFraction.data[i], 5);
    }
    const params = {
      ...DEFAULT_DEVELOPMENT_PARAMETERS,
      classKinetics: {
        thresholdPhotons: DEFAULT_GRAIN_POPULATION.thresholdPhotons,
        rateExponent: 1.0,
        fogRateMultiplier: 0.5,
      },
    };
    let state = createDevelopmentState(latent, 293.15);
    state = stepDevelopment(state, params, 30);
    // 合計 A はクラス合計と一致し続ける
    const aTotal = total(state.unreactedHalide.data);
    let classTotal = 0;
    for (const f of state.halideClasses!.fields) classTotal += total(f.data);
    expect(classTotal).toBeCloseTo(aTotal, 4);
    // 最も遅いクラス（最低光子数）は最も速いクラスより多く残っている（割合として）
    const fields = state.halideClasses!.fields;
    const initial = latent.classes!.fractions;
    const remainSlow =
      total(fields[0].data) / Math.max(1e-9, total(initial[0].data));
    const lastIdx = fields.length - 1;
    const remainFast =
      total(fields[lastIdx].data) /
      Math.max(1e-9, total(initial[lastIdx].data));
    expect(remainSlow).toBeGreaterThan(remainFast);
  });

  it('クラス別 kinetics の指数 0 は単一速度モデルと一致する', () => {
    const latent = formLatentImage(
      uniformField(8, 8, 0.5),
      DEFAULT_GRAIN_POPULATION,
      7,
      { withClasses: true },
    );
    const withClasses = stepDevelopment(
      createDevelopmentState(latent, 293.15),
      {
        ...DEFAULT_DEVELOPMENT_PARAMETERS,
        classKinetics: {
          thresholdPhotons: DEFAULT_GRAIN_POPULATION.thresholdPhotons,
          rateExponent: 0,
          fogRateMultiplier: 1,
        },
      },
      30,
    );
    const plain = stepDevelopment(
      createDevelopmentState(latent, 293.15),
      DEFAULT_DEVELOPMENT_PARAMETERS,
      30,
    );
    expect(total(withClasses.metallicSilver.data)).toBeCloseTo(
      total(plain.metallicSilver.data),
      3,
    );
  });

  it('バルク枯渇: 有限の液量では C_bulk が減少し、大容量ではほぼ一定', () => {
    const paramsSmall = { ...DEFAULT_DEVELOPMENT_PARAMETERS, tankVolumeMl: 30 };
    let small = makeState(0.8);
    for (let i = 0; i < 20; i++) small = stepDevelopment(small, paramsSmall, 5);
    expect(small.bulkConcentration).toBeLessThan(1);
    expect(small.bulkConcentration).toBeGreaterThanOrEqual(0);

    const paramsLarge = { ...DEFAULT_DEVELOPMENT_PARAMETERS, tankVolumeMl: 1e9 };
    let large = makeState(0.8);
    for (let i = 0; i < 20; i++) large = stepDevelopment(large, paramsLarge, 5);
    expect(large.bulkConcentration).toBeGreaterThan(0.999);

    // 液量が小さいほど現像は遅くなる（主薬の補給が枯れるため）
    expect(total(small.metallicSilver.data)).toBeLessThan(
      total(large.metallicSilver.data),
    );
  });
});
