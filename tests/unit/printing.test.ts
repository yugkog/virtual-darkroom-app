import { describe, expect, it } from 'vitest';
import {
  PAPER_DENSITY_CALIBRATION,
  createPaperDevelopmentState,
  formPaperLatent,
  maskOpacityAt,
  projectNegative,
  stepPaperDevelopment,
  type EnlargerSettings,
  type PrintMask,
} from '../../src/engine/printing';
import { densityFromSilver } from '../../src/engine/densitometry';
import type { ScalarField } from '../../src/engine/types';

function uniformDensity(width: number, height: number, d: number): ScalarField {
  return {
    width,
    height,
    pixelSizeMm: 36 / width,
    data: new Float32Array(width * height).fill(d),
  };
}

const SETTINGS: EnlargerSettings = {
  headHeightMm: 312.5,
  lensFocalLengthMm: 50,
  apertureFNumber: 8,
  magnification: 4,
  exposureTimeSec: 10,
};

function meanOf(f: ScalarField): number {
  let s = 0;
  for (let i = 0; i < f.data.length; i++) s += f.data[i];
  return s / f.data.length;
}

describe('引き伸ばし投影', () => {
  it('露光量は透過率に比例し、時間に比例する', () => {
    const neg = uniformDensity(8, 8, 1.0);
    const a = projectNegative(neg, SETTINGS);
    const b = projectNegative(neg, { ...SETTINGS, exposureTimeSec: 20 });
    expect(meanOf(b)).toBeCloseTo(meanOf(a) * 2, 5);
    // τ = 10^-1 = 0.1、中心部の照度は周辺減光が最小
    const lighter = projectNegative(uniformDensity(8, 8, 0.5), SETTINGS);
    expect(meanOf(lighter)).toBeGreaterThan(meanOf(a));
  });

  it('絞りを絞ると露光量が下がり、倍率を上げると下がる', () => {
    const neg = uniformDensity(8, 8, 1.0);
    const base = meanOf(projectNegative(neg, SETTINGS));
    const stopped = meanOf(projectNegative(neg, { ...SETTINGS, apertureFNumber: 16 }));
    expect(stopped).toBeCloseTo(base / 4, 4);
    const bigger = meanOf(projectNegative(neg, { ...SETTINGS, magnification: 9 }));
    expect(bigger).toBeLessThan(base);
  });

  it('周辺減光: 中心より周辺の露光量が低い', () => {
    const neg = uniformDensity(16, 16, 1.0);
    const exp = projectNegative(neg, SETTINGS);
    const center = exp.data[8 * 16 + 8];
    const corner = exp.data[0];
    expect(center).toBeGreaterThan(corner);
  });

  it('覆い焼きは局所露光を減らし、焼き込みは増やす（マスク外は不変）', () => {
    const neg = uniformDensity(16, 16, 1.0);
    const dodge: PrintMask = {
      id: 1, kind: 'dodge', x: 0.25, y: 0.25, width: 0.5, height: 0.5, feather: 0.02, timeSec: 5,
    };
    const burn: PrintMask = { ...dodge, id: 2, kind: 'burn' };
    const plain = projectNegative(neg, SETTINGS);
    const dodged = projectNegative(neg, SETTINGS, [dodge]);
    const burned = projectNegative(neg, SETTINGS, [burn]);
    const inside = 8 * 16 + 8;
    const outside = 0;
    expect(dodged.data[inside]).toBeLessThan(plain.data[inside]);
    expect(burned.data[inside]).toBeGreaterThan(plain.data[inside]);
    expect(dodged.data[outside]).toBeCloseTo(plain.data[outside], 6);
    expect(maskOpacityAt(dodge, 0.5, 0.5)).toBe(1);
    expect(maskOpacityAt(dodge, 0.05, 0.05)).toBe(0);
  });

  it('ピントのずれは投影をぼかす（コントラストが下がる）', () => {
    // 左半分が濃く右半分が薄いネガ
    const data = new Float32Array(16 * 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) data[y * 16 + x] = x < 8 ? 2.0 : 0.1;
    }
    const neg: ScalarField = { width: 16, height: 16, pixelSizeMm: 36 / 16, data };
    const sharp = projectNegative(neg, SETTINGS);
    const blurred = projectNegative(neg, { ...SETTINGS, focusErrorMm: 3 });
    const range = (f: ScalarField) => {
      let mn = Infinity, mx = -Infinity;
      for (const v of f.data) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
      return mx - mn;
    };
    expect(range(blurred)).toBeLessThan(range(sharp));
  });
});

describe('印画紙の潜像と現像', () => {
  it('号数が上がるとコントラストが上がる（同じ露光分布で濃度差が広がる）', () => {
    // 露光ペアは各号数の応答の立ち上がり域に取る（趾部同士では差が出ない）
    const expData = new Float32Array(8 * 8);
    for (let i = 0; i < expData.length; i++) expData[i] = i < 32 ? 0.2 : 2.0;
    const exp: ScalarField = { width: 8, height: 8, pixelSizeMm: 9, data: expData };
    const develop = (grade: number) => {
      const latent = formPaperLatent(exp, grade, 5);
      let st = createPaperDevelopmentState(latent, 293.15);
      st = stepPaperDevelopment(st, 120);
      return densityFromSilver(st.metallicSilver, PAPER_DENSITY_CALIBRATION);
    };
    const soft = develop(0);
    const hard = develop(5);
    const contrast = (f: ScalarField) =>
      Math.abs(meanOf({ ...f, data: f.data.subarray(0, 32) }) - meanOf({ ...f, data: f.data.subarray(32) }));
    expect(contrast(hard)).toBeGreaterThan(contrast(soft));
  });

  it('現像時間とともに像が現れる（時間発展であり、初期は紙白に近い）', () => {
    const exp: ScalarField = {
      width: 8, height: 8, pixelSizeMm: 9,
      data: new Float32Array(64).fill(0.5),
    };
    const latent = formPaperLatent(exp, 2, 5);
    let st = createPaperDevelopmentState(latent, 293.15);
    const d0 = meanOf(densityFromSilver(st.metallicSilver, PAPER_DENSITY_CALIBRATION));
    st = stepPaperDevelopment(st, 60);
    const d1 = meanOf(densityFromSilver(st.metallicSilver, PAPER_DENSITY_CALIBRATION));
    expect(d0).toBeCloseTo(PAPER_DENSITY_CALIBRATION.basePlusFog, 3);
    expect(d1).toBeGreaterThan(d0 + 0.3);
  });
});
