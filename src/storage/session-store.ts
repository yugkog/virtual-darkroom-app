/**
 * セッション状態の永続化（IndexedDB）。
 *
 * 暗室の作業状態（物質オブジェクト・手順記録・Archive・工程の進行）を
 * ブラウザ内ストレージに保存し、再訪時に復元する。保存対象は
 * プレビュー解像度のフィールドと全ての記録類であり、以下は容量の
 * 都合で保存対象外とする:
 * - フル解像度の輝度フィールド（4000 × 3000 の Float32 で約 48 MB。
 *   書き出し時の本計算の入力）。保存時は寸法だけを記録し、復元時に
 *   「再読み込みが必要」であることを UI で明示する。
 * - デコード済みシーンリニア RGB（sourceLinearImage）。現状の UI は
 *   再露光にプレビュー輝度（sourceField）を使うため機能影響はない。
 *
 * serialize / deserialize は純関数として実装し、単体テストで往復を
 * 検証する。IndexedDB への読み書きは薄いラッパに閉じ込める。
 */
import type { ScalarField } from '../engine/types';
import type { LatentImage } from '../engine/latent-image';
import type { DevelopmentState, FilmProcessState } from '../engine/chemistry';
import type { DevelopmentProcedure } from '../project/procedure';
import type {
  ArchivedNegative,
  ArchivedPrint,
  ExposedPaper,
  ExposureRecord,
  NegativeInfo,
} from '../app/session';

/** セッションの実行時スナップショット（session.tsx の状態一式） */
export interface SessionSnapshot {
  sourceName: string | null;
  sourceKind: 'dng' | 'image' | null;
  sourceField: ScalarField | null;
  /** フル解像度ソースの寸法（データ自体は保存しない） */
  fullSize: { width: number; height: number } | null;
  latent: LatentImage | null;
  exposureRecord: ExposureRecord | null;
  devState: DevelopmentState | null;
  filmProcess: FilmProcessState | null;
  negativeDensity: ScalarField | null;
  negativeInfo: NegativeInfo | null;
  branchNegatives: ArchivedNegative[];
  procedures: DevelopmentProcedure[];
  loadedIntoTank: boolean;
  prints: ArchivedPrint[];
  exposedPaper: ExposedPaper | null;
  paperDevState: DevelopmentState | null;
  paperProcess: FilmProcessState | null;
  nextBranchId: number;
  nextPrintId: number;
}

/** 保存形式（構造化複製でそのまま IndexedDB に格納できる形） */
export interface StoredSession extends SessionSnapshot {
  version: 1;
  savedAtIso: string;
}

export const SESSION_STORE_VERSION = 1;

function cloneField(f: ScalarField): ScalarField {
  return {
    width: f.width,
    height: f.height,
    pixelSizeMm: f.pixelSizeMm,
    data: new Float32Array(f.data),
  };
}

function cloneLatent(l: LatentImage): LatentImage {
  const out: LatentImage = {
    developableFraction: cloneField(l.developableFraction),
    population: { ...l.population },
    seed: l.seed,
  };
  if (l.classes) {
    out.classes = {
      representativePhotons: [...l.classes.representativePhotons],
      fractions: l.classes.fractions.map(cloneField),
    };
  }
  return out;
}

function cloneDevState(s: DevelopmentState): DevelopmentState {
  const out: DevelopmentState = {
    unreactedHalide: cloneField(s.unreactedHalide),
    metallicSilver: cloneField(s.metallicSilver),
    developerConcentration: cloneField(s.developerConcentration),
    inhibitorConcentration: cloneField(s.inhibitorConcentration),
    bulkConcentration: s.bulkConcentration,
    temperatureK: s.temperatureK,
    timeSec: s.timeSec,
  };
  if (s.halideClasses) {
    out.halideClasses = {
      representativePhotons: [...s.halideClasses.representativePhotons],
      fields: s.halideClasses.fields.map(cloneField),
    };
  }
  return out;
}

function cloneFilmProcess(p: FilmProcessState): FilmProcessState {
  return { ...p, dev: cloneDevState(p.dev) };
}

/** 実行時スナップショットを保存形式にする（純関数） */
export function serializeSession(snapshot: SessionSnapshot): StoredSession {
  return {
    version: SESSION_STORE_VERSION,
    savedAtIso: new Date().toISOString(),
    sourceName: snapshot.sourceName,
    sourceKind: snapshot.sourceKind,
    sourceField: snapshot.sourceField ? cloneField(snapshot.sourceField) : null,
    fullSize: snapshot.fullSize ? { ...snapshot.fullSize } : null,
    latent: snapshot.latent ? cloneLatent(snapshot.latent) : null,
    exposureRecord: snapshot.exposureRecord ? { ...snapshot.exposureRecord } : null,
    devState: snapshot.devState ? cloneDevState(snapshot.devState) : null,
    filmProcess: snapshot.filmProcess ? cloneFilmProcess(snapshot.filmProcess) : null,
    negativeDensity: snapshot.negativeDensity
      ? cloneField(snapshot.negativeDensity)
      : null,
    negativeInfo: snapshot.negativeInfo
      ? { ...snapshot.negativeInfo, warnings: [...snapshot.negativeInfo.warnings] }
      : null,
    branchNegatives: snapshot.branchNegatives.map((n) => ({
      ...n,
      density: cloneField(n.density),
    })),
    procedures: snapshot.procedures.map((p) => structuredClone(p)),
    loadedIntoTank: snapshot.loadedIntoTank,
    prints: snapshot.prints.map((p) => ({
      ...p,
      density: cloneField(p.density),
      procedure: structuredClone(p.procedure),
    })),
    exposedPaper: snapshot.exposedPaper
      ? {
          latent: cloneLatent(snapshot.exposedPaper.latent),
          exposureField: cloneField(snapshot.exposedPaper.exposureField),
          procedure: structuredClone(snapshot.exposedPaper.procedure),
        }
      : null,
    paperDevState: snapshot.paperDevState
      ? cloneDevState(snapshot.paperDevState)
      : null,
    paperProcess: snapshot.paperProcess
      ? cloneFilmProcess(snapshot.paperProcess)
      : null,
    nextBranchId: snapshot.nextBranchId,
    nextPrintId: snapshot.nextPrintId,
  };
}

function isField(v: unknown): v is ScalarField {
  if (typeof v !== 'object' || v === null) return false;
  const f = v as ScalarField;
  return (
    typeof f.width === 'number' &&
    typeof f.height === 'number' &&
    typeof f.pixelSizeMm === 'number' &&
    f.data instanceof Float32Array &&
    f.data.length === f.width * f.height
  );
}

function fieldOrNull(v: unknown): ScalarField | null {
  return v === null || v === undefined ? null : isField(v) ? v : null;
}

function latentOrNull(v: unknown): LatentImage | null {
  if (v === null || v === undefined) return null;
  const l = v as LatentImage;
  if (!isField(l.developableFraction) || typeof l.seed !== 'number') return null;
  if (l.classes) {
    if (
      !Array.isArray(l.classes.representativePhotons) ||
      !Array.isArray(l.classes.fractions) ||
      !l.classes.fractions.every(isField)
    ) {
      return null;
    }
  }
  return l;
}

function devStateOrNull(v: unknown): DevelopmentState | null {
  if (v === null || v === undefined) return null;
  const s = v as DevelopmentState;
  if (
    !isField(s.unreactedHalide) ||
    !isField(s.metallicSilver) ||
    !isField(s.developerConcentration) ||
    !isField(s.inhibitorConcentration) ||
    typeof s.timeSec !== 'number'
  ) {
    return null;
  }
  if (s.halideClasses && !s.halideClasses.fields.every(isField)) return null;
  return s;
}

function filmProcessOrNull(v: unknown): FilmProcessState | null {
  if (v === null || v === undefined) return null;
  const p = v as FilmProcessState;
  if (!p || devStateOrNull(p.dev) === null || typeof p.phase !== 'string') return null;
  return p;
}

/**
 * 保存形式を実行時スナップショットに戻す（純関数）。
 * 形式が不正・別バージョンの場合は null を返し、呼び出し側は
 * 新規セッションとして開始する。
 */
export function deserializeSession(raw: unknown): SessionSnapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as StoredSession;
  if (s.version !== SESSION_STORE_VERSION) return null;
  if (!Array.isArray(s.branchNegatives) || !Array.isArray(s.procedures) || !Array.isArray(s.prints)) {
    return null;
  }
  // フィールドの健全性チェック（壊れたデータで復元しない）
  if (s.sourceField !== null && !isField(s.sourceField)) return null;
  if (s.negativeDensity !== null && !isField(s.negativeDensity)) return null;
  if (s.branchNegatives.some((n) => !isField(n.density))) return null;
  if (s.prints.some((p) => !isField(p.density))) return null;
  return {
    sourceName: s.sourceName ?? null,
    sourceKind: s.sourceKind ?? null,
    sourceField: fieldOrNull(s.sourceField),
    fullSize: s.fullSize ?? null,
    latent: latentOrNull(s.latent),
    exposureRecord: s.exposureRecord ?? null,
    devState: devStateOrNull(s.devState),
    filmProcess: filmProcessOrNull(s.filmProcess),
    negativeDensity: fieldOrNull(s.negativeDensity),
    negativeInfo: s.negativeInfo ?? null,
    branchNegatives: s.branchNegatives,
    procedures: s.procedures,
    loadedIntoTank: !!s.loadedIntoTank,
    prints: s.prints,
    exposedPaper:
      s.exposedPaper && latentOrNull(s.exposedPaper.latent) && isField(s.exposedPaper.exposureField)
        ? s.exposedPaper
        : null,
    paperDevState: devStateOrNull(s.paperDevState),
    paperProcess: filmProcessOrNull(s.paperProcess),
    nextBranchId: typeof s.nextBranchId === 'number' ? s.nextBranchId : 1,
    nextPrintId: typeof s.nextPrintId === 'number' ? s.nextPrintId : 1,
  };
}

/* ---------------- IndexedDB ラッパ ---------------- */

const DB_NAME = 'virtual-darkroom';
const STORE_NAME = 'session';
const RECORD_KEY = 'current';

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function saveStoredSession(stored: StoredSession): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(stored, RECORD_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

export async function loadStoredSession(): Promise<SessionSnapshot | null> {
  const db = await openDb();
  if (!db) return null;
  const raw = await new Promise<unknown>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => resolve(null);
  });
  db.close();
  return deserializeSession(raw);
}

export async function clearStoredSession(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(RECORD_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}
