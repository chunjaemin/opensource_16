import type { RunResult } from '@br/core';
import { useRef, useState } from 'react';
import { api, fmtTime, MODE_LABEL, VERDICT_LABEL } from '../api';

export default function IncidentRunControls({ incidentId, latestRun, onComplete }: {
  incidentId: string;
  latestRun?: RunResult;
  onComplete: (run: RunResult) => void;
}) {
  const inFlight = useRef(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const run = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning(true);
    setError('');
    try {
      onComplete(await api.run(incidentId, 'timed', false));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      inFlight.current = false;
      setRunning(false);
    }
  };

  return (
    <div className="incident-run">
      <div className="incident-run-row">
        <div className="incident-run-status" role="status">
          <span className="small">최근 재현</span>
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
      {error && (
        <div className="incident-run-error small" role="alert">
          <strong>재현 실행 요청에 실패했습니다.</strong> {error}
        </div>
      )}
    </div>
  );
}
