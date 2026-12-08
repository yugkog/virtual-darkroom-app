/**
 * 処理レシピ: TRI-X 400 + D-76（原液）/ Large Tank / 20℃
 *
 * F-4017 の特性曲線（400TX 35mm）の測定条件そのもの。
 * Phase 1 の現像モデル校正はこのレシピを対象とする。
 * 撹拌は Large Tank の手順（最初の 15〜30 秒は連続、その後は 1 分ごとに
 * 持ち上げて排水・再浸漬）を、モデルの有効混合としては 60 秒間隔の
 * 間欠撹拌として表す（仕様書 5.7）。
 */
import type { DevelopmentRecipe } from '../types';

export const TRIX400_D76_LARGETANK_20C: DevelopmentRecipe = {
  id: 'trix400-d76-largetank-20c',
  filmId: 'kodak-tri-x-400',
  developerId: 'kodak-d-76',
  dilution: 'stock',
  tank: 'large',
  temperatureC: {
    value: 20,
    accuracy: 'Measured',
    source: 'Kodak F-4017 特性曲線の Process 表記（20°C / 68°F）',
  },
  agitation: {
    method: 'intermittent',
    intervalSec: 60,
    durationSec: 5,
  },
  provenance: [
    {
      title: 'Kodak Professional TRI-X 320 and 400 Films — F-4017',
      url: 'https://kodakprofessional.com/sites/default/files/wysiwyg/pro/resources/f4017_TriX.pdf',
      edition: 'February 2016',
      accuracy: 'Measured',
      note: '特性曲線の条件: D-76, Large Tank; Agitation at 1 minute intervals; 20°C。詳細: research/digitized-data/f4017-trix400-conditions.md',
    },
  ],
  dataVersion: '0.1.0',
};
