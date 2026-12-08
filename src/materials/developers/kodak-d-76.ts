/**
 * Kodak D-76 Developer
 *
 * 初期データスタブ。最初の校正対象の組み合わせ（TRI-X 400 + D-76, 20℃）。
 * 反応パラメータは未校正であり、ここには公称の処理条件のみを置く。
 * 現像時間の表は F-4017 側の資料に基づくため、Phase 0 でデジタイズ時に検証する。
 */
import type { DeveloperProfile } from '../types';

export const KODAK_D_76: DeveloperProfile = {
  id: 'kodak-d-76',
  manufacturer: 'Kodak',
  productName: 'D-76 Developer',
  chemistryFamily: 'メトール–ハイドロキノン (MQ) 系',
  standardDilutions: ['stock', '1+1'],
  standardTemperatureC: {
    value: 20,
    accuracy: 'Measured',
    source: 'Kodak F-4017（TRI-X の標準処理温度 20℃ / 68°F）',
    note: '公称の標準処理温度。反応速度の温度依存性（Arrhenius 係数）は未校正。',
  },
  provenance: [
    {
      title: 'Kodak Professional TRI-X 320 and 400 Films — F-4017',
      url: 'https://kodakprofessional.com/sites/default/files/wysiwyg/pro/resources/f4017_TriX.pdf',
      edition: 'February 2016',
      accuracy: 'Measured',
      note: 'D-76 現像条件の参照元。現像液自体の技術資料は Phase 0 で別途収集する。',
    },
  ],
  dataVersion: '0.0.1-stub',
};
