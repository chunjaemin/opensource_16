import { locatorCode, sameLocator, signalLabel, type RREvent, type RunMode, type RunResult } from '@br/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtTime, KIND_LABEL, MODE_LABEL, VERDICT_LABEL, type IncidentDetailData } from '../api';
import Player, { type PlayerHandle } from '../components/Player';

export default function IncidentDetail() {
  const { id = '' } = useParams();
  const [data, setData] = useState<IncidentDetailData | null>(null);
  const [events, setEvents] = useState<RREvent[]>([]);
  const [error, setError] = useState('');
  const player = useRef<PlayerHandle>(null);

  const reload = useCallback(() => api.incident(id).then(setData).catch((e) => setError(String(e))), [id]);

  useEffect(() => {
    reload();
  }, [reload]);
  // AI가 신고 시점을 분석하는 동안 2초마다 새로고침
  const pending = data?.incident.locate?.status === 'pending' || data?.incident.codeAnalysis?.status === 'pending';
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(reload, 2000);
    return () => clearInterval(t);
  }, [pending, reload]);
  useEffect(() => {
    if (data?.incident.sessionId) api.events(data.incident.sessionId).then(setEvents);
  }, [data?.incident.sessionId]);

  if (error) return <div className="panel error">{error}</div>;
  if (!data) return <div className="panel">불러오는 중…</div>;
  const { incident, plan } = data;
  const agree = plan.stats.selectorAgreement;

  return (
    <div className="detail-page">
      <div className="panel head">
        <Link to="/" className="muted small">← 사건 목록</Link>
        <h2>
          <span className={`badge ${incident.kind}`}>{KIND_LABEL[incident.kind]}</span> {incident.title}
        </h2>
        <div className="muted small">
          {incident.id} · {fmtTime(incident.anchorTs)} · {incident.scenario} · <Link to={`/sessions/${incident.sessionId}`}>세션 {incident.sessionId}</Link> · {incident.url}
        </div>
        <div className="small">
          사용자:{" "}
          {(data.session?.userId ?? incident.userId) ? (
            <Link to={`/users?q=${encodeURIComponent((data.session?.userId ?? incident.userId)!)}`}>{data.session?.userId ?? incident.userId}</Link>
          ) : (
            <span className="muted">비로그인</span>
          )}
        </div>
      </div>

      {incident.kind === 'report' && <LocatePanel data={data} onDone={reload} onJump={(ts) => player.current?.gotoTs(ts - 3000, true)} />}

      <div className="cols">
        <div className="col">
          <section className="panel">
            <h3>① 세션 리플레이</h3>
            <Player ref={player} events={events} initialTs={incident.anchorTs - 5000} />
            <div className="row gap">
              <button onClick={() => player.current?.gotoTs(plan.windowStart, true)}>구간 시작부터 재생 (−20초)</button>
              <button onClick={() => player.current?.gotoTs(incident.anchorTs - 3000, true)}>{incident.kind === 'error' ? '오류' : '문제 시점'} 3초 전부터 재생</button>
            </div>
            <div className="legend small">
              <span style={{ color: '#e5484d' }}>■ 오류</span> <span style={{ color: '#f5a524' }}>■ 신고</span>{' '}
              <span style={{ color: '#3e63dd' }}>■ 행동</span> <span style={{ color: '#30a46c' }}>■ 이동</span>
            </div>
          </section>

          <section className="panel">
            <h3>② 오류 근거</h3>
            {incident.reportText && (
              <div className="callout">
                <b>{incident.kind === 'inquiry' ? '고객 문의' : '사용자 신고'}:</b> “{incident.reportText}”
              </div>
            )}
            {incident.signals.map((s, i) => (
              <div key={i} className="signal">
                <div>
                  <b>신호 {i + 1}</b> <code>{signalLabel(s)}</code>{' '}
                  <span className="muted small">{fmtTime(s.ts)}</span>
                </div>
                {s.kind === 'js' && s.stack && (
                  <details>
                    <summary className="small">스택 트레이스</summary>
                    <pre className="stack">{s.stack}</pre>
                  </details>
                )}
              </div>
            ))}
            {plan.expectedState && (
              <>
                <div className="small muted">문제 시점 화면 상태 (rrweb 스냅샷에서 복원, 구간 동안 바뀐 값):</div>
                <table className="table small">
                  <tbody>
                    {Object.entries(plan.expectedState).map(([k, v]) => (
                      <tr key={k}>
                        <td><code>{k}</code></td>
                        <td>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {Object.keys(plan.latencies).length > 0 && (
              <div className="small muted">
                기록된 API 응답 시간: {Object.entries(plan.latencies).map(([k, v]) => `${k} ${v}ms`).join(' · ')}
              </div>
            )}
          </section>
        </div>

        <div className="col">
          <section className="panel">
            <h3>③ 재현 절차 (오류 직전 20초에서 자동 추출)</h3>
            <div className="small muted">
              구간 내 rrweb 이벤트 {plan.stats.rawEventsInWindow}개 → {plan.stats.steps}단계로 정제 · 선택자 일치율(기록 단서 vs 스냅샷 복원){' '}
              {agree.compared ? `${agree.agreed}/${agree.compared}` : '-'}
            </div>
            <ol className="steps">
              {plan.steps.map((s, i) => (
                <li key={i} onClick={() => player.current?.gotoTs(s.ts - 500)} title="클릭하면 리플레이가 이 시점으로 이동">
                  <div>
                    {s.kind === 'goto' ? `${s.path} 페이지 열기` : s.description}
                    {s.delayBefore > 0 && i > 0 && <span className="muted small"> · {(s.delayBefore / 1000).toFixed(1)}초 후</span>}
                  </div>
                  {s.kind !== 'goto' && (
                    <div className="small">
                      <code>{locatorCode(s.locator)}</code>{' '}
                      {s.snapshotLocator &&
                        (sameLocator(s.locator, s.snapshotLocator) ? (
                          <span className="ok">스냅샷 일치</span>
                        ) : (
                          <span className="warn" title={locatorCode(s.snapshotLocator)}>스냅샷 불일치</span>
                        ))}
                    </div>
                  )}
                </li>
              ))}
              <li className="anchor">💥 {incident.kind === 'error' ? '오류 발생' : incident.kind === 'inquiry' ? '고객 문의 (확인된 시점)' : incident.locate?.chosenTs ? 'AI가 찾은 문제 시점' : '사용자 신고'}</li>
            </ol>
          </section>

          <CodePanel data={data} />
          <RunPanel data={data} onDone={reload} />
        </div>
      </div>

      <CodeCausePanel data={data} onDone={reload} />
      <ReportPanel data={data} onDone={reload} onJump={(ts) => player.current?.gotoTs(ts)} />
      <ManualPanel data={data} onDone={reload} />
    </div>
  );
}

function CodePanel({ data }: { data: IncidentDetailData }) {
  const [mode, setMode] = useState<RunMode>('timed');
  const [msg, setMsg] = useState('');
  return (
    <section className="panel">
      <h3>④ 생성된 Playwright 테스트</h3>
      <div className="row gap">
        {(Object.keys(MODE_LABEL) as RunMode[]).map((m) => (
          <button key={m} className={m === mode ? 'tab active' : 'tab'} onClick={() => setMode(m)}>
            {MODE_LABEL[m]}
          </button>
        ))}
        <span className="spacer" />
        <button onClick={() => navigator.clipboard.writeText(data.code[mode]).then(() => setMsg('복사됨'))}>복사</button>
        <button onClick={() => api.exportSpec(data.incident.id, mode).then((r) => setMsg(`${r.file} 저장됨`))}>회귀 테스트로 저장</button>
      </div>
      {msg && <div className="small ok">{msg}</div>}
      <pre className="code">{data.code[mode]}</pre>
    </section>
  );
}

function RunPanel({ data, onDone }: { data: IncidentDetailData; onDone: () => void }) {
  const [mode, setMode] = useState<RunMode>('timed');
  const [headed, setHeaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [replay, setReplay] = useState<RREvent[] | null>(null);
  const runs = [...data.runs].reverse();

  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      await api.run(data.incident.id, mode, headed);
      onDone();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h3>⑤ 재현 실행</h3>
      <div className="row gap">
        <select value={mode} onChange={(e) => setMode(e.target.value as RunMode)}>
          {(Object.keys(MODE_LABEL) as RunMode[]).map((m) => (
            <option key={m} value={m}>{MODE_LABEL[m]}</option>
          ))}
        </select>
        <label className="small">
          <input type="checkbox" checked={headed} onChange={(e) => setHeaded(e.target.checked)} /> 브라우저 창 보이기
        </label>
        <button className="primary" disabled={busy} onClick={run}>
          {busy ? '실행 중…' : '▶ 재현 실행'}
        </button>
      </div>
      {err && <div className="error small">{err}</div>}
      {runs.length === 0 && <p className="muted small">아직 실행 기록이 없습니다.</p>}
      {runs.map((r) => (
        <RunCard key={r.id} r={r} steps={data.plan.steps.length} onReplay={() => api.events(r.replaySessionId!).then(setReplay)} />
      ))}
      {replay && (
        <div className="modal" onClick={() => setReplay(null)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <b>재현 실행 화면 (Playwright가 조작한 브라우저의 rrweb 기록)</b>
              <span className="spacer" />
              <button onClick={() => setReplay(null)}>닫기</button>
            </div>
            <Player events={replay} width={720} height={450} />
          </div>
        </div>
      )}
    </section>
  );
}

function RunCard({ r, steps, onReplay }: { r: RunResult; steps: number; onReplay: () => void }) {
  return (
    <div className={`run ${r.verdict}`}>
      <div className="row">
        <b>{VERDICT_LABEL[r.verdict]}</b>
        <span className="muted small">
          &nbsp;· {MODE_LABEL[r.mode]} · {(r.durationMs / 1000).toFixed(1)}초 · 단계 {r.steps.filter((s) => s.ok).length}/{steps} · {fmtTime(r.startedAt)}
        </span>
        <span className="spacer" />
        {r.replaySessionId && <button className="small" onClick={onReplay}>실행 화면 보기</button>}
      </div>
      <div className="small">{r.reason}</div>
      {r.stateDiff && (
        <table className="table small">
          <thead>
            <tr><th>요소</th><th>문제 시점</th><th>재현 결과</th><th /></tr>
          </thead>
          <tbody>
            {r.stateDiff.map((d) => (
              <tr key={d.key}>
                <td><code>{d.key}</code></td>
                <td>{d.expected}</td>
                <td>{d.actual ?? '(없음)'}</td>
                <td>{d.match ? '✔' : '✖'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.steps.some((s) => !s.ok) && (
        <div className="small error">실패 단계: {r.steps.filter((s) => !s.ok).map((s) => `#${s.index + 1} ${s.error}`).join(' / ')}</div>
      )}
    </div>
  );
}

function ReportPanel({ data, onDone, onJump }: { data: IncidentDetailData; onDone: () => void; onJump: (ts: number) => void }) {
  const [busy, setBusy] = useState(false);
  const rep = data.report;
  const steps = data.plan.steps;

  const evidenceLink = (ev: string) => {
    const m = ev.match(/단계\s*(\d+)/);
    if (m && steps[Number(m[1]) - 1]) {
      return (
        <a href="#" onClick={(e) => (e.preventDefault(), onJump(steps[Number(m[1]) - 1].ts - 500))}>
          {ev}
        </a>
      );
    }
    const s = ev.match(/신호\s*(\d+)/);
    if (s && data.incident.signals[Number(s[1]) - 1]) {
      return (
        <a href="#" onClick={(e) => (e.preventDefault(), onJump(data.incident.signals[Number(s[1]) - 1].ts - 1000))}>
          {ev}
        </a>
      );
    }
    return ev;
  };

  return (
    <section className="panel">
      <div className="row">
        <h3>⑥ AI 분석 리포트</h3>
        <span className="spacer" />
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await api.report(data.incident.id).finally(() => setBusy(false));
            onDone();
          }}
        >
          {busy ? '생성 중…' : rep ? '다시 생성' : 'AI 리포트 생성'}
        </button>
      </div>
      {!rep && <p className="muted small">재현 실행 후 생성하면 실행 결과까지 반영됩니다. 입력값은 마스킹된 상태로만 전달됩니다.</p>}
      {rep && (
        <div className="report">
          {rep.fallback && <div className="callout warn small">AI를 사용하지 못해 규칙 기반 요약을 표시합니다: {rep.fallbackReason}</div>}
          <p>{rep.summary}</p>
          <div className="cols">
            <div className="col">
              <h4>관찰된 사실</h4>
              <ul>
                {rep.observed.map((o, i) => (
                  <li key={i}>
                    {o.fact} <span className="muted small">[{evidenceLink(o.evidence)}]</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="col">
              <h4>원인 가설 (추정)</h4>
              <ul>
                {rep.hypotheses.map((h, i) => (
                  <li key={i}>
                    <span className={`conf ${h.confidence}`}>{h.confidence}</span> <b>{h.cause}</b>
                    <div className="small muted">{h.reasoning}</div>
                  </li>
                ))}
              </ul>
              {rep.suggestedAssertion && (
                <>
                  <h4>제안 검증(assertion)</h4>
                  <pre className="code small">{rep.suggestedAssertion}</pre>
                </>
              )}
            </div>
          </div>
          <h4>재현 절차</h4>
          <ol>{rep.reproSteps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <div className="muted small">모델: {rep.model} · {fmtTime(rep.generatedAt)}</div>
        </div>
      )}
    </section>
  );
}

function ManualPanel({ data, onDone }: { data: IncidentDetailData; onDone: () => void }) {
  const [v, setV] = useState(String(data.incident.manualReproSec ?? ''));
  return (
    <section className="panel">
      <h3>평가용: 수동 재현 시간</h3>
      <div className="row gap small">
        같은 버그를 사람이 텍스트 신고만 보고 재현하는 데 걸린 시간(초):
        <input style={{ width: 90 }} value={v} onChange={(e) => setV(e.target.value)} />
        <button onClick={() => api.setManual(data.incident.id, Number(v)).then(onDone)} disabled={!v || isNaN(Number(v))}>
          저장
        </button>
      </div>
    </section>
  );
}

const CONF_LABEL = { high: '높음', medium: '보통', low: '낮음' } as const;

/** 신고형: AI가 신고 문장으로 찾은 문제 시점 (기준점) */
function LocatePanel({ data, onDone, onJump }: { data: IncidentDetailData; onDone: () => void; onJump: (ts: number) => void }) {
  const { incident } = data;
  const loc = incident.locate;
  const [busy, setBusy] = useState(false);
  const reportTs = incident.reportedAt ?? incident.anchorTs;
  const act = (p: Promise<unknown>) => {
    setBusy(true);
    p.finally(() => setBusy(false)).then(onDone, onDone);
  };
  // 같은 순간(ts)에 바뀐 후보가 여럿일 수 있으므로 처음 것만 현재 기준점으로 표시
  const chosenIdx = loc?.candidates?.findIndex((c) => c.ts === loc.chosenTs) ?? -1;
  const before = (ts: number) => {
    const s = Math.round((reportTs - ts) / 1000);
    return s <= 0 ? '신고 시점' : `신고 ${s}초 전`;
  };

  return (
    <section className="panel locate">
      <div className="row">
        <h3>🎯 AI 문제 시점 분석</h3>
        <span className="spacer" />
        <button className="small" disabled={busy || loc?.status === 'pending'} onClick={() => act(api.relocate(incident.id))}>
          {loc ? '다시 분석' : 'AI 분석 실행'}
        </button>
      </div>

      {!loc && <p className="muted small">이 사건은 아직 분석하지 않았습니다. 지금은 신고 버튼을 누른 시각을 기준으로 재현합니다.</p>}
      {loc?.status === 'pending' && <p className="muted">신고 직전 기록을 AI가 분석하고 있습니다…</p>}
      {loc?.status === 'failed' && <div className="callout warn small">분석 실패: {loc.error} — 신고 시각을 기준으로 재현합니다.</div>}

      {loc?.status === 'done' && (
        <>
          {loc.fallback && <div className="callout warn small">AI를 사용하지 못해 규칙으로 찾은 의심 지점만 사용했습니다: {loc.fallbackReason}</div>}
          <p>
            <span className={`cls ${loc.classification}`}>
              {loc.classification === 'bug' ? '🐞 버그 의심' : loc.classification === 'usage' ? '💡 사용법 혼란 가능' : '❔ 맞는 기록 없음'}
            </span>{' '}
            {loc.summary}
          </p>
          <div className="small">
            현재 기준점:{' '}
            {loc.chosenTs ? (
              <b>
                {loc.candidates?.find((c) => c.ts === loc.chosenTs)?.entryText} ({before(loc.chosenTs)}
                {loc.manual ? ', 사람이 선택' : ', AI 1순위'})
              </b>
            ) : (
              <b>신고 버튼을 누른 시각{loc.manual ? ' (사람이 선택)' : ' (AI가 시점을 찾지 못함)'}</b>
            )}
            <span className="muted"> — 재현 절차·테스트·재현 판정이 이 시점을 기준으로 만들어집니다.</span>
          </div>
          {!!loc.candidates?.length && (
            <ol className="candidates">
              {loc.candidates.map((c, i) => (
                <li key={i} className={i === chosenIdx ? 'active' : ''}>
                  <div>
                    <span className={`conf ${c.confidence}`}>{CONF_LABEL[c.confidence]}</span> <b>{c.entryText}</b>{' '}
                    <span className="muted small">{before(c.ts)}</span>
                  </div>
                  <div className="small">{c.reason}</div>
                  <div className="row gap">
                    <button className="small" onClick={() => onJump(c.ts)}>리플레이로 보기</button>
                    {c.ts !== loc.chosenTs ? (
                      <button className="small" disabled={busy} onClick={() => act(api.setAnchor(incident.id, { ts: c.ts }))}>
                        이 시점을 기준으로
                      </button>
                    ) : (
                      i !== chosenIdx && <span className="muted small">현재 기준점과 같은 순간</span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {loc.chosenTs && (
            <button className="small" disabled={busy} onClick={() => act(api.setAnchor(incident.id, { use: 'report' }))}>
              신고 시각으로 되돌리기
            </button>
          )}
          <div className="muted small">모델 {loc.model}</div>
        </>
      )}
    </section>
  );
}

const SIDE_LABEL = { frontend: '화면 코드', backend: '서버 코드', both: '화면·서버 둘 다', unknown: '불명' } as const;

/** 코드 조각 표시: 줄 번호 + 강조할 줄 */
function CodeBlock({ code, highlight }: { code: string; highlight: number[] }) {
  return (
    <pre className="code small codeblock">
      {code.split('\n').map((l, i) => {
        const n = Number(l.split('|')[0]);
        return (
          <div key={i} className={highlight.includes(n) ? 'hl' : ''}>
            {l}
          </div>
        );
      })}
    </pre>
  );
}

function DiffBlock({ diff }: { diff: string }) {
  return (
    <pre className="code small codeblock">
      {diff.split('\n').map((l, i) => (
        <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : ''}>
          {l}
        </div>
      ))}
    </pre>
  );
}

/** AI가 관련 코드를 읽고 원인 위치·수정 제안 */
function CodeCausePanel({ data, onDone }: { data: IncidentDetailData; onDone: () => void }) {
  const a = data.incident.codeAnalysis;
  const [busy, setBusy] = useState(false);
  const rc = a?.rootCause;
  const rootSnippet = rc && a?.snippets?.find((s) => s.file === rc.file && rc.line >= s.startLine && rc.line <= s.endLine);
  const short = (f: string) => f.split('/').slice(-2).join('/');

  return (
    <section className="panel code-analysis">
      <div className="row">
        <h3>🔍 코드 원인 분석</h3>
        <span className="spacer" />
        <button
          className="primary"
          disabled={busy || a?.status === 'pending'}
          onClick={() => {
            setBusy(true);
            api.analyzeCode(data.incident.id).finally(() => setBusy(false)).then(onDone, onDone);
          }}
        >
          {a?.status === 'pending' ? '분석 중…' : a ? '다시 분석' : 'AI 코드 원인 분석'}
        </button>
      </div>
      {!a && (
        <p className="muted small">
          오류 스택·문제 시점 화면 값·직전 API 호출에서 출발해 관련 코드만 모은 뒤, AI가 원인 위치와 수정안을 제안합니다. 모은 코드는 외부 AI로
          전송됩니다.
        </p>
      )}
      {a?.status === 'pending' && <p className="muted">관련 코드를 모으고 AI가 읽고 있습니다…</p>}
      {a?.status === 'failed' && <div className="callout warn small">{a.error}</div>}

      {a?.status === 'done' && (
        <>
          {rc ? (
            <div className="root-cause">
              <div>
                <span className={`conf ${rc.confidence}`}>{CONF_LABEL[rc.confidence]}</span> <b>{rc.title}</b>
              </div>
              <div className="small">
                원인 위치 <code>{rc.file}:{rc.line}</code> · {SIDE_LABEL[rc.side]}
              </div>
              {rootSnippet && <CodeBlock code={rootSnippet.code} highlight={[rc.line]} />}
              <p className="small">{rc.explanation}</p>
            </div>
          ) : (
            <div className="callout small">주어진 코드만으로 원인을 특정하지 못했습니다.</div>
          )}

          {!!a.evidence?.length && (
            <>
              <h4>관찰 ↔ 코드 근거</h4>
              <ul className="small">
                {a.evidence.map((e, i) => (
                  <li key={i}>
                    {e.observation} → <code>{e.code}</code>
                  </li>
                ))}
              </ul>
            </>
          )}

          {!!a.otherSuspects?.length && (
            <>
              <h4>함께 볼 위치</h4>
              <ul className="small">
                {a.otherSuspects.map((s, i) => (
                  <li key={i}>
                    <span className={`conf ${s.confidence}`}>{CONF_LABEL[s.confidence]}</span> <code>{short(s.file)}:{s.line}</code> {s.reason}
                  </li>
                ))}
              </ul>
            </>
          )}

          {!!a.fixes?.length && (
            <>
              <h4>수정 제안 {a.fixes.length > 1 && <span className="muted small">(하나만 적용)</span>}</h4>
              {a.fixes.map((f, i) => (
                <div key={i} className="fix">
                  <div className="small">
                    <code>{f.file}</code> — {f.description}
                  </div>
                  <DiffBlock diff={f.diff} />
                </div>
              ))}
              <p className="muted small">수정안은 주석을 지운 코드 기준입니다. 적용 전 원본 파일과 대조하세요. 수정 후 "회귀 테스트로 저장"한 테스트가 통과하면 고쳐진 것입니다.</p>
            </>
          )}
          {a.caveats && <div className="callout small">확인 필요: {a.caveats}</div>}
        </>
      )}

      {!!a?.snippets?.length && (
        <details className="collected">
          <summary className="small">AI에 보낸 관련 코드 {a.snippets.length}개 — 어떤 증거에서 찾았는지 보기</summary>
          {a.snippets.map((s, i) => (
            <div key={i} className="snippet">
              <div className="small">
                <code>
                  {s.file}:{s.startLine}-{s.endLine}
                </code>
              </div>
              <ul className="small muted">
                {s.reasons.map((r, k) => (
                  <li key={k}>{r}</li>
                ))}
              </ul>
              <CodeBlock code={s.code} highlight={s.focusLines} />
            </div>
          ))}
        </details>
      )}
      {a?.model && <div className="muted small">모델 {a.model}</div>}
    </section>
  );
}
