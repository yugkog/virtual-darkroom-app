import { useEffect, useMemo, useRef, useState } from 'react';
import type { DevelopmentParameters, DevelopmentState } from '../../engine/chemistry';
import {
  CHEMISTRY_MODEL_INFO,
  createDevelopmentState,
  stepDevelopment,
} from '../../engine/chemistry';
import { TRIX400_D76_LARGETANK_CALIBRATION } from '../../engine/chemistry/calibration';
import { densityFromSilver } from '../../engine/densitometry';
import { useSession } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';

/**
 * 現像条件は TRI-X 400 + D-76（原液）/ Large Tank を前提とし、パラメータは
 * F-4017 実測特性曲線へのフィット済み校正レコードから取る。
 * 残差が残るため精度分類は Experimental のまま（校正レコード参照）。
 */
const BASE_PARAMETERS = TRIX400_D76_LARGETANK_CALIBRATION.parameters;
const DENSITY_CALIBRATION = TRIX400_D76_LARGETANK_CALIBRATION.silverDensity;
/** 撹拌中に一時的に上げるバルク交換係数 q [1/s]（校正時の撹拌条件と同一） */
const AGITATED_EXCHANGE_RATE = 0.05;
/** 1回の撹拌の継続時間 [s]（シミュレーション時間） */
const AGITATION_DURATION_SEC = 5;
/** 1回の stepDevelopment 呼び出しで進めるシミュレーション時間の上限 [s] */
const MAX_STEP_SEC = 2;

type Speed = 1 | 10 | 60;

/** 濃度フィールドの表示: 透過光相当の明るさ（τ = 10^(−D)）で描く */
const densityMapper: FieldMapper = (d) => {
  const g = Math.round(255 * clamp01(Math.pow(10, -d)));
  return [g, g, g];
};

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function mean(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return data.length > 0 ? sum / data.length : 0;
}

export function WetBench() {
  const session = useSession();
  const { latent, devState, negativeDensity } = session;

  const [temperatureC, setTemperatureC] = useState(20);
  const [speed, setSpeed] = useState<Speed>(10);
  const [running, setRunning] = useState(false);
  const [agitationIntervalSec, setAgitationIntervalSec] = useState(60);
  const [agitating, setAgitating] = useState(false);

  const stateRef = useRef<DevelopmentState | null>(devState);
  const setDevStateRef = useRef(session.setDevState);
  setDevStateRef.current = session.setDevState;
  const boostUntilRef = useRef(0);
  const nextAgitationRef = useRef(Number.POSITIVE_INFINITY);
  const speedRef = useRef<Speed>(speed);
  speedRef.current = speed;
  const intervalRef = useRef(agitationIntervalSec);
  intervalRef.current = agitationIntervalSec;

  // 外部（セッション）からの状態変化を ref に同期する
  useEffect(() => {
    stateRef.current = devState;
    if (!devState) {
      setRunning(false);
      boostUntilRef.current = 0;
      nextAgitationRef.current = Number.POSITIVE_INFINITY;
    }
  }, [devState]);

  const applyState = (next: DevelopmentState | null) => {
    stateRef.current = next;
    setDevStateRef.current(next);
  };

  // 現像ループ（requestAnimationFrame で時間発展させる）
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let lastTs: number | null = null;
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      if (lastTs === null) {
        lastTs = ts;
        return;
      }
      const wallDt = Math.min((ts - lastTs) / 1000, 0.1);
      lastTs = ts;
      let current = stateRef.current;
      if (!current) return;
      let remaining = wallDt * speedRef.current;
      while (remaining > 0 && current) {
        const dt = Math.min(remaining, MAX_STEP_SEC);
        remaining -= dt;
        // 間欠撹拌: 間隔に達したら撹拌ウィンドウを開く
        const interval = intervalRef.current;
        if (interval > 0) {
          if (!Number.isFinite(nextAgitationRef.current)) {
            nextAgitationRef.current = current.timeSec + interval;
          }
          while (current.timeSec >= nextAgitationRef.current) {
            boostUntilRef.current = nextAgitationRef.current + AGITATION_DURATION_SEC;
            nextAgitationRef.current += interval;
          }
        }
        const isAgitating = current.timeSec < boostUntilRef.current;
        setAgitating(isAgitating);
        const params: DevelopmentParameters = {
          ...BASE_PARAMETERS,
          exchangeRatePerSec: isAgitating
            ? AGITATED_EXCHANGE_RATE
            : BASE_PARAMETERS.exchangeRatePerSec,
        };
        current = stepDevelopment(current, params, dt);
      }
      if (current) applyState(current);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const startOrResume = () => {
    if (!latent) return;
    if (!stateRef.current) {
      applyState(createDevelopmentState(latent, temperatureC + 273.15));
      nextAgitationRef.current = Number.POSITIVE_INFINITY;
    }
    setRunning(true);
  };

  const onTemperatureChange = (c: number) => {
    setTemperatureC(c);
    const current = stateRef.current;
    if (current) {
      applyState({ ...current, temperatureK: c + 273.15 });
    }
  };

  const agitateNow = () => {
    const current = stateRef.current;
    if (!current) return;
    boostUntilRef.current = current.timeSec + AGITATION_DURATION_SEC;
    if (agitationIntervalSec > 0) {
      nextAgitationRef.current = current.timeSec + agitationIntervalSec;
    }
    setAgitating(true);
  };

  /** 現像終了: 停止・定着は状態遷移として簡易に扱い、反応を止めてネガとして確定する */
  const finishDevelopment = () => {
    const current = stateRef.current;
    if (!current) return;
    setRunning(false);
    session.setNegativeDensity(densityFromSilver(current.metallicSilver, DENSITY_CALIBRATION));
  };

  const resetDevelopment = () => {
    setRunning(false);
    // 確定済みのネガはリセットでも破棄しない（Archive へ保管してから戻す。
    // 保管対象でない場合は archiveCurrentNegative 側で何もしない）
    session.archiveCurrentNegative();
    applyState(null);
    session.setNegativeDensity(null);
  };

  const density = useMemo(
    () =>
      devState ? densityFromSilver(devState.metallicSilver, DENSITY_CALIBRATION) : null,
    [devState],
  );

  if (!latent) {
    return (
      <section>
        <div className="room-header">
          <h2>Wet Bench</h2>
          <p className="room-role">フィルム現像（反応拡散モデル）</p>
        </div>
        <p className="room-description">
          まだ潜像がありません。先に Exposure Bench で画像を読み込み、露光して
          潜像を形成してください。形成されたフィルムがここへ引き継がれます。
        </p>
      </section>
    );
  }

  return (
    <section>
      <div className="room-header">
        <h2>Wet Bench</h2>
        <p className="room-role">フィルム現像（反応拡散モデル）</p>
      </div>

      <p className="room-description">
        潜像の現像可能割合で初期化した未反応銀塩 A を、主薬濃度 C・金属銀 M・
        抑制物質 B とともに時間発展させます。反応速度は R = k(T)·C·A·(1+κM)/(1+βB)
        （金属銀による自己触媒の項を含む）で、吸収光子数のクラスごとに
        速度倍率が変わります。温度依存は Arrhenius 型、拡散は
        近傍平均（ラプラシアン近似）です。パラメータは TRI-X 400 + D-76 /
        20℃ / Large Tank の条件で Kodak F-4017 の実測特性曲線にフィットした
        値を使います（全 244 点で RMSE 0.095）。ただし残差がデジタイズ誤差を
        なお上回るため、精度分類は Calibrated とせず Experimental のままです。
        温度依存（活性化エネルギー）は未校正で、20℃ 以外は近似として扱います。
      </p>

      <div className="bench-controls">
        <div className="control-row">
          <label htmlFor="wet-temp">現像温度 {temperatureC.toFixed(1)} ℃</label>
          <input
            id="wet-temp"
            type="range"
            min={15}
            max={30}
            step={0.5}
            value={temperatureC}
            onChange={(e) => onTemperatureChange(Number(e.target.value))}
          />
        </div>

        <div className="control-row">
          <span className="control-label">時間加速</span>
          {([1, 10, 60] as Speed[]).map((s) => (
            <button
              key={s}
              type="button"
              className={speed === s ? 'bench-button is-active' : 'bench-button'}
              onClick={() => setSpeed(s)}
            >
              ×{s}
            </button>
          ))}
          <span className="control-note">
            経過時間（シミュレーション）:{' '}
            <span className="numeric">{formatTime(devState?.timeSec ?? 0)}</span>
            {agitating && running && ' / 撹拌中'}
          </span>
        </div>

        <div className="control-row">
          <label htmlFor="wet-agitation-interval">撹拌間隔 [s]（0 = 撹拌なし）</label>
          <input
            id="wet-agitation-interval"
            type="number"
            min={0}
            step={10}
            value={agitationIntervalSec}
            onChange={(e) => setAgitationIntervalSec(Math.max(0, Number(e.target.value) || 0))}
          />
          <button
            type="button"
            className="bench-button"
            onClick={agitateNow}
            disabled={!devState}
          >
            今すぐ撹拌
          </button>
        </div>

        <div className="control-row">
          {!running ? (
            <button type="button" className="bench-button" onClick={startOrResume}>
              {devState ? '現像を再開' : '現像開始'}
            </button>
          ) : (
            <button type="button" className="bench-button" onClick={() => setRunning(false)}>
              一時停止
            </button>
          )}
          <button
            type="button"
            className="bench-button"
            onClick={finishDevelopment}
            disabled={!devState}
          >
            現像終了（停止・定着してネガを確定）
          </button>
          <button
            type="button"
            className="bench-button"
            onClick={resetDevelopment}
            disabled={!devState}
          >
            現像をリセット
          </button>
          <span className="accuracy-badge">
            精度分類: {TRIX400_D76_LARGETANK_CALIBRATION.accuracy}
            （現像モデル: F-4017 実測曲線へフィット済み・RMSE{' '}
            {TRIX400_D76_LARGETANK_CALIBRATION.fit.rmse.toFixed(3)}、Calibrated 未達）
          </span>
        </div>
      </div>

      {density && devState && (
        <div className="field-block">
          <h3>現在の濃度フィールド（シミュレーション状態から毎ステップ計算）</h3>
          <FieldCanvas field={density} map={densityMapper} />
          <p className="control-note">
            D = basePlusFog + coveringPower·M（係数は F-4017 フィット値:
            basePlusFog {DENSITY_CALIBRATION.basePlusFog.toFixed(3)} / coveringPower{' '}
            {DENSITY_CALIBRATION.coveringPower.toFixed(2)}）。
            平均 D: <span className="numeric">{mean(density.data).toFixed(3)}</span> /
            平均金属銀 M: <span className="numeric">{mean(devState.metallicSilver.data).toFixed(3)}</span>
          </p>
        </div>
      )}

      {negativeDensity && (
        <p className="control-note">
          ネガが確定しました。Light Table で透過光表示で観察できます。
        </p>
      )}

      <p className="room-status">
        chemistry model v{CHEMISTRY_MODEL_INFO.version} / {CHEMISTRY_MODEL_INFO.status}
      </p>
    </section>
  );
}
