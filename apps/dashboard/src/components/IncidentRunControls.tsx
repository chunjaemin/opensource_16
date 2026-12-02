import type { RunResult } from '@br/core';
import { useEffect, useRef, useState } from 'react';
import { api, fmtTime, MODE_LABEL, VERDICT_LABEL } from '../api';

export default function IncidentRunControls({ incidentId, latestRun, onComplete }: {
  incidentId: string;
  latestRun?: RunResult;
  onComplete: (run: RunResult) => void;
}) {
  const inFlight = useRef(false);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [completedId, setCompletedId] = useState<string>();
  const [error, setError] = useState('');
  const requestedAt = useRef(0);
  const completed = !running && completedId !== undefined && completedId === latestRun?.id;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - requestedAt.current) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const run = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    requestedAt.current = Date.now();
    setElapsed(0);
    setCompletedId(undefined);
    setRunning(true);
    setError('');
    try {
      const result = await api.run(incidentId, 'timed', false);
      setCompletedId(result.id);
      onComplete(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      inFlight.current = false;
      setRunning(false);
    }
  };

  return (
    <div className={`incident-run${running ? ' is-running' : ''}${completed ? ' is-complete' : ''}`}>
      <div className="incident-run-row">
        <div className="incident-run-status" role="status">
          <span className="small">{completed ? <strong>재현 완료</strong> : running && latestRun ? '직전 결과' : '최근 재현'}</span>
          <strong className={`incident-verdict ${latestRun?.verdict ?? 'unrun'}`}>
            {latestRun ? VERDICT_LABEL[latestRun.verdict] : '미실행'}
          </strong>
          {latestRun && (
            <span className="incident-run-meta small">
              {MODE_LABEL[latestRun.mode]} · {(latestRun.durationMs / 1000).toFixed(1)}초 · {fmtTime(latestRun.startedAt)}
            </span>
          )}
          {running && <span className="small">이 사건을 재현하는 중…</span>}
        </div>
        <button type="button" className="primary incident-run-button" disabled={running} onClick={run}>
          {running ? '재현 실행 중…' : error ? '재현 다시 시도' : '재현 실행'}
        </button>
      </div>
      {running && <p className="incident-run-note small muted">요청 후 {elapsed}초 · 사용자 행동을 기록된 순서와 간격에 맞춰 실행합니다.</p>}
      {completed && (
        <div className="incident-run-note small">
          <a href="#run-evidence-heading">재현 결과로 이동</a>
          {latestRun?.replaySessionId && <span className="muted"> · 왼쪽 영상에서 방금 실행한 기록을 볼 수 있어요.</span>}
        </div>
      )}
      {error && (
        <div className="incident-run-error small" role="alert">
          <strong>재현 실행 요청에 실패했습니다.</strong> {error}
        </div>
      )}
    </div>
  );
}
