/**
 * ILFORD MULTIGRADE RC DELUXE — 印画紙の材料データ
 *
 * 出典: ILFORD MULTIGRADE RC PAPERS Technical Information（Ilford 公表資料、
 * 2020 年版）の MULTIGRADE RC DELUXE 行。号数ごとの ISO Range（R）と
 * ISO Speed（P）は ISO 6846 で定義されるメーカー公表の感光測定値であり、
 * ここに Measured 相当の公表値として記録する:
 * - ISO Range R: その号数が写し取れるネガ濃度範囲（log 露光範囲 × 100）。
 *   測定点はベース+カブリ+0.04 の濃度点と Dmax の 90% の濃度点。
 * - ISO Speed P: 感度点（ベース+カブリ+0.6 の濃度を与える露光量
 *   H = 1000 / P [lux·s]）。
 *
 * シミュレーションで使う号数ごとの感度分布 σ と速度シフトは、メーカーが
 * 機械可読な形では公表していないため、上記の公表値 2 点（R と P）に
 * モデルの応答曲線が一致するよう数値フィットで決めた導出値である
 * （導出の詳細は src/engine/printing の PAPER 潜像パラメータのコメントと
 * research/ 側の校正メモを参照）。したがって σ と速度シフト自体の精度
 * 分類は Experimental のままとする。取得できない数値は推測で埋めない
 * 方針に沿い、未取得の項目は null のままにする。
 */

export interface PaperGradeParameters {
  /** 号数（0 = 軟調側 … 5 = 硬調側。00 は 0 よりさらに軟調） */
  grade: number;
  /** Ilford 公表の ISO Range R（ISO 6846。log 露光範囲 × 100） */
  isoRangeR: number;
  /** Ilford 公表の ISO Speed P（ISO 6846） */
  isoSpeedP: number;
  /**
   * 感度分布の広がり σ（対数正規）。小さいほどコントラストが高い。
   * 公表 ISO Range R にモデルの応答幅が一致するようフィットした導出値
   * であり、メーカー公表値そのものではない。
   */
  sensitivitySigma: number;
  /**
   * 速度点のシフト [logE]。公表 ISO Speed P の感度点にモデルの応答が
   * 一致するようフィットした導出値。
   */
  speedShiftLog: number;
}

export interface PaperProfile {
  id: string;
  manufacturer: string;
  productName: string;
  type: 'variable-contrast' | 'graded';
  base: 'RC' | 'FB';
  /** 紙白の反射率（候補値） */
  baseReflectance: number;
  /** 号数ごとの応答パラメータ（公表値 + フィットした導出値） */
  grades: PaperGradeParameters[];
  /** メーカー公表の標準処理の目安 */
  recommendedProcess: {
    developer: string;
    developmentTimeSec: number;
    temperatureC: number;
    note: string;
  };
  /** 分光感度（二乳剤の青・緑感度）は未取得 */
  spectralSensitivity: null;
  provenance: string;
}

export const ILFORD_MULTIGRADE_RC_DELUXE: PaperProfile = {
  id: 'ilford-multigrade-rc-deluxe',
  manufacturer: 'ILFORD',
  productName: 'MULTIGRADE RC DELUXE',
  type: 'variable-contrast',
  base: 'RC',
  baseReflectance: 0.87,
  grades: [
    // isoRangeR / isoSpeedP は Ilford 公表値（ISO 6846）。
    // sensitivitySigma / speedShiftLog は公表値へのフィットによる導出値。
    // 公表表には 00 号（R 160 / P 240）もあるが、本アプリでは未対応。
    { grade: 0, isoRangeR: 130, isoSpeedP: 240, sensitivitySigma: 0.389, speedShiftLog: -0.07 },
    { grade: 1, isoRangeR: 110, isoSpeedP: 240, sensitivitySigma: 0.32, speedShiftLog: -0.036 },
    { grade: 2, isoRangeR: 90, isoSpeedP: 240, sensitivitySigma: 0.248, speedShiftLog: 0 },
    { grade: 3, isoRangeR: 70, isoSpeedP: 240, sensitivitySigma: 0.171, speedShiftLog: 0.038 },
    { grade: 4, isoRangeR: 60, isoSpeedP: 220, sensitivitySigma: 0.128, speedShiftLog: 0.021 },
    { grade: 5, isoRangeR: 50, isoSpeedP: 220, sensitivitySigma: 0.076, speedShiftLog: 0.04 },
  ],
  recommendedProcess: {
    developer: 'ILFORD MULTIGRADE developer 1+9',
    developmentTimeSec: 60,
    temperatureC: 20,
    note: 'Ilford 公表の RC 紙標準処理の目安（Multigrade 現像液 1+9、20℃、約 1 分）。停止は水洗または停止浴、定着は Rapid Fixer 1+4 で約 30 秒、水洗は RC 紙のため短時間でよいとされる。',
  },
  spectralSensitivity: null,
  provenance:
    'ILFORD MULTIGRADE RC PAPERS Technical Information（2020 年版）の MULTIGRADE RC DELUXE 行に基づく。ISO Range R と ISO Speed P はメーカー公表値（ISO 6846）。号数ごとの感度分布 σ と速度シフトは、その公表値にモデルの応答曲線をフィットして得た導出値であり精度分類は Experimental。紙白反射率はモデルの候補値。旧 MULTIGRADE IV RC DELUXE の公表表（R 180〜40、P 200/100）とは値が異なるため混同しないこと。',
};

/** 号数パラメータを引く（範囲外は最も近い号数） */
export function gradeParameters(grade: number): PaperGradeParameters {
  const grades = ILFORD_MULTIGRADE_RC_DELUXE.grades;
  let best = grades[0];
  for (const g of grades) {
    if (Math.abs(g.grade - grade) < Math.abs(best.grade - grade)) best = g;
  }
  return best;
}
