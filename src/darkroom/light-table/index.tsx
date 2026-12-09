import { useEffect, useMemo, useRef, useState } from 'react';
import { transmittanceFromDensity } from '../../engine/densitometry';
import type { ScalarField } from '../../engine/types';
import { useSession } from '../../app/session';
import type { ArchivedNegative } from '../../app/session';
import { FieldCanvas, clamp01 } from '../FieldCanvas';
import type { FieldMapper } from '../FieldCanvas';
import {
  benchmarkDevelopmentOpsPerSecond,
  estimateReplaySeconds,
  estimateReplayWork,
  runProcedureReplayAsync,
} from '../../project/replay';
import { densityToPngBlob, downloadBlob } from '../../project/exporter';

/** フル解像度書き出しのバンド分割（replay の見積もりと揃える） */
const EXPORT_BAND_ROWS = 128;
const EXPORT_HALO_ROWS = 96;

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec)) return '計測できませんでした';
  if (sec < 90) return `約 ${Math.max(1, Math.round(sec))} 秒`;
  if (sec < 5400) return `約 ${Math.round(sec / 60)} 分`;
  return `約 ${(sec / 3600).toFixed(1)} 時間`;
}

/** ネガの透過光表示: 透過率 τ = 10^(−D) をそのまま明るさにする（ポジ変換しない） */
const negativeMapper: FieldMapper = (d) => {
  const g = Math.round(255 * clamp01(transmittanceFromDensity(d)));
  return [g, g, g];
};

function fieldStats(field: ScalarField): { min: number; max: number; mean: number } {
  const data = field.data;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    if (data[i] < min) min = data[i];
    if (data[i] > max) max = data[i];
    sum += data[i];
  }
  return { min, max, mean: sum / data.length };
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m} 分 ${s} 秒`;
}

export function LightTable() {
  const session = useSession();
  const { negativeDensity, latent, devState, filmProcess } = session;
  /** Archive から呼び出して表示中のネガか（作業状態を伴わない確定ネガ） */
  const viewingArchived =
    negativeDensity !== null &&
    devState === null &&
    filmProcess === null &&
    (session.negativeInfo ? session.negativeInfo.fromArchive : true);

  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exportEstimateSec, setExportEstimateSec] = useState<number | null>(null);
  const [exportElapsedSec, setExportElapsedSec] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const exportStartedRef = useRef(0);

  const stats = useMemo(
    () => (negativeDensity ? fieldStats(negativeDensity) : null),
    [negativeDensity],
  );

  const currentProcedure = useMemo(() => {
    const pid = session.negativeInfo?.procedureId;
    if (pid === undefined) return null;
    return session.procedures.find((p) => p.id === pid) ?? null;
  }, [session.negativeInfo, session.procedures]);

  // フル解像度書き出しの所要時間を見積もる（端末で簡易計測してから換算する）
  const fullLuminance = session.sourceFullLuminance;
  useEffect(() => {
    if (!currentProcedure || !fullLuminance) {
      setExportEstimateSec(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const rate = await benchmarkDevelopmentOpsPerSecond(
        currentProcedure,
        fullLuminance.pixelSizeMm,
      );
      if (cancelled) return;
      const work = estimateReplayWork(fullLuminance, currentProcedure, {
        bandRows: EXPORT_BAND_ROWS,
        haloRows: EXPORT_HALO_ROWS,
      });
      setExportEstimateSec(estimateReplaySeconds(work, rate));
    })();
    return () => {
      cancelled = true;
    };
  }, [currentProcedure, fullLuminance]);

  // 書き出し中は経過時間を 1 秒ごとに更新する
  useEffect(() => {
    if (!exporting) return;
    const id = window.setInterval(() => {
      setExportElapsedSec((performance.now() - exportStartedRef.current) / 1000);
    }, 1000);
    return () => window.clearInterval(id);
  }, [exporting]);

  const compareNegatives: ArchivedNegative[] = useMemo(
    () => session.branchNegatives.filter((n) => compareIds.includes(n.id)),
    [session.branchNegatives, compareIds],
  );

  if (!negativeDensity) {
    return (
      <section>
        <div className="room-header">
          <h2>Light Table</h2>
          <p className="room-role">ネガの観察（透過光）</p>
        </div>
        <p className="room-description">
          まだ確定したネガがありません。
          {latent
            ? devState || filmProcess
              ? ' Wet Bench で現像が進行中です。停止・定着・水洗を経てネガを確定すると、ここで観察できるようになります。'
              : ' 潜像は形成されています。Wet Bench で現像し、ネガを確定してください。'
            : ' Exposure Bench で画像を読み込んで露光し、Wet Bench で現像・確定してください。'}
        </p>
      </section>
    );
  }

  const exportPreviewPng = async () => {
    const blob = await densityToPngBlob(negativeDensity);
    downloadBlob(blob, 'negative-preview.png');
  };

  const exportFullRes = async () => {
    if (!currentProcedure || !session.sourceFullLuminance) return;
    setExporting(true);
    setExportProgress(0);
    setExportMessage(null);
    setExportElapsedSec(0);
    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = performance.now();
    exportStartedRef.current = startedAt;
    try {
      const result = await runProcedureReplayAsync(
        session.sourceFullLuminance,
        currentProcedure,
        {
          bandRows: EXPORT_BAND_ROWS,
          haloRows: EXPORT_HALO_ROWS,
          signal: controller.signal,
          onProgress: (f) => setExportProgress(f),
        },
      );
      const blob = await densityToPngBlob(result.density);
      downloadBlob(blob, 'negative-fullres.png');
      const sec = ((performance.now() - startedAt) / 1000).toFixed(1);
      setExportMessage(
        `フル解像度ネガを書き出しました（${result.density.width} × ${result.density.height} px、再計算 ${sec} 秒）。` +
          'バンド分割で計算したため、バンド境界では拡散の寄与がハロー範囲に限られる近似を含みます。',
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportMessage('フル解像度書き出しを中止しました。');
      } else {
        setExportMessage(
          `書き出しに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  return (
    <section>
      <div className="room-header">
        <h2>Light Table</h2>
        <p className="room-role">ネガの観察（透過光）</p>
      </div>

      <p className="room-description">
        確定したネガを透過光で表示しています。各画素の明るさは透過率 τ = 10^(−D)
        そのもので、<strong>ポジ変換はしていません</strong>。明るい部分ほど濃度が
        低く、光を通します。表示中のネガはプレビュー解像度
        （{negativeDensity.width} × {negativeDensity.height} px）の計算結果です。
        フル解像度の書き出しは、手順記録をフル解像度データへ再適用して
        一括計算します。
      </p>

      <div className="field-block">
        <div className="lightbox">
          <FieldCanvas field={negativeDensity} map={negativeMapper} />
        </div>
        {stats && (
          <p className="control-note">
            Dmin: <span className="numeric">{stats.min.toFixed(3)}</span> / Dmax:{' '}
            <span className="numeric">{stats.max.toFixed(3)}</span> / 平均 D:{' '}
            <span className="numeric">{stats.mean.toFixed(3)}</span>
            （現像モデルは Experimental: F-4017 フィット済みだが Calibrated 未達）
          </p>
        )}
        {session.negativeInfo && (
          <p className="control-note">
            現像 {formatTime(session.negativeInfo.devTimeSec)} /{' '}
            {(session.negativeInfo.temperatureK - 273.15).toFixed(1)} ℃ / 停止{' '}
            {session.negativeInfo.stopSec.toFixed(0)} 秒 / 定着{' '}
            {formatTime(session.negativeInfo.fixSec)} / 水洗{' '}
            {formatTime(session.negativeInfo.washSec)} / 残留銀塩{' '}
            <span className="numeric">
              {session.negativeInfo.residualHalideMean.toFixed(3)}
            </span>{' '}
            / 定着溶解率{' '}
            <span className="numeric">
              {(session.negativeInfo.fixedFraction * 100).toFixed(1)} %
            </span>
          </p>
        )}
      </div>

      <div className="bench-controls">
        <div className="control-row">
          <button type="button" className="bench-button" onClick={exportPreviewPng}>
            プレビュー解像度の PNG を書き出す
          </button>
          <button
            type="button"
            className="bench-button"
            onClick={exportFullRes}
            disabled={!currentProcedure || !session.sourceFullLuminance || exporting}
          >
            フル解像度で再計算して書き出す
          </button>
          {exporting && (
            <button
              type="button"
              className="bench-button"
              onClick={() => abortRef.current?.abort()}
            >
              中止
            </button>
          )}
          {exporting && (
            <span className="control-note">
              再計算中… <span className="numeric">{Math.round(exportProgress * 100)} %</span>
              （{session.sourceFullLuminance?.width} × {session.sourceFullLuminance?.height} px。
              経過 <span className="numeric">{formatTime(exportElapsedSec)}</span>
              {exportEstimateSec !== null && (
                <>
                  {' / '}推定 {formatDuration(exportEstimateSec)}
                </>
              )}
              。計算中もページは操作でき、中止ボタンで止められます）
            </span>
          )}
        </div>
        {currentProcedure && session.sourceFullLuminance && !exporting && (
          <p className="control-note">
            フル解像度再計算の推定所要時間:{' '}
            <span className="numeric">
              {exportEstimateSec === null ? '計測中…' : formatDuration(exportEstimateSec)}
            </span>
            （この端末での簡易計測に基づく目安です。現像計算そのものの高速化は
            Phase 5 の課題のため、解像度と現像時間によっては非常に長くなります。
            実行中は進捗が表示され、いつでも中止できます）
          </p>
        )}
        {!currentProcedure && (
          <p className="control-note">
            このネガには手順記録がないため、フル解像度での再計算はできません
            （手順記録は Wet Bench で確定したネガに付きます）。
          </p>
        )}
        {currentProcedure && !session.sourceFullLuminance && (
          <p className="control-note">
            フル解像度データが保持されていないため、再計算できません
            （フル解像度データは保存対象外のため、復元したセッションでは
            元ファイルの再読み込みが必要です）。
          </p>
        )}
        {exportMessage && <p className="control-note">{exportMessage}</p>}
      </div>

      {session.branchNegatives.length > 0 && (
        <div className="bench-controls">
          <div className="control-row">
            <span className="control-label">比較実験: Archive のネガと並べる</span>
            {session.branchNegatives.map((n) => (
              <label key={n.id} className="control-note">
                <input
                  type="checkbox"
                  checked={compareIds.includes(n.id)}
                  onChange={(e) => {
                    setCompareIds((prev) =>
                      e.target.checked
                        ? [...prev, n.id].slice(-2)
                        : prev.filter((id) => id !== n.id),
                    );
                  }}
                />{' '}
                #{n.id}（{formatTime(n.devTimeSec)} / 平均 D {n.meanDensity.toFixed(3)}）
              </label>
            ))}
          </div>
          {compareNegatives.length > 0 && (
            <div className="compare-row">
              <div className="field-block">
                <h3>現在のネガ</h3>
                <FieldCanvas field={negativeDensity} map={negativeMapper} />
                {session.negativeInfo && (
                  <p className="control-note">
                    現像 {formatTime(session.negativeInfo.devTimeSec)} /{' '}
                    {(session.negativeInfo.temperatureK - 273.15).toFixed(1)} ℃ / 平均 D{' '}
                    <span className="numeric">{stats?.mean.toFixed(3)}</span>
                  </p>
                )}
              </div>
              {compareNegatives.map((n) => (
                <div className="field-block" key={n.id}>
                  <h3>Archive #{n.id}</h3>
                  <FieldCanvas field={n.density} map={negativeMapper} />
                  <p className="control-note">
                    現像 {formatTime(n.devTimeSec)} /{' '}
                    {(n.temperatureK - 273.15).toFixed(1)} ℃ / 平均 D{' '}
                    <span className="numeric">{n.meanDensity.toFixed(3)}</span>
                    {n.fixedFraction !== undefined && (
                      <>
                        {' / '}定着溶解率{' '}
                        <span className="numeric">
                          {(n.fixedFraction * 100).toFixed(1)} %
                        </span>
                      </>
                    )}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {viewingArchived ? (
        <div className="bench-controls">
          <p className="control-note">
            Archive に保管されたネガを呼び出して表示しています。
            このネガは独立したオブジェクトとして保持されており、
            現在の工程には影響しません。
          </p>
          <div className="control-row">
            <button
              type="button"
              className="bench-button"
              onClick={() => {
                session.setNegativeDensity(null);
                session.setNegativeInfo(null);
              }}
            >
              表示を終了する
            </button>
          </div>
        </div>
      ) : (
        <div className="bench-controls">
          <p className="control-note">
            別の現像条件で比較したい場合は、現在のネガを Archive に保管して、
            保存された潜像から別の現像試行へ分岐できます（仕様書 2.2）。
            潜像はそのまま保持され、Wet Bench から新しい現像を始められます。
          </p>
          <div className="control-row">
            <button
              type="button"
              className="bench-button"
              onClick={() => session.archiveCurrentNegative()}
            >
              ネガを保管し、潜像から別の現像試行を分岐する
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
