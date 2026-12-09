import { useMemo, useState } from 'react';
import {
  PAPER_BATH_PARAMETERS,
  PAPER_DENSITY_CALIBRATION,
  PAPER_DEVELOPMENT_PARAMETERS,
  PRINTING_MODEL_INFO,
  createPaperDevelopmentState,
  formPaperLatent,
  projectNegative,
  stepPaperDevelopment,
  type EnlargerSettings,
  type PrintMask,
} from '../../engine/printing';
import {
  beginProcessing,
  finalizeNegative,
  stepFixing,
  stepStopBath,
  stepWashing,
} from '../../engine/chemistry';
import { ILFORD_MULTIGRADE_RC_DELUXE } from '../../materials/papers/ilford-multigrade-rc-deluxe';
import type { ScalarField } from '../../engine/types';
import { useSession } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';

/**
 * Enlarger（Phase 4）: 引き伸ばし機モデル。
 * 投影サイズ・レンズ・絞り・ピント・露光時間から印画紙面の
 * 露光量分布を計算する。覆い焼き・焼き込みは幾何マスクによる
 * 局所露光時間の増減（投影光の遮光／追加露光）として扱う。
 */

/** 露光量 H [lux·s] の表示: 桁が広いため対数スケールで表示する（表示専用） */
const exposureMapper: FieldMapper = (v) => {
  const g = Math.round(255 * clamp01(Math.log10(1 + Math.max(0, v)) / 2));
  return [g, g, g];
};

/** プリント表示: 反射率 R = 10^(−D) */
const printMapper: FieldMapper = (d) => {
  const g = Math.round(255 * clamp01(Math.pow(10, -d)));
  return [g, g, g];
};

function mean(data: Float32Array): number {
  let s = 0;
  for (let i = 0; i < data.length; i++) s += data[i];
  return data.length > 0 ? s / data.length : 0;
}

/** テストストリップ用: 標準条件で最後まで現像した反射濃度 */
function developPrintFully(exposure: ScalarField, grade: number): ScalarField {
  const latent = formPaperLatent(exposure, grade, 777);
  let st = createPaperDevelopmentState(latent, 293.15);
  st = stepPaperDevelopment(st, 60);
  let proc = beginProcessing(st);
  proc = stepStopBath(proc, PAPER_DEVELOPMENT_PARAMETERS, PAPER_BATH_PARAMETERS, 10);
  proc = stepFixing(proc, PAPER_BATH_PARAMETERS, 30);
  proc = stepWashing(proc, PAPER_BATH_PARAMETERS, 120);
  return finalizeNegative(proc, PAPER_DENSITY_CALIBRATION, PAPER_BATH_PARAMETERS).density;
}

let maskIdCounter = 1;

export function EnlargerRoom() {
  const session = useSession();
  const negative = session.negativeDensity;

  const [magnification, setMagnification] = useState(4);
  const [aperture, setAperture] = useState(8);
  const [exposureTimeSec, setExposureTimeSec] = useState(10);
  const [grade, setGrade] = useState(2);
  const [focusErrorMm, setFocusErrorMm] = useState(0);
  const [focalLengthMm, setFocalLengthMm] = useState(50);
  const [masks, setMasks] = useState<PrintMask[]>([]);
  const [strips, setStrips] = useState<{ timeSec: number; density: ScalarField }[] | null>(null);
  const [exposedNote, setExposedNote] = useState<string | null>(null);

  const settings: EnlargerSettings = useMemo(
    () => ({
      headHeightMm: (focalLengthMm * (magnification + 1) * (magnification + 1)) / magnification,
      lensFocalLengthMm: focalLengthMm,
      apertureFNumber: aperture,
      magnification,
      exposureTimeSec,
      focusErrorMm,
      lampIntensity: 1,
    }),
    [focalLengthMm, magnification, aperture, exposureTimeSec, focusErrorMm],
  );

  const exposure = useMemo(
    () => (negative ? projectNegative(negative, settings, masks) : null),
    [negative, settings, masks],
  );

  if (!negative) {
    return (
      <section>
        <div className="room-header">
          <h2>Enlarger</h2>
          <p className="room-role">印画紙への焼き付け</p>
        </div>
        <p className="room-description">
          まだ確定したネガがありません。Wet Bench でネガを確定すると、
          そのネガを引き伸ばし機に装填して印画紙へ投影できます。
        </p>
      </section>
    );
  }

  const negWidthMm = negative.width * negative.pixelSizeMm;
  const printWidthMm = negWidthMm * magnification;

  const addMask = (kind: 'dodge' | 'burn') => {
    setMasks((prev) => [
      ...prev,
      {
        id: maskIdCounter++,
        kind,
        x: 0.3,
        y: 0.3,
        width: 0.4,
        height: 0.4,
        feather: 0.08,
        timeSec: kind === 'dodge' ? 3 : 5,
      },
    ]);
  };

  const updateMask = (id: number, patch: Partial<PrintMask>) => {
    setMasks((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  };

  const makeTestStrips = () => {
    if (!negative) return;
    const times = [0.25, 0.5, 1, 2, 4].map((f) => exposureTimeSec * f);
    const out = times.map((t) => {
      const exp = projectNegative(negative, { ...settings, exposureTimeSec: t }, []);
      return { timeSec: t, density: developPrintFully(exp, grade) };
    });
    setStrips(out);
  };

  const exposePaper = () => {
    if (!exposure) return;
    const latent = formPaperLatent(exposure, grade, 777);
    session.setExposedPaper({
      latent,
      exposureField: exposure,
      procedure: {
        paperId: ILFORD_MULTIGRADE_RC_DELUXE.id,
        enlarger: settings,
        grade,
        masks: [...masks],
        development: { temperatureK: 293.15, durationSec: 0, stepSec: 0.5 },
        baths: { stopSec: 0, fixSec: 0, washSec: 0 },
        negativeProcedureId: session.negativeInfo?.procedureId,
      },
    });
    setExposedNote(
      '印画紙に露光しました。Print Bath で現像できます（潜像は肉眼では見えません）。',
    );
  };

  return (
    <section>
      <div className="room-header">
        <h2>Enlarger</h2>
        <p className="room-role">印画紙への焼き付け</p>
      </div>

      <p className="room-description">
        印画紙は {ILFORD_MULTIGRADE_RC_DELUXE.manufacturer}{' '}
        {ILFORD_MULTIGRADE_RC_DELUXE.productName}（バリアブルコントラスト・
        RC 紙）です。照度は絞りと倍率で減衰し（E ∝ 1/((m+1)²·N²)）、
        周辺減光とピントのずれも投影光の側で計算します。
        覆い焼き・焼き込みは、幾何マスクで投影光を遮る／追加する
        時間として扱い、画像の明暗を直接補正することはしません。
        号数による階調の変化は、印画紙の感度分布の違いとして
        潜像形成に反映します。数値パラメータはモデルの候補値で、
        精度分類は {PRINTING_MODEL_INFO.accuracy} です。
      </p>

      <div className="bench-controls">
        <div className="control-row">
          <label htmlFor="enl-mag">
            倍率 {magnification.toFixed(1)} 倍（プリント幅 {printWidthMm.toFixed(0)} mm）
          </label>
          <input
            id="enl-mag"
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={magnification}
            onChange={(e) => setMagnification(Number(e.target.value))}
          />
          <span className="control-note">
            ヘッド高さ（薄レンズ式からの計算値）:{' '}
            <span className="numeric">{settings.headHeightMm.toFixed(0)} mm</span>
          </span>
        </div>
        <div className="control-row">
          <label htmlFor="enl-focal">レンズ焦点距離</label>
          <select
            id="enl-focal"
            value={focalLengthMm}
            onChange={(e) => setFocalLengthMm(Number(e.target.value))}
          >
            <option value={50}>50 mm</option>
            <option value={75}>75 mm</option>
            <option value={90}>90 mm</option>
          </select>
          <label htmlFor="enl-aperture">絞り F{aperture}</label>
          <input
            id="enl-aperture"
            type="range"
            min={2.8}
            max={16}
            step={0.1}
            value={aperture}
            onChange={(e) => setAperture(Number(e.target.value))}
          />
          <label htmlFor="enl-time">露光時間 {exposureTimeSec.toFixed(1)} 秒</label>
          <input
            id="enl-time"
            type="range"
            min={1}
            max={60}
            step={0.5}
            value={exposureTimeSec}
            onChange={(e) => setExposureTimeSec(Number(e.target.value))}
          />
        </div>
        <div className="control-row">
          <label htmlFor="enl-grade">号数（フィルター）</label>
          <select
            id="enl-grade"
            value={grade}
            onChange={(e) => setGrade(Number(e.target.value))}
          >
            {ILFORD_MULTIGRADE_RC_DELUXE.grades.map((g) => (
              <option key={g.grade} value={g.grade}>
                {g.grade} 号
              </option>
            ))}
          </select>
          <label htmlFor="enl-focus">ピントのずれ {focusErrorMm.toFixed(1)} mm</label>
          <input
            id="enl-focus"
            type="range"
            min={-3}
            max={3}
            step={0.25}
            value={focusErrorMm}
            onChange={(e) => setFocusErrorMm(Number(e.target.value))}
          />
        </div>

        <div className="control-row">
          <span className="control-label">覆い焼き・焼き込み（幾何マスク）</span>
          <button type="button" className="bench-button" onClick={() => addMask('dodge')}>
            覆い焼きマスクを追加
          </button>
          <button type="button" className="bench-button" onClick={() => addMask('burn')}>
            焼き込みマスクを追加
          </button>
        </div>
        {masks.map((m) => (
          <div className="control-row" key={m.id}>
            <span className="control-label">
              {m.kind === 'dodge' ? '覆い焼き' : '焼き込み'} #{m.id}
            </span>
            <label>
              x <input type="number" min={0} max={1} step={0.05} value={m.x} style={{ width: 60 }}
                onChange={(e) => updateMask(m.id, { x: Number(e.target.value) })} />
            </label>
            <label>
              y <input type="number" min={0} max={1} step={0.05} value={m.y} style={{ width: 60 }}
                onChange={(e) => updateMask(m.id, { y: Number(e.target.value) })} />
            </label>
            <label>
              幅 <input type="number" min={0.05} max={1} step={0.05} value={m.width} style={{ width: 60 }}
                onChange={(e) => updateMask(m.id, { width: Number(e.target.value) })} />
            </label>
            <label>
              高さ <input type="number" min={0.05} max={1} step={0.05} value={m.height} style={{ width: 60 }}
                onChange={(e) => updateMask(m.id, { height: Number(e.target.value) })} />
            </label>
            <label>
              時間 [s] <input type="number" min={0} max={60} step={0.5} value={m.timeSec} style={{ width: 60 }}
                onChange={(e) => updateMask(m.id, { timeSec: Number(e.target.value) })} />
            </label>
            <button
              type="button"
              className="bench-button"
              onClick={() => setMasks((prev) => prev.filter((x) => x.id !== m.id))}
            >
              削除
            </button>
          </div>
        ))}

        <div className="control-row">
          <button type="button" className="bench-button" onClick={makeTestStrips}>
            テストストリップを作る（×0.25 / ×0.5 / ×1 / ×2 / ×4）
          </button>
          <button type="button" className="bench-button" onClick={exposePaper}>
            この条件で印画紙へ露光する
          </button>
          {exposedNote && <span className="control-note">{exposedNote}</span>}
        </div>
      </div>

      {exposure && (
        <div className="field-block">
          <h3>印画紙面の露光量分布（表示は対数スケール）</h3>
          <FieldCanvas field={exposure} map={exposureMapper} />
          <p className="control-note">
            平均露光量 H: <span className="numeric">{mean(exposure.data).toFixed(2)}</span>
            lux·s（感度点の目安: 号数 2 で約 4.2 lux·s）。マスクがある場合は
            局所露光時間の増減が反映されています。
          </p>
        </div>
      )}

      {strips && (
        <div className="field-block">
          <h3>テストストリップ（標準現像 60 秒で現像した結果）</h3>
          <div className="compare-row">
            {strips.map((s) => (
              <div className="field-block" key={s.timeSec}>
                <h3>{s.timeSec.toFixed(1)} 秒</h3>
                <FieldCanvas field={s.density} map={printMapper} />
                <p className="control-note">
                  平均反射濃度 <span className="numeric">{mean(s.density.data).toFixed(3)}</span>
                </p>
              </div>
            ))}
          </div>
          <p className="control-note">
            テストストリップは覆い焼き・焼き込みなしで計算しています。
            本露光はマスク込みの条件で別途行ってください。
          </p>
        </div>
      )}
    </section>
  );
}
