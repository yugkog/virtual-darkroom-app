/**
 * 停止・定着・水洗（仕様書 5.8）
 *
 * 各工程を単なる待機時間として処理せず、物理的に起きることをモデル化する。
 *
 * - 停止浴: 酸性停止浴でフィルム近傍の現像主薬が中和・希釈され、現像反応が
 *   急激に減速する。層内濃度 C は時定数 τ_stop で減衰し、その間も残った
 *   主薬で現像はわずかに進む（完全な即時停止ではない）。
 * - 定着: 未反応の銀塩（残留 A）がチオ硫酸塩に溶解して除去される。
 *   一次反応型の溶解 dA/dt = −k_fix·A として扱う。定着が不十分だと
 *   銀塩が残り、ネガは感光性を保ち、乳白色の残留濃度を持つ（失敗の再現）。
 * - 水洗: 残留薬品（定着液成分など）が指数的に減少する。残留量は
 *   保存性への影響として記録するに留め、外観への影響はモデル化しない
 *   （仕様書 5.8: 根拠モデルが確立するまでは実装しない）。
 *
 * パラメータはすべて未校正の候補値（Experimental）。標準的な処理時間の
 * 桁に合わせたものであり、特定製品の実測値ではない。
 */
import type { ScalarField } from '../types';
import type { DevelopmentParameters, DevelopmentState } from './index';
import { stepDevelopment, stepDevelopmentAsync } from './index';
import type { SilverDensityCalibration } from '../densitometry';
import { densityFromSilver } from '../densitometry';

/** 浴工程のパラメータ（未校正の候補値） */
export interface BathParameters {
  /** 停止浴: 層内主薬濃度の減衰時定数 [s] */
  stopTimeConstantSec: number;
  /** 停止浴: 酸による反応速度の残存率（1 = 減速なし） */
  stopResidualRate: number;
  /** 定着: 銀塩溶解の速度定数 [1/s] */
  fixRatePerSec: number;
  /** 水洗: 残留薬品の減衰時定数 [s] */
  washTimeConstantSec: number;
  /** 残留銀塩（未定着 AgX）の濃度寄与係数（未校正の候補値） */
  residualHalideDensity: number;
}

export const DEFAULT_BATH_PARAMETERS: BathParameters = {
  stopTimeConstantSec: 3,
  stopResidualRate: 0.02,
  // 定着速度のアンカー: 通常の酸性定着液（Kodak Fixer 級、推奨 5〜10 分）
  // でのフィルムのクリアリング時間（乳白色が消える = 約 90% 溶解）を
  // 約 2 分と置き、k = ln(10) / 120 ≈ 0.019 とした。このとき標準手順の
  // 5 分は「クリアリング時間の 2 倍以上」という実務ルールを満たし、
  // 溶解率は 99.7% に達する。
  // 以前の 0.012 ではクリアリングが約 3.2 分相当になり、標準の 5 分でも
  // 97.3% にしかならず、アプリ自身の標準手順が「定着不十分」の警告対象に
  // なる矛盾があった。警告閾値（溶解率 98%）は変えていない。
  fixRatePerSec: 0.019,
  washTimeConstantSec: 120,
  residualHalideDensity: 0.35,
};

/** 浴工程を通して保持されるフィルムの状態 */
export interface FilmProcessState {
  /** 現像エンジンの状態（A は定着で溶解していく残留銀塩を兼ねる） */
  dev: DevelopmentState;
  /** 現在の工程 */
  phase: 'development' | 'stop' | 'fix' | 'wash' | 'done';
  /** 現像に要した時間 [s] */
  developmentTimeSec: number;
  /** 停止浴の累積時間 [s] */
  stopTimeSec: number;
  /** 定着の累積時間 [s] */
  fixTimeSec: number;
  /** 水洗の累積時間 [s] */
  washTimeSec: number;
  /** 定着開始時点の残留銀塩総量（定着の進捗率の基準） */
  halideAtFixStart: number | null;
  /** 残留薬品レベル [0..1]（定着で 1 に上がり、水洗で減衰する） */
  residualChemistry: number;
}

function totalOf(field: ScalarField): number {
  let s = 0;
  for (let i = 0; i < field.data.length; i++) s += field.data[i];
  return s;
}

function meanOf(field: ScalarField): number {
  return field.data.length > 0 ? totalOf(field) / field.data.length : 0;
}

/** 現像状態から浴工程の状態を作る（現像時間を記録する） */
export function beginProcessing(dev: DevelopmentState): FilmProcessState {
  return {
    dev,
    phase: 'development',
    developmentTimeSec: dev.timeSec,
    stopTimeSec: 0,
    fixTimeSec: 0,
    washTimeSec: 0,
    halideAtFixStart: null,
    residualChemistry: 0,
  };
}

function cloneStateWith(
  state: FilmProcessState,
  dev: DevelopmentState,
  patch: Partial<FilmProcessState>,
): FilmProcessState {
  return { ...state, ...patch, dev };
}

/**
 * 停止浴を dt 進める。層内主薬 C を指数減衰させながら、残存率を掛けた
 * 反応速度で現像エンジンを回す（停止中も現像はわずかに進む）。
 * バルクは停止浴（主薬なし）として扱い、交換で C は 0 へ向かう。
 */
export function stepStopBath(
  state: FilmProcessState,
  devParams: DevelopmentParameters,
  bath: BathParameters,
  dtSec: number,
): FilmProcessState {
  if (dtSec <= 0) return state;
  const subDt = 0.5;
  let current = state.dev;
  let remaining = dtSec;
  while (remaining > 0) {
    const step = Math.min(subDt, remaining);
    remaining -= step;
    // 主薬の中和・希釈: C を指数減衰させてから現像ステップを回す
    const decay = Math.exp(-step / bath.stopTimeConstantSec);
    const cData = new Float32Array(current.developerConcentration.data);
    for (let i = 0; i < cData.length; i++) cData[i] *= decay;
    const slowed: DevelopmentParameters = {
      ...devParams,
      k0: devParams.k0 * bath.stopResidualRate,
      exchangeRatePerSec: 0.2,
    };
    const inStop: DevelopmentState = {
      ...current,
      developerConcentration: {
        ...current.developerConcentration,
        data: cData,
      },
      bulkConcentration: 0,
    };
    current = stepDevelopment(inStop, slowed, step);
  }
  return cloneStateWith(state, current, {
    phase: 'stop',
    stopTimeSec: state.stopTimeSec + dtSec,
  });
}

/**
 * stepStopBath の非同期版（stepDevelopmentAsync を使う）。
 * 計算内容と結果は同期版と同一で、長時間計算でも UI が固まらない。
 */
export async function stepStopBathAsync(
  state: FilmProcessState,
  devParams: DevelopmentParameters,
  bath: BathParameters,
  dtSec: number,
  options: { signal?: AbortSignal } = {},
): Promise<FilmProcessState> {
  if (dtSec <= 0) return state;
  const subDt = 0.5;
  let current = state.dev;
  let remaining = dtSec;
  while (remaining > 0) {
    const step = Math.min(subDt, remaining);
    remaining -= step;
    const decay = Math.exp(-step / bath.stopTimeConstantSec);
    const cData = new Float32Array(current.developerConcentration.data);
    for (let i = 0; i < cData.length; i++) cData[i] *= decay;
    const slowed: DevelopmentParameters = {
      ...devParams,
      k0: devParams.k0 * bath.stopResidualRate,
      exchangeRatePerSec: 0.2,
    };
    const inStop: DevelopmentState = {
      ...current,
      developerConcentration: {
        ...current.developerConcentration,
        data: cData,
      },
      bulkConcentration: 0,
    };
    current = await stepDevelopmentAsync(inStop, slowed, step, {
      signal: options.signal,
    });
  }
  return cloneStateWith(state, current, {
    phase: 'stop',
    stopTimeSec: state.stopTimeSec + dtSec,
  });
}

/**
 * 定着を dt 進める。残留銀塩 A が一次反応で溶解する。
 * 主薬・抑制物質は定着浴との交換で洗い流される（単純な減衰）。
 * 金属銀 M は変化しない。
 */
export function stepFixing(
  state: FilmProcessState,
  bath: BathParameters,
  dtSec: number,
): FilmProcessState {
  if (dtSec <= 0) return state;
  const dev = state.dev;
  const halideAtStart =
    state.halideAtFixStart ?? totalOf(dev.unreactedHalide);
  const dissolve = Math.exp(-bath.fixRatePerSec * dtSec);
  const washout = Math.exp(-dtSec / 30); // 浴交換による C・B の流出（時定数 30s の候補値）
  const aData = new Float32Array(dev.unreactedHalide.data);
  for (let i = 0; i < aData.length; i++) aData[i] *= dissolve;
  const cData = new Float32Array(dev.developerConcentration.data);
  for (let i = 0; i < cData.length; i++) cData[i] *= washout;
  const bData = new Float32Array(dev.inhibitorConcentration.data);
  for (let i = 0; i < bData.length; i++) bData[i] *= washout;
  // クラス内訳がある場合は同じ率で溶解させる（合計との整合を保つ）
  let halideClasses = dev.halideClasses;
  if (halideClasses) {
    halideClasses = {
      representativePhotons: halideClasses.representativePhotons,
      fields: halideClasses.fields.map((f) => {
        const d = new Float32Array(f.data);
        for (let i = 0; i < d.length; i++) d[i] *= dissolve;
        return { ...f, data: d };
      }),
    };
  }
  const nextDev: DevelopmentState = {
    ...dev,
    unreactedHalide: { ...dev.unreactedHalide, data: aData },
    halideClasses,
    developerConcentration: { ...dev.developerConcentration, data: cData },
    inhibitorConcentration: { ...dev.inhibitorConcentration, data: bData },
    bulkConcentration: 0,
    timeSec: dev.timeSec + dtSec,
  };
  return cloneStateWith(state, nextDev, {
    phase: 'fix',
    fixTimeSec: state.fixTimeSec + dtSec,
    halideAtFixStart: halideAtStart,
    residualChemistry: 1,
  });
}

/** 水洗を dt 進める。残留薬品が指数的に減衰する。 */
export function stepWashing(
  state: FilmProcessState,
  bath: BathParameters,
  dtSec: number,
): FilmProcessState {
  if (dtSec <= 0) return state;
  const decay = Math.exp(-dtSec / bath.washTimeConstantSec);
  return cloneStateWith(
    state,
    { ...state.dev, timeSec: state.dev.timeSec + dtSec },
    {
      phase: 'wash',
      washTimeSec: state.washTimeSec + dtSec,
      residualChemistry: state.residualChemistry * decay,
    },
  );
}

/** 定着の進捗（溶解した残留銀塩の割合 0..1） */
export function fixedFraction(state: FilmProcessState): number {
  if (state.halideAtFixStart === null || state.halideAtFixStart <= 0) return 0;
  const remaining = totalOf(state.dev.unreactedHalide);
  const f = 1 - remaining / state.halideAtFixStart;
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

/** 残留銀塩の平均量（定着不足の指標） */
export function residualHalideMean(state: FilmProcessState): number {
  return meanOf(state.dev.unreactedHalide);
}

export interface FinalizedNegative {
  /** 濃度フィールド（金属銀の濃度 + 残留銀塩の寄与） */
  density: ScalarField;
  /** 残留銀塩の平均量 */
  residualHalideMean: number;
  /** 定着の進捗率 */
  fixedFraction: number;
  /** 残留薬品レベル（保存性の記録） */
  residualChemistry: number;
  /** 定着不足などの警告 */
  warnings: string[];
}

/**
 * ネガを確定する。濃度は金属銀から求め、定着で除去し切れなかった
 * 残留銀塩の寄与を加える（残留銀塩は乳白色で光を散乱させるため）。
 * 残留が多い場合は感光性が残っている旨の警告を返す。
 */
export function finalizeNegative(
  state: FilmProcessState,
  densityCalibration: SilverDensityCalibration,
  bath: BathParameters,
): FinalizedNegative {
  const silverDensity = densityFromSilver(state.dev.metallicSilver, densityCalibration);
  const a = state.dev.unreactedHalide;
  const out = new Float32Array(a.data.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = silverDensity.data[i] + bath.residualHalideDensity * a.data[i];
  }
  const ff = fixedFraction(state);
  const warnings: string[] = [];
  if (state.fixTimeSec > 0 && ff < 0.98) {
    warnings.push(
      `定着が不十分です（溶解率 ${(ff * 100).toFixed(1)} %）。残留銀塩があり、ネガは感光性を保っています。`,
    );
  }
  if (state.fixTimeSec <= 0) {
    warnings.push('定着を経ていません。銀塩が残っており、ネガは感光性を保っています。');
  }
  if (state.residualChemistry > 0.2) {
    warnings.push(
      `水洗が不十分です（残留薬品レベル ${state.residualChemistry.toFixed(2)}）。保存性に影響する可能性があります。`,
    );
  }
  return {
    density: {
      width: a.width,
      height: a.height,
      pixelSizeMm: a.pixelSizeMm,
      data: out,
    },
    residualHalideMean: residualHalideMean(state),
    fixedFraction: ff,
    residualChemistry: state.residualChemistry,
    warnings,
  };
}
