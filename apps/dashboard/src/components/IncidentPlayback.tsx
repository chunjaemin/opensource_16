import { clipForReplay, type RREvent } from '@br/core';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtTime } from '../api';
import Player, { type PlayerHandle } from './Player';
import ReplayTimeline, { useReplayTimeline } from './ReplayTimeline';

export interface IncidentPlaybackHandle {
  jumpToOriginal: (timestamp: number, play?: boolean) => void;
  showReplay: () => void;
}

type Seek = { timestamp: number; play: boolean };
const REPLAY_BEFORE_MS = 60_000;
const REPLAY_AFTER_MS = 10_000;

const IncidentPlayback = forwardRef<IncidentPlaybackHandle, {
  incidentId: string;
  returnTo: string;
  originalId: string;
  originalLabel: string;
  replayId?: string;
  initialView: 'original' | 'replay';
  anchorTs: number;
  reportedAt?: number;
  windowStart: number;
}>(function IncidentPlayback({ incidentId, returnTo, originalId, originalLabel, replayId, initialView, anchorTs, reportedAt, windowStart }, ref) {
  const [view, setView] = useState(initialView);
  const player = useRef<PlayerHandle>(null);
  const replayButton = useRef<HTMLButtonElement>(null);
  const pending = useRef<Seek | null>(null);
  const original = view === 'original';
  const activeId = original ? originalId : replayId;

  useImperativeHandle(ref, () => ({
    jumpToOriginal(timestamp, play = false) {
      if (original && player.current?.gotoTs(timestamp, play)) return;
      pending.current = { timestamp, play };
      setView('original');
    },
    showReplay() {
      pending.current = null;
      setView('replay');
      replayButton.current?.focus();
    },
  }), [original]);

  const select = (next: typeof view) => {
    if (next === view) return;
    pending.current = null;
    setView(next);
  };

  return (
    <section className="panel sticky replay-panel" id="incident-playback" aria-labelledby="playback-heading">
      <div className="panel-heading">
        <h3 id="playback-heading">세션 영상</h3>
        {activeId && <Link to={`/sessions/${encodeURIComponent(activeId)}`} state={{ incidentId, returnTo, playback: view }}>전체 세션 보기</Link>}
      </div>
      <div className="replay-sources" role="group" aria-label="영상 기록 선택">
        <button type="button" aria-pressed={original} onClick={() => select('original')}>{originalLabel}</button>
        <button ref={replayButton} type="button" aria-pressed={!original} onClick={() => select('replay')}>최근 자동 재실행</button>
      </div>
      <p className="recording-context muted small">
        {original ? '원본 세션에서 문제 발생 전후를 보여줍니다.' : '최근 자동 재현 실행에서 기록한 화면입니다.'}
      </p>
      {activeId ? (
        <Recording key={`${view}:${activeId}`}
          id={activeId} player={player}
          anchorTs={original ? anchorTs : undefined} reportedAt={original ? reportedAt : undefined}
          windowStart={original ? windowStart : undefined}
          onReady={() => {
            const seek = pending.current;
            if (original && seek && player.current?.gotoTs(seek.timestamp, seek.play)) pending.current = null;
          }} />
      ) : <p className="empty">이 실행의 영상 기록이 없습니다. 상단의 ‘재현 실행’으로 새 기록을 만들 수 있습니다.</p>}
    </section>
  );
});

function Recording({ id, player, anchorTs, reportedAt, windowStart, onReady }: {
  id: string;
  player: RefObject<PlayerHandle>;
  anchorTs?: number;
  reportedAt?: number;
  windowStart?: number;
  onReady: () => void;
}) {
  const [recording, setRecording] = useState<RREvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const events = useMemo(() => {
    if (!recording || anchorTs === undefined) return recording;
    const from = Math.min(windowStart ?? anchorTs, anchorTs - REPLAY_BEFORE_MS);
    const to = Math.max(anchorTs, reportedAt ?? anchorTs) + REPLAY_AFTER_MS;
    return clipForReplay(recording, from, to);
  }, [recording, anchorTs, reportedAt, windowStart]);
  const { entries, currentId, onTimeChange } = useReplayTimeline(events, anchorTs);

  useEffect(() => {
    let active = true;
    api.events(id).then(
      (events) => { if (active) setRecording(events); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [id, attempt]);

  if (failed) return <p className="callout warn" role="alert">영상 기록을 불러오지 못했습니다. <button onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>다시 시도</button></p>;
  if (!events) return <p className="empty" role="status">영상 기록을 불러오는 중…</p>;
  if (events.length < 2) return <p className="empty">이 세션에서 재생할 수 있는 기록이 없습니다.</p>;

  return (
    <>
      <p className="recording-time small muted">{anchorTs === undefined ? '녹화 시작' : '구간 시작'}{' '}
        <time dateTime={new Date(events[0].timestamp).toISOString()}>{fmtTime(events[0].timestamp)}</time>
      </p>
      <Player ref={player} events={events} initialTs={anchorTs} skipInactive={false}
        onTimeChange={onTimeChange} onReady={onReady} />
      {anchorTs !== undefined && windowStart !== undefined && (
        <div className="replay-bar">
          <button className="ghost" onClick={() => player.current?.gotoTs(windowStart, true)}>재현 구간 처음부터</button>
          <button className="ghost" onClick={() => player.current?.gotoTs(anchorTs - 3000, true)}>문제 3초 전부터</button>
          <button className="text-button" onClick={() => player.current?.gotoTs(anchorTs, false, true)}>문제 발생 시점</button>
        </div>
      )}
      <ReplayTimeline entries={entries} currentId={currentId} startedAt={events[0].timestamp}
        onSeek={(ts, afterEvent) => player.current?.gotoTs(ts, false, afterEvent)} />
    </>
  );
}

export default IncidentPlayback;
