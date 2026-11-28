import { signalLabel, type RREvent } from '@br/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, CLASSIFICATION_LABEL, fmtTime, KIND_LABEL, type IncidentDetailData } from '../api';
import Player, { type PlayerHandle } from '../components/Player';

const CONF_LABEL = { high: '높음', medium: '보통', low: '낮음' } as const;
const SIDE_LABEL = { frontend: '화면 코드', backend: '서버 코드', both: '화면·서버 둘 다', unknown: '불명' } as const;
const shortFile = (f: string) => f.split('/').slice(-2).join('/');

type Jump = (ts: number, play?: boolean) => void;

/**
 * 버그 리포트 상세: 왼쪽에 리플레이를 고정하고, 오른쪽에 개발자가 궁금한 순서대로 읽는 문서
 *   요약 → ① 무슨 일이 있었나 → ② 화면에서 보인 것 → ③ 원인 → ④ 수정 제안
 * AI 결과(문제 시점·리포트·코드 원인 분석)는 서버가 자동으로 만들어 두고, 각 단락에 나눠 보여 준다.
 */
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
  // AI 분석이 끝날 때까지 2초마다 새로고침
  const pending =
    data?.incident.locate?.status === 'pending' || data?.incident.codeAnalysis?.status === 'pending' || !!data?.reportPending;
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
  const jump: Jump = (ts, play = false) => player.current?.gotoTs(ts, play);

  return (
    <div className="detail-page">
      <SummaryPanel data={data} pending={pending} onDone={reload} />

      <div className="doc-layout">
        <aside className="doc-side">
          <section className="panel sticky">
            <Player ref={player} events={events} initialTs={incident.anchorTs - 5000} />
            <div className="row gap">
              <button onClick={() => jump(plan.windowStart, true)}>20초 전부터</button>
              <button onClick={() => jump(incident.anchorTs - 3000, true)}>문제 직전부터</button>
              <span className="spacer" />
              <span className="legend small">
                <span style={{ color: '#e5484d' }}>■ 오류</span>
                <span style={{ color: '#f5a524' }}>■ 신고</span>
                <span style={{ color: '#3e63dd' }}>■ 행동</span>
                <span style={{ color: '#30a46c' }}>■ 이동</span>
              </span>
            </div>
          </section>
        </aside>

        <div className="doc-main">
          <WhatHappened data={data} onJump={jump} onDone={reload} />
          <WhatSeen data={data} onJump={jump} />
          <Cause data={data} />
          <Fix data={data} />
        </div>
      </div>

      <ManualPanel data={data} onDone={reload} />
    </div>
  );
}

/** 맨 위: 제목 + AI 판단 한눈에 (분류·원인 위치·요약) */
function SummaryPanel({ data, pending, onDone }: { data: IncidentDetailData; pending: boolean; onDone: () => void }) {
  const { incident, report: rep } = data;
  const loc = incident.locate;
  const ca = incident.codeAnalysis;
  const rc = ca?.status === 'done' ? ca.rootCause : null;
  const userId = data.session?.userId ?? incident.userId;
  const [busy, setBusy] = useState(false);

  const rerun = async () => {
    setBusy(true);
    try {
      // 신고형은 문제 시점부터 다시 찾고, 끝나면 서버가 코드 분석·리포트를 이어서 만든다
      if (incident.kind === 'report') await api.relocate(incident.id);
      else await api.analyzeCode(incident.id);
    } finally {
      setBusy(false);
      onDone();
    }
  };

  const summary = rep?.summary ?? (loc?.status === 'done' ? loc.summary : '');

  return (
    <div className="panel head">
      <div className="row">
        <Link to="/" className="muted small">← 사건 목록</Link>
        <span className="spacer" />
        <button className="small" disabled={busy || pending} onClick={rerun}>
          {pending ? 'AI 분석 중…' : 'AI 다시 분석'}
        </button>
      </div>
      <h2>
        <span className={`badge ${incident.kind}`}>{KIND_LABEL[incident.kind]}</span> {incident.title}
      </h2>
      <div className="muted small">
        {fmtTime(incident.anchorTs)} · {incident.url} ·{' '}
        {userId ? <Link to={`/users?q=${encodeURIComponent(userId)}`}>{userId}</Link> : '비로그인'} ·{' '}
        <Link to={`/sessions/${incident.sessionId}`}>세션 전체 보기</Link>
      </div>

      <div className="chips">
        {loc?.status === 'done' && loc.classification && <span className={`chip cls ${loc.classification}`}>{CLASSIFICATION_LABEL[loc.classification]}</span>}
        {rc && (
          <span className="chip">
            원인 <code>{shortFile(rc.file)}:{rc.line}</code> <span className={`conf ${rc.confidence}`}>{CONF_LABEL[rc.confidence]}</span>
          </span>
        )}
        {rc && <span className="chip">{SIDE_LABEL[rc.side]}</span>}
      </div>
      {summary ? <p className="lead">{summary}</p> : pending && <p className="lead muted">AI가 기록과 코드를 분석하고 있습니다…</p>}
      {rep?.fallback && <div className="callout warn small">AI 없이 규칙 기반으로 요약했습니다: {rep.fallbackReason}</div>}
    </div>
  );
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
    <section className="panel">
      <h3>① 무슨 일이 있었나</h3>
      {loc?.status === 'pending' && <p className="muted small">AI가 신고와 맞는 순간을 찾고 있습니다…</p>}
      {loc?.status === 'failed' && <div className="callout warn small">문제 시점 분석 실패: {loc.error}</div>}
      {loc?.fallback && <div className="callout warn small">AI 없이 규칙으로 찾은 지점입니다: {loc.fallbackReason}</div>}

      <ol className="steps">
        {plan.steps.map((s, i) => (
          <li key={i} onClick={() => onJump(s.ts - 500)} title="클릭하면 리플레이가 이 시점으로 이동">
            {s.kind === 'goto' ? `${s.path} 페이지 열기` : s.description}
          </li>
        ))}
        <li className="anchor" onClick={() => onJump(incident.anchorTs - 1000)}>
          💥 {anchorLabel}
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
    <section className="panel">
      <h3>② 화면에서 보인 것</h3>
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
      <h3>③ 원인</h3>
      {a?.status === 'pending' && <p className="muted small">관련 코드를 모아 AI가 읽고 있습니다…</p>}
      {a?.status === 'failed' && <div className="callout warn small">{a.error}</div>}

      {rc ? (
        <div className="root-cause">
          <div className="rc-title">
            <span className={`conf ${rc.confidence}`}>{CONF_LABEL[rc.confidence]}</span> <b>{rc.title}</b>
          </div>
          <div className="small">
            <code>{rc.file}:{rc.line}</code> · {SIDE_LABEL[rc.side]}
          </div>
          {rootSnippet && <CodeBlock code={rootSnippet.code} highlight={[rc.line]} />}
          <p>{rc.explanation}</p>
        </div>
      ) : (
        a?.status === 'done' && <div className="callout small">수집된 코드만으로는 원인 위치를 특정하지 못했습니다.</div>
      )}

      {!!a?.evidence?.length && (
        <>
          <h4>관찰 ↔ 코드</h4>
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
  const [msg, setMsg] = useState('');

  return (
    <section className="panel">
      <div className="row">
        <h3>④ 수정 제안</h3>
        <span className="spacer" />
        <button onClick={() => api.exportSpec(data.incident.id, 'timed').then((r) => setMsg(`${r.file} 저장됨`), (e) => setMsg(String(e)))}>
          회귀 테스트로 저장
        </button>
      </div>
      {msg && <div className="small ok">{msg}</div>}
      {a?.status === 'pending' && <p className="muted small">분석이 끝나면 수정안이 표시됩니다…</p>}

      {fixes.map((f, i) => (
        <div key={i} className="fix">
          <div className="small">
            {fixes.length > 1 && <b>안 {i + 1}. </b>}
            <code>{f.file}</code> — {f.description}
          </div>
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
          <h4>고쳐졌는지 확인하는 법</h4>
          <div className="assertion">{assertion}</div>
        </>
      )}
    </section>
  );
}

function ManualPanel({ data, onDone }: { data: IncidentDetailData; onDone: () => void }) {
  const [v, setV] = useState(String(data.incident.manualReproSec ?? ''));
  return (
    <details className="panel">
      <summary className="small muted">평가용: 수동 재현 시간</summary>
      <div className="row gap small">
        텍스트 신고만 보고 사람이 재현하는 데 걸린 시간(초):
        <input style={{ width: 90 }} value={v} onChange={(e) => setV(e.target.value)} />
        <button onClick={() => api.setManual(data.incident.id, Number(v)).then(onDone)} disabled={!v || isNaN(Number(v))}>
          저장
        </button>
      </div>
    </details>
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
