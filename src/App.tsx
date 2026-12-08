import { useState } from 'react';
import { SessionProvider, useSession } from './app/session';
import { FilmLibrary } from './darkroom/film-library';
import { ExposureBench } from './darkroom/exposure';
import { LoadingRoom } from './darkroom/loading';
import { WetBench } from './darkroom/wet-bench';
import { DryingRack } from './darkroom/drying-rack';
import { LightTable } from './darkroom/light-table';
import { EnlargerRoom } from './darkroom/enlarger';
import { PrintBath } from './darkroom/print-bath';
import { ArchiveRoom } from './darkroom/archive';
import { Laboratory } from './darkroom/laboratory';

/**
 * 暗室の作業空間（仕様書 3）。
 * 並びは工程の順序そのもの: フィルムはこの順にステーションを移動する。
 */
const ROOMS = [
  { id: 'film-library', label: 'Film Library', component: FilmLibrary },
  { id: 'exposure', label: 'Exposure Bench', component: ExposureBench },
  { id: 'loading', label: 'Loading Room', component: LoadingRoom },
  { id: 'wet-bench', label: 'Wet Bench', component: WetBench },
  { id: 'drying-rack', label: 'Drying Rack', component: DryingRack },
  { id: 'light-table', label: 'Light Table', component: LightTable },
  { id: 'enlarger', label: 'Enlarger', component: EnlargerRoom },
  { id: 'print-bath', label: 'Print Bath', component: PrintBath },
  { id: 'archive', label: 'Archive', component: ArchiveRoom },
  { id: 'laboratory', label: 'Laboratory', component: Laboratory },
] as const;

type RoomId = (typeof ROOMS)[number]['id'];

/**
 * 銘板バーの状態読み取り: いま暗室の中にどの物質が、どの状態であるか。
 * 物体の継続的存在（仕様書 7 / Flow UI）を、作業台の表示として示す。
 */
function MaterialReadout() {
  const { sourceName, latent, devState, negativeDensity } = useSession();

  let state = 'フィルムなし';
  if (negativeDensity) state = 'ネガ確定';
  else if (devState) state = '現像工程内';
  else if (latent) state = '潜像あり';
  else if (sourceName) state = '画像読み込み済み';

  return (
    <p className="material-readout" aria-live="polite">
      <span
        className={
          devState && !negativeDensity
            ? 'state-lamp is-live'
            : 'state-lamp'
        }
        aria-hidden="true"
      />
      <span className="material-readout-label">フィルムの状態</span>
      <span className="material-readout-value">{state}</span>
      {sourceName && (
        <span className="material-readout-source">{sourceName}</span>
      )}
    </p>
  );
}

function DarkroomShell() {
  const [activeRoom, setActiveRoom] = useState<RoomId>('film-library');
  const ActiveComponent =
    ROOMS.find((r) => r.id === activeRoom)?.component ?? FilmLibrary;

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-title">
          <h1>VIRTUAL DARKROOM</h1>
          <p className="app-subtitle">物理ベース写真現像シミュレーター</p>
        </div>
        <MaterialReadout />
      </header>
      <div className="app-body">
        <nav className="room-nav" aria-label="作業空間">
          <ol>
            {ROOMS.map((room, i) => (
              <li key={room.id}>
                <button
                  type="button"
                  className={
                    room.id === activeRoom ? 'nav-item is-active' : 'nav-item'
                  }
                  aria-current={room.id === activeRoom ? 'page' : undefined}
                  onClick={() => setActiveRoom(room.id)}
                >
                  <span className="nav-step numeric">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="nav-label">{room.label}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <main className="room-main">
          <ActiveComponent />
        </main>
      </div>
      <footer className="app-footer">
        <p>
          Phase 1 — 触れるプロトタイプ（Exposure Bench / Wet Bench / Light
          Table）。 物理モデルは近似・実験的モデルであり、表示される数値は
          メーカー公表値または未校正の候補値です。他の空間はプレースホルダです。
        </p>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <DarkroomShell />
    </SessionProvider>
  );
}
