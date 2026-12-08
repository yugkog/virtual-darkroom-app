import { RoomPlaceholder } from '../RoomPlaceholder';
import { useSession } from '../../app/session';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function ArchiveRoom() {
  const session = useSession();
  const { branchNegatives, devState, setNegativeDensity } = session;

  return (
    <>
      <RoomPlaceholder
        title="Archive"
        role="ネガ・プリント・現像記録の保管"
        description="制作物と制作履歴を蓄積する実験ノート。現像液・温度・時間・露光量・撹拌履歴を記録し、条件を変えた再実験に使える。"
        phase="Phase 3"
        step={9}
      />
      {branchNegatives.length > 0 && (
        <div className="archive-list">
          <h3>保管されたネガ（潜像からの分岐）</h3>
          <p className="control-note">
            分岐のたびに確定ネガが独立したオブジェクトとして保管されます。
            条件を変えた現像試行と比較するための記録です（仕様書 2.2）。
          </p>
          <ul>
            {branchNegatives.map((neg) => (
              <li key={neg.id} className="archive-item">
                <span className="archive-item-label">ネガ #{neg.id}</span>
                <span className="archive-item-readings numeric">
                  現像 {formatTime(neg.devTimeSec)} /{' '}
                  {(neg.temperatureK - 273.15).toFixed(1)} ℃ / 平均 D{' '}
                  {neg.meanDensity.toFixed(3)}
                </span>
                <button
                  type="button"
                  className="bench-button"
                  onClick={() => setNegativeDensity(neg.density)}
                  disabled={devState !== null}
                >
                  Light Table で観察する
                </button>
              </li>
            ))}
          </ul>
          {devState !== null && (
            <p className="control-note">
              現像が進行中のため、保管ネガの呼び出しはできません。
              現像を終了するかリセットすると呼び出せます。
            </p>
          )}
        </div>
      )}
    </>
  );
}
