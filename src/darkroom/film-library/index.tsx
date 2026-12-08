import { KODAK_TRI_X_400 } from '../../materials/films/kodak-tri-x-400';
import {
  TRI_X_400_SPECTRAL_LOG_SENSITIVITY_D0_3,
  TRI_X_400_SPECTRAL_WAVELENGTH_NM,
} from '../../materials/films/kodak-tri-x-400-data';
import { TRIX400_D76_LARGETANK_CALIBRATION } from '../../engine/chemistry/calibration';

/**
 * Film Library（Phase 3）: 保管しているフィルムの性質を表示する。
 * 表示する数値はすべて材料データ（F-4017 デジタイズ済み）そのもので、
 * ここで新たに推測した値は混ぜない。未取得の項目は未取得と明示する。
 */

interface Series {
  label: string;
  color: string;
  points: [number, number][];
}

const SERIES_COLORS = ['#c58a2e', '#7fa3c0', '#9dc08b', '#c08552'];

function LineChart({
  series,
  xMin,
  xMax,
  yMin,
  yMax,
  xLabel,
  yLabel,
}: {
  series: Series[];
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  xLabel: string;
  yLabel: string;
}) {
  const W = 640;
  const H = 240;
  const PAD = { l: 44, r: 10, t: 10, b: 28 };
  const sx = (x: number) =>
    PAD.l + ((x - xMin) / (xMax - xMin)) * (W - PAD.l - PAD.r);
  const sy = (y: number) =>
    H - PAD.b - ((y - yMin) / (yMax - yMin)) * (H - PAD.t - PAD.b);
  const xTicks = 5;
  const yTicks = 4;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="data-chart" role="img">
        {Array.from({ length: xTicks + 1 }, (_, i) => {
          const v = xMin + ((xMax - xMin) * i) / xTicks;
          return (
            <g key={`x${i}`}>
              <line x1={sx(v)} y1={PAD.t} x2={sx(v)} y2={H - PAD.b} className="chart-grid" />
              <text x={sx(v)} y={H - 10} className="chart-tick" textAnchor="middle">
                {v.toFixed(1)}
              </text>
            </g>
          );
        })}
        {Array.from({ length: yTicks + 1 }, (_, i) => {
          const v = yMin + ((yMax - yMin) * i) / yTicks;
          return (
            <g key={`y${i}`}>
              <line x1={PAD.l} y1={sy(v)} x2={W - PAD.r} y2={sy(v)} className="chart-grid" />
              <text x={PAD.l - 6} y={sy(v) + 3} className="chart-tick" textAnchor="end">
                {v.toFixed(1)}
              </text>
            </g>
          );
        })}
        {series.map((s) => (
          <polyline
            key={s.label}
            points={s.points.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' ')}
            fill="none"
            stroke={s.color}
            strokeWidth={1.6}
          />
        ))}
        <text x={W - PAD.r} y={H - 10} className="chart-tick" textAnchor="end">
          {xLabel}
        </text>
        <text x={PAD.l - 6} y={PAD.t + 4} className="chart-tick" textAnchor="end">
          {yLabel}
        </text>
      </svg>
      <p className="control-note">
        {series.map((s) => (
          <span key={s.label} style={{ marginRight: 14 }}>
            <span style={{ color: s.color }}>―</span> {s.label}
          </span>
        ))}
      </p>
    </div>
  );
}

export function FilmLibrary() {
  const film = KODAK_TRI_X_400;
  const cal = TRIX400_D76_LARGETANK_CALIBRATION;

  const curveSeries: Series[] = film.characteristicCurves.map((c, i) => ({
    label: `D-76 / 20℃ / ${c.timeMin} 分`,
    color: SERIES_COLORS[i % SERIES_COLORS.length],
    points: c.points.map((p) => [p.logExposure, p.density] as [number, number]),
  }));

  const spectralSeries: Series[] = [
    {
      label: 'D = 1.0 > Gross Fog',
      color: SERIES_COLORS[0],
      points: (film.spectralSensitivity?.wavelengthNm ?? []).map(
        (w, i) => [w, film.spectralSensitivity!.sensitivity[i]] as [number, number],
      ),
    },
    {
      label: 'D = 0.3 > Gross Fog',
      color: SERIES_COLORS[1],
      points: TRI_X_400_SPECTRAL_WAVELENGTH_NM.map(
        (w, i) => [w, TRI_X_400_SPECTRAL_LOG_SENSITIVITY_D0_3[i]] as [number, number],
      ),
    },
  ];

  const mtfSeries: Series[] = film.mtf
    ? [
        {
          label: 'MTF response [%]',
          color: SERIES_COLORS[0],
          points: film.mtf.spatialFrequencyLpMm.map(
            (f, i) => [f, film.mtf!.response[i]] as [number, number],
          ),
        },
      ]
    : [];

  return (
    <section>
      <div className="room-header">
        <h2>Film Library</h2>
        <p className="room-role">フィルム・感光材料の保管</p>
      </div>

      <p className="room-description">
        保管中のフィルムは {film.manufacturer} {film.productName} です。
        ここに表示する曲線は Kodak F-4017（February 2016）の印刷グラフを
        デジタイズした実データで、推測で補った値は含みません。
        取得できていない項目は未取得と明示します。
      </p>

      <div className="bench-controls">
        <div className="control-row">
          <span className="control-note">
            ISO <span className="numeric">{film.iso.value}</span>（{film.iso.source}）/
            判型 {film.formats.join(' / ')} / 種別 白黒ネガ
          </span>
        </div>
        <div className="control-row">
          <span className="control-note">
            RMS Granularity: <span className="numeric">{film.rmsGranularity?.value}</span>
            （{film.rmsGranularity?.note}）
          </span>
        </div>
        <div className="control-row">
          <span className="control-note">乳剤: {film.emulsionStructure}</span>
        </div>
        <div className="control-row">
          <span className="accuracy-badge">
            現像モデル校正: 精度分類 {cal.accuracy}（F-4017 実測 244 点への
            フィット RMSE {cal.fit.rmse.toFixed(3)} / 最大誤差{' '}
            {cal.fit.maxAbsError.toFixed(3)}。デジタイズ誤差 ±0.03 を上回るため
            Calibrated とはしていません）
          </span>
        </div>
      </div>

      <div className="field-block">
        <h3>特性曲線（H&amp;D Curve）— D-76 / Large Tank / 20℃</h3>
        <LineChart
          series={curveSeries}
          xMin={-2.7}
          xMax={0.3}
          yMin={0}
          yMax={2.4}
          xLabel="log E"
          yLabel="D"
        />
        <p className="control-note">
          {film.characteristicCurves[0]?.provenance.note}
          特性曲線は現像モデルの校正・検証専用で、物理現像の計算に
          重ねて適用することはありません（仕様書 5.6）。
        </p>
      </div>

      <div className="field-block">
        <h3>分光感度（LOG SENSITIVITY）</h3>
        <LineChart
          series={spectralSeries}
          xMin={300}
          xMax={630}
          yMin={1}
          yMax={2.9}
          xLabel="nm"
          yLabel="log"
        />
        <p className="control-note">
          {film.spectralSensitivity?.provenance.note}
          値は線形感度ではなく、指定濃度を得るのに必要な露光量の逆数の
          常用対数です。現在のモノクロモデルでは輝度のみを扱うため、
          この曲線はまだ露光計算には使っていません（カラーは Phase 6）。
        </p>
      </div>

      <div className="field-block">
        <h3>MTF</h3>
        <LineChart
          series={mtfSeries}
          xMin={0}
          xMax={70}
          yMin={0}
          yMax={120}
          xLabel="cycles/mm"
          yLabel="%"
        />
        <p className="control-note">
          {film.mtf?.provenance.note}
          現在のシミュレーション解像度では MTF の効果は計算に含めていません
          （記録として保持）。
        </p>
      </div>
    </section>
  );
}
