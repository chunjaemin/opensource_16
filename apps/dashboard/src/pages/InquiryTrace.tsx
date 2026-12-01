import type { RREvent } from '@br/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  api,
  CLASSIFICATION_LABEL,
  fmtTime,
  KIND_SHORT,
  type InquiryCandidate,
  type InquiryLocateData,
} from '../api';
import Player, { type PlayerHandle } from '../components/Player';

const PERIODS = [
  { label: '최근 24시간', hours: 24 },
  { label: '최근 7일', hours: 24 * 7 },
  { label: '최근 30일', hours: 24 * 30 },
];

const CONF_LABEL = { high: '높음', medium: '보통', low: '낮음' } as const;

/**
 * 고객 문의 추적
 *  ① 사용자 ID + 문의 내용으로 세션을 찾고
 *  ② AI가 문의와 맞는 순간(후보)을 고른다 (규칙이 찾은 의심 지점 참고, AI를 못 쓰면 규칙만)
 *  ③ 사람이 리플레이로 확인한 뒤 "이 시점으로 사건 만들기"
 *  ④ 이후는 기존 사건 화면에서 재현 절차·테스트·재현 실행·AI 리포트
 */
export default function InquiryTrace() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [userId, setUserId] = useState(params.get('q') ?? '');
  const [text, setText] = useState('');
  const [hours, setHours] = useState(24 * 7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<InquiryLocateData | null>(null);
  const [selected, setSelected] = useState<InquiryCandidate | null>(null);
  const [events, setEvents] = useState<RREvent[]>([]);
  const [confirming, setConfirming] = useState(false);
  const player = useRef<PlayerHandle>(null);

  // 후보를 고르면 그 세션 기록을 불러와 해당 시점 3초 전으로 이동
  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setEvents([]);
    api.events(selected.sessionId).then((ev) => alive && setEvents(ev));
    return () => {
      alive = false;
    };
  }, [selected?.sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const locate = async () => {
    setBusy(true);
    setError('');
    setResult(null);
    setSelected(null);
    try {
      const r = await api.locateInquiry({ userId: userId.trim(), text: text.trim(), sinceHours: hours });
      setResult(r);
      if (r.candidates[0]) setSelected(r.candidates[0]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (c: InquiryCandidate) => {
    setConfirming(true);
    try {
      const r = await api.confirmInquiry({ sessionId: c.sessionId, ts: c.ts, text: text.trim() });
      navigate(`/incidents/${r.incident.id}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="detail-page">
      <header className="page-heading">
        <h1>고객 문의 추적</h1>
        <p>사용자 ID와 문의 내용으로 당시 세션에서 문제 시점을 찾습니다.</p>
      </header>
      <section className="panel inquiry-input">
        <h2>문의 정보</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void locate();
          }}
        >
          <div className="row gap">
            <label>사용자 ID
              <input className="search" value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="예: tester@demo.com" required />
            </label>
            <label>검색 기간
            <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {PERIODS.map((p) => (
                <option key={p.hours} value={p.hours}>
                  {p.label}
                </option>
              ))}
            </select>
            </label>
          </div>
          <label htmlFor="inquiry-text">문의 내용</label>
          <textarea
            id="inquiry-text"
            className="inquiry-text"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="예: 쿠폰을 넣었더니 결제 금액이 0원으로 나와 결제를 못 했어요."
            required
          />
          <div className="row gap">
            <button className="primary" type="submit" disabled={busy || !userId.trim() || !text.trim()}>
              {busy ? '분석 중…' : '문제 시점 찾기'}
            </button>
            {userId.trim() && (
              <Link className="small" to={`/users?q=${encodeURIComponent(userId.trim())}`}>
                이 사용자의 세션 전체 보기
              </Link>
            )}
          </div>
        </form>
        <p className="muted small">문의 내용의 연락처 등은 가린 뒤 AI에 전달합니다.</p>
        {error && <div className="callout warn" role="alert">{error}</div>}
      </section>

      {result && (
        <div className="cols">
          <div className="col">
            <section className="panel">
              <h3>
                판단: <span className={`cls ${result.classification}`}>{CLASSIFICATION_LABEL[result.classification]}</span>
              </h3>
              {result.fallback && (
                <div className="callout warn small">AI를 사용하지 못해 규칙으로 찾은 의심 지점만 보여 줍니다: {result.fallbackReason}</div>
              )}
              <p>{result.summary}</p>
              <div className="muted small">
                살펴본 세션 {result.sessions.length}개 · 모델 {result.model}
              </div>

              {result.existing.length > 0 && (
                <>
                  <h4>이 사용자 세션에서 이미 감지된 사건</h4>
                  <ul className="small">
                    {result.existing.map((i) => (
                      <li key={i.id}>
                        <span className={`badge ${i.kind}`}>{KIND_SHORT[i.kind]}</span>
                        <Link to={`/incidents/${i.id}`}>{i.id}</Link> {i.title} <span className="muted">{fmtTime(i.anchorTs)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <h4>문제 시점 후보</h4>
              {result.candidates.length === 0 ? (
                <p className="muted small">
                  문의와 맞는 순간을 찾지 못했습니다.{' '}
                  {result.sessions[0] && <Link to={`/sessions/${result.sessions[0].id}`}>가장 최근 세션을 직접 재생</Link>}해 보세요.
                </p>
              ) : (
                <ol className="candidates">
                  {result.candidates.map((c) => (
                    <li
                      key={`${c.sessionId}|${c.entryId}`}
                      className={selected?.sessionId === c.sessionId && selected.entryId === c.entryId ? 'active' : ''}
                    >
                      <div>
                        <span className={`conf ${c.confidence}`}>{CONF_LABEL[c.confidence]}</span> <b>{c.entryText}</b>
                      </div>
                      <div className="small">{c.reason}</div>
                      <div className="muted small">
                        {fmtTime(c.ts)} · {c.url ? new URL(c.url).pathname : ''} · 세션 {c.sessionId}
                      </div>
                      <div className="row gap">
                        <button className="small" type="button" onClick={() => setSelected({ ...c })}>
                          리플레이로 확인
                        </button>
                        {c.linkedIncidentId ? (
                          <Link to={`/incidents/${c.linkedIncidentId}`}>이미 있는 사건 {c.linkedIncidentId}로 이동 →</Link>
                        ) : (
                          <button className="primary small" type="button" disabled={confirming} onClick={() => confirm(c)}>
                            이 시점이 맞음 → 사건 만들기
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
          <div className="col">
            <section className="panel">
              <h3>리플레이 {selected && <span className="muted small">({selected.entryId} 3초 전부터)</span>}</h3>
              {!selected ? (
                <p className="muted small">후보를 고르면 그 순간의 화면을 보여 줍니다.</p>
              ) : events.length === 0 ? (
                <p className="muted small">불러오는 중…</p>
              ) : (
                <>
                  <Player key={`${selected.sessionId}|${selected.ts}`} ref={player} events={events} initialTs={selected.ts - 3000} />
                  <div className="row gap">
                    <button onClick={() => player.current?.gotoTs(selected.ts - 3000, true)}>3초 전부터 재생</button>
                    <button onClick={() => player.current?.gotoTs(selected.ts - 15000, true)}>15초 전부터 재생</button>
                    <Link className="small" to={`/sessions/${selected.sessionId}`}>세션 전체 보기</Link>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
