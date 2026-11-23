/**
 * 전처리 (문제 ①: 수많은 rrweb 이벤트 중 오류와 관련된 행동만 추리기).
 *
 * 1) 기준점(오류/신고) 직전 20초 구간만 자른다.
 * 2) 클릭·입력·페이지 이동만 남기고 마우스 이동·DOM 변경 등은 버린다.
 * 3) 같은 입력칸의 연속 입력은 마지막 값 하나로 합치고, 입력칸 클릭은 입력에 흡수한다.
 * 4) 각 행동에 대해 "기록 시점 단서"와 "스냅샷 복원 단서" 두 가지로 locator를 만든다.
 */
import { SnapshotMirror, isTextField } from './mirror.ts';
import { locatorLabel, sameLocator, toLocator } from './selector.ts';
import {
  EventType,
  IncrementalSource,
  MouseInteractions,
  Tags,
  type ActionPayload,
  type ElementHint,
  type ErrorPayload,
  type Incident,
  type LocatorSpec,
  type NavPayload,
  type NetPayload,
  type ReportPayload,
  type ReproPlan,
  type RREvent,
  type Signal,
  type Step,
} from './types.ts';

export const WINDOW_MS = 20_000;

export function normPath(url: string) {
  try {
    const u = new URL(url, 'http://local');
    return u.pathname.replace(/\/\d+(?=\/|$)/g, '/:id');
  } catch {
    return url;
  }
}

export function pathWithQuery(url: string) {
  try {
    const u = new URL(url, 'http://local');
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

export function normMessage(msg: string) {
  return msg.replace(/^Uncaught\s+(\w*Error:\s*)?/, '').replace(/\s+/g, ' ').trim();
}

export function signalFromError(p: ErrorPayload, ts: number): Signal {
  if (p.kind === 'http') {
    return { kind: 'http', method: (p.method || 'GET').toUpperCase(), path: normPath(p.url || ''), status: p.status ?? 0, ts };
  }
  return { kind: 'js', name: p.name || 'Error', message: normMessage(p.message), stack: p.stack, ts };
}

export function signalLabel(s: Signal) {
  return s.kind === 'js' ? `${s.name}: ${s.message}` : `${s.method} ${s.path} → ${s.status || '네트워크 실패'}`;
}

/** 무해한 브라우저 경고 등 노이즈 */
const NOISE = [/ResizeObserver loop/i, /Script error\.?$/i];

export interface Anchor {
  kind: 'error' | 'report';
  ts: number;
  url: string;
  signal?: Signal;
  reportText?: string;
}

/** 수집된 이벤트에서 기준점(오류/신고)을 찾는다 */
export function extractAnchors(events: RREvent[]): Anchor[] {
  const out: Anchor[] = [];
  // 오류 payload에 page가 없을 때를 위해, 이동 이벤트로 "현재 페이지 URL"을 따라간다
  let currentHref = '';
  for (const ev of events) {
    if (ev.type === EventType.Meta) {
      currentHref = ev.data.href;
      continue;
    }
    if (ev.type !== EventType.Custom) continue;
    const { tag, payload } = ev.data;
    if (tag === Tags.nav) {
      currentHref = (payload as NavPayload).url;
    } else if (tag === Tags.error) {
      const p = payload as ErrorPayload;
      if (NOISE.some((r) => r.test(p.message))) continue;
      // 4xx는 정상 흐름(잘못된 비밀번호 등)일 수 있으므로 기준점으로 삼지 않는다
      if (p.kind === 'http' && p.status && p.status < 500) continue;
      out.push({ kind: 'error', ts: ev.timestamp, url: p.page || currentHref || p.url || '', signal: signalFromError(p, ev.timestamp) });
    } else if (tag === Tags.report) {
      const p = payload as ReportPayload;
      out.push({ kind: 'report', ts: ev.timestamp, url: p.url || currentHref, reportText: p.text });
    }
  }
  return out;
}

interface RawAction extends ActionPayload {
  ts: number;
  snapshotHint?: ElementHint;
}

export function buildPlan(events: RREvent[], incident: Incident): ReproPlan {
  const anchorTs = incident.anchorTs;
  const windowStart = anchorTs - WINDOW_MS;
  const mirror = new SnapshotMirror();

  const actions: RawAction[] = [];
  const nativeActions: RawAction[] = [];
  const loads: { ts: number; url: string }[] = [];
  const latencies: Record<string, number> = {};
  let urlBeforeWindow: string | undefined;
  let startState: Record<string, string> | undefined;
  let stateBeforeLastClick: Record<string, string> | undefined;
  let rawEventsInWindow = 0;

  // API 응답 시간: 오류 이후에 도착한 응답(타이밍 버그의 원인)도 포함해야 하므로 기준점 +5초까지 본다
  for (const ev of events) {
    if (ev.timestamp < windowStart - 5000 || ev.timestamp > anchorTs + 5000) continue;
    if (ev.type === EventType.Custom && ev.data.tag === Tags.net) {
      const p = ev.data.payload as NetPayload;
      const key = `${p.method.toUpperCase()} ${normPath(p.url)}`;
      latencies[key] = Math.max(latencies[key] ?? 0, Math.round(p.duration));
    }
  }

  for (const ev of events) {
    if (ev.timestamp > anchorTs) break;
    const inWindow = ev.timestamp >= windowStart;

    if (ev.type === EventType.Custom) {
      const { tag, payload } = ev.data;
      if (!inWindow) {
        if (tag === Tags.nav) urlBeforeWindow = (payload as NavPayload).url;
      }
    } else if (ev.type === EventType.Meta && !inWindow) {
      urlBeforeWindow = ev.data.href;
    }

    if (inWindow) {
      if (!startState) startState = mirror.testIdState();
      rawEventsInWindow++;
      if (ev.type === EventType.Custom && ev.data.tag === Tags.action) {
        const p = ev.data.payload as ActionPayload;
        if (p.kind === 'click') stateBeforeLastClick = mirror.testIdState();
        actions.push({ ...p, ts: ev.timestamp, snapshotHint: mirror.hintFor(p.nodeId) });
      } else if (ev.type === EventType.Meta) {
        loads.push({ ts: ev.timestamp, url: ev.data.href });
      } else if (ev.type === EventType.IncrementalSnapshot) {
        // Recorder 단서가 없는 세션을 위한 대체 경로: rrweb 기본 이벤트만으로 행동 복원
        const d = ev.data;
        if (d.source === IncrementalSource.MouseInteraction && d.type === MouseInteractions.Click) {
          const hint = mirror.hintFor(d.id);
          if (hint) nativeActions.push({ kind: 'click', nodeId: d.id, hint, url: mirror.href, ts: ev.timestamp, snapshotHint: hint });
        } else if (d.source === IncrementalSource.Input) {
          const hint = mirror.hintFor(d.id);
          if (hint) {
            const masked = /^\*+$/.test(d.text ?? '') && hint.type === 'password';
            nativeActions.push({
              kind: 'input',
              nodeId: d.id,
              hint,
              value: masked ? null : d.text,
              mask: masked ? 'secret' : 'none',
              secretKey: masked ? 'password' : undefined,
              url: mirror.href,
              ts: ev.timestamp,
              snapshotHint: hint,
            });
          }
        }
      }
    }
    mirror.apply(ev);
  }
  const endState = mirror.testIdState();

  const source = actions.length ? actions : nativeActions;
  const merged = coalesce(source);

  // 단계 구성
  const steps: Step[] = [];
  let prevTs = windowStart;
  const startUrl = urlBeforeWindow ?? loads[0]?.url;
  if (startUrl) {
    const ts = urlBeforeWindow ? windowStart : loads[0].ts;
    steps.push({ kind: 'goto', path: pathWithQuery(startUrl), ts, delayBefore: 0 });
    prevTs = ts;
  }
  const timeline = [
    ...merged.map((a) => ({ ts: a.ts, a })),
    ...loads.filter((l) => !(urlBeforeWindow === undefined && l === loads[0])).map((l) => ({ ts: l.ts, l })),
  ].sort((x, y) => x.ts - y.ts);

  let lastClickTs = -Infinity;
  for (const item of timeline) {
    if ('l' in item && item.l) {
      // 클릭 직후의 페이지 로드는 클릭이 원인이므로 별도 이동 단계를 만들지 않는다
      if (item.ts - lastClickTs < 1500) continue;
      steps.push({ kind: 'goto', path: pathWithQuery(item.l.url), ts: item.ts, delayBefore: item.ts - prevTs });
      prevTs = item.ts;
      continue;
    }
    const a = (item as { a: RawAction }).a;
    const snapshotLocator = a.snapshotHint ? toLocator(a.snapshotHint) : undefined;
    const locator = fixSpacing(toLocator(a.hint), snapshotLocator);
    const delayBefore = Math.max(0, a.ts - prevTs);
    if (a.kind === 'click') {
      lastClickTs = a.ts;
      steps.push({ kind: 'click', locator, snapshotLocator, ts: a.ts, delayBefore, description: `${locatorLabel(locator)} 클릭` });
    } else {
      const shown = a.mask === 'secret' ? '(비밀값: 테스트 계정 값으로 대체)' : `"${a.value ?? ''}"`;
      steps.push({
        kind: 'fill',
        locator,
        snapshotLocator,
        value: a.value ?? null,
        mask: a.mask ?? 'none',
        secretKey: a.secretKey,
        ts: a.ts,
        delayBefore,
        description: `${locatorLabel(locator)}에 ${shown} 입력${a.mask === 'shape' ? ' (형태 보존 마스킹)' : ''}`,
      });
    }
    prevTs = a.ts;
  }

  // 신고형: 사용자의 마지막 클릭 때문에 바뀐 화면 상태만 "기대 상태"로 사용
  //   (없으면 구간 시작 대비 바뀐 값 → 그래도 없으면 전체)
  let expectedState: Record<string, string> | undefined;
  // 신고형·문의형: 화면 상태로 판정한다
  if (incident.kind !== 'error') {
    const keysAll = Object.keys(endState).filter((k) => !k.startsWith('br-'));
    const diff = (base?: Record<string, string>) =>
      base ? keysAll.filter((k) => k in base && base[k] !== endState[k]) : [];
    let keys = diff(stateBeforeLastClick);
    if (!keys.length) keys = keysAll.filter((k) => (startState ?? {})[k] !== endState[k]);
    if (!keys.length) keys = keysAll;
    expectedState = Object.fromEntries(keys.map((k) => [k, endState[k]]));
  }

  let compared = 0;
  let agreed = 0;
  for (const s of steps) {
    if (s.kind === 'goto' || !s.snapshotLocator) continue;
    compared++;
    if (sameLocator(s.locator, s.snapshotLocator)) agreed++;
  }

  return {
    incidentId: incident.id,
    anchorTs,
    anchorKind: incident.kind,
    windowStart,
    steps,
    signals: incident.signals,
    expectedState,
    latencies,
    stats: { rawEventsInWindow, steps: steps.length, selectorAgreement: { compared, agreed } },
  };
}

/**
 * 예전 Recorder(textContent 기반)는 블록 요소 사이 공백 없이 이름을 기록했다.
 * 공백만 다르고 같은 이름이면, 공백 규칙이 올바른 스냅샷 쪽 이름을 쓴다.
 */
function fixSpacing(rec: LocatorSpec, snap?: LocatorSpec): LocatorSpec {
  if (!snap || rec.strategy !== snap.strategy) return rec;
  const strip = (s: string) => s.replace(/\s+/g, '');
  if (rec.strategy === 'role' && snap.strategy === 'role') {
    if (rec.role === snap.role && rec.name !== snap.name && strip(rec.name) === strip(snap.name)) return snap;
  } else if (rec.strategy === 'text' && snap.strategy === 'text') {
    if (rec.value !== snap.value && strip(rec.value) === strip(snap.value)) return snap;
  }
  return rec;
}

function coalesce(actions: RawAction[]): RawAction[] {
  const out: RawAction[] = [];
  for (const a of actions) {
    const prev = out[out.length - 1];
    if (a.kind === 'input') {
      if (prev && prev.kind === 'input' && prev.nodeId === a.nodeId) {
        out[out.length - 1] = a;
        continue;
      }
      if (prev && prev.kind === 'click' && prev.nodeId === a.nodeId && isTextField(a.hint.tag, a.hint.type)) {
        out[out.length - 1] = a;
        const before = out[out.length - 2];
        if (before && before.kind === 'input' && before.nodeId === a.nodeId) out.splice(out.length - 2, 1);
        continue;
      }
    }
    out.push(a);
  }
  return out;
}
