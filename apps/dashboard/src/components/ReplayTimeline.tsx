import { buildTimeline, type RREvent, type TimelineEntry, type TimelineKind } from '@br/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const EVENT_LABELS: Record<TimelineKind | 'anchor', string> = {
  nav: '이동', click: '클릭', input: '입력', net: '네트워크', error: '오류',
  report: '신고', identify: '로그인', state: '화면', anchor: '문제 발생',
};
const ACTIONS = new Set<TimelineKind | 'anchor'>(['nav', 'click', 'input', 'identify']);
const EMPTY_EVENTS: RREvent[] = [];
type ReplayEntry = Omit<TimelineEntry, 'kind'> & { kind: TimelineKind | 'anchor' };

function relativeTime(timestamp: number, startedAt: number) {
  const seconds = Math.max(0, Math.floor((timestamp - startedAt) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function useReplayTimeline(events: RREvent[] | null, anchorTs?: number) {
  const entries = useMemo<ReplayEntry[]>(() => {
    const result: ReplayEntry[] = buildTimeline(events ?? EMPTY_EVENTS);
    if (anchorTs !== undefined && events?.length && anchorTs >= events[0].timestamp && anchorTs <= events.at(-1)!.timestamp) {
      result.push({ id: 'anchor', kind: 'anchor', ts: anchorTs, text: '문제가 발생한 시점' });
      result.sort((a, b) => a.ts - b.ts);
    }
    return result;
  }, [events, anchorTs]);
  const [currentId, setCurrentId] = useState<string>();
  const onTimeChange = useCallback((timestamp: number) => {
    for (let index = entries.length - 1; index >= 0; index--) {
      if (entries[index].ts <= timestamp + 1) {
        setCurrentId(entries[index].id);
        return;
      }
    }
    setCurrentId(undefined);
  }, [entries]);

  return { entries, currentId, onTimeChange };
}

export default function ReplayTimeline({ entries, currentId, startedAt, onSeek }: {
  entries: ReplayEntry[];
  currentId?: string;
  startedAt: number;
  onSeek: (timestamp: number, afterEvent: boolean) => void;
}) {
  const [filter, setFilter] = useState('all');
  const listRef = useRef<HTMLOListElement>(null);
  const activeRef = useRef<HTMLLIElement>(null);
  const visible = entries.filter(({ kind, weight }) => {
    if (filter === 'action') return ACTIONS.has(kind);
    if (filter === 'error') return kind === 'error' || (kind === 'net' && (weight ?? 0) >= 3);
    return true;
  });

  useEffect(() => {
    const list = listRef.current;
    const active = activeRef.current;
    if (!list || !active) return;
    const viewport = list.getBoundingClientRect();
    const row = active.getBoundingClientRect();
    if (row.top < viewport.top || row.bottom > viewport.bottom) {
      list.scrollTop += row.top - viewport.top - (viewport.height - row.height) / 2;
    }
  }, [currentId, filter]);

  return (
    <section className="replay-timeline-panel" aria-label="이벤트 타임라인">
      <div className="panel-heading">
        <h3>이벤트 타임라인</h3>
        <select aria-label="이벤트 유형" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="all">전체 이벤트</option>
          <option value="error">오류만 보기</option>
          <option value="action">사용자 행동</option>
        </select>
      </div>
      {visible.length === 0 ? <p className="empty">표시할 이벤트가 없습니다.</p> : (
        <ol className="session-timeline" ref={listRef}>
          {visible.map((entry) => {
            const active = entry.id === currentId;
            return (
              <li key={entry.id} ref={active ? activeRef : undefined} className={entry.kind === 'anchor' ? 'timeline-anchor' : undefined}>
                <button type="button" className="timeline-entry" aria-current={active ? 'true' : undefined}
                  onClick={() => onSeek(entry.ts, entry.kind === 'state' || entry.kind === 'anchor')}>
                  <span className="timeline-time">{relativeTime(entry.ts, startedAt)}</span>
                  <span className={`event-kind ${entry.kind}`}>{EVENT_LABELS[entry.kind]}</span>
                  <span>{entry.text}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
