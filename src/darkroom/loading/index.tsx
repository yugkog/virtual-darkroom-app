import { useState } from 'react';
import type { LatentImage } from '../../engine/latent-image';
import { useSession } from '../../app/session';

/**
 * Loading Room（Phase 3）: リール巻きとタンク装填の工程。
 * 遮光が保たれないままフィルムを取り出すと、潜像に一様な
 * 光漏れ露光（カブリ）が加わる。加わったカブリは潜像そのものを
 * 書き換える物理的な結果として残り、取り消しはできない。
 */

/** 光漏れ 1 回で加わる現像可能割合の増加（未露光部基準、候補値） */
const LIGHT_LEAK_FOG = 0.3;

function applyLightLeak(latent: LatentImage): LatentImage {
  const fog = (data: Float32Array): Float32Array => {
    const out = new Float32Array(data.length);
    for (let i = 0; i < data.length; i++) {
      out[i] = data[i] + LIGHT_LEAK_FOG * (1 - data[i]);
    }
    return out;
  };
  const next: LatentImage = {
    ...latent,
    developableFraction: {
      ...latent.developableFraction,
      data: fog(latent.developableFraction.data),
    },
  };
  if (latent.classes) {
    // カブリ分は最も遅いクラス（最小光子数クラス）に加える
    const fractions = latent.classes.fractions.map((f, i) =>
      i === 0 ? { ...f, data: fog(f.data) } : f,
    );
    // 合計が developableFraction と一致するよう、他のクラスは元のまま、
    // 最初のクラスだけ「合計 − 他クラス」に調整する
    const total = next.developableFraction.data;
    const first = new Float32Array(total.length);
    for (let i = 0; i < total.length; i++) {
      let rest = 0;
      for (let j = 1; j < fractions.length; j++) rest += fractions[j].data[i];
      first[i] = Math.max(0, total[i] - rest);
    }
    fractions[0] = { ...fractions[0], data: first };
    next.classes = { ...latent.classes, fractions };
  }
  return next;
}

type Step = 'start' | 'reeled' | 'loaded';

export function LoadingRoom() {
  const session = useSession();
  const [dark, setDark] = useState(false);
  const [step, setStep] = useState<Step>('start');
  const [leaks, setLeaks] = useState(0);

  const latent = session.latent;

  const handleLeakIfLit = (): boolean => {
    if (dark) return false;
    if (latent) {
      session.setLatent(applyLightLeak(latent));
      setLeaks((n) => n + 1);
    }
    return true;
  };

  const reelFilm = () => {
    handleLeakIfLit();
    setStep('reeled');
  };

  const loadTank = () => {
    if (step !== 'reeled') return;
    handleLeakIfLit();
    setStep('loaded');
    session.setLoadedIntoTank(true);
  };

  const reset = () => {
    setStep('start');
    setDark(false);
    session.setLoadedIntoTank(false);
  };

  return (
    <section>
      <div className="room-header">
        <h2>Loading Room</h2>
        <p className="room-role">フィルムの現像タンクへの装填</p>
      </div>

      <p className="room-description">
        露光済みフィルムをリールに巻き、遮光された現像タンクへ装填します。
        明かりがついたままフィルムを取り出すと、潜像に一様な光漏れ
        （カブリ）が加わります。カブリは潜像そのものへの物理的な
        変化として残り、この工程をやり直しても消えません。
        光漏れの量（現像可能割合 +{LIGHT_LEAK_FOG}）は未校正の候補値です。
      </p>

      {!latent && (
        <p className="room-description">
          まだ潜像がありません。Exposure Bench で露光すると、
          そのフィルムをここで装填できます。
        </p>
      )}

      <div className="bench-controls">
        <div className="control-row">
          <span className="control-label">室内の明かり</span>
          <button
            type="button"
            className={!dark ? 'bench-button is-active' : 'bench-button'}
            onClick={() => setDark(false)}
          >
            点灯
          </button>
          <button
            type="button"
            className={dark ? 'bench-button is-active' : 'bench-button'}
            onClick={() => setDark(true)}
          >
            消灯（暗室）
          </button>
          <span className="control-note">
            {dark
              ? '暗室状態です。フィルムを取り出しても光漏れは起きません。'
              : '点灯中です。この状態でフィルムを取り出すと光漏れします。'}
          </span>
        </div>

        <div className="control-row">
          <button
            type="button"
            className="bench-button"
            onClick={reelFilm}
            disabled={!latent || step !== 'start'}
          >
            1. フィルムをリールに巻く
          </button>
          <button
            type="button"
            className="bench-button"
            onClick={loadTank}
            disabled={!latent || step !== 'reeled'}
          >
            2. タンクに装填して蓋を閉める
          </button>
          <button type="button" className="bench-button" onClick={reset}>
            工程をやり直す
          </button>
        </div>

        <div className="control-row">
          <span className="control-note">
            状態:{' '}
            {step === 'start' && 'フィルムはカートリッジ／ホルダーの中'}
            {step === 'reeled' && 'リールに巻かれた状態（まだ遮光されていない）'}
            {step === 'loaded' && 'タンクに装填済み。Wet Bench で現像できます'}
            {leaks > 0 && ` / 光漏れ ${leaks} 回（潜像にカブリが加わっています）`}
          </span>
        </div>
        {session.loadedIntoTank && (
          <p className="control-note">
            装填の記録は Wet Bench に引き継がれます。
          </p>
        )}
      </div>
    </section>
  );
}
