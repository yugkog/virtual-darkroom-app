/**
 * 手順記録（プロシージャ）— プロシージャル方式の中心データ構造
 *
 * 物質の状態を「手順の記録」として保持し、書き出し時にフル解像度の
 * ソースへ同じ手順を再適用して一括計算する（本人の決定 2026-12-09）。
 * 対話プレビュー（縮小グリッド）と本計算（フル解像度）は同じ手順記録
 * から導かれ、解像度だけが異なる。
 *
 * 決定性: 同じ手順記録 + 同じシードからは同じ結果が得られる。
 * 時間発展は固定ステップ（stepSec）で進め、実時間・フレームレート・
 * 倍速設定には依存しない（仕様書 2.6: 倍速の違いで最終結果が
 * 変化してはならない）。
 */
import type {
  DevelopmentParameters,
  FilmProcessState,
} from '../engine/chemistry';
import type { SilverDensityCalibration } from '../engine/densitometry';
import type { GrainPopulation } from '../engine/latent-image';

/** 撹拌の手動イベント（開始時刻と継続時間、シミュレーション時間） */
export interface AgitationWindow {
  startSec: number;
  durationSec: number;
}

/** 撹拌スケジュール: 等間隔の自動撹拌 + 手動イベントの重ね合わせ */
export interface AgitationSchedule {
  /** 自動撹拌の間隔 [s]。null は自動撹拌なし */
  intervalSec: number | null;
  /** 自動撹拌 1 回の継続時間 [s] */
  durationSec: number;
  /** 手動撹拌イベント */
  manual: AgitationWindow[];
}

/** 時刻 t [s]（現像開始からの経過）で撹拌が有効かどうか */
export function isAgitationActive(schedule: AgitationSchedule, tSec: number): boolean {
  for (const w of schedule.manual) {
    if (tSec >= w.startSec && tSec < w.startSec + w.durationSec) return true;
  }
  if (schedule.intervalSec !== null && schedule.intervalSec > 0) {
    // 現像開始直後に 1 回、その後は intervalSec ごとに durationSec だけ有効。
    // 位相は現像開始を 0 とする（校正シミュレーションの有効混合と同位相）。
    const phase = tSec % schedule.intervalSec;
    if (phase < schedule.durationSec) return true;
  }
  return false;
}

/** 現像の手順記録 */
export interface DevelopmentProcedure {
  id: number;
  /** 記録した日時（ISO）。再現性には使わない */
  createdAtIso: string;
  /** ソースの識別（ファイル名）。再実行はソース名が一致する場合のみ可能 */
  sourceName: string | null;
  sourceKind: 'dng' | 'image';
  /** フル解像度のソース寸法（保持している場合） */
  fullWidth: number | null;
  fullHeight: number | null;
  /** プレビュー計算に使ったグリッド寸法 */
  previewWidth: number;
  previewHeight: number;
  /** プレビューグリッドの 1 画素の物理サイズ [mm]（36mm 幅基準） */
  previewPixelSizeMm: number;
  /** 露光条件: EV 補正（log2 倍率） */
  exposureEv: number;
  /** 潜像形成の乱数シード */
  seed: number;
  /** 光子数クラス内訳つきで潜像を形成したか */
  withClasses: boolean;
  /** 粒子集団パラメータのスナップショット */
  population: GrainPopulation;
  /** 現像温度 [K] */
  temperatureK: number;
  /** 現像時間 [s]（実際に進めたシミュレーション時間） */
  durationSec: number;
  /** 時間発展の固定ステップ [s] */
  stepSec: number;
  /** 解決済みパラメータのスナップショット（希釈・液量・クラス kinetics を含む） */
  parameters: DevelopmentParameters;
  /** 現像開始時のバルク主薬濃度（希釈を反映した初期値） */
  initialBulkConcentration: number;
  /** 撹拌中に使う交換レート [1/s] */
  agitatedExchangeRatePerSec: number;
  /** 撹拌スケジュール */
  agitation: AgitationSchedule;
  /** 停止・定着・水洗の実施時間 [s] */
  baths: { stopSec: number; fixSec: number; washSec: number };
  /** 濃度換算のスナップショット */
  density: SilverDensityCalibration;
  /** バルク濃度の記録（有限液量時のバンド分割リプレイ用。5 秒間隔サンプル） */
  bulkSamples?: { tSec: number; concentration: number }[];
  /** 結果の要約（確定時に記録） */
  outcome?: {
    meanDensity: number;
    residualHalideMean: number;
    fixedFraction: number;
    residualChemistry: number;
    warnings: string[];
  };
}

/** 手順記録の JSON 形（保存・書き出し用） */
export function procedureToJson(p: DevelopmentProcedure): string {
  return JSON.stringify(p, null, 2);
}

/** FilmProcessState から手順記録の baths / outcome 向けの値を取り出す補助 */
export function bathsOf(state: FilmProcessState): DevelopmentProcedure['baths'] {
  return {
    stopSec: state.stopTimeSec,
    fixSec: state.fixTimeSec,
    washSec: state.washTimeSec,
  };
}
