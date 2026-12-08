/**
 * 暗室セッションの共有状態。
 *
 * 物質が工程間を移動する体験として、Exposure Bench → Wet Bench →
 * Light Table で同じオブジェクト（輝度フィールド・潜像・現像状態・
 * 確定ネガ）を引き継ぐ。永続化はしない（リロードで消える）。
 */
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ScalarField } from '../engine/types';
import type { LatentImage } from '../engine/latent-image';
import type { DevelopmentState } from '../engine/chemistry';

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
  /** 露光で形成された潜像 */
  latent: LatentImage | null;
  /** Wet Bench の現像状態（進行中・一時停止中） */
  devState: DevelopmentState | null;
  /** 現像終了（停止・定着）で確定したネガの濃度フィールド */
  negativeDensity: ScalarField | null;
  /** 分岐で Archive に保管されたネガ（独立したオブジェクトとして保持） */
  branchNegatives: ArchivedNegative[];

  setSource: (name: string, field: ScalarField) => void;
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
  const [latent, setLatentState] = useState<LatentImage | null>(null);
  const [devState, setDevStateState] = useState<DevelopmentState | null>(null);
  const [negativeDensity, setNegativeDensityState] = useState<ScalarField | null>(null);
  const [branchNegatives, setBranchNegatives] = useState<ArchivedNegative[]>([]);
  const branchIdRef = useRef(1);

  const session = useMemo<DarkroomSession>(
    () => ({
      sourceName,
      sourceField,
      latent,
      devState,
      negativeDensity,
      branchNegatives,
      setSource: (name, field) => {
        setSourceName(name);
        setSourceField(field);
        // 新しい画像を読み込んだら下流の物質は破棄する
        setLatentState(null);
        setDevStateState(null);
        setNegativeDensityState(null);
      },
      setLatent: (next) => {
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
        const snapshot: ArchivedNegative = {
          id: branchIdRef.current++,
          density: negativeDensity,
          devTimeSec: devState.timeSec,
          temperatureK: devState.temperatureK,
          meanDensity: meanOf(negativeDensity.data),
        };
        setBranchNegatives((prev) => [...prev, snapshot]);
        setDevStateState(null);
        setNegativeDensityState(null);
      },
    }),
    [sourceName, sourceField, latent, devState, negativeDensity, branchNegatives],
  );

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): DarkroomSession {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
