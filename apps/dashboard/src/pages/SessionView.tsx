import type { RREvent } from '@br/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, casePath, fmtDuration, fmtTime, KIND_SHORT, type SessionDetailData } from '../api';
import Player, { type PlayerHandle } from '../components/Player';
import ReplayTimeline, { useReplayTimeline } from '../components/ReplayTimeline';

export default function SessionView() {
  const { id = '' } = useParams();
  return <SessionPage key={id} id={id} />;
}

function SessionPage({ id }: { id: string }) {
  const { state } = useLocation();
  const [data, setData] = useState<SessionDetailData | null>(null);
  const [events, setEvents] = useState<RREvent[] | null>(null);
  const [error, setError] = useState('');
  const player = useRef<PlayerHandle>(null);

  useEffect(() => {
    let active = true;
    Promise.all([api.session(id), api.events(id)]).then(([session, recording]) => {
      if (active) { setData(session); setEvents(recording); }
    }, (cause) => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [id]);
  const { entries, currentId, onTimeChange } = useReplayTimeline(events);

  if (error) return <div className="callout warn" role="alert">세션을 불러오지 못했습니다. {error}</div>;
  if (!data || !events) return <div className="empty" role="status">세션을 불러오는 중…</div>;
  const { session, incidents } = data;
  const replay = session.source === 'replay';

  return (
    <div className="detail-page">
      <nav className="page-bar">
        {typeof state?.incidentId === 'string'
          ? <Link className="back-btn" to={`/incidents/${encodeURIComponent(state.incidentId)}`}
              state={{ returnTo: state.returnTo, playback: state.playback }}>‹ 사건 상세</Link>
          : <Link className="back-btn" to={session.userId ? `/users?q=${encodeURIComponent(session.userId)}` : '/users'}>‹ 사용자 검색</Link>}
      </nav>
      <header className="page-heading">
        <h1>{replay ? '재실행 세션' : '원본 세션'}</h1>
        <p className="session-id">{session.id}</p>
        <dl className="session-metadata">
          <div><dt>사용자</dt><dd>{session.userId ?? '비로그인'}</dd></div>
          <div><dt>시작 시각</dt><dd>{fmtTime(session.startedAt)}</dd></div>
          <div><dt>길이</dt><dd>{fmtDuration(session.lastEventAt - session.startedAt)}</dd></div>
          <div><dt>이벤트</dt><dd>{session.eventCount}개</dd></div>
          {session.firstUrl && <div><dt>첫 페이지</dt><dd>{casePath(session.firstUrl)}</dd></div>}
        </dl>
      </header>
      <div className="cols">
        <div className="col">
          <section className="panel">
            <h3>{replay ? '재실행 영상' : '원본 영상'}</h3>
            <Player ref={player} events={events} onTimeChange={onTimeChange} />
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
              <ul className="session-incidents">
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
          <ReplayTimeline entries={entries} currentId={currentId} startedAt={events[0]?.timestamp ?? session.startedAt}
            onSeek={(ts, afterEvent) => player.current?.gotoTs(ts, false, afterEvent)} />
        </div>
      </div>
    </div>
  );
}
