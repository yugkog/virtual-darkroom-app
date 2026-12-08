/**
 * Kodak Professional TRI-X 400
 *
 * 初期データスタブ。出典は Kodak F-4017 (February 2016)。
 * 特性曲線等の数値データは Phase 0 でデジタイズするまでは未投入であり、
 * ここにある数値は「メーカー公表の公称値」か「未取得 (null)」のみ。
 * 推測値・未校正値を実測値として扱わないこと（仕様書 2.3 / 5.6）。
 */
import type { FilmProfile } from '../types';

const F4017 = {
  title: 'Kodak Professional TRI-X 320 and 400 Films — F-4017',
  url: 'https://kodakprofessional.com/sites/default/files/wysiwyg/pro/resources/f4017_TriX.pdf',
  edition: 'February 2016',
  accuracy: 'Measured' as const,
  note: 'メーカー公開データシート。特性曲線は p.8 に掲載（D-76, 20℃, 6/8/10/12分）。デジタイズは Phase 0 の作業項目。',
};

export const KODAK_TRI_X_400: FilmProfile = {
  id: 'kodak-tri-x-400',
  manufacturer: 'Kodak',
  productName: 'Professional TRI-X 400',
  generation: null, // 世代情報は未確認のため null
  type: 'bw-negative',
  iso: {
    value: 400,
    accuracy: 'Measured',
    source: 'Kodak F-4017（公称感度 EI 400）',
  },
  formats: ['135-36', '120', '4x5'],
  // TODO(Phase 0): F-4017 の分光感度曲線をデジタイズして投入する
  spectralSensitivity: null,
  // TODO(Phase 0): F-4017 p.8 の特性曲線（6/8/10/12分）をデジタイズして投入する。
  // 未デジタイズのため空配列。曲線データなしに校正済みとは言えない。
  characteristicCurves: [],
  // TODO(Phase 0): F-4017 記載の RMS Granularity 値を確認して投入する（現在は未取得）
  rmsGranularity: null,
  // TODO(Phase 0): MTF 曲線をデジタイズして投入する
  mtf: null,
  recommendedDeveloperIds: ['kodak-d-76'],
  emulsionStructure:
    '白黒パンクロマチック乳剤（単層表記は簡略化。実際の層構成は Phase 0 で資料確認する）',
  provenance: [F4017],
  dataVersion: '0.0.1-stub',
};
