import type { RREvent } from '@br/core';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import rrwebPlayer from 'rrweb-player';
import 'rrweb-player/dist/style.css';

export interface PlayerHandle {
  /** 절대 시각(ms)으로 이동 */
  gotoTs: (ts: number, play?: boolean, afterEvent?: boolean) => boolean;
}

type RRPlayer = rrwebPlayer & { $set?: (p: Record<string, unknown>) => void; $destroy?: () => void };

/** 화면 영역 세로/가로 비율 (width를 주지 않으면 부모 너비에 맞춤) */
const ASPECT = 0.6;

/** rrweb-player 래퍼: 오류·신고·행동 커스텀 이벤트를 타임라인에 색으로 표시 */
const Player = forwardRef<PlayerHandle, {
  events: RREvent[];
  width?: number;
  height?: number;
  initialTs?: number;
  skipInactive?: boolean;
  onTimeChange?: (timestamp: number) => void;
  onReady?: () => void;
}>(
  function Player({ events, width, height, initialTs, skipInactive = true, onTimeChange, onReady }, ref) {
    const wrap = useRef<HTMLDivElement>(null);
    const box = useRef<HTMLDivElement>(null);
    const player = useRef<RRPlayer | null>(null);
    const [autoW, setAutoW] = useState(0);
    const callbacks = useRef({ onTimeChange, onReady });
    useEffect(() => { callbacks.current = { onTimeChange, onReady }; }, [onTimeChange, onReady]);

    const w = width ?? autoW;
    const h = height ?? Math.round(w * ASPECT);
    const size = useRef({ w, h });
    size.current = { w, h };

    useImperativeHandle(ref, () => ({
      gotoTs(ts, play = false, afterEvent = false) {
        if (!player.current || !events.length) return false;
        const position = Math.min(events.at(-1)!.timestamp, Math.max(events[0].timestamp, ts));
        // rrweb의 탐색은 목표 시각의 이벤트를 제외하므로 그 이벤트까지 적용하려면 1ms 뒤로 이동한다.
        player.current.goto(position - events[0].timestamp + (afterEvent ? 1 : 0), play);
        callbacks.current.onTimeChange?.(position);
        return true;
      },
    }));

    // 부모 너비 추적
    useEffect(() => {
      if (width || !wrap.current) return;
      const ro = new ResizeObserver(([e]) => setAutoW(Math.floor(e.contentRect.width)));
      ro.observe(wrap.current);
      return () => ro.disconnect();
    }, [width]);

    const ready = w > 0;
    useEffect(() => {
      if (!ready || !box.current || events.length < 2) return;
      box.current.innerHTML = '';
      const p = new rrwebPlayer({
        target: box.current,
        props: {
          events: events as any,
          width: size.current.w,
          height: size.current.h,
          autoPlay: false,
          skipInactive,
          speedOption: [0.5, 1, 2, 4, 8],
          showWarning: false,
          tags: { 'br:error': '#e5484d', 'br:report': '#f5a524', 'br:action': '#3e63dd', 'br:nav': '#30a46c', 'br:net': '#c0c0c0', 'br:identify': '#8e4ec6' },
        } as any,
      }) as RRPlayer;
      player.current = p;
      const start = events[0].timestamp;
      const end = events.at(-1)!.timestamp;
      const initial = Math.min(end, Math.max(start, initialTs ?? start));
      p.addEventListener('ui-update-current-time', (detail) => {
        const time = (detail as { payload?: unknown } | null)?.payload;
        if (typeof time === 'number' && Number.isFinite(time)) callbacks.current.onTimeChange?.(start + time);
      });
      if (initial > start) p.goto(initial - start + 1, false);
      callbacks.current.onTimeChange?.(initial);
      callbacks.current.onReady?.();
      return () => {
        p.$destroy?.(); // Svelte 컴포넌트 정리
        player.current = null;
      };
    }, [events, initialTs, ready, skipInactive]);

    // 크기만 바뀌면 다시 만들지 않고 크기만 조정 (재생 위치 유지)
    useEffect(() => {
      const p = player.current;
      if (!p || !w) return;
      p.$set?.({ width: w, height: h });
      p.triggerResize();
    }, [w, h]);

    return (
      <div ref={wrap} className="player-wrap">
        {events.length < 2 ? <div className="empty">기록된 이벤트가 없습니다.</div> : <div ref={box} className="player" />}
      </div>
    );
  },
);

export default Player;
