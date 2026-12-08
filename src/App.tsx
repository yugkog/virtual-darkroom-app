import { useState } from 'react';
import { SessionProvider } from './app/session';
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

/** 暗室の作業空間（仕様書 3） */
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

export default function App() {
  const [activeRoom, setActiveRoom] = useState<RoomId>('film-library');
  const ActiveComponent = ROOMS.find((r) => r.id === activeRoom)?.component ?? FilmLibrary;

  return (
    <SessionProvider>
      <div className="app">
        <header className="app-header">
          <h1>VIRTUAL DARKROOM</h1>
          <p className="app-subtitle">物理ベース写真現像シミュレーター</p>
        </header>
        <div className="app-body">
          <nav className="room-nav" aria-label="作業空間">
            <ul>
              {ROOMS.map((room) => (
                <li key={room.id}>
                  <button
                    type="button"
                    className={room.id === activeRoom ? 'nav-item is-active' : 'nav-item'}
                    aria-current={room.id === activeRoom ? 'page' : undefined}
                    onClick={() => setActiveRoom(room.id)}
                  >
                    {room.label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <main className="room-main">
            <ActiveComponent />
          </main>
        </div>
        <footer className="app-footer">
          <p>
            Phase 1 — 触れるプロトタイプ（Exposure Bench / Wet Bench / Light Table）。
            物理モデルは近似・実験的モデルであり、表示される数値は
            メーカー公表値または未校正の候補値です。他の空間はプレースホルダです。
          </p>
        </footer>
      </div>
    </SessionProvider>
  );
}
