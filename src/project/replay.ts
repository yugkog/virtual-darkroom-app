/**
 * 手順記録のリプレイ — 手順記録を任意の解像度のソースへ再適用する
 *
 * Wet Bench の対話実行と、書き出し時の本計算は、どちらもこのモジュールの
 * 固定ステップ進行（advanceDevelopment）を使う。したがってプレビューと
 * 本計算の差は解像度（と拡散の内部サブステップ数）だけになる。
 *
 * バンド分割（フル解像度書き出し用）:
 * - 潜像形成はバンドごとにシードを派生させて行う（jitter の実現が
 *   バンド境界で変わる。統計的には等価で、決定性はバンド構成ごとに保たれる）。
 * - 現像の拡散はバンド上下のハローで近似する（ハローを超える拡散の
 *   寄与は切り捨てる近似。精度分類 Approximation として記録する）。
 * - 有限液量でバルク濃度が時間変化する場合は、対話実行時に記録した
 *   バルク軌跡（bulkSamples）をバンド計算へ与え、全体の質量収支と
 *   整合させる。
 */
import type { ScalarField } from '../engine/types';
import {
  beginProcessing,
  createDevelopmentState,
  stepDevelopment,
  stepFixing,
  stepStopBath,
  stepWashing,
  finalizeNegative,
  DEFAULT_BATH_PARAMETERS,
  type BathParameters,
  type DevelopmentParameters,
  type DevelopmentState,
  type FilmProcessState,
  type FinalizedNegative,
} from '../engine/chemistry';
import { formLatentImage } from '../engine/latent-image';
import {
  isAgitationActive,
  type AgitationSchedule,
  type DevelopmentProcedure,
} from './procedure';

/** 撹拌スケジュールを反映したパラメータを返す */
export function paramsAtTime(
  base: DevelopmentParameters,
  schedule: AgitationSchedule,
  agitatedExchangeRatePerSec: number,
  tSec: number,
): DevelopmentParameters {
  if (isAgitationActive(schedule, tSec)) {
    return { ...base, exchangeRatePerSec: agitatedExchangeRatePerSec };
  }
  return base;
}

/**
 * 現像を固定ステップで durationSec だけ進める。
 * Wet Bench の対話実行とリプレイで共有する唯一の進行経路。
 * onBulkSample があれば 5 秒間隔でバルク濃度を通知する。
 */
export function advanceDevelopment(
  state: DevelopmentState,
  base: DevelopmentParameters,
  schedule: AgitationSchedule,
  agitatedExchangeRatePerSec: number,
  durationSec: number,
  stepSec: number,
  onBulkSample?: (tSec: number, concentration: number) => void,
): DevelopmentState {
  let current = state;
  let elapsed = 0;
  let nextSample = 0;
  while (elapsed < durationSec - 1e-9) {
    const step = Math.min(stepSec, durationSec - elapsed);
    const params = paramsAtTime(
      base,
      schedule,
      agitatedExchangeRatePerSec,
      current.timeSec,
    );
    current = stepDevelopment(current, params, step);
    elapsed += step;
    if (onBulkSample && current.timeSec >= nextSample) {
      onBulkSample(current.timeSec, current.bulkConcentration);
      nextSample = current.timeSec + 5;
    }
  }
  return current;
}

/** バルク軌跡の線形補間（バンド計算用） */
export function bulkAtTime(
  samples: { tSec: number; concentration: number }[] | undefined,
  tSec: number,
  fallback: number,
): number {
  if (!samples || samples.length === 0) return fallback;
  if (tSec <= samples[0].tSec) return samples[0].concentration;
  for (let i = 1; i < samples.length; i++) {
    if (tSec <= samples[i].tSec) {
      const a = samples[i - 1];
      const b = samples[i];
      const f = (tSec - a.tSec) / Math.max(1e-9, b.tSec - a.tSec);
      return a.concentration + (b.concentration - a.concentration) * f;
    }
  }
  return samples[samples.length - 1].concentration;
}

export interface ReplayOptions {
  /** 浴パラメータ（省略時は既定値） */
  bath?: BathParameters;
  /** バンド分割の高さ [行]。0 は分割なし（全体を一括計算） */
  bandRows?: number;
  /** バンドのハロー [行] */
  haloRows?: number;
  /** 進捗通知（0..1） */
  onProgress?: (fraction: number) => void;
}

export interface ReplayResult extends FinalizedNegative {
  /** 実際に使った現像状態（Laboratory 等での参照用） */
  process: FilmProcessState;
}

/** 輝度フィールドに露光倍率を掛けた露光量フィールドを作る */
export function exposureFromLuminance(
  luminance: ScalarField,
  ev: number,
): ScalarField {
  const gain = Math.pow(2, ev);
  const out = new Float32Array(luminance.data.length);
  for (let i = 0; i < out.length; i++) out[i] = luminance.data[i] * gain;
  return {
    width: luminance.width,
    height: luminance.height,
    pixelSizeMm: luminance.pixelSizeMm,
    data: out,
  };
}

function sliceRows(field: ScalarField, y0: number, y1: number): ScalarField {
  const h = y1 - y0;
  const out = new Float32Array(field.width * h);
  for (let y = 0; y < h; y++) {
    out.set(
      field.data.subarray((y0 + y) * field.width, (y0 + y + 1) * field.width),
      y * field.width,
    );
  }
  return { width: field.width, height: h, pixelSizeMm: field.pixelSizeMm, data: out };
}

/** 1 つのフィールド（バンドまたは全体）に対して手順を最後まで実行する */
function runOnField(
  luminance: ScalarField,
  procedure: DevelopmentProcedure,
  bath: BathParameters,
  seed: number,
  bulkOverride: boolean,
): { density: ScalarField; process: FilmProcessState; fin: FinalizedNegative } {
  const exposure = exposureFromLuminance(luminance, procedure.exposureEv);
  const latent = formLatentImage(exposure, procedure.population, seed, {
    withClasses: procedure.withClasses,
  });
  let dev = createDevelopmentState(
    latent,
    procedure.temperatureK,
    procedure.initialBulkConcentration,
  );
  if (!bulkOverride) {
    // 対話実行と同一の進行経路
    dev = advanceDevelopment(
      dev,
      procedure.parameters,
      procedure.agitation,
      procedure.agitatedExchangeRatePerSec,
      procedure.durationSec,
      procedure.stepSec,
    );
  } else {
    // バンド計算: 有限液量のバルク軌跡を記録から与えて全体と整合させる
    let elapsed = 0;
    while (elapsed < procedure.durationSec - 1e-9) {
      const step = Math.min(procedure.stepSec, procedure.durationSec - elapsed);
      const params = paramsAtTime(
        procedure.parameters,
        procedure.agitation,
        procedure.agitatedExchangeRatePerSec,
        dev.timeSec,
      );
      dev = stepDevelopment(dev, params, step);
      elapsed += step;
      dev = {
        ...dev,
        bulkConcentration: bulkAtTime(
          procedure.bulkSamples,
          dev.timeSec,
          procedure.initialBulkConcentration,
        ),
      };
    }
  }
  let proc = beginProcessing(dev);
  if (procedure.baths.stopSec > 0) {
    proc = stepStopBath(proc, procedure.parameters, bath, procedure.baths.stopSec);
  }
  if (procedure.baths.fixSec > 0) {
    proc = stepFixing(proc, bath, procedure.baths.fixSec);
  }
  if (procedure.baths.washSec > 0) {
    proc = stepWashing(proc, bath, procedure.baths.washSec);
  }
  const fin = finalizeNegative(proc, procedure.density, bath);
  return { density: fin.density, process: proc, fin };
}

/**
 * 手順記録を輝度フィールドへ再適用する（同期版）。
 * bandRows > 0 の場合はバンド分割で計算し、結果を結合する。
 */
export function runProcedureReplay(
  luminance: ScalarField,
  procedure: DevelopmentProcedure,
  options: ReplayOptions = {},
): ReplayResult {
  const bath = options.bath ?? DEFAULT_BATH_PARAMETERS;
  const bandRows = options.bandRows ?? 0;
  if (bandRows <= 0 || luminance.height <= bandRows) {
    const r = runOnField(luminance, procedure, bath, procedure.seed, false);
    options.onProgress?.(1);
    return { ...r.fin, density: r.density, process: r.process };
  }
  const halo = options.haloRows ?? 64;
  const out = new Float32Array(luminance.data.length);
  let lastProcess: FilmProcessState | null = null;
  let lastFin: FinalizedNegative | null = null;
  const bulkOverride =
    procedure.parameters.tankVolumeMl !== undefined &&
    (procedure.bulkSamples?.length ?? 0) > 0;
  for (let y0 = 0; y0 < luminance.height; y0 += bandRows) {
    const y1 = Math.min(luminance.height, y0 + bandRows);
    const hy0 = Math.max(0, y0 - halo);
    const hy1 = Math.min(luminance.height, y1 + halo);
    const band = sliceRows(luminance, hy0, hy1);
    const bandProcedure: DevelopmentProcedure = { ...procedure };
    const r = runOnField(band, bandProcedure, bath, procedure.seed + y0, bulkOverride);
    // ハローを除いた本体行だけを書き戻す
    for (let y = y0; y < y1; y++) {
      const srcRow = (y - hy0) * luminance.width;
      out.set(
        r.density.data.subarray(srcRow, srcRow + luminance.width),
        y * luminance.width,
      );
    }
    lastProcess = r.process;
    lastFin = r.fin;
    options.onProgress?.(y1 / luminance.height);
  }
  return {
    density: {
      width: luminance.width,
      height: luminance.height,
      pixelSizeMm: luminance.pixelSizeMm,
      data: out,
    },
    residualHalideMean: lastFin!.residualHalideMean,
    fixedFraction: lastFin!.fixedFraction,
    residualChemistry: lastFin!.residualChemistry,
    warnings: lastFin!.warnings,
    process: lastProcess!,
  };
}

/**
 * 手順記録の非同期リプレイ。バンド（またはステップ）ごとに制御を返し、
 * UI を固めない。キャンセルは signal で行う。
 */
export async function runProcedureReplayAsync(
  luminance: ScalarField,
  procedure: DevelopmentProcedure,
  options: ReplayOptions & { signal?: AbortSignal } = {},
): Promise<ReplayResult> {
  const bandRows = options.bandRows ?? 256;
  // バンド分割を強制し、バンドごとに yield する
  const result = await new Promise<ReplayResult>((resolve, reject) => {
    const bath = options.bath ?? DEFAULT_BATH_PARAMETERS;
    const halo = options.haloRows ?? 64;
    const out = new Float32Array(luminance.data.length);
    const bulkOverride =
      procedure.parameters.tankVolumeMl !== undefined &&
      (procedure.bulkSamples?.length ?? 0) > 0;
    let lastProcess: FilmProcessState | null = null;
    let lastFin: FinalizedNegative | null = null;
    let y0 = 0;
    const stepBand = () => {
      if (options.signal?.aborted) {
        reject(new DOMException('aborted', 'AbortError'));
        return;
      }
      if (y0 >= luminance.height) {
        resolve({
          density: {
            width: luminance.width,
            height: luminance.height,
            pixelSizeMm: luminance.pixelSizeMm,
            data: out,
          },
          residualHalideMean: lastFin!.residualHalideMean,
          fixedFraction: lastFin!.fixedFraction,
          residualChemistry: lastFin!.residualChemistry,
          warnings: lastFin!.warnings,
          process: lastProcess!,
        });
        return;
      }
      const y1 = Math.min(luminance.height, y0 + bandRows);
      const hy0 = Math.max(0, y0 - halo);
      const hy1 = Math.min(luminance.height, y1 + halo);
      const band = sliceRows(luminance, hy0, hy1);
      const r = runOnField(band, procedure, bath, procedure.seed + y0, bulkOverride);
      for (let y = y0; y < y1; y++) {
        const srcRow = (y - hy0) * luminance.width;
        out.set(
          r.density.data.subarray(srcRow, srcRow + luminance.width),
          y * luminance.width,
        );
      }
      lastProcess = r.process;
      lastFin = r.fin;
      y0 = y1;
      options.onProgress?.(y0 / luminance.height);
      setTimeout(stepBand, 0);
    };
    stepBand();
  });
  return result;
}
