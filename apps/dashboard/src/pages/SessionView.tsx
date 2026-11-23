import type { RREvent } from '@br/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDuration, fmtTime, KIND_SHORT, type SessionDetailData } from '../api';
import Player, { type PlayerHandle } from '../components/Player';

/**
 * 세션 전체 재생: 사건(오류·신고)이 없어도 사용자가 무엇을 했는지 처음부터 끝까지 본다.
 * 문의 내용이 "결제가 안 됐어요"처럼 오류로 잡히지 않는 경우에 쓴다.
 */
export default function SessionView() {
  const { id = '' } = useParams();
  const [data, setData] = useState<SessionDetailData | null>(null);
  const [events, setEvents] = useState<RREvent[]>([]);
  const [error, setError] = useState('');
  const player = useRef<PlayerHandle>(null);

  useEffect(() => {
    api.session(id).then(setData).catch((e) => setError(String(e)));
    api.events(id).then(setEvents).catch((e) => setError(String(e)));
  }, [id]);

  if (error) return <div className="panel error">{error}</div>;
  if (!data) return <div className="panel">불러오는 중…</div>;
  const { session, incidents } = data;

  // 타임라인 요약: 페이지 이동과 로그인/로그아웃
  const marks = events
    .filter((e) => e.type === 5 && (e.data.tag === 'br:nav' || e.data.tag === 'br:identify'))
    .map((e) => {
      const p = e.data.payload as { url?: string; userId?: string | null };
      const label =
        e.data.tag === 'br:nav'
          ? `페이지 ${p.url ? new URL(p.url).pathname : ''}`
          : p.userId
            ? `로그인 (${p.userId})`
            : '로그아웃';
      return { ts: e.timestamp, label };
    });

  return (
    <div className="detail-page">
      <div className="panel head">
        {session.userId ? (
          <Link to={`/users?q=${encodeURIComponent(session.userId)}`} className="muted small">
            ← {session.userId}의 세션 목록
          </Link>
        ) : (
          <Link to="/users" className="muted small">← 사용자 검색</Link>
        )}
        <h2>세션 {session.id}</h2>
        <div className="muted small">
          사용자 {session.userId ?? '(비로그인)'} · {fmtTime(session.startedAt)} 시작 · {fmtDuration(session.lastEventAt - session.startedAt)} ·
          이벤트 {session.eventCount}개
        </div>
      </div>
      <div className="cols">
        <div className="col">
          <section className="panel">
            <h3>세션 전체 재생</h3>
            <Player ref={player} events={events} />
            <div className="legend small">
              <span style={{ color: '#e5484d' }}>■ 오류</span> <span style={{ color: '#f5a524' }}>■ 신고</span>{' '}
              <span style={{ color: '#3e63dd' }}>■ 행동</span> <span style={{ color: '#30a46c' }}>■ 이동</span>{' '}
              <span style={{ color: '#8e4ec6' }}>■ 로그인</span>
            </div>
          </section>
        </div>
        <div className="col">
          <section className="panel">
            <h3>이 세션의 사건</h3>
            {incidents.length === 0 ? (
              <p className="muted small">자동 감지된 오류나 신고가 없습니다. 재생해서 사용자가 어디서 막혔는지 확인하세요.</p>
            ) : (
              <ul>
                {incidents.map((i) => (
                  <li key={i.id}>
                    <span className={`badge ${i.kind}`}>{KIND_SHORT[i.kind]}</span>
                    <Link to={`/incidents/${i.id}`}>{i.id}</Link> {i.title}{' '}
                    <button className="small" onClick={() => player.current?.gotoTs(i.anchorTs - 3000, true)}>
                      3초 전부터 재생
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel">
            <h3>타임라인</h3>
            {marks.length === 0 ? (
              <p className="muted small">기록 없음</p>
            ) : (
              <ol className="small">
                {marks.map((m, i) => (
                  <li key={i}>
                    <a href="#" onClick={(e) => (e.preventDefault(), player.current?.gotoTs(m.ts, true))}>
                      {fmtTime(m.ts).split(' ').pop()}
                    </a>{' '}
                    {m.label}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
