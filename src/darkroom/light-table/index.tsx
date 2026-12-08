import { useMemo } from 'react';
import { transmittanceFromDensity } from '../../engine/densitometry';
import { useSession } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';

/** ネガの透過光表示: 透過率 τ = 10^(−D) をそのまま明るさにする（ポジ変換しない） */
const negativeMapper: FieldMapper = (d) => {
  const g = Math.round(255 * clamp01(transmittanceFromDensity(d)));
  return [g, g, g];
};

export function LightTable() {
  const session = useSession();
  const { negativeDensity, latent, devState } = session;

  const stats = useMemo(() => {
    if (!negativeDensity) return null;
    const data = negativeDensity.data;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      if (data[i] < min) min = data[i];
      if (data[i] > max) max = data[i];
      sum += data[i];
    }
    return { min, max, mean: sum / data.length };
  }, [negativeDensity]);

  if (!negativeDensity) {
    return (
      <section>
        <div className="room-header">
          <h2>Light Table</h2>
          <p className="room-role">ネガの観察（透過光）</p>
        </div>
        <p className="room-description">
          まだ確定したネガがありません。
          {latent
            ? devState
              ? ' Wet Bench で現像が進行中です。「現像終了（停止・定着してネガを確定）」を押すと、ここで観察できるようになります。'
              : ' 潜像は形成されています。Wet Bench で現像し、「現像終了」でネガを確定してください。'
            : ' Exposure Bench で画像を読み込んで露光し、Wet Bench で現像・確定してください。'}
        </p>
      </section>
    );
  }

  return (
    <section>
      <div className="room-header">
        <h2>Light Table</h2>
        <p className="room-role">ネガの観察（透過光）</p>
      </div>

      <p className="room-description">
        確定したネガを透過光で表示しています。各画素の明るさは透過率 τ = 10^(−D)
        そのもので、<strong>ポジ変換はしていません</strong>。明るい部分ほど濃度が
        低く、光を通します。
      </p>

      <div className="field-block">
        <div className="lightbox">
          <FieldCanvas field={negativeDensity} map={negativeMapper} />
        </div>
        {stats && (
          <p className="control-note">
            Dmin: <span className="numeric">{stats.min.toFixed(3)}</span> / Dmax:{' '}
            <span className="numeric">{stats.max.toFixed(3)}</span> / 平均 D:{' '}
            <span className="numeric">{stats.mean.toFixed(3)}</span>
            （濃度は未校正の候補パラメータによる計算値）
          </p>
        )}
      </div>
    </section>
  );
}
