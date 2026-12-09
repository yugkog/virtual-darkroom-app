/**
 * 暗室セッションの共有状態。
 *
 * 物質が工程間を移動する体験として、Exposure Bench → Wet Bench →
 * Light Table で同じオブジェクト（輝度フィールド・潜像・現像状態・
 * 確定ネガ）を引き継ぐ。作業状態は IndexedDB に保存し、再訪時に
 * 復元する（src/storage/session-store.ts）。ただしフル解像度の
 * 輝度データそのものは保存対象外で、復元時はその旨を UI に明示する。
 *
 * 状態保持の方針（仕様書 2.2「物質の状態を保持する」、本人の確認事項）:
 * - RAW・潜像・ネガは独立したオブジェクトとして共存させる。下流の工程
 *   （現像の確定など）が上流の物質（RAW・潜像）を破棄することはない。
 *   再露光と潜像からの分岐は RAW／潜像を起点とするためである。
 * - 新しい露光（setLatent）や新しい画像の読み込み（setSource）で作業対象が
 *   置き換わる場合も、確定済みのネガは破棄せず、Archive へ自動で保管して
 *   から置き換える。潜像は前の RAW に属する物質なので、新しい画像の
 *   読み込み時に限り新しい RAW の作業へ置き換わる（その潜像から作られた
 *   確定ネガは上記の自動保管で残る）。
 * - DNG の場合はデコード済みシーンリニア RGB（sourceLinearImage、縮小版）と
 *   フル解像度の輝度（sourceFullLuminance）を RAW 由来の物質として保持し、
 *   再露光のたびに再デコードしなくてよいようにする。元の DNG ファイル
 *   自体は保持しない。
 * - 現像の条件は手順記録（DevelopmentProcedure）として保持する。
 *   プレビューと書き出し時の本計算は同じ手順記録から導かれる。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import {
  clearStoredSession as clearStoredSessionDb,
  loadStoredSession,
  saveStoredSession,
  serializeSession,
  type SessionSnapshot,
} from '../storage/session-store';
import type { ScalarField } from '../engine/types';
import type { LatentImage } from '../engine/latent-image';
import type { DevelopmentState, FilmProcessState } from '../engine/chemistry';
import type { LinearImage } from '../engine/raw';
import type { DevelopmentProcedure } from '../project/procedure';
import type { PaperProcedure } from '../engine/printing';

/** 露光済み印画紙（Enlarger → Print Bath で引き継ぐ物質） */
export interface ExposedPaper {
  /** 印画紙の潜像 */
  latent: LatentImage;
  /** 印画紙面の露光量フィールド */
  exposureField: ScalarField;
  /** 印画紙側の手順記録（現像を進めながら baths / duration を更新する） */
  procedure: PaperProcedure;
}

/**
 * 分岐で保管されたネガ（仕様書 2.2）。
 * 同じ潜像から別の現像試行を分岐させるとき、確定済みのネガは
 * 独立した物質オブジェクトとして Archive に保持される。
 * 分岐先の試行とは状態を共有しない。
 */
export interface ArchivedNegative {
  id: number;
  /** 確定したネガの濃度フィールド（スナップショットとして保持） */
  density: ScalarField;
  /** 現像時間 [s]（シミュレーション時間） */
  devTimeSec: number;
  /** 現像温度 [K] */
  temperatureK: number;
  /** 平均濃度 D（保管時点の読み取り値） */
  meanDensity: number;
  /** 手順記録の ID（記録がある場合） */
  procedureId?: number;
  /** 停止・定着・水洗の実施時間 [s] */
  stopSec?: number;
  fixSec?: number;
  washSec?: number;
  /** 残留銀塩の平均量と定着の進捗率 */
  residualHalideMean?: number;
  fixedFraction?: number;
  /** 残留薬品レベル（水洗の記録） */
  residualChemistry?: number;
  /** Drying Rack で乾燥まで終えたか */
  dried?: boolean;
}

/** 確定したプリント（印画紙側の物質オブジェクト） */
export interface ArchivedPrint {
  id: number;
  /** 反射濃度フィールド */
  density: ScalarField;
  /** プリントの手順記録 */
  procedure: PaperProcedure;
  /** 平均反射濃度（保管時点の読み取り値） */
  meanDensity: number;
}

/** 現在の確定ネガに付随する工程情報 */
export interface NegativeInfo {
  procedureId?: number;
  devTimeSec: number;
  temperatureK: number;
  stopSec: number;
  fixSec: number;
  washSec: number;
  residualHalideMean: number;
  fixedFraction: number;
  residualChemistry: number;
  warnings: string[];
  /** Archive から呼び出して表示中のネガかどうか（自動保管の対象外判定） */
  fromArchive: boolean;
}

/** 露光の記録（手順記録の材料） */
export interface ExposureRecord {
  ev: number;
  seed: number;
  withClasses: boolean;
}

export interface SourceExtras {
  linearImage?: LinearImage | null;
  /** フル解像度の輝度フィールド（書き出し時の本計算の入力） */
  fullLuminance?: ScalarField | null;
  kind?: 'dng' | 'image';
}

export interface DarkroomSession {
  /** 読み込んだ画像ファイル名 */
  sourceName: string | null;
  /** ソースの種別 */
  sourceKind: 'dng' | 'image' | null;
  /** 読み込んだ画像の線形輝度フィールド（プレビュー用グリッド） */
  sourceField: ScalarField | null;
  /**
   * DNG からデコードしたシーンリニア RGB（縮小済み）。
   * RAW 由来の物質として潜像・ネガと共存させる。JPEG / PNG では null。
   */
  sourceLinearImage: LinearImage | null;
  /** フル解像度の輝度フィールド（プロシージャル書き出しの入力） */
  sourceFullLuminance: ScalarField | null;
  /** 露光で形成された潜像 */
  latent: LatentImage | null;
  /** 露光条件の記録 */
  exposureRecord: ExposureRecord | null;
  /** Wet Bench の現像状態（進行中・一時停止中） */
  devState: DevelopmentState | null;
  /** 停止・定着・水洗の工程状態（現像を止めた後） */
  filmProcess: FilmProcessState | null;
  /** 現像終了（停止・定着）で確定したネガの濃度フィールド */
  negativeDensity: ScalarField | null;
  /** 現在の確定ネガの工程情報 */
  negativeInfo: NegativeInfo | null;
  /** 分岐で Archive に保管されたネガ（独立したオブジェクトとして保持） */
  branchNegatives: ArchivedNegative[];
  /** 手順記録の一覧（実験ノート） */
  procedures: DevelopmentProcedure[];
  /** Loading Room でタンクへ装填済みか */
  loadedIntoTank: boolean;
  /** 保管されたプリント */
  prints: ArchivedPrint[];
  /** 露光済み印画紙（焼き付け後・現像前） */
  exposedPaper: ExposedPaper | null;
  /** 印画紙の現像状態 */
  paperDevState: DevelopmentState | null;
  /** 印画紙の浴工程状態 */
  paperProcess: FilmProcessState | null;
  /** IndexedDB から復元した際に表示する通知（復元しなかった場合は null） */
  restoredNotice: string | null;
  /** 保存した作業状態を消去し、セッションを初期状態に戻す */
  clearStoredSession: () => void;
  /** 復元通知を閉じる（保存データは消えない） */
  dismissRestoredNotice: () => void;

  setSource: (name: string, field: ScalarField, extras?: SourceExtras) => void;
  setLatent: (latent: LatentImage) => void;
  setExposureRecord: (record: ExposureRecord | null) => void;
  setDevState: (state: DevelopmentState | null) => void;
  setFilmProcess: (state: FilmProcessState | null) => void;
  setNegativeDensity: (density: ScalarField | null) => void;
  setNegativeInfo: (info: NegativeInfo | null) => void;
  setLoadedIntoTank: (loaded: boolean) => void;
  setExposedPaper: (paper: ExposedPaper | null) => void;
  setPaperDevState: (state: DevelopmentState | null) => void;
  setPaperProcess: (state: FilmProcessState | null) => void;
  addProcedure: (procedure: DevelopmentProcedure) => void;
  /** ネガを直接 Archive へ保管する（再実行結果など、作業状態を経由しない場合） */
  addArchivedNegative: (neg: Omit<ArchivedNegative, 'id'>) => void;
  addPrint: (print: Omit<ArchivedPrint, 'id'>) => void;
  updateArchivedNegative: (id: number, patch: Partial<ArchivedNegative>) => void;
  /**
   * 現在の確定ネガを Archive に保管し、潜像から別の現像試行へ分岐する。
   * 潜像はそのまま保持され、現像状態と作業中のネガだけが離れる。
   * 現像状態も工程情報もない（Archive から呼び出したネガを表示中など）
   * 場合は何もしない。
   */
  archiveCurrentNegative: () => void;
}

function meanOf(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return data.length > 0 ? sum / data.length : 0;
}

const SessionContext = createContext<DarkroomSession | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [sourceKind, setSourceKind] = useState<'dng' | 'image' | null>(null);
  const [sourceField, setSourceField] = useState<ScalarField | null>(null);
  const [sourceLinearImage, setSourceLinearImage] = useState<LinearImage | null>(null);
  const [sourceFullLuminance, setSourceFullLuminance] = useState<ScalarField | null>(null);
  const [latent, setLatentState] = useState<LatentImage | null>(null);
  const [exposureRecord, setExposureRecordState] = useState<ExposureRecord | null>(null);
  const [devState, setDevStateState] = useState<DevelopmentState | null>(null);
  const [filmProcess, setFilmProcessState] = useState<FilmProcessState | null>(null);
  const [negativeDensity, setNegativeDensityState] = useState<ScalarField | null>(null);
  const [negativeInfo, setNegativeInfoState] = useState<NegativeInfo | null>(null);
  const [branchNegatives, setBranchNegatives] = useState<ArchivedNegative[]>([]);
  const [procedures, setProcedures] = useState<DevelopmentProcedure[]>([]);
  const [loadedIntoTank, setLoadedIntoTankState] = useState(false);
  const [prints, setPrints] = useState<ArchivedPrint[]>([]);
  const [exposedPaper, setExposedPaperState] = useState<ExposedPaper | null>(null);
  const [paperDevState, setPaperDevStateState] = useState<DevelopmentState | null>(null);
  const [paperProcess, setPaperProcessState] = useState<FilmProcessState | null>(null);
  /** フル解像度ソースの寸法（データ自体は永続化しないため寸法だけ別に持つ） */
  const [fullSize, setFullSize] = useState<{ width: number; height: number } | null>(null);
  const [restoredNotice, setRestoredNotice] = useState<string | null>(null);
  const branchIdRef = useRef(1);
  const printIdRef = useRef(1);
  const hydratedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  /** 保存した作業状態を消去し、セッションを初期状態に戻す */
  const clearStoredSession = useCallback(() => {
    void clearStoredSessionDb();
    setSourceName(null);
    setSourceKind(null);
    setSourceField(null);
    setSourceLinearImage(null);
    setSourceFullLuminance(null);
    setFullSize(null);
    setLatentState(null);
    setExposureRecordState(null);
    setDevStateState(null);
    setFilmProcessState(null);
    setNegativeDensityState(null);
    setNegativeInfoState(null);
    setBranchNegatives([]);
    setProcedures([]);
    setLoadedIntoTankState(false);
    setPrints([]);
    setExposedPaperState(null);
    setPaperDevStateState(null);
    setPaperProcessState(null);
    branchIdRef.current = 1;
    printIdRef.current = 1;
    setRestoredNotice(null);
  }, []);

  const dismissRestoredNotice = useCallback(() => setRestoredNotice(null), []);

  // 起動時に IndexedDB から前回の作業状態を復元する
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const snap = await loadStoredSession();
      if (cancelled) return;
      hydratedRef.current = true;
      if (!snap) return;
      const hasContent =
        snap.sourceField !== null ||
        snap.latent !== null ||
        snap.negativeDensity !== null ||
        snap.branchNegatives.length > 0 ||
        snap.procedures.length > 0 ||
        snap.prints.length > 0;
      if (!hasContent) return;
      setSourceName(snap.sourceName);
      setSourceKind(snap.sourceKind);
      setSourceField(snap.sourceField);
      setFullSize(snap.fullSize);
      setLatentState(snap.latent);
      setExposureRecordState(snap.exposureRecord);
      setDevStateState(snap.devState);
      setFilmProcessState(snap.filmProcess);
      setNegativeDensityState(snap.negativeDensity);
      setNegativeInfoState(snap.negativeInfo);
      setBranchNegatives(snap.branchNegatives);
      setProcedures(snap.procedures);
      setLoadedIntoTankState(snap.loadedIntoTank);
      setPrints(snap.prints);
      setExposedPaperState(snap.exposedPaper);
      setPaperDevStateState(snap.paperDevState);
      setPaperProcessState(snap.paperProcess);
      branchIdRef.current = snap.nextBranchId;
      printIdRef.current = snap.nextPrintId;
      let notice = '前回の作業状態を復元しました。';
      if (snap.fullSize) {
        notice +=
          ` フル解像度データ（${snap.fullSize.width} × ${snap.fullSize.height} px）は` +
          '保存対象外のため保持されていません。フル解像度書き出しには元ファイルの' +
          '再読み込みが必要です。';
      }
      setRestoredNotice(notice);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 状態が変わるたびに（デバウンスして）IndexedDB へ保存する。
  // 空のセッションは保存せず、保存済みレコードがあれば消去する。
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      const snapshot: SessionSnapshot = {
        sourceName,
        sourceKind,
        sourceField,
        fullSize,
        latent,
        exposureRecord,
        devState,
        filmProcess,
        negativeDensity,
        negativeInfo,
        branchNegatives,
        procedures,
        loadedIntoTank,
        prints,
        exposedPaper,
        paperDevState,
        paperProcess,
        nextBranchId: branchIdRef.current,
        nextPrintId: printIdRef.current,
      };
      const isEmpty =
        sourceField === null &&
        latent === null &&
        negativeDensity === null &&
        branchNegatives.length === 0 &&
        procedures.length === 0 &&
        prints.length === 0 &&
        exposedPaper === null;
      if (isEmpty) {
        void clearStoredSessionDb();
      } else {
        void saveStoredSession(serializeSession(snapshot));
      }
    }, 400);
  }, [
    sourceName,
    sourceKind,
    sourceField,
    fullSize,
    latent,
    exposureRecord,
    devState,
    filmProcess,
    negativeDensity,
    negativeInfo,
    branchNegatives,
    procedures,
    loadedIntoTank,
    prints,
    exposedPaper,
    paperDevState,
    paperProcess,
  ]);

  const session = useMemo<DarkroomSession>(() => {
    /**
     * 確定済みネガを Archive へ自動保管する（仕様書 2.2）。
     * 作業対象の置き換え（再露光・新しい画像の読み込み）で確定ネガが
     * 失われないようにするための共通処理。Archive から呼び出して
     * 表示中のネガ（fromArchive）は既に保管済みなので対象外。
     */
    const autoArchiveNegative = () => {
      if (!negativeDensity) return;
      if (negativeInfo) {
        if (negativeInfo.fromArchive) return;
        const snapshot: ArchivedNegative = {
          id: branchIdRef.current++,
          density: negativeDensity,
          devTimeSec: negativeInfo.devTimeSec,
          temperatureK: negativeInfo.temperatureK,
          meanDensity: meanOf(negativeDensity.data),
          procedureId: negativeInfo.procedureId,
          stopSec: negativeInfo.stopSec,
          fixSec: negativeInfo.fixSec,
          washSec: negativeInfo.washSec,
          residualHalideMean: negativeInfo.residualHalideMean,
          fixedFraction: negativeInfo.fixedFraction,
          residualChemistry: negativeInfo.residualChemistry,
        };
        setBranchNegatives((prev) => [...prev, snapshot]);
        return;
      }
      if (!devState) return;
      const snapshot: ArchivedNegative = {
        id: branchIdRef.current++,
        density: negativeDensity,
        devTimeSec: devState.timeSec,
        temperatureK: devState.temperatureK,
        meanDensity: meanOf(negativeDensity.data),
      };
      setBranchNegatives((prev) => [...prev, snapshot]);
    };
    const clearWorkStates = () => {
      setDevStateState(null);
      setFilmProcessState(null);
      setNegativeDensityState(null);
      setNegativeInfoState(null);
    };
    return {
      sourceName,
      sourceKind,
      sourceField,
      sourceLinearImage,
      sourceFullLuminance,
      latent,
      exposureRecord,
      devState,
      filmProcess,
      negativeDensity,
      negativeInfo,
      branchNegatives,
      procedures,
      loadedIntoTank,
      prints,
      exposedPaper,
      paperDevState,
      paperProcess,
      restoredNotice,
      clearStoredSession,
      dismissRestoredNotice,
      setSource: (name, field, extras) => {
        // 確定ネガは破棄せず Archive へ自動保管してから置き換える
        autoArchiveNegative();
        setSourceName(name);
        setSourceKind(extras?.kind ?? 'image');
        setSourceField(field);
        setSourceLinearImage(extras?.linearImage ?? null);
        setSourceFullLuminance(extras?.fullLuminance ?? null);
        setFullSize(
          extras?.fullLuminance
            ? {
                width: extras.fullLuminance.width,
                height: extras.fullLuminance.height,
              }
            : null,
        );
        // 潜像は前の RAW に属する物質なので、新しい RAW の作業へ置き換わる
        setLatentState(null);
        setExposureRecordState(null);
        setLoadedIntoTankState(false);
        clearWorkStates();
      },
      setLatent: (next) => {
        // 再露光でも確定ネガは破棄しない（Archive へ自動保管）
        autoArchiveNegative();
        setLatentState(next);
        setLoadedIntoTankState(false);
        clearWorkStates();
      },
      setExposureRecord: (record) => setExposureRecordState(record),
      setDevState: (state) => setDevStateState(state),
      setFilmProcess: (state) => setFilmProcessState(state),
      setNegativeDensity: (density) => setNegativeDensityState(density),
      setNegativeInfo: (info) => setNegativeInfoState(info),
      setLoadedIntoTank: (loaded) => setLoadedIntoTankState(loaded),
      setExposedPaper: (paper) => {
        setExposedPaperState(paper);
        setPaperDevStateState(null);
        setPaperProcessState(null);
      },
      setPaperDevState: (state) => setPaperDevStateState(state),
      setPaperProcess: (state) => setPaperProcessState(state),
      addProcedure: (procedure) =>
        setProcedures((prev) => [...prev, procedure]),
      addArchivedNegative: (neg) =>
        setBranchNegatives((prev) => [
          ...prev,
          { ...neg, id: branchIdRef.current++ },
        ]),
      addPrint: (print) =>
        setPrints((prev) => [...prev, { ...print, id: printIdRef.current++ }]),
      updateArchivedNegative: (id, patch) =>
        setBranchNegatives((prev) =>
          prev.map((n) => (n.id === id ? { ...n, ...patch } : n)),
        ),
      archiveCurrentNegative: () => {
        // 分岐は「現像して確定したネガ」からのみ行う。
        // Archive から呼び出して表示中のネガは対象外。
        if (!negativeDensity) return;
        if (!devState && (!negativeInfo || negativeInfo.fromArchive)) return;
        autoArchiveNegative();
        clearWorkStates();
      },
    };
  }, [
    sourceName,
    sourceKind,
    sourceField,
    sourceLinearImage,
    sourceFullLuminance,
    latent,
    exposureRecord,
    devState,
    filmProcess,
    negativeDensity,
    negativeInfo,
    branchNegatives,
    procedures,
    loadedIntoTank,
    prints,
    exposedPaper,
    paperDevState,
    paperProcess,
    restoredNotice,
    clearStoredSession,
    dismissRestoredNotice,
  ]);

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): DarkroomSession {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
