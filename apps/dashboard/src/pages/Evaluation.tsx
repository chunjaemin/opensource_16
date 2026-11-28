import type { RunMode } from '@br/core';
import { useCallback, useEffect, useState } from 'react';
import { api, MODE_LABEL, type StatRow } from '../api';

const MODES: RunMode[] = ['fast', 'timed', 'latency'];
const rate = (a: number, b: number) => b ? Math.round((a / b) * 100) : 0;
const pct = (a: number, b: number) => b ? `${a}/${b} (${rate(a, b)}%)` : '—';

export default function Evaluation() {
  const [rows, setRows] = useState<StatRow[] | null>(null);
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => api.stats().then(setRows), []);
  useEffect(() => {
    load().catch((cause) => setError(String(cause)));
  }, [load]);

  const runAll = async () => {
    setBusy(true);
    setError('');
    setProgress('실행 대상을 확인하는 중…');
    try {
      const list = (await api.incidents()).filter((incident) => incident.source !== 'replay');
      const total = list.length * MODES.length;
      let completed = 0;
      for (const incident of list) {
        for (const mode of MODES) {
          setProgress(`${completed}/${total} 완료 · ${incident.id} (${MODE_LABEL[mode]}) 실행 중`);
          await api.run(incident.id, mode, false);
          completed++;
        }
        await load();
      }
      setProgress(total ? `${completed}/${total} 실행 완료` : '실행할 사건이 없습니다.');
    } catch (cause) {
      setError(String(cause));
      setProgress('');
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const metrics = MODES.map((mode) => ({
    mode,
    runs: (rows ?? []).reduce((sum, row) => sum + row.byMode[mode].runs, 0),
    reproduced: (rows ?? []).reduce((sum, row) => sum + row.byMode[mode].reproduced, 0),
  }));
  const timed = metrics.find(({ mode }) => mode === 'timed')!;
  const duration = (rows ?? []).reduce((sum, { byMode }) => sum + (byMode.timed.avgSec ?? 0) * byMode.timed.runs, 0);

  return (
    <div className="evaluation-page">
      <header className="page-heading">
        <div className="row">
          <h1>평가 지표</h1>
          <button className="primary" onClick={runAll} disabled={busy}>{busy ? '일괄 재현 중…' : '모든 사건 × 3개 모드 일괄 재현'}</button>
        </div>
        <p>시나리오별 테스트 생성과 자동 재현 결과를 확인합니다.</p>
      </header>
      {progress && <p className="callout progress-status" role="status">{progress}</p>}
      {error && <p className="callout warn" role="alert">평가를 완료하지 못했습니다. {error}</p>}
      {!rows && !error && <p className="empty" role="status">평가 지표를 불러오는 중…</p>}
      {rows && (
        <>
          <dl className="eval-metrics">
            <div><dt>전체 사건</dt><dd>{rows.reduce((sum, row) => sum + row.incidents, 0)}건</dd></div>
            <div><dt>시간 보존 모드 재현률</dt><dd>{timed.runs ? `${rate(timed.reproduced, timed.runs)}%` : '—'}</dd></div>
            <div><dt>시간 보존 모드 평균 실행 시간</dt><dd>{timed.runs ? `${(duration / timed.runs).toFixed(1)}초` : '—'}</dd></div>
          </dl>
          <section className="panel">
            <h2>모드별 재현률</h2>
            <div className="mode-bars">
              {metrics.map(({ mode, runs, reproduced }) => (
                <div key={mode}>
                  <span>{MODE_LABEL[mode]}</span>
                  <progress aria-label={`${MODE_LABEL[mode]} 재현률`} max={100} value={rate(reproduced, runs)} />
                  <span>{runs ? pct(reproduced, runs) : '실행 기록 없음'}</span>
                </div>
              ))}
            </div>
          </section>
          <section className="panel">
            <h2>시나리오별 결과</h2>
            <p className="small muted">테스트 생성률은 클릭 또는 입력 단계가 추출된 사건의 비율입니다. 재현률은 모드별 최근 실행을 기준으로 계산합니다.</p>
            {!rows.length ? <p className="empty">아직 평가 데이터가 없습니다.</p> : (
              <div className="table-scroll" tabIndex={0} role="region" aria-label="시나리오별 평가 결과">
                <table className="table eval-table">
                  <thead>
                    <tr>
                      <th>시나리오</th>
                      <th>사건</th>
                      <th>테스트 생성률</th>
                      <th>이벤트 → 단계</th>
                      <th>선택자 일치율</th>
                      {MODES.map((m) => <th key={m}>재현률: {MODE_LABEL[m]}</th>)}
                      <th>자동 재현 시간</th>
                      <th>수동 재현 시간</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.scenario}>
                        <td className="nowrap">{r.scenario}</td>
                        <td>{r.incidents}</td>
                        <td>{pct(r.generated, r.incidents)}</td>
                        <td>{r.avgRawEvents} → {r.avgSteps}</td>
                        <td>{r.selectorAgreement === null ? '-' : `${r.selectorAgreement}%`}</td>
                        {MODES.map((m) => <td key={m}>{pct(r.byMode[m].reproduced, r.byMode[m].runs)}</td>)}
                        <td>{(r.byMode.timed.avgSec ?? r.byMode.fast.avgSec) === null ? '—' : `${r.byMode.timed.avgSec ?? r.byMode.fast.avgSec}초`}</td>
                        <td>{r.manualAvgSec === null ? <span className="muted">미입력</span> : `${r.manualAvgSec}초`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
