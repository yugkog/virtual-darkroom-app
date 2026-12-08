/**
 * 暗室セッションの共有状態。
 *
 * 物質が工程間を移動する体験として、Exposure Bench → Wet Bench →
 * Light Table で同じオブジェクト（輝度フィールド・潜像・現像状態・
 * 確定ネガ）を引き継ぐ。永続化はしない（リロードで消える）。
 */
import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { ScalarField } from '../engine/types';
import type { LatentImage } from '../engine/latent-image';
import type { DevelopmentState } from '../engine/chemistry';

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

  setSource: (name: string, field: ScalarField) => void;
  setLatent: (latent: LatentImage) => void;
  setDevState: (state: DevelopmentState | null) => void;
  setNegativeDensity: (density: ScalarField | null) => void;
}

const SessionContext = createContext<DarkroomSession | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [sourceField, setSourceField] = useState<ScalarField | null>(null);
  const [latent, setLatentState] = useState<LatentImage | null>(null);
  const [devState, setDevStateState] = useState<DevelopmentState | null>(null);
  const [negativeDensity, setNegativeDensityState] = useState<ScalarField | null>(null);

  const session = useMemo<DarkroomSession>(
    () => ({
      sourceName,
      sourceField,
      latent,
      devState,
      negativeDensity,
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
    }),
    [sourceName, sourceField, latent, devState, negativeDensity],
  );

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): DarkroomSession {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
