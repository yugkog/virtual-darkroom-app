import { useState } from 'react';
import { useSession } from '../../app/session';
import type { NegativeInfo } from '../../app/session';
import type { DevelopmentProcedure } from '../../project/procedure';
import { procedureToJson } from '../../project/procedure';
import { runProcedureReplay } from '../../project/replay';
import { downloadBlob } from '../../project/exporter';

/**
 * Archive（Phase 3 完成形）: 物質オブジェクト（ネガ・プリント）と
 * 手順記録を併せて保管する実験ノート（仕様書 3.8）。
 * 手順記録は、過去の条件の再利用と、一部を変更しての再実行に使う。
 * 再実行は現在のソース（プレビュー解像度）に対して行い、結果は
 * 新しいネガとして保管される。
 */

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function meanOf(data: Float32Array): number {
  let s = 0;
  for (let i = 0; i < data.length; i++) s += data[i];
  return data.length > 0 ? s / data.length : 0;
}

function agitationSummary(p: DevelopmentProcedure): string {
  const parts: string[] = [];
  if (p.agitation.intervalSec !== null) {
    parts.push(`${p.agitation.intervalSec} 秒間隔 × ${p.agitation.durationSec} 秒`);
  } else {
    parts.push('自動撹拌なし');
  }
  if (p.agitation.manual.length > 0) {
    parts.push(`手動 ${p.agitation.manual.length} 回`);
  }
  return parts.join(' / ');
}

export function ArchiveRoom() {
  const session = useSession();
  const { branchNegatives, devState, filmProcess } = session;
  const busy = devState !== null || filmProcess !== null;
  const [rerunNote, setRerunNote] = useState<string | null>(null);
  const [editDuration, setEditDuration] = useState<Record<number, string>>({});
  const [editTemp, setEditTemp] = useState<Record<number, string>>({});

  const recall = (neg: (typeof branchNegatives)[number]) => {
    session.setNegativeDensity(neg.density);
    const info: NegativeInfo = {
      procedureId: neg.procedureId,
      devTimeSec: neg.devTimeSec,
      temperatureK: neg.temperatureK,
      stopSec: neg.stopSec ?? 0,
      fixSec: neg.fixSec ?? 0,
      washSec: neg.washSec ?? 0,
      residualHalideMean: neg.residualHalideMean ?? 0,
      fixedFraction: neg.fixedFraction ?? 0,
      residualChemistry: neg.residualChemistry ?? 0,
      warnings: [],
      fromArchive: true,
    };
    session.setNegativeInfo(info);
  };

  const downloadProcedure = (p: DevelopmentProcedure) => {
    downloadBlob(
      new Blob([procedureToJson(p)], { type: 'application/json' }),
      `procedure-${p.id}.json`,
    );
  };

  /** 手順記録の一部を変えて再実行し、結果を新しいネガとして保管する */
  const rerun = (p: DevelopmentProcedure) => {
    if (!session.sourceField || !session.sourceName) {
      setRerunNote('再実行できるソースが読み込まれていません。');
      return;
    }
    if (p.sourceName !== session.sourceName) {
      setRerunNote(
        `手順 #${p.id} のソースは ${p.sourceName ?? '不明'} で、現在のソース（${session.sourceName}）と異なるため再実行できません。`,
      );
      return;
    }
    const durationSec = Number(editDuration[p.id]) || p.durationSec;
    const tempC = Number(editTemp[p.id]);
    const modified: DevelopmentProcedure = {
      ...p,
      id: Math.max(0, ...session.procedures.map((q) => q.id)) + 1,
      createdAtIso: new Date().toISOString(),
      durationSec,
      temperatureK: Number.isFinite(tempC) && editTemp[p.id] ? tempC + 273.15 : p.temperatureK,
    };
    const result = runProcedureReplay(session.sourceField, modified);
    modified.outcome = {
      meanDensity: meanOf(result.density.data),
      residualHalideMean: result.residualHalideMean,
      fixedFraction: result.fixedFraction,
      residualChemistry: result.residualChemistry,
      warnings: result.warnings,
    };
    session.addProcedure(modified);
    // 結果は現在の作業を壊さず、保管ネガとして直接追加する
    session.addArchivedNegative({
      density: result.density,
      devTimeSec: modified.durationSec,
      temperatureK: modified.temperatureK,
      meanDensity: meanOf(result.density.data),
      procedureId: modified.id,
      stopSec: modified.baths.stopSec,
      fixSec: modified.baths.fixSec,
      washSec: modified.baths.washSec,
      residualHalideMean: result.residualHalideMean,
      fixedFraction: result.fixedFraction,
      residualChemistry: result.residualChemistry,
    });
    setRerunNote(
      `手順 #${p.id} を変更して再実行しました（現像 ${formatTime(modified.durationSec)} / ${(modified.temperatureK - 273.15).toFixed(1)} ℃）。結果はネガとして保管され、手順 #${modified.id} として記録されました。`,
    );
  };

  return (
    <section>
      <div className="room-header">
        <h2>Archive</h2>
        <p className="room-role">ネガ・プリント・現像記録の保管（実験ノート）</p>
      </div>

      <p className="room-description">
        確定したネガ・プリントという物質オブジェクトと、その生成条件である
        手順記録を併せて保管します。手順記録には、ソース、露光条件と
        シード、現像レシピと撹拌を含む時間発展の履歴、停止・定着・水洗の
        条件が含まれます。過去の条件はそのまま再実行でき、一部を変更して
        再実行することもできます（仕様書 3.8 の実験ノート）。
      </p>

      {branchNegatives.length === 0 && session.procedures.length === 0 && session.prints.length === 0 && (
        <p className="room-description">
          まだ保管された記録はありません。Wet Bench でネガを確定すると
          手順記録が残り、分岐するとネガがここに保管されます。
        </p>
      )}

      {branchNegatives.length > 0 && (
        <div className="archive-list">
          <h3>保管されたネガ</h3>
          <ul>
            {branchNegatives.map((neg) => (
              <li key={neg.id} className="archive-item">
                <span className="archive-item-label">ネガ #{neg.id}</span>
                <span className="archive-item-readings numeric">
                  現像 {formatTime(neg.devTimeSec)} /{' '}
                  {(neg.temperatureK - 273.15).toFixed(1)} ℃ / 平均 D{' '}
                  {neg.meanDensity.toFixed(3)}
                  {neg.fixSec !== undefined &&
                    ` / 定着 ${formatTime(neg.fixSec)}`}
                  {neg.dried !== undefined && (neg.dried ? ' / 乾燥済み' : ' / 未乾燥')}
                </span>
                <button
                  type="button"
                  className="bench-button"
                  onClick={() => recall(neg)}
                  disabled={busy}
                >
                  Light Table で観察する
                </button>
              </li>
            ))}
          </ul>
          {busy && (
            <p className="control-note">
              現像または浴工程が進行中のため、保管ネガの呼び出しはできません。
            </p>
          )}
        </div>
      )}

      {session.procedures.length > 0 && (
        <div className="archive-list">
          <h3>手順記録（実験ノート）</h3>
          {rerunNote && <p className="control-note">{rerunNote}</p>}
          <ul>
            {session.procedures.map((p) => (
              <li key={p.id} className="archive-item">
                <span className="archive-item-label">手順 #{p.id}</span>
                <span className="archive-item-readings numeric">
                  {p.sourceName ?? 'ソース不明'} / EV {p.exposureEv.toFixed(1)} /
                  シード {p.seed} / 現像 {formatTime(p.durationSec)} /{' '}
                  {(p.temperatureK - 273.15).toFixed(1)} ℃ / 撹拌{' '}
                  {agitationSummary(p)} / 停止 {p.baths.stopSec.toFixed(0)} 秒 /
                  定着 {formatTime(p.baths.fixSec)} / 水洗 {formatTime(p.baths.washSec)}
                  {p.parameters.tankVolumeMl !== undefined &&
                    ` / 液量 ${p.parameters.tankVolumeMl} mL`}
                  {p.outcome &&
                    ` / 平均 D ${p.outcome.meanDensity.toFixed(3)} / 定着溶解率 ${(p.outcome.fixedFraction * 100).toFixed(1)} %`}
                </span>
                <span className="archive-item-readings">
                  <label>
                    現像時間 [s]{' '}
                    <input
                      type="number"
                      min={0}
                      step={10}
                      value={editDuration[p.id] ?? String(Math.round(p.durationSec))}
                      onChange={(e) =>
                        setEditDuration((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      style={{ width: 72 }}
                    />
                  </label>{' '}
                  <label>
                    温度 [℃]{' '}
                    <input
                      type="number"
                      min={10}
                      max={35}
                      step={0.5}
                      value={editTemp[p.id] ?? String(p.temperatureK - 273.15)}
                      onChange={(e) =>
                        setEditTemp((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      style={{ width: 64 }}
                    />
                  </label>
                </span>
                <button
                  type="button"
                  className="bench-button"
                  onClick={() => rerun(p)}
                  disabled={busy}
                >
                  この条件で再実行
                </button>
                <button
                  type="button"
                  className="bench-button"
                  onClick={() => downloadProcedure(p)}
                >
                  JSON を書き出す
                </button>
              </li>
            ))}
          </ul>
          <p className="control-note">
            再実行は現在のソースのプレビュー解像度で行います。再実行した
            ネガは自動で保管され、元の作業中の物質は壊れません
            （現像・浴工程の進行中は再実行できません）。
          </p>
        </div>
      )}

      {session.prints.length > 0 && (
        <div className="archive-list">
          <h3>保管されたプリント</h3>
          <ul>
            {session.prints.map((pr) => (
              <li key={pr.id} className="archive-item">
                <span className="archive-item-label">プリント #{pr.id}</span>
                <span className="archive-item-readings numeric">
                  {pr.procedure.paperId} / 号数 {pr.procedure.grade} / 倍率{' '}
                  {pr.procedure.enlarger.magnification.toFixed(1)} 倍 / 露光{' '}
                  {pr.procedure.enlarger.exposureTimeSec.toFixed(1)} 秒 / 平均反射濃度{' '}
                  {pr.meanDensity.toFixed(3)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
