/**
 * ILFORD MULTIGRADE RC DELUXE — 印画紙の材料データ
 *
 * 出典: ILFORD MULTIGRADE RC DELUXE Technical Information（Ilford 公表資料）。
 * 号数によるコントラスト可変（バリアブルコントラスト）・レジン
 * コーテッド紙であること、Multigrade 現像液での標準処理時間の目安は
 * 公表情報に基づく。一方、シミュレーションで使う号数ごとの感度・
 * コントラストの数値パラメータは、メーカーが機械可読な形では
 * 公表していないため、モデルの候補値として置き、精度分類を
 * Experimental と明記する。取得できない数値は推測で埋めない方針に
 * 沿い、未取得の項目は null のままにする。
 */

export interface PaperGradeParameters {
  /** 号数（0 = 軟調側 … 5 = 硬調側。00 は 0 よりさらに軟調） */
  grade: number;
  /**
   * 感度分布の広がり σ（対数正規）。小さいほどコントラストが高い。
   * モデルの候補値であり、メーカー公表値ではない。
   */
  sensitivitySigma: number;
  /** 速度点のシフト [logE]。大きいほど高感度。モデルの候補値。 */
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
  /** 号数ごとの応答パラメータ（モデルの候補値） */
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
    { grade: 0, sensitivitySigma: 1.05, speedShiftLog: 0.1 },
    { grade: 1, sensitivitySigma: 0.9, speedShiftLog: 0.05 },
    { grade: 2, sensitivitySigma: 0.78, speedShiftLog: 0 },
    { grade: 3, sensitivitySigma: 0.66, speedShiftLog: -0.05 },
    { grade: 4, sensitivitySigma: 0.56, speedShiftLog: -0.1 },
    { grade: 5, sensitivitySigma: 0.47, speedShiftLog: -0.15 },
  ],
  recommendedProcess: {
    developer: 'ILFORD MULTIGRADE developer 1+9',
    developmentTimeSec: 60,
    temperatureC: 20,
    note: 'Ilford 公表の RC 紙標準処理の目安（Multigrade 現像液 1+9、20℃、約 1 分）。停止は水洗または停止浴、定着は Rapid Fixer 1+4 で約 30 秒、水洗は RC 紙のため短時間でよいとされる。',
  },
  spectralSensitivity: null,
  provenance:
    'ILFORD MULTIGRADE RC DELUXE Technical Information（March 2020）に基づく。号数パラメータと紙白反射率はモデルの候補値（Experimental）であり、メーカーの機械可読な公表値ではない。',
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
