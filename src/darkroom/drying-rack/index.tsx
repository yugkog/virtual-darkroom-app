import { useState } from 'react';
import { DEFAULT_BATH_PARAMETERS } from '../../engine/chemistry';
import { useSession } from '../../app/session';

/**
 * Drying Rack（Phase 3）: 水洗の追加と乾燥。
 * 残留薬品は水洗時間に対して指数減衰する（Wet Bench の水洗モデルと
 * 同じ時定数）。乾燥は含水量の減衰として扱い、乾燥完了は
 * Archive の記録に残る。いずれも表示上の演出ではなく、
 * 記録される状態量を更新する操作である。
 */

/** 含水量の乾燥時定数 [min]（候補値・未校正） */
const DRY_TIME_CONSTANT_MIN = 20;

export function DryingRack() {
  const session = useSession();
  const info = session.negativeInfo;
  const [moisture, setMoisture] = useState(1);

  const extraWashCurrent = (minutes: number) => {
    if (!info) return;
    const factor = Math.exp(
      (-minutes * 60) / DEFAULT_BATH_PARAMETERS.washTimeConstantSec,
    );
    session.setNegativeInfo({
      ...info,
      washSec: info.washSec + minutes * 60,
      residualChemistry: info.residualChemistry * factor,
    });
  };

  const extraWashArchived = (id: number, current: number, minutes: number) => {
    const factor = Math.exp(
      (-minutes * 60) / DEFAULT_BATH_PARAMETERS.washTimeConstantSec,
    );
    session.updateArchivedNegative(id, {
      residualChemistry: current * factor,
    });
  };

  const dry = (minutes: number) => {
    setMoisture((m) => m * Math.exp(-minutes / DRY_TIME_CONSTANT_MIN));
  };

  const hasCurrent = session.negativeDensity !== null && info !== null;
  const archived = session.branchNegatives;

  return (
    <section>
      <div className="room-header">
        <h2>Drying Rack</h2>
        <p className="room-role">水洗・乾燥</p>
      </div>

      <p className="room-description">
        確定したネガの追加水洗と乾燥を行います。残留薬品レベルは
        水洗時間に対して指数減衰します（時定数{' '}
        {DEFAULT_BATH_PARAMETERS.washTimeConstantSec} 秒、Wet Bench の
        水洗モデルと同一）。乾燥は含水量の減衰（時定数{' '}
        {DRY_TIME_CONSTANT_MIN} 分、候補値）として記録します。
        残留薬品が多いネガは保存性に影響する可能性があるため、
        記録として残ります。
      </p>

      {!hasCurrent && archived.length === 0 && (
        <p className="room-description">
          まだ確定したネガがありません。Wet Bench で現像を確定すると、
          ここで追加水洗と乾燥ができます。
        </p>
      )}

      {hasCurrent && info && (
        <div className="bench-controls">
          <h3>現在のネガ</h3>
          <div className="control-row">
            <span className="control-note">
              残留薬品レベル:{' '}
              <span className="numeric">{info.residualChemistry.toFixed(3)}</span>
              {' / '}水洗累計:{' '}
              <span className="numeric">{Math.round(info.washSec)} 秒</span>
              {' / '}含水量:{' '}
              <span className="numeric">{moisture.toFixed(2)}</span>
              {moisture < 0.05 && '（乾燥完了の目安以下）'}
            </span>
          </div>
          <div className="control-row">
            <button type="button" className="bench-button" onClick={() => extraWashCurrent(5)}>
              追加水洗 +5 分
            </button>
            <button type="button" className="bench-button" onClick={() => dry(10)}>
              乾燥 +10 分
            </button>
            <button type="button" className="bench-button" onClick={() => dry(30)}>
              乾燥 +30 分
            </button>
          </div>
          {info.residualChemistry > 0.2 && (
            <p className="control-error">
              残留薬品レベルが 0.2 を超えています。追加水洗を推奨します
              （保存性のため）。
            </p>
          )}
        </div>
      )}

      {archived.length > 0 && (
        <div className="archive-list">
          <h3>Archive のネガの水洗・乾燥</h3>
          <ul>
            {archived.map((n) => (
              <li key={n.id} className="archive-item">
                <span className="archive-item-label">ネガ #{n.id}</span>
                <span className="archive-item-readings numeric">
                  残留薬品 {(n.residualChemistry ?? 0).toFixed(3)} / 乾燥{' '}
                  {n.dried ? '完了' : '未了'}
                </span>
                <button
                  type="button"
                  className="bench-button"
                  onClick={() => extraWashArchived(n.id, n.residualChemistry ?? 0, 5)}
                >
                  追加水洗 +5 分
                </button>
                <button
                  type="button"
                  className="bench-button"
                  onClick={() => session.updateArchivedNegative(n.id, { dried: true })}
                  disabled={n.dried}
                >
                  乾燥を完了する
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
