/**
 * Kodak Professional TRI-X 400
 *
 * 出典は Kodak F-4017 (February 2016)。
 * 特性曲線・分光感度・MTF は Phase 0 でデジタイズ済み（印刷グラフからの
 * 読み取り値。Kodak の生測定データではない）。数値データ本体は
 * kodak-tri-x-400-data.ts（CSV から生成）に置く。
 * 未取得の項目は null のままとし、推測値で埋めない（仕様書 2.3）。
 */
import type { FilmProfile } from '../types';
import {
  TRI_X_400_D76_CURVE_6MIN,
  TRI_X_400_D76_CURVE_8MIN,
  TRI_X_400_D76_CURVE_10MIN,
  TRI_X_400_D76_CURVE_12MIN,
  TRI_X_400_MTF_FREQUENCY,
  TRI_X_400_MTF_RESPONSE_PERCENT,
  TRI_X_400_SPECTRAL_LOG_SENSITIVITY_D1_0,
  TRI_X_400_SPECTRAL_WAVELENGTH_NM,
} from './kodak-tri-x-400-data';

const F4017 = {
  title: 'Kodak Professional TRI-X 320 and 400 Films — F-4017',
  url: 'https://kodakprofessional.com/sites/default/files/wysiwyg/pro/resources/f4017_TriX.pdf',
  edition: 'February 2016',
  accuracy: 'Measured' as const,
  note: 'メーカー公開データシート。特性曲線は p.8（D-76, Large Tank, 20℃, 6/8/10/12分）、分光感度と MTF は p.7。',
};

const CURVE_PROVENANCE = {
  title: 'F-4017 特性曲線（400TX 35mm, D-76, Large Tank, 撹拌1分間隔, 20°C, Diffuse visual）のデジタイズ',
  url: F4017.url,
  edition: 'February 2016',
  accuracy: 'Measured' as const,
  note: '印刷グラフからの読み取り値（採用範囲 logE −2.70〜+0.30、推定誤差 density ±0.03 / logE ±0.02）。趾部（logE < −2.70）は未抽出。詳細: research/digitized-data/f4017-trix400-conditions.md',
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
  // 分光感度: 値は資料の LOG SENSITIVITY（指定濃度を得るのに必要な露光量
  // [erg/cm²] の逆数の常用対数）そのもの。線形感度ではない（docs/material-data-schema.md の決定）。
  // ここには D = 1.0 > Gross Fog の曲線を置く。D = 0.3 の曲線はデータファイル側に保持。
  spectralSensitivity: {
    wavelengthNm: TRI_X_400_SPECTRAL_WAVELENGTH_NM,
    sensitivity: TRI_X_400_SPECTRAL_LOG_SENSITIVITY_D1_0,
    provenance: {
      title: 'F-4017 分光感度曲線（D = 1.0 > Gross Fog, Effective Exposure 0.5 sec., Diffuse Visual）のデジタイズ',
      url: F4017.url,
      edition: 'February 2016',
      accuracy: 'Measured',
      note: '採用範囲 300〜630 nm（推定誤差 ±0.03 log）。640 nm 以降の急落部は未抽出。詳細: research/digitized-data/f4017-trix400-mtf-spectral-conditions.md',
    },
  },
  characteristicCurves: [
    { developerId: 'kodak-d-76', temperatureC: 20, timeMin: 6, points: TRI_X_400_D76_CURVE_6MIN, provenance: CURVE_PROVENANCE },
    { developerId: 'kodak-d-76', temperatureC: 20, timeMin: 8, points: TRI_X_400_D76_CURVE_8MIN, provenance: CURVE_PROVENANCE },
    { developerId: 'kodak-d-76', temperatureC: 20, timeMin: 10, points: TRI_X_400_D76_CURVE_10MIN, provenance: CURVE_PROVENANCE },
    { developerId: 'kodak-d-76', temperatureC: 20, timeMin: 12, points: TRI_X_400_D76_CURVE_12MIN, provenance: CURVE_PROVENANCE },
  ],
  // RMS Granularity は F-4017 の数値だが、現像条件は HC-110 (Dilution B) で
  // D-76 ではない。条件を取り違えないよう出典側に明記する。
  rmsGranularity: {
    value: 17,
    accuracy: 'Measured',
    source: 'Kodak F-4017 IMAGE STRUCTURE 表（Diffuse RMS Granularity）',
    note: '現像条件は HC-110 (Dilution B), 20°C（D-76 ではない）。net diffuse density 1.0、48 µm アパーチャ、12倍で読み取り。',
  },
  // MTF の response は資料の表記どおり % で保持する（docs/material-data-schema.md の決定）。
  mtf: {
    spatialFrequencyLpMm: TRI_X_400_MTF_FREQUENCY,
    response: TRI_X_400_MTF_RESPONSE_PERCENT,
    provenance: {
      title: 'F-4017 MTF 曲線（D-76, Large Tank, Diffuse Visual）のデジタイズ',
      url: F4017.url,
      edition: 'February 2016',
      accuracy: 'Measured',
      note: '採用範囲 2.5〜65 cycles/mm（推定誤差 ±3〜5 ポイント）。描画終端（約68）付近は未採用。詳細: research/digitized-data/f4017-trix400-mtf-spectral-conditions.md',
    },
  },
  recommendedDeveloperIds: ['kodak-d-76'],
  emulsionStructure:
    '白黒パンクロマチック乳剤（単層表記は簡略化。実際の層構成は Phase 0 で資料確認する）',
  provenance: [F4017],
  dataVersion: '0.1.0',
};
