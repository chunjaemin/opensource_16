import type { RREvent } from '@br/core';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import rrwebPlayer from 'rrweb-player';
import 'rrweb-player/dist/style.css';

export interface PlayerHandle {
  /** 절대 시각(ms)으로 이동 */
  gotoTs: (ts: number, play?: boolean) => void;
}

/** rrweb-player 래퍼: 오류·신고·행동 커스텀 이벤트를 타임라인에 색으로 표시 */
const Player = forwardRef<PlayerHandle, { events: RREvent[]; width?: number; height?: number; initialTs?: number }>(
  function Player({ events, width = 600, height = 380, initialTs }, ref) {
    const box = useRef<HTMLDivElement>(null);
    const player = useRef<rrwebPlayer | null>(null);

    useImperativeHandle(ref, () => ({
      gotoTs(ts, play = false) {
        if (!player.current || !events.length) return;
        player.current.goto(Math.max(0, ts - events[0].timestamp), play);
      },
    }));

    useEffect(() => {
      if (!box.current || events.length < 2) return;
      box.current.innerHTML = '';
      const p = new rrwebPlayer({
        target: box.current,
        props: {
          events: events as any,
          width,
          height,
          autoPlay: false,
          skipInactive: true,
          showWarning: false,
          tags: { 'br:error': '#e5484d', 'br:report': '#f5a524', 'br:action': '#3e63dd', 'br:nav': '#30a46c', 'br:net': '#c0c0c0', 'br:identify': '#8e4ec6' },
        } as any,
      });
      player.current = p;
      if (initialTs) p.goto(Math.max(0, initialTs - events[0].timestamp), false);
      return () => {
        (p as unknown as { $destroy?: () => void }).$destroy?.(); // Svelte 컴포넌트 정리
        player.current = null;
      };
    }, [events, width, height, initialTs]);

    if (events.length < 2) return <div className="empty">기록된 이벤트가 없습니다.</div>;
    return <div ref={box} className="player" />;
  },
);

export default Player;
