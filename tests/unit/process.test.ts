import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEVELOPMENT_PARAMETERS,
  beginProcessing,
  createDevelopmentState,
  finalizeNegative,
  fixedFraction,
  stepDevelopment,
  stepFixing,
  stepStopBath,
  stepWashing,
  DEFAULT_BATH_PARAMETERS,
} from '../../src/engine/chemistry';
import { formLatentImage, DEFAULT_GRAIN_POPULATION } from '../../src/engine/latent-image';
import type { ScalarField } from '../../src/engine/types';

function uniformField(width: number, height: number, value: number): ScalarField {
  return {
    width,
    height,
    pixelSizeMm: 36 / width,
    data: new Float32Array(width * height).fill(value),
  };
}

function developedState(seconds: number) {
  const latent = formLatentImage(
    uniformField(8, 8, 0.6),
    DEFAULT_GRAIN_POPULATION,
    3,
    { withClasses: true },
  );
  let state = createDevelopmentState(latent, 293.15);
  state = stepDevelopment(state, DEFAULT_DEVELOPMENT_PARAMETERS, seconds);
  return state;
}

describe('停止・定着・水洗の状態遷移', () => {
  it('停止浴では現像がほぼ止まり、停止時間が記録される', () => {
    const dev = developedState(60);
    let proc = beginProcessing(dev);
    const silverBefore = proc.dev.metallicSilver.data[0];
    proc = stepStopBath(proc, DEFAULT_DEVELOPMENT_PARAMETERS, DEFAULT_BATH_PARAMETERS, 30);
    expect(proc.phase).toBe('stop');
    expect(proc.stopTimeSec).toBe(30);
    // 停止中の銀の増加はわずか（主薬が中和され速度が残存率まで落ちるため）
    expect(proc.dev.metallicSilver.data[0] - silverBefore).toBeLessThan(0.05);
  });

  it('定着で残留銀塩が溶解し、十分な定着では感光性がほぼ消える', () => {
    let proc = beginProcessing(developedState(120));
    proc = stepStopBath(proc, DEFAULT_DEVELOPMENT_PARAMETERS, DEFAULT_BATH_PARAMETERS, 30);
    const shortFix = stepFixing(proc, DEFAULT_BATH_PARAMETERS, 30);
    const longFix = stepWashing(
      stepFixing(proc, DEFAULT_BATH_PARAMETERS, 600),
      DEFAULT_BATH_PARAMETERS,
      300,
    );
    expect(fixedFraction(shortFix)).toBeLessThan(fixedFraction(longFix));
    expect(fixedFraction(longFix)).toBeGreaterThan(0.98);
    const finShort = finalizeNegative(shortFix, { basePlusFog: 0.1, coveringPower: 3 }, DEFAULT_BATH_PARAMETERS);
    const finLong = finalizeNegative(longFix, { basePlusFog: 0.1, coveringPower: 3 }, DEFAULT_BATH_PARAMETERS);
    expect(finShort.residualHalideMean).toBeGreaterThan(finLong.residualHalideMean);
    expect(finShort.warnings.length).toBeGreaterThan(0);
    expect(finLong.warnings.length).toBe(0);
  });

  it('標準手順（停止 30 秒・定着 5 分・水洗 5 分）では警告が出ない', () => {
    let proc = beginProcessing(developedState(360));
    proc = stepStopBath(proc, DEFAULT_DEVELOPMENT_PARAMETERS, DEFAULT_BATH_PARAMETERS, 30);
    proc = stepFixing(proc, DEFAULT_BATH_PARAMETERS, 300);
    proc = stepWashing(proc, DEFAULT_BATH_PARAMETERS, 300);
    expect(fixedFraction(proc)).toBeGreaterThan(0.99);
    const fin = finalizeNegative(proc, { basePlusFog: 0.1, coveringPower: 3 }, DEFAULT_BATH_PARAMETERS);
    expect(fin.warnings).toEqual([]);
  });

  it('短い定着（1 分）では依然として定着不十分の警告が出る', () => {
    let proc = beginProcessing(developedState(360));
    proc = stepStopBath(proc, DEFAULT_DEVELOPMENT_PARAMETERS, DEFAULT_BATH_PARAMETERS, 30);
    proc = stepFixing(proc, DEFAULT_BATH_PARAMETERS, 60);
    const fin = finalizeNegative(proc, { basePlusFog: 0.1, coveringPower: 3 }, DEFAULT_BATH_PARAMETERS);
    expect(fin.warnings.some((w) => w.includes('定着が不十分'))).toBe(true);
  });

  it('定着なしで確定すると警告が出る', () => {
    const proc = beginProcessing(developedState(60));
    const fin = finalizeNegative(proc, { basePlusFog: 0.1, coveringPower: 3 }, DEFAULT_BATH_PARAMETERS);
    expect(fin.warnings.some((w) => w.includes('定着を経ていません'))).toBe(true);
  });

  it('水洗で残留薬品が減衰する', () => {
    let proc = beginProcessing(developedState(60));
    proc = stepFixing(proc, DEFAULT_BATH_PARAMETERS, 300);
    expect(proc.residualChemistry).toBe(1);
    proc = stepWashing(proc, DEFAULT_BATH_PARAMETERS, 600);
    expect(proc.residualChemistry).toBeLessThan(0.01);
    expect(proc.phase).toBe('wash');
  });

  it('金属銀は定着で変化しない', () => {
    let proc = beginProcessing(developedState(60));
    const before = proc.dev.metallicSilver.data[0];
    proc = stepFixing(proc, DEFAULT_BATH_PARAMETERS, 300);
    expect(proc.dev.metallicSilver.data[0]).toBe(before);
  });
});
