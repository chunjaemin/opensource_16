import { signalLabel, type RREvent, type RunResult } from '@br/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, casePath, fmtTime, KIND_LABEL, type IncidentDetailData } from '../api';
import IncidentRunControls from '../components/IncidentRunControls';
import IncidentRunEvidence from '../components/IncidentRunEvidence';
import Player, { type PlayerHandle } from '../components/Player';

const CONF_LABEL = { high: '높음', medium: '보통', low: '낮음' } as const;
const SIDE_LABEL = { frontend: '화면 코드', backend: '서버 코드', both: '화면·서버 둘 다', unknown: '불명' } as const;
const shortFile = (f: string) => f.split('/').slice(-2).join('/');

type Jump = (ts: number, play?: boolean) => void;

/**
 * 버그 리포트 상세: 왼쪽에 리플레이를 고정하고, 오른쪽에 개발자가 궁금한 순서대로 읽는 문서
 *   AI 진단 요약 → ① 재현 경로 → ② 증상 → ③ 원인 분석 → ④ 해결 방법
 * AI 결과(문제 시점·리포트·코드 원인 분석)는 서버가 자동으로 만들어 두고, 각 단락에 나눠 보여 준다.
 */
export default function IncidentDetail() {
  const { id = '' } = useParams();
  return <IncidentPage key={id} id={id} />;
}

function IncidentPage({ id }: { id: string }) {
  const { state } = useLocation();
  const returnTo = typeof state?.returnTo === 'string' && state.returnTo.startsWith('/?') ? state.returnTo : '/';
  const [data, setData] = useState<IncidentDetailData | null>(null);
  const [events, setEvents] = useState<RREvent[]>([]);
  const [error, setError] = useState('');
  const [videoError, setVideoError] = useState('');
  const [completedRun, setCompletedRun] = useState<RunResult | null>(null);
  const player = useRef<PlayerHandle>(null);

  const reload = useCallback(() => api.incident(id).then((next) => {
    setData(next);
    setError('');
  }).catch((e) => setError(String(e))), [id]);

  useEffect(() => {
    reload();
  }, [reload]);
  // AI 분석이 끝날 때까지 2초마다 새로고침
  const pending =
    data?.incident.locate?.status === 'pending' || data?.incident.codeAnalysis?.status === 'pending' || !!data?.reportPending;
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(reload, 2000);
    return () => clearInterval(t);
  }, [pending, reload]);
  const sessionId = data?.incident.sessionId;
  const loadVideo = useCallback(() => {
    if (!sessionId) return;
    setVideoError('');
    api.events(sessionId).then(setEvents, (cause) => setVideoError(String(cause)));
  }, [sessionId]);
  useEffect(loadVideo, [loadVideo]);

  if (!data) return <div className="empty" role={error ? 'alert' : 'status'}>{error || '사건을 불러오는 중…'} {error && <button onClick={reload}>다시 시도</button>}</div>;
  const { incident, plan } = data;
  const runs = completedRun && !data.runs.some((run) => run.id === completedRun.id)
    ? [...data.runs, completedRun].sort((a, b) => a.startedAt - b.startedAt)
    : data.runs;
  const latestRun = runs.at(-1);
  const jump: Jump = (ts, play = false) => player.current?.gotoTs(ts, play);

  return (
    <div className="detail-page">
      <nav className="page-bar">
        <Link to={returnTo} className="back-btn">
          <ChevronLeft />
          사건 목록
        </Link>
        <span className="muted small">{id}</span>
      </nav>

      <SummaryPanel
        data={data}
        runControls={<IncidentRunControls incidentId={id} latestRun={latestRun} onComplete={(run) => {
          setCompletedRun(run);
          void reload();
        }} />}
      />

      {error && <p className="callout warn" role="alert">{error}</p>}

      <div className="doc-layout">
        <div className="doc-side">
          <section className="panel replay-panel">
            <div className="panel-heading">
              <h3>원본 세션 리플레이</h3>
              <Link to={`/sessions/${incident.sessionId}`} state={{ incidentId: id }}>전체 세션 보기</Link>
            </div>
            {videoError ? <p className="callout warn" role="alert">원본 세션을 불러오지 못했습니다. <button onClick={loadVideo}>다시 시도</button></p>
              : <Player ref={player} events={events} initialTs={incident.anchorTs - 5000} />}
            <div className="replay-bar">
              <button className="ghost" onClick={() => jump(plan.windowStart, true)}>↺ 20초 전부터</button>
              <button className="ghost" onClick={() => jump(incident.anchorTs - 3000, true)}>▶ 문제 직전부터</button>
              <span className="spacer" />
              <span className="legend">
                <i style={{ background: '#e5484d' }} />오류
                <i style={{ background: '#f5a524' }} />신고
                <i style={{ background: '#3e63dd' }} />행동
                <i style={{ background: '#30a46c' }} />이동
              </span>
            </div>
          </section>
          <WhatSeen data={data} onJump={jump} />
        </div>

        <div className="doc-main">
          {latestRun ? <IncidentRunEvidence incidentId={id} latestRun={latestRun} runs={runs} originalSignals={plan.signals} /> : (
            <section className="panel run-evidence">
              <h3>재현 결과</h3>
              <p className="empty">아직 재현 결과가 없습니다.</p>
            </section>
          )}
          <WhatHappened data={data} onJump={jump} onDone={reload} />
        </div>
      </div>

      <AnalysisSummary data={data} pending={pending} onDone={reload} />
      <div className="cols">
        <Cause data={data} />
        <Fix data={data} />
      </div>
      <div className="cols">
        <RegressionPanel data={data} />
        <ManualPanel data={data} onDone={reload} />
      </div>
    </div>
  );
}

function ChevronLeft() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

function SparkleIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 2l1.8 5.4L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.6L12 2zm6.5 11l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6z" />
    </svg>
  );
}

function SectionTitle({ title, sub }: { title: string; sub: string }) {
  return (
    <h3 className="sec-title">
      {title}
      <span className="h-sub">{sub}</span>
    </h3>
  );
}

function SummaryPanel({ data, runControls }: {
  data: IncidentDetailData;
  runControls: ReactNode;
}) {
  const { incident } = data;
  const userId = data.session?.userId ?? incident.userId;
  const title = incident.title.replace(/^(사용자 신고|고객 문의):\s*/, '');
  return (
    <header className="incident-summary">
      <div className="head-top">
        <div className="head-text">
          <span className={`badge ${incident.kind}`}>{KIND_LABEL[incident.kind]}</span>
          <h1>{title}</h1>
          <div className="meta">
            <span>{fmtTime(incident.anchorTs)}</span>
            <span title={incident.url}>{casePath(incident.url)}</span>
            <span>{userId ? <Link to={`/users?q=${encodeURIComponent(userId)}`}>{userId}</Link> : '비로그인'}</span>
          </div>
        </div>
      </div>
      {runControls}
    </header>
  );
}

function AnalysisSummary({ data, pending, onDone }: {
  data: IncidentDetailData;
  pending: boolean;
  onDone: () => void;
}) {
  const { incident, report } = data;
  const loc = incident.locate;
  const [busy, setBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState('');

  const rerun = async () => {
    setBusy(true);
    setAnalysisError('');
    try {
      // 신고형은 문제 시점부터 다시 찾고, 끝나면 서버가 코드 분석·리포트를 이어서 만든다
      if (incident.kind === 'report') await api.relocate(incident.id);
      else await api.analyzeCode(incident.id);
    } catch (cause) {
      setAnalysisError(String(cause));
    } finally {
      setBusy(false);
      onDone();
    }
  };

  const summary = report?.summary ?? (loc?.status === 'done' ? loc.summary : '');

  return (
    <section className="panel">
      <div className="panel-heading">
        <h3>AI 진단 요약</h3>
        <button className="ghost" disabled={busy || pending} onClick={rerun}>
          {!pending && <SparkleIcon />}
          {pending ? 'AI 분석 중' : 'AI 다시 분석'}
        </button>
      </div>
      {analysisError && <p className="callout warn" role="alert">AI 분석을 시작하지 못했습니다. {analysisError}</p>}
      {summary ? (
        <div className="lead-box">
          <p className="lead">{summary}</p>
        </div>
      ) : (
        <p className="muted small">{pending ? 'AI가 기록과 코드를 분석하고 있습니다…' : '아직 기록된 AI 진단 요약이 없습니다.'}</p>
      )}
      {report?.fallback && <AnalysisFallback label="규칙 기반 요약" reason={report.fallbackReason} />}
    </section>
  );
}

function AnalysisFallback({ label, reason }: { label: string; reason?: string }) {
  return reason ? (
    <details className="analysis-fallback small muted">
      <summary>{label}</summary>
      <p>{reason}</p>
    </details>
  ) : <p className="small muted">{label}</p>;
}

/** ① 재현 절차 + AI가 찾은 문제 시점 */
function WhatHappened({ data, onJump, onDone }: { data: IncidentDetailData; onJump: Jump; onDone: () => void }) {
  const { incident, plan } = data;
  const loc = incident.locate;
  const [busy, setBusy] = useState(false);
  const reportTs = incident.reportedAt ?? incident.anchorTs;
  const chosen = loc?.candidates?.find((c) => c.ts === loc.chosenTs);
  const others = loc?.candidates?.filter((c) => c !== chosen && c.ts !== loc.chosenTs) ?? [];
  const before = (ts: number) => {
    const s = Math.round((reportTs - ts) / 1000);
    return s <= 0 ? '신고 시점' : `신고 ${s}초 전`;
  };
  const act = (p: Promise<unknown>) => {
    setBusy(true);
    p.finally(() => setBusy(false)).then(onDone, onDone);
  };

  const anchorLabel =
    incident.kind === 'error' ? '오류 발생' : incident.kind === 'inquiry' ? '고객 문의 (확인된 시점)' : chosen ? chosen.entryText : '사용자 신고';

  return (
    <section className="panel repro-path">
      <SectionTitle title="재현 경로" sub="사용자가 한 행동 순서" />
      {loc?.status === 'pending' && <p className="muted small">AI가 신고와 맞는 순간을 찾고 있습니다…</p>}
      {loc?.status === 'failed' && <div className="callout warn small">문제 시점 분석 실패: {loc.error}</div>}
      {loc?.fallback && <AnalysisFallback label="규칙으로 찾은 문제 시점" reason={loc.fallbackReason} />}

      <ol className="steps">
        {plan.steps.map((s, i) => (
          <li key={i}>
            <button type="button" className="step-action" onClick={() => onJump(s.ts - 500)} title="리플레이에서 이 시점 보기">
              {s.kind === 'goto' ? `${s.path} 페이지 열기` : s.description}
            </button>
          </li>
        ))}
        <li className="anchor">
          <button type="button" className="step-action" onClick={() => onJump(incident.anchorTs - 1000)}>
            <span className="anchor-tag">문제 발생</span> {anchorLabel}
          </button>
          {chosen && (
            <>
              {' '}
              <span className={`conf ${chosen.confidence}`}>{CONF_LABEL[chosen.confidence]}</span>
              <div className="small anchor-reason">{chosen.reason}</div>
            </>
          )}
        </li>
      </ol>

      {incident.kind === 'report' && loc?.status === 'done' && (others.length > 0 || loc.chosenTs) && (
        <details className="more">
          <summary className="small muted">
            {others.length > 0 ? `AI가 찾은 다른 후보 ${others.length}개` : '문제 시점 바꾸기'}
          </summary>
          {others.length > 0 && (
            <ol className="candidates">
              {others.map((c, i) => (
                <li key={i}>
                  <div>
                    <span className={`conf ${c.confidence}`}>{CONF_LABEL[c.confidence]}</span> <b>{c.entryText}</b>{' '}
                    <span className="muted small">{before(c.ts)}</span>
                  </div>
                  <div className="small">{c.reason}</div>
                  <div className="row gap">
                    <button className="small" onClick={() => onJump(c.ts)}>리플레이로 보기</button>
                    <button className="small" disabled={busy} onClick={() => act(api.setAnchor(incident.id, { ts: c.ts }))}>
                      이 시점을 기준으로
                    </button>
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
        </details>
      )}
    </section>
  );
}

/** ② 신고 문장·오류·문제 시점 화면 값 + AI가 정리한 관찰 사실 */
function WhatSeen({ data, onJump }: { data: IncidentDetailData; onJump: Jump }) {
  const { incident, plan, report: rep } = data;
  const steps = plan.steps;

  // AI 근거 표시("단계 3", "오류 신호 1")를 리플레이 이동 링크로
  const evidenceLink = (ev: string) => {
    const m = ev.match(/단계\s*(\d+)/);
    const st = m && steps[Number(m[1]) - 1];
    if (st) return <a href="#" onClick={(e) => (e.preventDefault(), onJump(st.ts - 500))}>{ev}</a>;
    const s = ev.match(/신호\s*(\d+)/);
    const sg = s && incident.signals[Number(s[1]) - 1];
    if (sg) return <a href="#" onClick={(e) => (e.preventDefault(), onJump(sg.ts - 1000))}>{ev}</a>;
    return ev;
  };

  return (
    <section className="panel symptom-panel">
      <SectionTitle title="증상" sub="사용자 화면에 나타난 문제" />
      {rep?.symptom && <SymptomCard s={rep.symptom} />}
      {incident.reportText && (
        <div className="callout">
          <b>{incident.kind === 'inquiry' ? '고객 문의' : '사용자 신고'}:</b> “{incident.reportText}”
        </div>
      )}
      {incident.signals.map((s, i) => (
        <div key={i} className="signal">
          <code>{signalLabel(s)}</code>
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
          <h4>문제 시점 화면 값</h4>
          <table className="table">
            <tbody>
              {Object.entries(plan.expectedState).map(([k, v]) => (
                <tr key={k}>
                  <td><code>{k}</code></td>
                  <td><b>{v}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {!!rep?.observed.length && (
        <details className="more">
          <summary className="small muted">AI가 정리한 관찰 사실 {rep.observed.length}개</summary>
          <ul className="small">
            {rep.observed.map((o, i) => (
              <li key={i}>
                {o.fact} <span className="muted">[{evidenceLink(o.evidence)}]</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** 증상: 기대 vs 실제 → 세부 증상 → 발생 조건 */
function SymptomCard({ s }: { s: NonNullable<NonNullable<IncidentDetailData['report']>['symptom']> }) {
  return (
    <div className="symptom">
      <div className="eyebrow">AI 증상 정리</div>
      <div className="sym-title">{s.title}</div>
      {(s.expected || s.actual) && (
        <div className="vs">
          <div className="vs-box expected">
            <span className="vs-label">기대</span>
            {s.expected || '—'}
          </div>
          <span className="vs-arrow">→</span>
          <div className="vs-box actual">
            <span className="vs-label">실제</span>
            {s.actual || '—'}
          </div>
        </div>
      )}
      {s.details.length > 0 && (
        <ul className="sym-list">
          {s.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
      {s.conditions.length > 0 && (
        <div className="conds">
          <span className="vs-label">발생 조건</span>
          {s.conditions.map((c, i) => (
            <span key={i} className="chip">{c}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** 원인 흐름: 입력 → … → 화면 증상, 단계마다 문장·코드 위치·계산 */
function CauseChain({ chain }: { chain: { what: string; where: string; calc: string }[] }) {
  return (
    <ol className="chain">
      {chain.map((c, i) => (
        <li key={i}>
          <div className="chain-what">
            {c.what}
            {c.where && <code className="chain-where">{c.where}</code>}
          </div>
          {c.calc && <div className="chain-calc">{c.calc}</div>}
        </li>
      ))}
    </ol>
  );
}

/** ③ 원인: 코드 원인 분석(자동) + AI 리포트의 원인 가설 */
function Cause({ data }: { data: IncidentDetailData }) {
  const a = data.incident.codeAnalysis;
  const hyps = data.report?.hypotheses ?? [];
  const rc = a?.status === 'done' ? a.rootCause : null;
  const rootSnippet = rc && a?.snippets?.find((s) => s.file === rc.file && rc.line >= s.startLine && rc.line <= s.endLine);

  const hypList = (
    <ul className="hyps">
      {hyps.map((h, i) => (
        <li key={i}>
          <span className={`conf ${h.confidence}`}>{CONF_LABEL[h.confidence]}</span> <b>{h.cause}</b>
          <div className="small muted">{h.reasoning}</div>
        </li>
      ))}
    </ul>
  );

  return (
    <section className="panel">
      <SectionTitle title="원인 분석" sub="문제를 만든 코드" />
      {a?.status === 'pending' && <p className="muted small">관련 코드를 모아 AI가 읽고 있습니다…</p>}
      {a?.status === 'failed' && <div className="callout warn small">{a.error}</div>}

      {rc ? (
        <div className="root-cause">
          <div className="eyebrow">AI 원인 진단</div>
          <div className="rc-title">
            <span className={`conf ${rc.confidence}`}>{CONF_LABEL[rc.confidence]}</span> <b>{rc.title}</b>
          </div>
          <div className="small">
            <code>{rc.file}:{rc.line}</code> · {SIDE_LABEL[rc.side]}
          </div>
          <div className="eyebrow chain-label">문제 원인 설명 · 버그가 생기는 과정</div>
          {rc.chain?.length ? <CauseChain chain={rc.chain} /> : rc.explanation && <p>{rc.explanation}</p>}
          {rootSnippet && (
            <details className="more">
              <summary className="small muted">원인 코드 보기</summary>
              <CodeBlock code={rootSnippet.code} highlight={[rc.line]} />
            </details>
          )}
        </div>
      ) : (
        a?.status === 'done' && <div className="callout small">수집된 코드만으로는 원인 위치를 특정하지 못했습니다.</div>
      )}

      {!!a?.evidence?.length && (
        <>
          <h4>근거: 증상 ↔ 코드</h4>
          <ul className="small">
            {a.evidence.map((e, i) => (
              <li key={i}>
                {e.observation} → <code>{e.code}</code>
              </li>
            ))}
          </ul>
        </>
      )}

      {!!a?.otherSuspects?.length && (
        <>
          <h4>함께 볼 위치</h4>
          <ul className="small">
            {a.otherSuspects.map((s, i) => (
              <li key={i}>
                <span className={`conf ${s.confidence}`}>{CONF_LABEL[s.confidence]}</span> <code>{shortFile(s.file)}:{s.line}</code> {s.reason}
              </li>
            ))}
          </ul>
        </>
      )}

      {/* 코드로 원인을 찾았으면 AI 가설은 보조로 접어 두고, 못 찾았으면 펼쳐서 보여 준다 */}
      {hyps.length > 0 &&
        (rc ? (
          <details className="more">
            <summary className="small muted">다른 가능성 (AI 가설) {hyps.length}개</summary>
            {hypList}
          </details>
        ) : (
          <>
            <h4>추정 원인</h4>
            {hypList}
          </>
        ))}

      {!!a?.snippets?.length && (
        <details className="more">
          <summary className="small muted">AI에 보낸 코드 {a.snippets.length}개</summary>
          {a.snippets.map((s, i) => (
            <div key={i} className="snippet">
              <div className="small">
                <code>{s.file}:{s.startLine}-{s.endLine}</code>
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
    </section>
  );
}

/** ④ 수정 제안 diff + 검증 아이디어 + 회귀 테스트 저장 */
function Fix({ data }: { data: IncidentDetailData }) {
  const a = data.incident.codeAnalysis;
  const fixes = a?.status === 'done' ? a.fixes ?? [] : [];
  const assertion = data.report?.suggestedAssertion;

  return (
    <section className="panel">
      <div className="sec-head">
        <SectionTitle title="해결 방법" sub="수정 코드와 확인 방법" />
      </div>
      {!a && !assertion && <p className="muted small">아직 확인할 수정 제안이 없습니다.</p>}
      {a?.status === 'pending' && <p className="muted small">분석이 끝나면 수정안이 표시됩니다…</p>}

      {fixes.map((f, i) => (
        <div key={i} className="fix">
          <div className="small">
            {fixes.length > 1 && <b>안 {i + 1}. </b>}
            <code>{f.file}</code> — {f.description}
          </div>
          {(!!f.pros?.length || !!f.cons?.length) && (
            <ul className="proscons small">
              {f.pros?.map((p, k) => <li key={`p${k}`} className="pro">{p}</li>)}
              {f.cons?.map((c, k) => <li key={`c${k}`} className="con">{c}</li>)}
            </ul>
          )}
          <DiffBlock diff={f.diff} />
        </div>
      ))}
      {fixes.length > 0 && (
        <p className="muted small">
          {fixes.length > 1 && '하나만 적용하세요. '}주석을 지운 코드 기준 diff입니다. 적용 전 원본과 대조하세요.
        </p>
      )}
      {a?.status === 'done' && a.caveats && <div className="callout small">확인 필요: {a.caveats}</div>}

      {assertion && (
        <>
          <h4>수정 확인 방법</h4>
          <div className="assertion">{assertion}</div>
        </>
      )}
    </section>
  );
}

function RegressionPanel({ data }: { data: IncidentDetailData }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; error?: boolean }>();
  const save = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      const { file } = await api.exportSpec(data.incident.id, 'timed');
      setResult({ message: `${file} 저장됨` });
    } catch (cause) {
      setResult({ message: String(cause), error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <h3>회귀 테스트</h3>
      <p className="muted small">기록된 행동을 Playwright 테스트로 저장합니다.</p>
      <button className="primary" disabled={busy} onClick={save}>{busy ? '저장하는 중…' : '회귀 테스트로 저장'}</button>
      {result && <p className={result.error ? 'error' : 'ok'} role={result.error ? 'alert' : 'status'}>{result.message}</p>}
      <details className="more">
        <summary>코드 미리보기</summary>
        <pre className="code">{data.code.timed}</pre>
      </details>
    </section>
  );
}

function ManualPanel({ data, onDone }: { data: IncidentDetailData; onDone: () => void }) {
  const [value, setValue] = useState(String(data.incident.manualReproSec ?? ''));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; error?: boolean }>();
  const save = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      await api.setManual(data.incident.id, Number(value));
      setResult({ message: '수동 재현 시간을 저장했습니다.' });
      onDone();
    } catch (cause) {
      setResult({ message: String(cause), error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <h3>수동 재현 시간</h3>
      <p className="muted small">텍스트 신고를 읽고 사람이 재현하는 데 걸린 시간을 기록합니다.</p>
      <form className="row gap" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label htmlFor="manual-duration">걸린 시간(초)</label>
        <input id="manual-duration" type="number" min="0" step="any" value={value} onChange={(event) => setValue(event.target.value)} required />
        <button disabled={busy || !value}>저장</button>
      </form>
      {result && <p className={result.error ? 'error' : 'ok'} role={result.error ? 'alert' : 'status'}>{result.message}</p>}
    </section>
  );
}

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
