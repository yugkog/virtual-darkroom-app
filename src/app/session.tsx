/**
 * 暗室セッションの共有状態。
 *
 * 物質が工程間を移動する体験として、Exposure Bench → Wet Bench →
 * Light Table で同じオブジェクト（輝度フィールド・潜像・現像状態・
 * 確定ネガ）を引き継ぐ。永続化はしない（リロードで消える）。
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
 * - DNG の場合はデコード済みシーンリニア RGB（sourceLinearImage）も
 *   RAW 由来の物質として保持し、再露光のたびに再デコードしなくてよい
 *   ようにする。元の DNG ファイル自体は保持しない。
 */
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ScalarField } from '../engine/types';
import type { LatentImage } from '../engine/latent-image';
import type { DevelopmentState } from '../engine/chemistry';
import type { LinearImage } from '../engine/raw';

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
}

export interface DarkroomSession {
  /** 読み込んだ画像ファイル名 */
  sourceName: string | null;
  /** 読み込んだ画像の線形輝度フィールド（sRGB を線形化済み） */
  sourceField: ScalarField | null;
  /**
   * DNG からデコードしたシーンリニア RGB（縮小済み）。
   * RAW 由来の物質として潜像・ネガと共存させる。JPEG / PNG では null。
   */
  sourceLinearImage: LinearImage | null;
  /** 露光で形成された潜像 */
  latent: LatentImage | null;
  /** Wet Bench の現像状態（進行中・一時停止中） */
  devState: DevelopmentState | null;
  /** 現像終了（停止・定着）で確定したネガの濃度フィールド */
  negativeDensity: ScalarField | null;
  /** 分岐で Archive に保管されたネガ（独立したオブジェクトとして保持） */
  branchNegatives: ArchivedNegative[];

  setSource: (name: string, field: ScalarField, linearImage?: LinearImage | null) => void;
  setLatent: (latent: LatentImage) => void;
  setDevState: (state: DevelopmentState | null) => void;
  setNegativeDensity: (density: ScalarField | null) => void;
  /**
   * 現在の確定ネガを Archive に保管し、潜像から別の現像試行へ分岐する。
   * 潜像はそのまま保持され、現像状態と作業中のネガだけが離れる。
   * 現像状態がない（Archive から呼び出したネガを表示中など）場合は何もしない。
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
  const [sourceField, setSourceField] = useState<ScalarField | null>(null);
  const [sourceLinearImage, setSourceLinearImage] = useState<LinearImage | null>(null);
  const [latent, setLatentState] = useState<LatentImage | null>(null);
  const [devState, setDevStateState] = useState<DevelopmentState | null>(null);
  const [negativeDensity, setNegativeDensityState] = useState<ScalarField | null>(null);
  const [branchNegatives, setBranchNegatives] = useState<ArchivedNegative[]>([]);
  const branchIdRef = useRef(1);

  const session = useMemo<DarkroomSession>(() => {
    /**
     * 確定済みネガを Archive へ自動保管する（仕様書 2.2）。
     * 作業対象の置き換え（再露光・新しい画像の読み込み）で確定ネガが
     * 失われないようにするための共通処理。現像状態を伴わないネガ
     * （Archive から呼び出して表示中のもの）は既に保管済みなので対象外。
     */
    const autoArchiveNegative = () => {
      if (!negativeDensity || !devState) return;
      const snapshot: ArchivedNegative = {
        id: branchIdRef.current++,
        density: negativeDensity,
        devTimeSec: devState.timeSec,
        temperatureK: devState.temperatureK,
        meanDensity: meanOf(negativeDensity.data),
      };
      setBranchNegatives((prev) => [...prev, snapshot]);
    };
    return {
      sourceName,
      sourceField,
      sourceLinearImage,
      latent,
      devState,
      negativeDensity,
      branchNegatives,
      setSource: (name, field, linearImage) => {
        // 確定ネガは破棄せず Archive へ自動保管してから置き換える
        autoArchiveNegative();
        setSourceName(name);
        setSourceField(field);
        setSourceLinearImage(linearImage ?? null);
        // 潜像は前の RAW に属する物質なので、新しい RAW の作業へ置き換わる
        setLatentState(null);
        setDevStateState(null);
        setNegativeDensityState(null);
      },
      setLatent: (next) => {
        // 再露光でも確定ネガは破棄しない（Archive へ自動保管）
        autoArchiveNegative();
        setLatentState(next);
        setDevStateState(null);
        setNegativeDensityState(null);
      },
      setDevState: (state) => setDevStateState(state),
      setNegativeDensity: (density) => setNegativeDensityState(density),
      archiveCurrentNegative: () => {
        // 分岐は「現像して確定したネガ」からのみ行う。
        // Archive から呼び出して表示中のネガ（現像状態なし）は対象外。
        if (!negativeDensity || !devState) return;
        autoArchiveNegative();
        setDevStateState(null);
        setNegativeDensityState(null);
      },
    };
  }, [sourceName, sourceField, sourceLinearImage, latent, devState, negativeDensity, branchNegatives]);

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): DarkroomSession {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
