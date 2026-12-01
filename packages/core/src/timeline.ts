/**
 * 요약 타임라인 (고객 문의 추적용).
 *
 * rrweb 원본 이벤트(수백~수천 개)를 사람이 읽을 수 있는 수십 줄로 줄인다.
 *  - 페이지 이동, 클릭, 입력(마스킹된 값), 문제 있는 API 응답, JS 오류, 신고, 로그인/로그아웃
 *  - 화면 값 변화: data-testid 요소의 텍스트가 바뀐 순간 (예: 결제 금액 59,000원 → 0원)
 * 규칙으로 "의심 지점"을 표시하고, AI는 이 타임라인과 문의 문장을 짝짓는 데만 쓴다.
 */
import { SnapshotMirror } from './mirror.ts';
import { normPath } from './preprocess.ts';
import { locatorLabel, toLocator } from './selector.ts';
import {
  EventType,
  IncrementalSource,
  Tags,
  type ActionPayload,
  type ErrorPayload,
  type NavPayload,
  type NetPayload,
  type ReportPayload,
  type RREvent,
} from './types.ts';

export type TimelineKind = 'nav' | 'click' | 'input' | 'net' | 'error' | 'report' | 'identify' | 'state';

export interface TimelineEntry {
  /** 세션 안에서 고유한 번호 (AI는 시각 대신 이 번호로 답한다) */
  id: string;
  ts: number;
  kind: TimelineKind;
  text: string;
  /** 규칙이 표시한 의심 이유 (없으면 정상) */
  suspicious?: string;
  /** 의심 우선순위 (클수록 강함) */
  weight?: number;
}

const SLOW_API_MS = 3000;
const RAGE_CLICKS = 3;
const RAGE_WINDOW_MS = 2000;
const FAILURE_TEXT = /오류|실패|유효하지|잘못|없습니다|error|fail|invalid/i;
const MAX_ENTRIES = 250;

const STATE_EVENT_SOURCES = new Set<number>([IncrementalSource.Mutation, IncrementalSource.Input]);

function pathOf(url: string) {
  try {
    const u = new URL(url, 'http://local');
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

export function buildTimeline(events: RREvent[]): TimelineEntry[] {
  const mirror = new SnapshotMirror();
  const raw: Omit<TimelineEntry, 'id'>[] = [];
  let prevState: Record<string, string> | undefined;
  const clicks: { ts: number; nodeId: number }[] = [];

  for (const ev of events) {
    mirror.apply(ev);

    if (ev.type === EventType.Custom) {
      const { tag, payload } = ev.data;
      if (tag === Tags.nav) {
        const text = `페이지 ${pathOf((payload as NavPayload).url)}`;
        const lastNav = [...raw].reverse().find((e) => e.kind === 'nav');
        if (lastNav?.text !== text || raw[raw.length - 1] !== lastNav) raw.push({ ts: ev.timestamp, kind: 'nav', text });
      } else if (tag === Tags.action) {
        const p = payload as ActionPayload;
        const target = locatorLabel(toLocator(p.hint));
        if (p.kind === 'click') {
          clicks.push({ ts: ev.timestamp, nodeId: p.nodeId });
          const recent = clicks.filter((c) => c.nodeId === p.nodeId && ev.timestamp - c.ts <= RAGE_WINDOW_MS);
          const rage = recent.length >= RAGE_CLICKS;
          raw.push({
            ts: ev.timestamp,
            kind: 'click',
            text: `클릭 ${target}`,
            ...(rage ? { suspicious: `같은 요소를 ${RAGE_WINDOW_MS / 1000}초 안에 ${recent.length}번 클릭`, weight: 3 } : {}),
          });
        } else {
          const shown = p.mask === 'secret' ? '(비밀값)' : `"${p.value ?? ''}"`;
          const last = raw[raw.length - 1];
          // 같은 입력칸의 연속 입력은 마지막 값 하나로 합친다
          if (last?.kind === 'input' && (last as { nodeId?: number }).nodeId === p.nodeId) raw.pop();
          raw.push({ ts: ev.timestamp, kind: 'input', text: `입력 ${target} = ${shown}`, nodeId: p.nodeId } as Omit<TimelineEntry, 'id'>);
        }
      } else if (tag === Tags.net) {
        const p = payload as NetPayload;
        const label = `API ${p.method.toUpperCase()} ${normPath(p.url)} → ${p.status || '실패'} (${Math.round(p.duration)}ms)`;
        if (!p.status || p.status >= 500) raw.push({ ts: ev.timestamp, kind: 'net', text: label, suspicious: '서버 오류 응답', weight: 5 });
        else if (p.status >= 400) raw.push({ ts: ev.timestamp, kind: 'net', text: label, suspicious: '요청 거절(4xx)', weight: 3 });
        else if (p.duration >= SLOW_API_MS) raw.push({ ts: ev.timestamp, kind: 'net', text: label, suspicious: '느린 응답', weight: 2 });
      } else if (tag === Tags.error) {
        const p = payload as ErrorPayload;
        if (p.kind !== 'http') {
          raw.push({ ts: ev.timestamp, kind: 'error', text: `JS 오류 ${p.name || 'Error'}: ${p.message}`, suspicious: 'JS 예외', weight: 6 });
        }
      } else if (tag === Tags.report) {
        raw.push({ ts: ev.timestamp, kind: 'report', text: `사용자 신고 "${(payload as ReportPayload).text}"`, suspicious: '사용자 신고', weight: 6 });
      } else if (tag === Tags.identify) {
        const id = (payload as { userId?: string | null }).userId;
        raw.push({ ts: ev.timestamp, kind: 'identify', text: id ? '로그인' : '로그아웃' });
      }
      continue;
    }

    // 화면 값 변화: DOM이 바뀌는 이벤트 뒤에만 계산한다
    const changesDom =
      ev.type === EventType.FullSnapshot ||
      (ev.type === EventType.IncrementalSnapshot && STATE_EVENT_SOURCES.has(ev.data.source));
    if (!changesDom) continue;
    const state = mirror.testIdState();
    if (prevState && ev.type !== EventType.FullSnapshot) {
      for (const [k, v] of Object.entries(state)) {
        if (k.startsWith('br-')) continue;
        const before = prevState[k];
        if (before === undefined || before === v || (!before && !v)) continue;
        const failure = !!v && FAILURE_TEXT.test(v);
        raw.push({
          ts: ev.timestamp,
          kind: 'state',
          text: `화면 값 ${k}: "${before}" → "${v}"`,
          ...(failure ? { suspicious: '실패/오류 문구 표시', weight: 4 } : {}),
        });
      }
    }
    prevState = state;
  }

  // 너무 길면 최근 기록 위주로 자른다 (의심 지점은 항상 남긴다)
  let kept = raw;
  if (raw.length > MAX_ENTRIES) {
    const tail = raw.slice(-MAX_ENTRIES);
    const tailSet = new Set(tail);
    kept = [...raw.filter((e) => e.suspicious && !tailSet.has(e)), ...tail].sort((a, b) => a.ts - b.ts);
  }
  return kept.map((e, i) => {
    const { nodeId: _drop, ...rest } = e as Omit<TimelineEntry, 'id'> & { nodeId?: number };
    return { id: `E${i + 1}`, ...rest };
  });
}

/** 해당 시각에 사용자가 보고 있던 페이지 URL */
export function urlAt(events: RREvent[], ts: number): string {
  let href = '';
  for (const ev of events) {
    if (ev.timestamp > ts) break;
    if (ev.type === EventType.Meta) href = ev.data.href;
    else if (ev.type === EventType.Custom && ev.data.tag === Tags.nav) href = (ev.data.payload as NavPayload).url;
  }
  return href;
}

/**
 * 문의 사건의 기준 시각: 고른 순간의 "결과"까지 포함하도록 조금 뒤로 민다.
 * (예: 쿠폰 적용 클릭을 골랐다면, 응답이 와서 금액이 0원으로 바뀐 뒤까지)
 * 다음 사용자 행동 직전 또는 최대 1.5초 뒤.
 */
export function settleAnchor(events: RREvent[], ts: number, maxMs = 1500): number {
  let anchor = ts + maxMs;
  for (const ev of events) {
    if (ev.timestamp <= ts) continue;
    if (ev.timestamp > anchor) break;
    const isUserAction =
      ev.type === EventType.Custom && (ev.data.tag === Tags.action || ev.data.tag === Tags.nav || ev.data.tag === Tags.report);
    if (isUserAction) {
      anchor = ev.timestamp - 1;
      break;
    }
  }
  return anchor;
}

/**
 * 리플레이용으로 세션 기록의 [from, to] 구간만 남긴다.
 *
 * rrweb 기록은 영상이 아니라 "전체 화면 스냅숏 + 그 뒤의 변경분"이라, from 시점의 화면을 그리려면
 * 그 이전의 마지막 스냅숏부터 변경분을 모두 적용해야 한다. 그래서 그 기록은 남기되 시각을 전부
 * from으로 당겨, 재생을 시작하는 순간 한꺼번에 적용되게 한다 (재생 바에는 [from, to]만 보인다).
 * 구간 이전의 커스텀 이벤트(행동·오류 표시)는 화면과 무관하므로 버린다.
 */
export function clipForReplay<T extends { type: number; timestamp: number }>(events: T[], from: number, to: number): T[] {
  const sliced = sliceFromSnapshot(events, from, to);
  const head = sliced[0]?.timestamp;
  if (head === undefined || head >= from) return sliced;
  return sliced.flatMap((e) => {
    if (e.timestamp >= from) return [e];
    if (e.type === EventType.Custom) return [];
    return [{ ...e, timestamp: from }];
  });
}

/** from 이전의 마지막 Meta(페이지 로드 또는 주기적 스냅숏)부터 to까지. 그런 지점이 없으면 처음부터 */
function sliceFromSnapshot<T extends { type: number; timestamp: number }>(events: T[], from: number, to: number): T[] {
  let start = 0;
  for (let i = 0; i < events.length; i++) {
    if (events[i].timestamp > from) break;
    if (events[i].type === EventType.Meta) start = i;
  }
  let end = events.length;
  for (let i = start; i < events.length; i++) {
    if (events[i].timestamp > to) {
      end = i;
      break;
    }
  }
  return events.slice(start, Math.max(end, Math.min(start + 2, events.length)));
}

/** AI 없이 고르는 후보: 의심 강도 순, 같으면 최근 순 */
export function ruleCandidates(entries: TimelineEntry[], limit = 3): TimelineEntry[] {
  return entries
    .filter((e) => e.suspicious)
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || b.ts - a.ts)
    .slice(0, limit);
}
