/**
 * 材料データの共通型（仕様書 3.1 / 6.2）
 *
 * すべての材料データは出典と精度分類を持つ。
 * 未デジタイズ・未校正の項目は null とし、推測値で埋めない。
 */
import type { AccuracyClass, SourcedValue } from '../engine/types';

export type { AccuracyClass, SourcedValue };

/** データ出典の記録 */
export interface DataProvenance {
  /** 出典名（メーカー資料名・文献名など） */
  title: string;
  /** 出典URL */
  url?: string;
  /** 資料の日付・版 */
  edition?: string;
  accuracy: AccuracyClass;
  note?: string;
}

/** H&D Curve（感光特性曲線）上の1点 */
export interface CharacteristicCurvePoint {
  /** log10(露光量) [log lux·s 等、資料の定義に従う] */
  logExposure: number;
  /** 光学濃度 D */
  density: number;
}

/** フィルムフォーマット */
export type FilmFormat =
  | '135-36' // 35mm
  | '120' // 中判ロール
  | '4x5' // 大判シート
  | '8x10'
  | 'other';

export interface FilmProfile {
  id: string;
  manufacturer: string;
  productName: string;
  /** 製造世代・改訂情報（不明な場合は null） */
  generation: string | null;
  type: 'bw-negative' | 'color-negative' | 'color-reversal' | 'bw-reversal';
  /** ISO感度（メーカー公表値） */
  iso: SourcedValue<number>;
  formats: FilmFormat[];
  /** 分光感度曲線（未デジタイズの場合は null） */
  spectralSensitivity: {
    wavelengthNm: number[];
    sensitivity: number[];
    provenance: DataProvenance;
  } | null;
  /** H&D Curve（現像条件ごとに保持する。未デジタイズの場合は空） */
  characteristicCurves: Array<{
    developerId: string;
    temperatureC: number;
    timeMin: number;
    points: CharacteristicCurvePoint[];
    provenance: DataProvenance;
  }>;
  /** RMS Granularity（メーカー公表値。未取得は null） */
  rmsGranularity: SourcedValue<number> | null;
  /** MTF データ（未デジタイズの場合は null） */
  mtf: {
    spatialFrequencyLpMm: number[];
    response: number[];
    provenance: DataProvenance;
  } | null;
  /** 推奨現像液ID */
  recommendedDeveloperIds: string[];
  /** 乳剤構造の説明（層構成など） */
  emulsionStructure: string;
  provenance: DataProvenance[];
  /** データスキーマのバージョン */
  dataVersion: string;
}

export interface DeveloperProfile {
  id: string;
  manufacturer: string;
  productName: string;
  /** 現像主薬の系統（例: メトール-ハイドロキノン） */
  chemistryFamily: string;
  /** 標準希釈（例: 'stock', '1+1'） */
  standardDilutions: string[];
  /** 標準現像温度 [℃] */
  standardTemperatureC: SourcedValue<number> | null;
  provenance: DataProvenance[];
  dataVersion: string;
}

/**
 * 処理レシピ: フィルム×現像液×処理条件の組み合わせ。
 * 特性曲線や校正結果は単体の材料ではなく、この組み合わせに紐づく
 * （docs/material-data-schema.md の決定）。
 */
export interface DevelopmentRecipe {
  id: string;
  filmId: string;
  developerId: string;
  /** 希釈（DeveloperProfile.standardDilutions の表記に従う） */
  dilution: string;
  /** タンク方式。特性曲線の条件はタンク方式で変わるため必須とする */
  tank: 'large' | 'small' | 'rotary' | 'tray';
  /** 標準現像温度 [℃] */
  temperatureC: SourcedValue<number>;
  /** 撹拌方式と間隔（engine/chemistry の AgitationPattern と同じ語彙） */
  agitation: {
    method: 'continuous' | 'intermittent' | 'stand' | 'manual-inversion';
    intervalSec?: number;
    durationSec?: number;
  };
  provenance: DataProvenance[];
  dataVersion: string;
}

export interface PaperProfile {
  id: string;
  manufacturer: string;
  productName: string;
  /** 可変コントラスト紙かどうか */
  variableContrast: boolean;
  provenance: DataProvenance[];
  dataVersion: string;
}
