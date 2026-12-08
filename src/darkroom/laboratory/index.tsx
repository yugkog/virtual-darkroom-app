import { useMemo, useState } from 'react';
import type { DevelopmentState } from '../../engine/chemistry';
import {
  createDevelopmentState,
  reactionRateField,
  stepDevelopment,
} from '../../engine/chemistry';
import { TRIX400_D76_LARGETANK_CALIBRATION } from '../../engine/chemistry/calibration';
import type { ScalarField } from '../../engine/types';
import { useSession } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';

/**
 * Laboratory Mode の基礎（Phase 2）。
 * 現像タンク内部の局所状態を、シミュレーションの内部状態そのものから
 * 描く。演出としてのフェード等は使わない。Wet Bench と同じ現像状態を
 * 共有し、ここでの時間発展も同じエンジン・同じパラメータで行う。
 */

type FieldKind = 'halide' | 'silver' | 'developer' | 'inhibitor' | 'rate' | 'classSlow' | 'classFast';

const FIELD_LABELS: Record<FieldKind, string> = {
  halide: '未反応銀塩 A',
  silver: '金属銀 M',
  developer: '主薬濃度 C',
  inhibitor: '抑制物質 B',
  rate: '反応速度 R',
  classSlow: '低光子数クラスの残存 A',
  classFast: '高光子数クラスの残存 A',
};

function stats(field: ScalarField): { min: number; max: number; mean: number } {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < field.data.length; i++) {
    const v = field.data[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const n = field.data.length;
  return { min: n ? min : 0, max: n ? max : 0, mean: n ? sum / n : 0 };
}

/** 値域をその場の最大値で正規化して描く（読み取り値として使う表示） */
function normalizedMapper(field: ScalarField): FieldMapper {
  const { max } = stats(field);
  const scale = max > 0 ? 1 / max : 1;
  return (v) => {
    const g = Math.round(255 * clamp01(v * scale));
    return [g, g, g];
  };
}

const fixedMapper: FieldMapper = (v) => {
  const g = Math.round(255 * clamp01(v));
  return [g, g, g];
};

export function Laboratory() {
  const session = useSession();
  const [kind, setKind] = useState<FieldKind>('halide');

  const state: DevelopmentState | null =
    session.devState ?? session.filmProcess?.dev ?? null;

  const field = useMemo(() => {
    if (!state) return null;
    switch (kind) {
      case 'halide':
        return state.unreactedHalide;
      case 'silver':
        return state.metallicSilver;
      case 'developer':
        return state.developerConcentration;
      case 'inhibitor':
        return state.inhibitorConcentration;
      case 'rate':
        return reactionRateField(state, TRIX400_D76_LARGETANK_CALIBRATION.parameters);
      case 'classSlow':
        return state.halideClasses?.fields[0] ?? state.unreactedHalide;
      case 'classFast': {
        const fields = state.halideClasses?.fields;
        return fields ? fields[fields.length - 1] : state.unreactedHalide;
      }
    }
  }, [state, kind]);

  const fieldStats = useMemo(() => (field ? stats(field) : null), [field]);

  const startExperiment = () => {
    if (!session.latent) return;
    session.setDevState(createDevelopmentState(session.latent, 293.15, 1));
  };

  const advance = (dtSec: number) => {
    if (!session.devState) return;
    session.setDevState(
      stepDevelopment(
        session.devState,
        TRIX400_D76_LARGETANK_CALIBRATION.parameters,
        dtSec,
      ),
    );
  };

  return (
    <section>
      <div className="room-header">
        <h2>Laboratory</h2>
        <p className="room-role">現像タンク内部の局所状態の観察</p>
      </div>

      <p className="room-description">
        Wet Bench と同じシミュレーション内部状態を直接表示します。
        表示はすべて状態変数そのもので、画像処理による演出は加えていません。
        反応速度 R は現在の状態から R = k(T)·C·A·(1+κM)/(1+βB) で計算した
        場です（クラス別 kinetics を含む）。A・C・B・R は場の最大値で
        正規化して描き、読み取り値（最小・最大・平均）を併記します。
        パラメータは校正レコード（F-4017 フィット値）を使います。
      </p>

      {!state && (
        <p className="room-description">
          現在、観察できる現像状態がありません。Exposure Bench で潜像を
          形成し、Wet Bench で現像を始めるか、下のボタンで校正条件の
          実験状態をここに作ってください。
        </p>
      )}
      {!state && session.latent && (
        <div className="bench-controls">
          <div className="control-row">
            <button type="button" className="bench-button" onClick={startExperiment}>
              潜像から実験状態を作る（20℃・原液・撹拌なし）
            </button>
          </div>
        </div>
      )}

      {state && field && (
        <>
          <div className="bench-controls">
            <div className="control-row">
              <span className="control-label">表示する状態変数</span>
              {(Object.keys(FIELD_LABELS) as FieldKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={kind === k ? 'bench-button is-active' : 'bench-button'}
                  onClick={() => setKind(k)}
                  disabled={
                    (k === 'classSlow' || k === 'classFast') && !state.halideClasses
                  }
                >
                  {FIELD_LABELS[k]}
                </button>
              ))}
            </div>
            <div className="control-row">
              <span className="control-note">
                経過時間 <span className="numeric">{state.timeSec.toFixed(1)} s</span>
                {' / '}温度 <span className="numeric">{(state.temperatureK - 273.15).toFixed(1)} ℃</span>
                {' / '}バルク濃度 <span className="numeric">{state.bulkConcentration.toFixed(3)}</span>
                {fieldStats && (
                  <>
                    {' / '}{FIELD_LABELS[kind]}: 最小{' '}
                    <span className="numeric">{fieldStats.min.toFixed(4)}</span> / 最大{' '}
                    <span className="numeric">{fieldStats.max.toFixed(4)}</span> / 平均{' '}
                    <span className="numeric">{fieldStats.mean.toFixed(4)}</span>
                  </>
                )}
              </span>
            </div>
            {session.devState && (
              <div className="control-row">
                <button type="button" className="bench-button" onClick={() => advance(10)}>
                  +10 秒進める
                </button>
                <button type="button" className="bench-button" onClick={() => advance(60)}>
                  +60 秒進める
                </button>
                <span className="control-note">
                  ここで進めた時間は Wet Bench の現像状態にも反映されます
                  （同じ物質・同じ状態を共有）。
                </span>
              </div>
            )}
            {!session.devState && (
              <p className="control-note">
                浴工程中（停止・定着・水洗）のため、ここでは観察のみ可能です。
              </p>
            )}
          </div>

          <div className="field-block">
            <h3>{FIELD_LABELS[kind]}</h3>
            <FieldCanvas
              field={field}
              map={kind === 'silver' ? fixedMapper : normalizedMapper(field)}
            />
            <p className="control-note">
              {kind === 'silver'
                ? '金属銀 M は 0..1 の絶対スケールで表示しています。'
                : '表示は場の最大値で正規化しています（絶対値は上の読み取り値を参照）。'}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
