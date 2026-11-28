import { matchSignal, signalLabel, type RunResult, type Signal } from '@br/core';
import { Link } from 'react-router-dom';
import { fmtTime, MODE_LABEL, VERDICT_LABEL } from '../api';

function ReplayLink({ sessionId, incidentId }: { sessionId: string; incidentId: string }) {
  return <Link to={`/sessions/${encodeURIComponent(sessionId)}`} state={{ incidentId }}>재실행 영상 보기</Link>;
}

function SignalEvidence({ original, observed }: { original: Signal[]; observed: Signal[] }) {
  const unexpected = observed.filter((signal) => !original.some((expected) => matchSignal(expected, signal)));
  return (
    <>
      {original.length > 0 && (
        <table className="table run-evidence-table">
          <thead><tr><th scope="col">원본 오류</th><th scope="col">재실행에서 관찰한 오류</th></tr></thead>
          <tbody>
            {original.map((signal, index) => {
              const match = observed.find((candidate) => matchSignal(signal, candidate));
              return (
                <tr key={index}>
                  <td><code>{signalLabel(signal)}</code></td>
                  <td>{match ? <code>{signalLabel(match)}</code> : '같은 오류가 관찰되지 않음'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {unexpected.length > 0 && (
        <>
          <h4>{original.length ? '재실행에서 관찰한 다른 오류' : '재실행에서 관찰한 오류'}</h4>
          <ul className="run-observed">
            {unexpected.map((signal, index) => <li key={index}><code>{signalLabel(signal)}</code></li>)}
          </ul>
        </>
      )}
    </>
  );
}

export default function IncidentRunEvidence({ incidentId, latestRun, runs, originalSignals }: {
  incidentId: string;
  latestRun: RunResult;
  runs: RunResult[];
  originalSignals: Signal[];
}) {
  const failedStep = latestRun.steps.find((step) => !step.ok);
  const earlierRuns = runs.slice(0, -1).reverse();

  return (
    <section className="panel run-evidence" aria-labelledby="run-evidence-heading">
      <div className="run-evidence-heading">
        <h3 id="run-evidence-heading">재현 결과</h3>
        {latestRun.replaySessionId && <ReplayLink incidentId={incidentId} sessionId={latestRun.replaySessionId} />}
      </div>
      <p className="run-evidence-reason">{latestRun.reason}</p>

      {!!latestRun.stateDiff?.length && (
        <table className="table run-evidence-table">
          <thead>
            <tr><th scope="col">화면 요소</th><th scope="col">원본 기록</th><th scope="col">재실행</th><th scope="col">비교</th></tr>
          </thead>
          <tbody>
            {latestRun.stateDiff.map((row) => (
              <tr key={row.key}>
                <th scope="row"><code>{row.key}</code></th>
                <td>{row.expected || '빈 값'}</td>
                <td>{row.actual === null ? '요소 없음' : row.actual || '빈 값'}</td>
                <td className={row.match ? 'ok' : 'warn'}>{row.match ? '일치' : '불일치'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <SignalEvidence original={originalSignals} observed={latestRun.observed} />

      {failedStep && (
        <div className="callout warn small run-step-failure">
          <strong>{failedStep.index + 1}번째 단계 실행 실패</strong>
          {failedStep.error && <div>{failedStep.error}</div>}
        </div>
      )}

      {!!earlierRuns.length && (
        <details className="run-history">
          <summary>이전 실행 {earlierRuns.length}건</summary>
          <ul>
            {earlierRuns.map((run) => (
              <li key={run.id}>
                <span><strong>{VERDICT_LABEL[run.verdict]}</strong> · {MODE_LABEL[run.mode]}</span>
                <span className="small">{fmtTime(run.startedAt)} · {(run.durationMs / 1000).toFixed(1)}초</span>
                {run.replaySessionId && <ReplayLink incidentId={incidentId} sessionId={run.replaySessionId} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
