import { matchSignal, signalLabel, type RunResult, type Signal } from '@br/core';
import { Link } from 'react-router-dom';
import { fmtTime, MODE_LABEL, VERDICT_LABEL } from '../api';

const FIELD_LABELS = new Map([
  ['final-price', '결제 금액'], ['original-price', '정가'], ['coupon-message', '쿠폰 적용 메시지'],
  ['login-message', '로그인 결과 메시지'], ['search-result-count', '검색 결과 수'],
  ['cart-count', '장바구니 수량'], ['product-name', '상품명'], ['add-to-cart', '장바구니 버튼'],
]);

const fieldLabel = (key: string) => FIELD_LABELS.get(key) ?? key;
const displayValue = (value: string | null) => value === null ? '요소 없음' : value || '빈 값';

function explainResult(run: RunResult, originalSignals: Signal[]) {
  if (run.verdict === 'env_insufficient') {
    const failed = run.steps.find((step) => !step.ok);
    return failed ? `${failed.index + 1}번째 단계를 실행하지 못해 재현 여부를 판단할 수 없었습니다.`
      : '재현 여부를 판단할 수 있는 화면 값이나 오류 기록이 부족합니다.';
  }
  if (run.verdict === 'reproduced' && run.matchedSignal) {
    return `자동 실행에서 신고 당시와 같은 오류가 발생했습니다. ${signalLabel(run.matchedSignal)}`;
  }
  const field = run.verdict === 'reproduced'
    ? run.stateDiff?.find(({ key, match }) => key === 'final-price' && match) ?? run.stateDiff?.find(({ match }) => match)
    : run.stateDiff?.find(({ match }) => !match);
  if (field && (run.verdict === 'reproduced' || originalSignals.length === 0)) {
    return run.verdict === 'reproduced'
      ? `문제 시점의 ‘${fieldLabel(field.key)}’ 값이 원본과 자동 재실행에서 모두 ‘${displayValue(field.expected)}’입니다.`
      : `‘${fieldLabel(field.key)}’ 값이 달랐습니다. 원본은 ‘${displayValue(field.expected)}’, 자동 재실행은 ‘${displayValue(field.actual)}’입니다.`;
  }
  return run.verdict === 'reproduced'
    ? '자동 실행에서 원본과 같은 문제가 확인됐습니다.'
    : '자동 실행을 마쳤지만 원본과 같은 문제가 확인되지 않았습니다.';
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

export default function IncidentRunEvidence({ incidentId, returnTo, latestRun, runs, currentAnchorTs, onShowOriginal, onShowReplay }: {
  incidentId: string;
  returnTo: string;
  latestRun: RunResult;
  runs: RunResult[];
  currentAnchorTs: number;
  onShowOriginal: (timestamp: number) => void;
  onShowReplay: (timestamp?: number) => void;
}) {
  const failedStep = latestRun.steps.find((step) => !step.ok);
  const earlierRuns = runs.slice(0, -1).reverse();
  const originalSignals = latestRun.basis?.signals ?? [];
  const originalTs = latestRun.basis?.anchorTs;
  const replayTs = latestRun.replaySessionId ? latestRun.replayEvidenceTs : undefined;
  const outdated = originalTs !== undefined && originalTs !== currentAnchorTs;

  return (
    <section className="panel run-evidence" aria-labelledby="run-evidence-heading">
      <div className="run-evidence-heading">
        <h3 id="run-evidence-heading">재현 결과</h3>
        {latestRun.replaySessionId && <button className="text-button" type="button" onClick={() => onShowReplay()}>재실행 영상 보기</button>}
      </div>
      {outdated && (
        <p className="callout small">이전 문제 시점 기준으로 실행했습니다. 변경한 시점을 확인하려면 재현을 다시 실행하세요.</p>
      )}
      <p className="small muted">{originalTs !== undefined ? `실행 당시 문제 시점 · ${fmtTime(originalTs)}` : '이전 실행의 문제 시점은 기록되지 않았습니다.'}</p>
      <div className="verdict-summary">
        <strong className={`incident-verdict ${latestRun.verdict}`}>{VERDICT_LABEL[latestRun.verdict]}</strong>
        <p className="run-evidence-reason">{explainResult(latestRun, originalSignals)}</p>
      </div>

      {!!latestRun.stateDiff?.length && (
        <table className="table run-evidence-table">
          <thead>
            <tr><th scope="col">화면 요소</th><th scope="col">원본 기록</th><th scope="col">자동 재실행</th><th scope="col">비교</th></tr>
          </thead>
          <tbody>
            {latestRun.stateDiff.map((row) => (
              <tr key={row.key}>
                <th scope="row">{fieldLabel(row.key)}</th>
                <td>
                  {displayValue(row.expected)}
                  {originalTs !== undefined && (
                    <button type="button" className="text-button evidence-seek" aria-label={`${fieldLabel(row.key)} 원본 근거 보기`}
                      onClick={() => onShowOriginal(originalTs)}>원본 근거 보기</button>
                  )}
                </td>
                <td>
                  {displayValue(row.actual)}
                  {replayTs !== undefined && (
                    <button type="button" className="text-button evidence-seek" aria-label={`${fieldLabel(row.key)} 재실행 근거 보기`}
                      onClick={() => onShowReplay(replayTs)}>재실행 근거 보기</button>
                  )}
                </td>
                <td className={row.match ? 'ok' : 'warn'}>{row.match ? '일치' : '불일치'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <details className="more evidence-details">
        <summary>기술 상세 보기</summary>
        <p className="run-evidence-reason small">{latestRun.reason}</p>
        {!!latestRun.stateDiff?.length && (
          <ul className="run-observed small">
            {latestRun.stateDiff.map(({ key }) => <li key={key}>{fieldLabel(key)} <code>{key}</code></li>)}
          </ul>
        )}
        <SignalEvidence original={originalSignals} observed={latestRun.observed} />
        {failedStep && (
          <div className="callout warn small run-step-failure">
            <strong>{failedStep.index + 1}번째 단계 실행 실패</strong>
            {failedStep.error && <div>{failedStep.error}</div>}
          </div>
        )}
      </details>

      {!!earlierRuns.length && (
        <details className="run-history">
          <summary>이전 실행 {earlierRuns.length}건</summary>
          <ul>
            {earlierRuns.map((run) => (
              <li key={run.id}>
                <span><strong>{VERDICT_LABEL[run.verdict]}</strong> · {MODE_LABEL[run.mode]}</span>
                <span className="small">{fmtTime(run.startedAt)} · {(run.durationMs / 1000).toFixed(1)}초</span>
                {run.basis && run.basis.anchorTs !== currentAnchorTs && <span className="small muted">이전 문제 시점 기준</span>}
                {run.replaySessionId && (
                  <Link to={`/sessions/${encodeURIComponent(run.replaySessionId)}`} state={{ incidentId, returnTo }}>재실행 영상 보기</Link>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
