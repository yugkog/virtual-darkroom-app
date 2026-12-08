import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DevelopmentParameters,
  DevelopmentState,
  FilmProcessState,
} from '../../engine/chemistry';
import {
  CHEMISTRY_MODEL_INFO,
  beginProcessing,
  createDevelopmentState,
  finalizeNegative,
  fixedFraction,
  residualHalideMean,
  stepFixing,
  stepStopBath,
  stepWashing,
  DEFAULT_BATH_PARAMETERS,
} from '../../engine/chemistry';
import { TRIX400_D76_LARGETANK_CALIBRATION } from '../../engine/chemistry/calibration';
import { densityFromSilver } from '../../engine/densitometry';
import { useSession } from '../../app/session';
import type { NegativeInfo } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';
import {
  isAgitationActive,
  type AgitationSchedule,
  type DevelopmentProcedure,
} from '../../project/procedure';
import { advanceDevelopment } from '../../project/replay';
import { DEFAULT_GRAIN_POPULATION } from '../../engine/latent-image';

/**
 * 現像条件は TRI-X 400 + D-76 / Large Tank を前提とし、パラメータは
 * F-4017 実測特性曲線へのフィット済み校正レコードから取る。
 * 残差が残るため精度分類は Experimental のまま（校正レコード参照）。
 *
 * 時間発展は固定ステップ（STEP_SEC）で進める。倍速設定は実時間の
 * 進み方だけを変え、シミュレーションの刻みは変えない（仕様書 2.6）。
 * 実行条件は手順記録として保存され、同じ条件をリプレイで再現できる。
 */
const BASE_PARAMETERS = TRIX400_D76_LARGETANK_CALIBRATION.parameters;
const DENSITY_CALIBRATION = TRIX400_D76_LARGETANK_CALIBRATION.silverDensity;
/** 撹拌中に一時的に上げるバルク交換係数 q [1/s]（校正時の撹拌条件と同一） */
const AGITATED_EXCHANGE_RATE = 0.05;
/** 1 回の撹拌の継続時間 [s]（シミュレーション時間） */
const AGITATION_DURATION_SEC = 5;
/** 時間発展の固定ステップ [s] */
const STEP_SEC = 0.5;

type Speed = 1 | 10 | 60;

/** 実行条件のスナップショット（手順記録の材料。現像開始時に固定する） */
interface RunConfig {
  parameters: DevelopmentParameters;
  temperatureK: number;
  initialBulkConcentration: number;
  schedule: AgitationSchedule;
}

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
  const { latent, devState, filmProcess, negativeDensity } = session;

  const [temperatureC, setTemperatureC] = useState(20);
  const [speed, setSpeed] = useState<Speed>(10);
  const [running, setRunning] = useState(false);
  const [agitationIntervalSec, setAgitationIntervalSec] = useState(60);
  const [dilution, setDilution] = useState<1 | 0.5>(1);
  const [tankVolumeMl, setTankVolumeMl] = useState<number>(0); // 0 = 無限（大タンク近似）
  const [manualCount, setManualCount] = useState(0);
  const [agitatingNow, setAgitatingNow] = useState(false);

  const stateRef = useRef<DevelopmentState | null>(devState);
  const configRef = useRef<RunConfig | null>(null);
  const bulkSamplesRef = useRef<{ tSec: number; concentration: number }[]>([]);
  const accumulatorRef = useRef(0);
  const procIdRef = useRef(1);
  const setDevStateRef = useRef(session.setDevState);
  setDevStateRef.current = session.setDevState;
  const speedRef = useRef<Speed>(speed);
  speedRef.current = speed;

  useEffect(() => {
    stateRef.current = devState;
    if (!devState) {
      setRunning(false);
      accumulatorRef.current = 0;
    }
  }, [devState]);

  const applyState = (next: DevelopmentState | null) => {
    stateRef.current = next;
    setDevStateRef.current(next);
  };

  // 現像ループ: 実時間を蓄積し、固定ステップでだけ進める（倍速非依存）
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
      const config = configRef.current;
      if (!current || !config) return;
      accumulatorRef.current += wallDt * speedRef.current;
      let advanced = false;
      while (accumulatorRef.current >= STEP_SEC && current) {
        accumulatorRef.current -= STEP_SEC;
        current = advanceDevelopment(
          current,
          config.parameters,
          config.schedule,
          AGITATED_EXCHANGE_RATE,
          STEP_SEC,
          STEP_SEC,
          (tSec, concentration) => {
            const arr = bulkSamplesRef.current;
            if (arr.length === 0 || tSec - arr[arr.length - 1].tSec >= 5) {
              arr.push({ tSec, concentration });
            }
          },
        );
        advanced = true;
      }
      if (current && advanced) {
        setAgitatingNow(isAgitationActive(config.schedule, current.timeSec));
        applyState(current);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const started = devState !== null || filmProcess !== null;

  const startOrResume = () => {
    if (!latent) return;
    if (!stateRef.current) {
      const schedule: AgitationSchedule = {
        intervalSec: agitationIntervalSec > 0 ? agitationIntervalSec : null,
        durationSec: AGITATION_DURATION_SEC,
        manual: [],
      };
      const parameters: DevelopmentParameters = {
        ...BASE_PARAMETERS,
        tankVolumeMl: tankVolumeMl > 0 ? tankVolumeMl : undefined,
      };
      configRef.current = {
        parameters,
        temperatureK: temperatureC + 273.15,
        initialBulkConcentration: dilution,
        schedule,
      };
      bulkSamplesRef.current = [{ tSec: 0, concentration: dilution }];
      setManualCount(0);
      applyState(
        createDevelopmentState(latent, temperatureC + 273.15, dilution),
      );
    }
    setRunning(true);
  };

  const agitateNow = () => {
    const current = stateRef.current;
    const config = configRef.current;
    if (!current || !config) return;
    config.schedule = {
      ...config.schedule,
      manual: [
        ...config.schedule.manual,
        { startSec: current.timeSec, durationSec: AGITATION_DURATION_SEC },
      ],
    };
    setManualCount(config.schedule.manual.length);
    setAgitatingNow(true);
  };

  /** 現像を止めて停止浴へ移る */
  const toStopBath = () => {
    const current = stateRef.current;
    if (!current) return;
    setRunning(false);
    session.setFilmProcess(beginProcessing(current));
    applyState(null);
  };

  const stepBath = (kind: 'stop' | 'fix' | 'wash', dtSec: number) => {
    if (!filmProcess || !configRef.current) return;
    const params = configRef.current.parameters;
    let next: FilmProcessState = filmProcess;
    if (kind === 'stop') next = stepStopBath(next, params, DEFAULT_BATH_PARAMETERS, dtSec);
    if (kind === 'fix') next = stepFixing(next, DEFAULT_BATH_PARAMETERS, dtSec);
    if (kind === 'wash') next = stepWashing(next, DEFAULT_BATH_PARAMETERS, dtSec);
    session.setFilmProcess(next);
  };

  /** 標準手順: 停止 30 秒 → 定着 5 分 → 水洗 5 分を一括で進める */
  const runStandardBaths = () => {
    if (!configRef.current) return;
    const params = configRef.current.parameters;
    let fps = filmProcess;
    if (!fps) {
      const current = stateRef.current;
      if (!current) return;
      setRunning(false);
      fps = beginProcessing(current);
      applyState(null);
    }
    if (fps.stopTimeSec <= 0) {
      fps = stepStopBath(fps, params, DEFAULT_BATH_PARAMETERS, 30);
    }
    fps = stepFixing(fps, DEFAULT_BATH_PARAMETERS, Math.max(0, 300 - fps.fixTimeSec));
    fps = stepWashing(fps, DEFAULT_BATH_PARAMETERS, Math.max(0, 300 - fps.washTimeSec));
    session.setFilmProcess(fps);
  };

  /** ネガを確定し、手順記録を残す */
  const finalize = () => {
    if (!filmProcess || !configRef.current || !latent) return;
    const config = configRef.current;
    const fin = finalizeNegative(filmProcess, DENSITY_CALIBRATION, DEFAULT_BATH_PARAMETERS);
    const procedureId = procIdRef.current++;
    const info: NegativeInfo = {
      procedureId,
      devTimeSec: filmProcess.developmentTimeSec,
      temperatureK: config.temperatureK,
      stopSec: filmProcess.stopTimeSec,
      fixSec: filmProcess.fixTimeSec,
      washSec: filmProcess.washTimeSec,
      residualHalideMean: fin.residualHalideMean,
      fixedFraction: fin.fixedFraction,
      residualChemistry: fin.residualChemistry,
      warnings: fin.warnings,
      fromArchive: false,
    };
    const procedure: DevelopmentProcedure = {
      id: procedureId,
      createdAtIso: new Date().toISOString(),
      sourceName: session.sourceName,
      sourceKind: session.sourceKind ?? 'image',
      fullWidth: session.sourceFullLuminance?.width ?? null,
      fullHeight: session.sourceFullLuminance?.height ?? null,
      previewWidth: latent.developableFraction.width,
      previewHeight: latent.developableFraction.height,
      previewPixelSizeMm: latent.developableFraction.pixelSizeMm,
      exposureEv: session.exposureRecord?.ev ?? 0,
      seed: session.exposureRecord?.seed ?? 0,
      withClasses: session.exposureRecord?.withClasses ?? true,
      population: { ...DEFAULT_GRAIN_POPULATION },
      temperatureK: config.temperatureK,
      durationSec: filmProcess.developmentTimeSec,
      stepSec: STEP_SEC,
      parameters: config.parameters,
      initialBulkConcentration: config.initialBulkConcentration,
      agitatedExchangeRatePerSec: AGITATED_EXCHANGE_RATE,
      agitation: config.schedule,
      baths: {
        stopSec: filmProcess.stopTimeSec,
        fixSec: filmProcess.fixTimeSec,
        washSec: filmProcess.washTimeSec,
      },
      density: DENSITY_CALIBRATION,
      bulkSamples:
        config.parameters.tankVolumeMl !== undefined
          ? [...bulkSamplesRef.current]
          : undefined,
      outcome: {
        meanDensity: mean(fin.density.data),
        residualHalideMean: fin.residualHalideMean,
        fixedFraction: fin.fixedFraction,
        residualChemistry: fin.residualChemistry,
        warnings: fin.warnings,
      },
    };
    session.addProcedure(procedure);
    session.setNegativeDensity(fin.density);
    session.setNegativeInfo(info);
    session.setFilmProcess(null);
  };

  const resetDevelopment = () => {
    setRunning(false);
    // 確定済みのネガはリセットでも破棄しない（Archive へ保管してから戻す）
    session.archiveCurrentNegative();
    applyState(null);
    session.setFilmProcess(null);
    session.setNegativeDensity(null);
    session.setNegativeInfo(null);
    configRef.current = null;
    bulkSamplesRef.current = [];
  };

  const density = useMemo(
    () =>
      devState ? densityFromSilver(devState.metallicSilver, DENSITY_CALIBRATION) : null,
    [devState],
  );

  const bathDensity = useMemo(() => {
    if (!filmProcess) return null;
    return finalizeNegative(filmProcess, DENSITY_CALIBRATION, DEFAULT_BATH_PARAMETERS)
      .density;
  }, [filmProcess]);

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
        近傍平均（ラプラシアン近似）です。撹拌は、層とバルク液の間の
        物質移動（交換係数 q の増大）として扱い、有限の液量では主薬の
        消費に応じてバルク濃度が低下します（質量収支つき）。パラメータは
        TRI-X 400 + D-76 / 20℃ / Large Tank の条件で Kodak F-4017 の実測
        特性曲線にフィットした値を使います（全 244 点で RMSE 0.095）。
        ただし残差がデジタイズ誤差をなお上回るため、精度分類は Calibrated
        とせず Experimental のままです。時間発展は 0.5 秒の固定ステップで
        進めるため、倍速設定を変えても最終結果は変わりません。実行条件は
        手順記録として保存され、書き出し時にフル解像度で再計算できます。
      </p>

      {!session.loadedIntoTank && (
        <p className="control-note">
          注: Loading Room を経由していません（タンク装填の記録なし）。
          現像自体は可能ですが、工程の記録としては未装填のまま進みます。
        </p>
      )}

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
            disabled={started}
            onChange={(e) => setTemperatureC(Number(e.target.value))}
          />
          <label htmlFor="wet-dilution">希釈</label>
          <select
            id="wet-dilution"
            value={dilution}
            disabled={started}
            onChange={(e) => setDilution(Number(e.target.value) as 1 | 0.5)}
          >
            <option value={1}>原液（stock）</option>
            <option value={0.5}>1+1（バルク濃度 0.5 から開始）</option>
          </select>
          <label htmlFor="wet-volume">液量</label>
          <select
            id="wet-volume"
            value={tankVolumeMl}
            disabled={started}
            onChange={(e) => setTankVolumeMl(Number(e.target.value))}
          >
            <option value={0}>大タンク（バルク一定）</option>
            <option value={1000}>1000 mL</option>
            <option value={500}>500 mL</option>
            <option value={300}>300 mL</option>
            <option value={150}>150 mL（枯渇が目立つ）</option>
          </select>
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
            <span className="numeric">
              {formatTime(devState?.timeSec ?? filmProcess?.developmentTimeSec ?? 0)}
            </span>
            {agitatingNow && running && ' / 撹拌中'}
            {devState && tankVolumeMl > 0 && (
              <>
                {' / '}バルク主薬濃度:{' '}
                <span className="numeric">{devState.bulkConcentration.toFixed(3)}</span>
              </>
            )}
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
            disabled={started}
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
          <span className="control-note">手動撹拌 {manualCount} 回（手順記録に残ります）</span>
        </div>

        <div className="control-row">
          {!running ? (
            <button
              type="button"
              className="bench-button"
              onClick={startOrResume}
              disabled={filmProcess !== null}
            >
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
            onClick={toStopBath}
            disabled={!devState}
          >
            現像を止める（停止浴へ）
          </button>
          <button
            type="button"
            className="bench-button"
            onClick={resetDevelopment}
            disabled={!devState && !filmProcess && !negativeDensity}
          >
            リセット
          </button>
          <span className="accuracy-badge">
            精度分類: {TRIX400_D76_LARGETANK_CALIBRATION.accuracy}
            （現像モデル: F-4017 実測曲線へフィット済み・RMSE{' '}
            {TRIX400_D76_LARGETANK_CALIBRATION.fit.rmse.toFixed(3)}、Calibrated 未達）
          </span>
        </div>

        {filmProcess && (
          <div className="control-row">
            <span className="control-label">
              工程: {filmProcess.phase === 'stop' && '停止浴'}
              {filmProcess.phase === 'fix' && '定着'}
              {filmProcess.phase === 'wash' && '水洗'}
              {filmProcess.phase === 'development' && '停止浴（未投入）'}
            </span>
            <span className="control-note">
              停止 <span className="numeric">{formatTime(filmProcess.stopTimeSec)}</span> /
              定着 <span className="numeric">{formatTime(filmProcess.fixTimeSec)}</span> /
              水洗 <span className="numeric">{formatTime(filmProcess.washTimeSec)}</span> /
              定着溶解率{' '}
              <span className="numeric">
                {(fixedFraction(filmProcess) * 100).toFixed(1)} %
              </span>{' '}
              / 残留銀塩{' '}
              <span className="numeric">
                {residualHalideMean(filmProcess).toFixed(3)}
              </span>{' '}
              / 残留薬品{' '}
              <span className="numeric">{filmProcess.residualChemistry.toFixed(2)}</span>
            </span>
          </div>
        )}
        {filmProcess && filmProcess.phase === 'stop' && (
          <div className="control-row">
            <button type="button" className="bench-button" onClick={() => stepBath('stop', 10)}>
              停止 +10 秒
            </button>
            <button type="button" className="bench-button" onClick={() => stepBath('stop', 30)}>
              停止 +30 秒
            </button>
            <button type="button" className="bench-button" onClick={() => stepBath('fix', 60)}>
              定着へ（+60 秒）
            </button>
            <button type="button" className="bench-button" onClick={runStandardBaths}>
              標準手順で完了（定着 5 分・水洗 5 分）
            </button>
            <button type="button" className="bench-button" onClick={finalize}>
              このままネガを確定（定着不足のまま）
            </button>
          </div>
        )}
        {filmProcess && filmProcess.phase === 'fix' && (
          <div className="control-row">
            <button type="button" className="bench-button" onClick={() => stepBath('fix', 60)}>
              定着 +60 秒
            </button>
            <button type="button" className="bench-button" onClick={() => stepBath('fix', 240)}>
              定着 +240 秒
            </button>
            <button type="button" className="bench-button" onClick={() => stepBath('wash', 60)}>
              水洗へ（+60 秒）
            </button>
            <button type="button" className="bench-button" onClick={runStandardBaths}>
              標準手順で完了（水洗 5 分まで）
            </button>
            <button type="button" className="bench-button" onClick={finalize}>
              ネガを確定
            </button>
          </div>
        )}
        {filmProcess && filmProcess.phase === 'wash' && (
          <div className="control-row">
            <button type="button" className="bench-button" onClick={() => stepBath('wash', 60)}>
              水洗 +60 秒
            </button>
            <button type="button" className="bench-button" onClick={() => stepBath('wash', 240)}>
              水洗 +240 秒
            </button>
            <button type="button" className="bench-button" onClick={finalize}>
              ネガを確定
            </button>
          </div>
        )}
        {filmProcess && filmProcess.phase === 'development' && (
          <div className="control-row">
            <button type="button" className="bench-button" onClick={() => stepBath('stop', 10)}>
              停止浴 +10 秒
            </button>
            <button type="button" className="bench-button" onClick={runStandardBaths}>
              標準手順で完了（停止 30 秒・定着 5 分・水洗 5 分）
            </button>
          </div>
        )}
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

      {bathDensity && filmProcess && (
        <div className="field-block">
          <h3>浴工程中の濃度（金属銀 + 残留銀塩の寄与を含む見込み）</h3>
          <FieldCanvas field={bathDensity} map={densityMapper} />
          <p className="control-note">
            定着が進むと未現像銀塩が溶解し、乳白色の寄与が消えていきます。
            平均 D: <span className="numeric">{mean(bathDensity.data).toFixed(3)}</span>
          </p>
        </div>
      )}

      {negativeDensity && (
        <p className="control-note">
          ネガが確定しました。手順記録は Archive に保存されています。
          Light Table で透過光表示で観察でき、フル解像度の書き出しも
          手順記録から再計算して行えます。
        </p>
      )}
      {session.negativeInfo && session.negativeInfo.warnings.length > 0 && (
        <p className="control-error">
          {session.negativeInfo.warnings.join(' ')}
        </p>
      )}

      <p className="room-status">
        chemistry model v{CHEMISTRY_MODEL_INFO.version} / {CHEMISTRY_MODEL_INFO.status}
        {' / '}bath model: 停止・定着・水洗は未校正の候補パラメータ（Experimental）
      </p>
    </section>
  );
}
