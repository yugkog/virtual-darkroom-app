/**
 * エンジン共通型定義
 *
 * 仕様書 2.3「物理的正確さと演出を区別する」に基づき、すべてのモデルと
 * パラメータは精度分類 (AccuracyClass) を持つ。
 */

/** 精度分類（仕様書 2.3） */
export type AccuracyClass =
  /** 実測値またはメーカー公開データ */
  | 'Measured'
  /** 実測結果に合わせて校正したモデル */
  | 'Calibrated'
  /** 物理現象を簡略化した近似 */
  | 'Approximation'
  /** 検証されていない実験的モデル */
  | 'Experimental';

/** 出典付きの値。数値には必ず根拠と精度分類を伴わせる。 */
export interface SourcedValue<T> {
  value: T;
  accuracy: AccuracyClass;
  /** 出典（文献・メーカー資料・URLなど） */
  source: string;
  note?: string;
}

/** 2次元グリッド上の物理量フィールド（単精度） */
export interface ScalarField {
  width: number;
  height: number;
  /** 物理座標系での1ピクセルの大きさ [mm/px] */
  pixelSizeMm: number;
  data: Float32Array;
}

/** 分光サンプル設定（仕様書 5.3: 380–780nm / 10nm間隔が初期候補） */
export interface SpectralGrid {
  wavelengthStartNm: number;
  wavelengthEndNm: number;
  stepNm: number;
}

/** シミュレーションの時間管理（仕様書 6.4） */
export interface SimulationClock {
  /** 実際に経過した時間 [s] */
  wallTimeSec: number;
  /** 物理モデル内の経過時間 [s] */
  simulationTimeSec: number;
  /** 計算に要した時間 [s] */
  computeTimeSec: number;
}

/** 再現性のための乱数シード（仕様書 5.10 / 6.5） */
export type RandomSeed = number;

/** モデル実装の状態記録（仕様書 11: 実装済み/近似/未実装/検証範囲を記録する） */
export type ImplementationStatus =
  | 'not-implemented'
  | 'skeleton'
  | 'implemented-unverified'
  | 'verified';

export interface ModelInfo {
  /** モデル名 */
  name: string;
  /** モデルバージョン（再生成可能性のため記録する。仕様書 6.5） */
  version: string;
  accuracy: AccuracyClass;
  status: ImplementationStatus;
  /** 検証された範囲の説明 */
  verifiedScope?: string;
  /** 根拠文献 */
  references: string[];
}
