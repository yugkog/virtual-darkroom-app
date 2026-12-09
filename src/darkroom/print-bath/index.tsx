import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PAPER_BATH_PARAMETERS,
  PAPER_DENSITY_CALIBRATION,
  PAPER_DEVELOPMENT_PARAMETERS,
  createPaperDevelopmentState,
  stepPaperDevelopment,
} from '../../engine/printing';
import {
  beginProcessing,
  finalizeNegative,
  fixedFraction,
  stepFixing,
  stepStopBath,
  stepWashing,
  type DevelopmentState,
  type FilmProcessState,
} from '../../engine/chemistry';
import { densityFromSilver } from '../../engine/densitometry';
import { ILFORD_MULTIGRADE_RC_DELUXE } from '../../materials/papers/ilford-multigrade-rc-deluxe';
import { useSession } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';

/**
 * Print Bath（Phase 4）: 印画紙の現像。
 * 像の出現は現像 kinetics の時間発展そのものであり、完成画像の
 * フェードインは行わない。表示は毎ステップ、金属銀量 M から
 * 反射濃度を計算して描く。停止・定着・水洗を経てプリントとして
 * 確定し、手順記録とともに Archive へ保管される。
 */

const STEP_SEC = 0.5;
type Speed = 1 | 10 | 60;

const printMapper: FieldMapper = (d) => {
  const g = Math.round(255 * clamp01(Math.pow(10, -d)));
  return [g, g, g];
};

function mean(data: Float32Array): number {
  let s = 0;
  for (let i = 0; i < data.length; i++) s += data[i];
  return data.length > 0 ? s / data.length : 0;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function PrintBath() {
  const session = useSession();
  const paper = session.exposedPaper;
  const devState = session.paperDevState;
  const proc = session.paperProcess;

  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>(10);
  const [doneNote, setDoneNote] = useState<string | null>(null);

  const stateRef = useRef<DevelopmentState | null>(devState);
  const accRef = useRef(0);
  const speedRef = useRef<Speed>(speed);
  speedRef.current = speed;
  const setRef = useRef(session.setPaperDevState);
  setRef.current = session.setPaperDevState;

  useEffect(() => {
    stateRef.current = devState;
    if (!devState) setRunning(false);
  }, [devState]);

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
      accRef.current += wallDt * speedRef.current;
      let advanced = false;
      while (accRef.current >= STEP_SEC && current) {
        accRef.current -= STEP_SEC;
        current = stepPaperDevelopment(current, STEP_SEC);
        advanced = true;
      }
      if (current && advanced) {
        stateRef.current = current;
        setRef.current(current);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const density = useMemo(
    () =>
      devState
        ? densityFromSilver(devState.metallicSilver, PAPER_DENSITY_CALIBRATION)
        : proc
          ? finalizeNegative(proc, PAPER_DENSITY_CALIBRATION, PAPER_BATH_PARAMETERS).density
          : null,
    [devState, proc],
  );

  if (!paper && !doneNote) {
    return (
      <section>
        <div className="room-header">
          <h2>Print Bath</h2>
          <p className="room-role">印画紙の現像</p>
        </div>
        <p className="room-description">
          まだ露光済みの印画紙がありません。Enlarger でネガを投影し、
          印画紙へ露光すると、その印画紙がここへ引き継がれます。
        </p>
      </section>
    );
  }

  const startDevelopment = () => {
    if (!paper) return;
    session.setPaperDevState(
      createPaperDevelopmentState(paper.latent, paper.procedure.development.temperatureK),
    );
    setRunning(true);
  };

  const toStop = () => {
    if (!devState) return;
    setRunning(false);
    session.setPaperProcess(beginProcessing(devState));
    session.setPaperDevState(null);
  };

  const stepBath = (kind: 'stop' | 'fix' | 'wash', dtSec: number) => {
    if (!proc) return;
    let next: FilmProcessState = proc;
    if (kind === 'stop') {
      next = stepStopBath(next, PAPER_DEVELOPMENT_PARAMETERS, PAPER_BATH_PARAMETERS, dtSec);
    } else if (kind === 'fix') {
      next = stepFixing(next, PAPER_BATH_PARAMETERS, dtSec);
    } else {
      next = stepWashing(next, PAPER_BATH_PARAMETERS, dtSec);
    }
    session.setPaperProcess(next);
  };

  const finalizePrint = () => {
    if (!proc || !paper) return;
    const fin = finalizeNegative(proc, PAPER_DENSITY_CALIBRATION, PAPER_BATH_PARAMETERS);
    session.addPrint({
      density: fin.density,
      procedure: {
        ...paper.procedure,
        development: {
          ...paper.procedure.development,
          durationSec: proc.developmentTimeSec,
        },
        baths: {
          stopSec: proc.stopTimeSec,
          fixSec: proc.fixTimeSec,
          washSec: proc.washTimeSec,
        },
      },
      meanDensity: mean(fin.density.data),
    });
    session.setPaperProcess(null);
    session.setExposedPaper(null);
    setDoneNote(
      `プリントを確定し、Archive に保管しました（平均反射濃度 ${mean(fin.density.data).toFixed(3)}）。` +
        (fin.warnings.length > 0 ? ` ${fin.warnings.join(' ')}` : ''),
    );
  };

  return (
    <section>
      <div className="room-header">
        <h2>Print Bath</h2>
        <p className="room-role">印画紙の現像</p>
      </div>

      <p className="room-description">
        {ILFORD_MULTIGRADE_RC_DELUXE.productName} の現像です。
        メーカー公表の目安は {ILFORD_MULTIGRADE_RC_DELUXE.recommendedProcess.developer}、
        {ILFORD_MULTIGRADE_RC_DELUXE.recommendedProcess.temperatureC}℃ で約{' '}
        {ILFORD_MULTIGRADE_RC_DELUXE.recommendedProcess.developmentTimeSec} 秒です。
        像の出現は現像 kinetics の時間発展として計算し、表示は金属銀量から
        反射濃度へ換算したものです（フェードイン等の演出はしません）。
        現像パラメータは候補値で、精度分類は Experimental です。
      </p>

      {doneNote && <p className="control-note">{doneNote}</p>}

      {paper && (
        <div className="bench-controls">
          <div className="control-row">
            <span className="control-note">
              号数 {paper.procedure.grade} / 倍率{' '}
              {paper.procedure.enlarger.magnification.toFixed(1)} 倍 / F
              {paper.procedure.enlarger.apertureFNumber} / 露光{' '}
              {paper.procedure.enlarger.exposureTimeSec.toFixed(1)} 秒 / マスク{' '}
              {paper.procedure.masks.length} 件 / 経過{' '}
              <span className="numeric">
                {formatTime(devState?.timeSec ?? proc?.developmentTimeSec ?? 0)}
              </span>
              {proc && (
                <>
                  {' / '}定着溶解率{' '}
                  <span className="numeric">{(fixedFraction(proc) * 100).toFixed(1)} %</span>
                </>
              )}
            </span>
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
          </div>
          <div className="control-row">
            {!devState && !proc && (
              <button type="button" className="bench-button" onClick={startDevelopment}>
                現像開始（現像液に浸す）
              </button>
            )}
            {devState && !running && (
              <button type="button" className="bench-button" onClick={() => setRunning(true)}>
                現像を再開
              </button>
            )}
            {devState && running && (
              <button type="button" className="bench-button" onClick={() => setRunning(false)}>
                一時停止
              </button>
            )}
            {devState && (
              <button type="button" className="bench-button" onClick={toStop}>
                現像を止める（停止浴へ）
              </button>
            )}
            {proc && proc.phase === 'stop' && (
              <>
                <button type="button" className="bench-button" onClick={() => stepBath('stop', 10)}>
                  停止 +10 秒
                </button>
                <button type="button" className="bench-button" onClick={() => stepBath('fix', 30)}>
                  定着へ（+30 秒）
                </button>
                <button type="button" className="bench-button" onClick={finalizePrint}>
                  このままプリントを確定
                </button>
              </>
            )}
            {proc && proc.phase === 'fix' && (
              <>
                <button type="button" className="bench-button" onClick={() => stepBath('fix', 30)}>
                  定着 +30 秒
                </button>
                <button type="button" className="bench-button" onClick={() => stepBath('wash', 60)}>
                  水洗へ（+60 秒）
                </button>
                <button type="button" className="bench-button" onClick={finalizePrint}>
                  プリントを確定
                </button>
              </>
            )}
            {proc && proc.phase === 'wash' && (
              <>
                <button type="button" className="bench-button" onClick={() => stepBath('wash', 60)}>
                  水洗 +60 秒
                </button>
                <button type="button" className="bench-button" onClick={finalizePrint}>
                  プリントを確定（Archive へ）
                </button>
              </>
            )}
            {proc && proc.phase === 'development' && (
              <button type="button" className="bench-button" onClick={() => stepBath('stop', 10)}>
                停止浴 +10 秒
              </button>
            )}
          </div>
        </div>
      )}

      {density && (
        <div className="field-block">
          <h3>印画紙の反射濃度（現像の時間発展から計算）</h3>
          <div className="lightbox">
            <FieldCanvas field={density} map={printMapper} />
          </div>
          <p className="control-note">
            平均反射濃度: <span className="numeric">{mean(density.data).toFixed(3)}</span>
            （紙白 D ≈ {PAPER_DENSITY_CALIBRATION.basePlusFog.toFixed(3)}）
          </p>
        </div>
      )}
    </section>
  );
}
