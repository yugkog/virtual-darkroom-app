import { useEffect, useRef, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { SessionProvider, useSession } from './app/session';
import type { DarkroomSession } from './app/session';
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
 * 暗室の工程フロー（仕様書 3 / 本人の手描きスケッチ）と工程ページ。
 *
 * トップページはタブ切り替えではなく、1本の縦の流れである。
 * 工程ノードが線で結ばれて上流から下流へ並び、物質（フィルム）は
 * 現在の工程に存在し、工程が完了すると下流へ移動する。
 * 各工程のシートをタップすると、その工程専用のページへ移動する。
 * 作業UIは工程ページ側にあり、トップページは流れと物質の状態を示す入口。
 * Laboratory だけは流れの外の独立した入口として置く。
 *
 * ルーティングはハッシュベース（#/stage/<id>）とする。GitHub Pages の
 * サブパス配信でもサーバー設定なしに動作させるためである。
 */
interface StageDef {
  id: string;
  label: string;
  role: string;
  component: ComponentType;
  /** 実装後に手作業になるまでの間、物質が自動で通過するプレースホルダ工程 */
  transit?: boolean;
  /** プレースホルダ工程の実装予定フェーズ（実装済み工程では undefined） */
  placeholderPhase?: string;
}

const STAGES: StageDef[] = [
  { id: 'film-library', label: 'Film Library', role: 'フィルム・感光材料の保管', component: FilmLibrary },
  { id: 'exposure', label: 'Exposure Bench', role: '画像から仮想フィルムへの露光', component: ExposureBench },
  { id: 'loading', label: 'Loading Room', role: 'フィルムの現像タンクへの装填', component: LoadingRoom, transit: true },
  { id: 'wet-bench', label: 'Wet Bench', role: 'フィルム現像（反応拡散モデル）', component: WetBench },
  { id: 'drying-rack', label: 'Drying Rack', role: '水洗・乾燥', component: DryingRack, transit: true },
  { id: 'light-table', label: 'Light Table', role: 'ネガの観察（透過光）', component: LightTable },
  { id: 'enlarger', label: 'Enlarger', role: '印画紙への焼き付け', component: EnlargerRoom },
  { id: 'print-bath', label: 'Print Bath', role: '印画紙の現像', component: PrintBath },
  { id: 'archive', label: 'Archive', role: 'ネガ・プリント・現像記録の保管', component: ArchiveRoom },
];

/** ノードの状態: 物質との関係で決まる */
type StageStatus = 'waiting' | 'current' | 'active' | 'done';

/**
 * 工程の完了判定はセッションの物質状態に紐づける。
 * - 画像が読み込まれたら Film Library は完了し、物質は Exposure Bench にある
 * - 潜像が形成されたら Exposure Bench は完了し、Loading Room を通過して
 *   物質は Wet Bench へ進む
 * - ネガが確定したら Wet Bench は完了し、Drying Rack を通過して
 *   物質は Light Table へ進む
 * - 分岐で保管されたネガがある間、Archive には物質が存在する
 */
function stageStatus(id: string, s: DarkroomSession): StageStatus {
  switch (id) {
    case 'film-library':
      return s.sourceField ? 'done' : 'current';
    case 'exposure':
      return s.latent ? 'done' : 'active';
    case 'loading':
      return s.loadedIntoTank ? 'done' : s.latent ? 'active' : 'waiting';
    case 'wet-bench':
      return s.negativeDensity
        ? 'done'
        : s.devState || s.filmProcess
          ? 'active'
          : s.latent
            ? 'active'
            : 'waiting';
    case 'drying-rack':
      return s.negativeDensity ? 'done' : 'waiting';
    case 'light-table':
      return s.negativeDensity ? 'active' : 'waiting';
    case 'archive':
      return s.branchNegatives.length > 0 || s.procedures.length > 0 || s.prints.length > 0
        ? 'current'
        : 'waiting';
    case 'enlarger':
      return s.negativeDensity ? 'active' : 'waiting';
    case 'print-bath':
      return s.prints.length > 0 ? 'done' : 'waiting';
    default:
      return 'waiting';
  }
}

const STATUS_LABEL: Record<StageStatus, string> = {
  waiting: '未到達',
  current: '物質あり',
  active: '作業中',
  done: '完了',
};

/** 未到達の工程ページで、物質が届くために必要なことを示す案内 */
function waitingGuidance(id: string): string {
  switch (id) {
    case 'loading':
      return '物質はまだこの工程に到達していません。Exposure Bench で露光して潜像を形成すると、フィルムはここを通過して Wet Bench へ進みます。';
    case 'wet-bench':
      return '物質はまだこの工程に到達していません。先に Exposure Bench で画像を読み込み、露光して潜像を形成してください。';
    case 'drying-rack':
      return '物質はまだこの工程に到達していません。Wet Bench で現像を終了しネガを確定すると、ネガはここを通過して Light Table へ進みます。';
    case 'light-table':
      return '物質はまだこの工程に到達していません。Wet Bench で現像し、「現像終了」でネガを確定すると、ここで観察できるようになります。';
    case 'enlarger':
      return '物質はまだこの工程に到達していません。ネガが確定すると、印画紙への焼き付けの対象になります。';
    case 'print-bath':
      return '物質はまだこの工程に到達していません。Enlarger で印画紙へ焼き付けると、その印画紙がここへ進みます。';
    case 'archive':
      return 'まだ保管された物質はありません。現像の分岐や再露光の際に、確定したネガがここへ自動で保管されます。';
    default:
      return '物質はまだこの工程に到達していません。';
  }
}

function meanOf(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return data.length > 0 ? sum / data.length : 0;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** 完了した工程に残す結果の要約（状態と主要な読み取り値） */
function stageSummary(id: string, s: DarkroomSession): ReactNode {
  switch (id) {
    case 'film-library':
      return s.sourceField ? (
        <>
          読み込み済み: {s.sourceName} /{' '}
          <span className="numeric">
            {s.sourceField.width} × {s.sourceField.height} px
          </span>{' '}
          グリッド。物質は Exposure Bench へ移動しました。
        </>
      ) : null;
    case 'exposure':
      return s.latent ? (
        <>
          潜像形成済み /{' '}
          <span className="numeric">
            {s.latent.developableFraction.width} ×{' '}
            {s.latent.developableFraction.height} px
          </span>{' '}
          / 平均現像可能割合{' '}
          <span className="numeric">
            {meanOf(s.latent.developableFraction.data).toFixed(3)}
          </span>
          。工程ページを開くと再露光できます（確定済みのネガは破棄されず、
          Archive に自動で保管されます）。
        </>
      ) : null;
    case 'loading':
      return '潜像フィルムを現像タンクへ装填しました（プレースホルダ工程のため、現時点では自動で通過します）。';
    case 'wet-bench':
      return s.devState && s.negativeDensity ? (
        <>
          現像確定 / 現像時間{' '}
          <span className="numeric">{formatTime(s.devState.timeSec)}</span> /
          温度{' '}
          <span className="numeric">
            {(s.devState.temperatureK - 273.15).toFixed(1)} ℃
          </span>{' '}
          / 平均 D{' '}
          <span className="numeric">
            {meanOf(s.negativeDensity.data).toFixed(3)}
          </span>
          。ネガは Drying Rack を通過して Light Table へ移動しました。
        </>
      ) : (
        'Archive に保管されたネガを表示しています。'
      );
    case 'drying-rack':
      return '水洗・乾燥を終えました（プレースホルダ工程のため、現時点では自動で通過します）。ネガは Light Table にあります。';
    case 'archive':
      return s.branchNegatives.length > 0
        ? `保管されたネガ ${s.branchNegatives.length} 件`
        : null;
    default:
      return null;
  }
}

/** その工程における物質の姿（シート状オブジェクトの図） */
type SheetVariant = 'film' | 'latent' | 'developing' | 'negative' | 'paper' | 'stored';

function sheetVariant(id: string, s: DarkroomSession): SheetVariant {
  switch (id) {
    case 'exposure':
      return s.latent ? 'latent' : 'film';
    case 'loading':
      return s.latent ? 'latent' : 'film';
    case 'wet-bench':
      if (s.negativeDensity) return 'negative';
      if (s.devState) return 'developing';
      return s.latent ? 'latent' : 'film';
    case 'drying-rack':
      if (s.negativeDensity) return 'negative';
      return s.latent ? 'latent' : 'film';
    case 'light-table':
      return 'negative';
    case 'enlarger':
    case 'print-bath':
      return 'paper';
    case 'archive':
      return 'stored';
    default:
      return 'film';
  }
}

/**
 * スケッチのシート状オブジェクト: 四角いシートと、波打つシートが重なった形。
 * 前面のシートの色が、その工程での物質の状態（未露光／潜像／現像中／ネガ／印画紙）を表す。
 */
function SheetGlyph({ variant }: { variant: SheetVariant }) {
  return (
    <svg
      className={`sheet-glyph sheet-${variant}`}
      viewBox="0 0 48 40"
      width="48"
      height="40"
      aria-hidden="true"
    >
      <path
        className="sheet-wave"
        d="M14 5 C 24 1, 34 9, 46 5 L 46 27 C 34 31, 24 23, 14 27 Z"
      />
      <rect className="sheet-front" x="3" y="11" width="25" height="23" rx="1" />
    </svg>
  );
}

interface FlowNodeProps {
  stage: StageDef;
  step: number;
  status: StageStatus;
  isLast: boolean;
  nodeRef: (el: HTMLElement | null) => void;
  summary: ReactNode;
  sheet: SheetVariant;
}

/**
 * トップページの工程ノード。シートを含む見出し全体が工程ページへの入口で、
 * ノード自体は流れと物質の状態（状態チップ・完了時の要約）だけを示す。
 */
function FlowNode({
  stage,
  step,
  status,
  isLast,
  nodeRef,
  summary,
  sheet,
}: FlowNodeProps) {
  const chipLabel =
    status === 'done' && stage.transit ? '通過' : STATUS_LABEL[status];
  /** 物質がこのノードを離れた（下流の線が「辿った経路」になる） */
  const traveled = status === 'done';

  return (
    <li
      className={`flow-node is-${status}`}
      ref={nodeRef}
      data-stage={stage.id}
    >
      <div className="flow-rail" aria-hidden="true">
        <span className="flow-step numeric">{String(step).padStart(2, '0')}</span>
        {!isLast && (
          <span className={traveled ? 'flow-line is-traveled' : 'flow-line'} />
        )}
      </div>
      <div className="flow-body">
        <a
          className="flow-head flow-link"
          href={`#/stage/${stage.id}`}
          aria-label={`${stage.label} の工程ページを開く`}
        >
          <SheetGlyph variant={sheet} />
          <div className="flow-title">
            <h2>{stage.label}</h2>
            <p className="flow-role">{stage.role}</p>
          </div>
          <span className={`flow-chip is-${status}`}>{chipLabel}</span>
        </a>
        {status === 'done' && summary ? (
          <p className="flow-summary">{summary}</p>
        ) : status === 'waiting' && stage.placeholderPhase ? (
          <p className="flow-summary">
            未実装（プレースホルダ） / 実装予定: {stage.placeholderPhase}
          </p>
        ) : status === 'waiting' ? (
          <p className="flow-summary">物質はまだ到達していません。</p>
        ) : null}
      </div>
    </li>
  );
}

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

/** ハッシュからルートを読む: '' → トップ、#/stage/<id> → 工程ページ、#/lab → Laboratory */
type Route =
  | { kind: 'flow' }
  | { kind: 'stage'; id: string }
  | { kind: 'lab' };

function parseRoute(hash: string): Route {
  const stageMatch = /^#\/stage\/([\w-]+)$/.exec(hash);
  if (stageMatch && STAGES.some((s) => s.id === stageMatch[1])) {
    return { kind: 'stage', id: stageMatch[1] };
  }
  if (hash === '#/lab') return { kind: 'lab' };
  return { kind: 'flow' };
}

function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(typeof window === 'undefined' ? '' : window.location.hash),
  );
  useEffect(() => {
    const onChange = () =>
      setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

/** トップページ: 工程の縦フロー（入口） */
function FlowPage() {
  const session = useSession();
  const nodeRefs = useRef(new Map<string, HTMLElement | null>());

  const statuses = STAGES.map((stage) => stageStatus(stage.id, session));
  /** 物質が現在いる工程（作業中があればそれ、なければ物質ありの工程） */
  const activeStageId =
    STAGES[statuses.findIndex((st) => st === 'active')]?.id ??
    STAGES[statuses.findIndex((st) => st === 'current')]?.id ??
    null;

  // 物質が下流へ移動したら、画面もそのノードへ追随する
  useEffect(() => {
    if (!activeStageId) return;
    const el = nodeRefs.current.get(activeStageId);
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }, [activeStageId]);

  return (
    <main className="flow-main">
      <ol className="flow">
        {STAGES.map((stage, i) => (
          <FlowNode
            key={stage.id}
            stage={stage}
            step={i + 1}
            status={statuses[i]}
            isLast={i === STAGES.length - 1}
            nodeRef={(el) => {
              nodeRefs.current.set(stage.id, el);
            }}
            summary={stageSummary(stage.id, session)}
            sheet={sheetVariant(stage.id, session)}
          />
        ))}
      </ol>

      <section className="lab-entry">
        <p className="lab-entry-note">
          流れの外 — 工程には属さない研究モードへの独立した入口
        </p>
        <a className="lab-entry-link" href="#/lab">
          <span className="lab-entry-title">Laboratory</span>
          <span className="lab-entry-role">物理現象の観察・実験</span>
        </a>
      </section>
    </main>
  );
}

/** 工程ページ: 戻る導線 + 物質の到達状態の案内 + その工程の作業UI */
function StagePage({ stage, step }: { stage: StageDef; step: number }) {
  const session = useSession();
  const status = stageStatus(stage.id, session);
  const StageComponent = stage.component;

  // ページへ移動したら先頭から表示する
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [stage.id]);

  return (
    <main className="stage-main">
      <div className="page-bar">
        <a className="page-back" href="#/">
          ← 工程フローへ戻る
        </a>
        <span className="page-bar-label numeric">
          {String(step).padStart(2, '0')} / {stage.label}
        </span>
        <span className={`flow-chip is-${status}`}>
          {status === 'done' && stage.transit ? '通過' : STATUS_LABEL[status]}
        </span>
      </div>

      {status === 'waiting' && (
        <p className="page-notice">{waitingGuidance(stage.id)}</p>
      )}

      <div className="stage-body">
        <StageComponent />
      </div>
    </main>
  );
}

/** Laboratory ページ（流れの外） */
function LabPage() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <main className="stage-main">
      <div className="page-bar">
        <a className="page-back" href="#/">
          ← 工程フローへ戻る
        </a>
        <span className="page-bar-label">Laboratory</span>
      </div>
      <div className="stage-body">
        <Laboratory />
      </div>
    </main>
  );
}

/** IndexedDB から作業状態を復元した際の通知（失われたデータの明示を含む） */
function RestoredNotice() {
  const session = useSession();
  if (!session.restoredNotice) return null;
  return (
    <div className="storage-notice" role="status">
      <p>{session.restoredNotice}</p>
      <div className="storage-notice-actions">
        <button
          type="button"
          className="bench-button"
          onClick={() => session.clearStoredSession()}
        >
          保存した作業を消去する
        </button>
        <button
          type="button"
          className="bench-button"
          onClick={() => session.dismissRestoredNotice()}
        >
          閉じる
        </button>
      </div>
    </div>
  );
}

function DarkroomShell() {
  const route = useHashRoute();

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-title">
          <h1>VIRTUAL DARKROOM</h1>
          <p className="app-subtitle">物理ベース写真現像シミュレーター</p>
        </div>
        <MaterialReadout />
      </header>

      <RestoredNotice />

      {route.kind === 'stage' ? (
        <StagePage
          stage={STAGES.find((s) => s.id === route.id) ?? STAGES[0]}
          step={(STAGES.findIndex((s) => s.id === route.id) ?? 0) + 1}
        />
      ) : route.kind === 'lab' ? (
        <LabPage />
      ) : (
        <FlowPage />
      )}

      <footer className="app-footer">
        <p>
          Phase 1 — 触れるプロトタイプ（Exposure Bench / Wet Bench / Light
          Table）。トップページは工程の縦フローで、物質は工程の完了に合わせて
          下流へ移動します。各工程のシートを開くと、その工程のページへ移動します。
          物理モデルは近似・実験的モデルであり、表示される数値は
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
