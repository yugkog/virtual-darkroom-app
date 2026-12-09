import { describe, expect, it } from 'vitest';
import {
  PAPER_BATH_PARAMETERS,
  PAPER_DENSITY_CALIBRATION,
  PAPER_DEVELOPMENT_PARAMETERS,
  PAPER_PHOTONS_PER_UNIT,
  PAPER_THRESHOLD_PHOTONS,
  createPaperDevelopmentState,
  formPaperLatent,
  maskOpacityAt,
  paperDevelopableFraction,
  projectNegative,
  stepPaperDevelopment,
  type EnlargerSettings,
  type PrintMask,
} from '../../src/engine/printing';
import {
  beginProcessing,
  finalizeNegative,
  stepFixing,
  stepStopBath,
  stepWashing,
} from '../../src/engine/chemistry';
import { densityFromSilver } from '../../src/engine/densitometry';
import { gradeParameters } from '../../src/materials/papers/ilford-multigrade-rc-deluxe';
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
    // 露光ペアは各号数の応答の立ち上がり域に取る（趾部同士では差が出ない）。
    // H の単位は lux·s（感度点は約 4.2 lux·s）
    const expData = new Float32Array(8 * 8);
    for (let i = 0; i < expData.length; i++) expData[i] = i < 32 ? 1.5 : 15;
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
      data: new Float32Array(64).fill(6),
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

describe('印画紙応答の公表値アンカー（ISO 6846 / Ilford 公表値）', () => {
  // 導出の前提（src/engine/printing のコメント参照）:
  // 標準現像 60 秒の現像変換率 κ ≈ 0.947、被覆力 2.0 のもとで、
  // 濃度点 ベース+カブリ+0.6 / +0.04 / Dmax の 90% に対応する
  // 現像可能割合は f ≈ 0.317 / 0.021 / 0.897。
  const F_SPEED = 0.317;
  const F_LOW = 0.021;
  const F_HIGH = 0.897;

  function logHAtFraction(grade: number, target: number): number {
    const gp = gradeParameters(grade);
    let lo = -6;
    let hi = 6;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      const f = paperDevelopableFraction(
        mid,
        gp.sensitivitySigma,
        gp.speedShiftLog,
        PAPER_THRESHOLD_PHOTONS,
        PAPER_PHOTONS_PER_UNIT,
      );
      if (f < target) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  it('標準現像 60 秒で現像がほぼ完了する（変換率 κ が 0.93〜0.97）', () => {
    const latent = formPaperLatent(
      { width: 4, height: 4, pixelSizeMm: 9, data: new Float32Array(16).fill(1e6) },
      2,
      5,
    );
    let st = createPaperDevelopmentState(latent, 293.15);
    st = stepPaperDevelopment(st, 60);
    expect(st.metallicSilver.data[0]).toBeGreaterThan(0.93);
    expect(st.metallicSilver.data[0]).toBeLessThan(0.97);
  });

  it('各号数の応答幅が公表 ISO Range と一致する', () => {
    for (let grade = 0; grade <= 5; grade++) {
      const gp = gradeParameters(grade);
      const width = logHAtFraction(grade, F_HIGH) - logHAtFraction(grade, F_LOW);
      expect(Math.abs(width - gp.isoRangeR / 100)).toBeLessThan(0.06);
    }
  });

  it('各号数の感度点が公表 ISO Speed と一致する', () => {
    for (let grade = 0; grade <= 5; grade++) {
      const gp = gradeParameters(grade);
      const logH = logHAtFraction(grade, F_SPEED);
      expect(Math.abs(logH - Math.log10(1000 / gp.isoSpeedP))).toBeLessThan(0.05);
    }
  });
});

/** テストストリップと同じ経路: 露光 → 潜像 → 標準現像・浴 → 反射濃度 */
function developPrintFully(exposure: ScalarField, grade: number): ScalarField {
  const latent = formPaperLatent(exposure, grade, 777);
  let st = createPaperDevelopmentState(latent, 293.15);
  st = stepPaperDevelopment(st, 60);
  let proc = beginProcessing(st);
  proc = stepStopBath(proc, PAPER_DEVELOPMENT_PARAMETERS, PAPER_BATH_PARAMETERS, 10);
  proc = stepFixing(proc, PAPER_BATH_PARAMETERS, 30);
  proc = stepWashing(proc, PAPER_BATH_PARAMETERS, 120);
  return finalizeNegative(proc, PAPER_DENSITY_CALIBRATION, PAPER_BATH_PARAMETERS).density;
}

describe('焼き付け経路の回帰（白紙にならないこと）', () => {
  it('標準条件のテストストリップで濃度が単調に変化し、十分な幅が出る', () => {
    const neg = uniformDensity(16, 16, 0.7);
    const times = [2.5, 5, 10, 20, 40];
    const means = times.map((t) => {
      const exp = projectNegative(neg, { ...SETTINGS, exposureTimeSec: t });
      return meanOf(developPrintFully(exp, 2));
    });
    for (let i = 1; i < means.length; i++) {
      expect(means[i]).toBeGreaterThan(means[i - 1]);
    }
    expect(means[means.length - 1] - means[0]).toBeGreaterThan(0.3);
    // 最短露光は紙白に近く、最長露光は十分に黒い
    expect(means[0]).toBeLessThan(0.3);
    expect(means[means.length - 1]).toBeGreaterThan(1.2);
  });

  it('印画紙の標準手順（停止 10 秒・定着 30 秒・水洗 120 秒）では警告が出ない', () => {
    const exp = projectNegative(uniformDensity(8, 8, 0.7), SETTINGS);
    const latent = formPaperLatent(exp, 2, 777);
    let st = createPaperDevelopmentState(latent, 293.15);
    st = stepPaperDevelopment(st, 60);
    let proc = beginProcessing(st);
    proc = stepStopBath(proc, PAPER_DEVELOPMENT_PARAMETERS, PAPER_BATH_PARAMETERS, 10);
    proc = stepFixing(proc, PAPER_BATH_PARAMETERS, 30);
    proc = stepWashing(proc, PAPER_BATH_PARAMETERS, 120);
    const fin = finalizeNegative(proc, PAPER_DENSITY_CALIBRATION, PAPER_BATH_PARAMETERS);
    expect(fin.fixedFraction).toBeGreaterThan(0.99);
    expect(fin.warnings).toEqual([]);
  });

  it('階調のあるネガからプリントに像が現れる（濃いネガ部分は明るく写る）', () => {
    const data = new Float32Array(16 * 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) data[y * 16 + x] = x < 8 ? 1.3 : 0.3;
    }
    const neg: ScalarField = { width: 16, height: 16, pixelSizeMm: 36 / 16, data };
    const exp = projectNegative(neg, SETTINGS);
    const print = developPrintFully(exp, 2);
    const left = meanOf({ ...print, data: print.data.filter((_, i) => i % 16 < 8) });
    const right = meanOf({ ...print, data: print.data.filter((_, i) => i % 16 >= 8) });
    expect(right - left).toBeGreaterThan(0.3);
  });
});
