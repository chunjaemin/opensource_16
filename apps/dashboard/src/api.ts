import type { AiReport, Incident, ReproPlan, RREvent, RunMode, RunResult, SessionMeta } from '@br/core';

export type IncidentRow = Incident & { scenario: string; lastRun: RunResult | null; runCount: number };

export interface IncidentDetailData {
  incident: Incident & { scenario: string };
  session?: SessionMeta;
  plan: ReproPlan;
  code: Record<RunMode, string>;
  runs: RunResult[];
  report: AiReport | null;
  /** 서버가 AI 리포트를 만들고 있는 중 */
  reportPending?: boolean;
}

export type SessionIncident = Pick<Incident, 'id' | 'kind' | 'title' | 'anchorTs'>;
export type UserSessionRow = SessionMeta & { incidents: SessionIncident[] };
export interface SessionDetailData {
  session: SessionMeta;
  incidents: Incident[];
}

export interface InquiryCandidate {
  sessionId: string;
  entryId: string;
  reason: string;
  confidence: 'low' | 'medium' | 'high';
  ts: number;
  entryText: string;
  url: string;
  linkedIncidentId: string | null;
}

export interface InquiryLocateData {
  classification: 'bug' | 'usage' | 'no_record';
  summary: string;
  candidates: InquiryCandidate[];
  model: string;
  fallback: boolean;
  fallbackReason?: string;
  sessions: (SessionMeta & { timelineLength: number })[];
  existing: (SessionIncident & { sessionId: string })[];
}

export const CLASSIFICATION_LABEL: Record<InquiryLocateData['classification'], string> = {
  bug: '버그 의심',
  usage: '사용법 혼란 가능',
  no_record: '맞는 기록 없음',
};

/** 사건 종류 표시 (목록·상세 공통) */
export const KIND_LABEL: Record<Incident['kind'], string> = {
  error: '자동 감지',
  report: '사용자 신고',
  inquiry: '고객 문의',
};
export const KIND_SHORT: Record<Incident['kind'], string> = { error: '오류', report: '신고', inquiry: '문의' };

export interface StatRow {
  scenario: string;
  incidents: number;
  generated: number;
  avgRawEvents: number;
  avgSteps: number;
  selectorAgreement: number | null;
  byMode: Record<RunMode, { runs: number; reproduced: number; avgSec: number | null }>;
  manualAvgSec: number | null;
}

async function j<T>(res: Promise<Response>): Promise<T> {
  const r = await res;
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

const post = (url: string, body?: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });

export const api = {
  incidents: () => j<IncidentRow[]>(fetch('/br/incidents')),
  incident: (id: string) => j<IncidentDetailData>(fetch(`/br/incidents/${id}`)),
  events: (sessionId: string) => j<RREvent[]>(fetch(`/br/sessions/${sessionId}/events`)),
  run: (id: string, mode: RunMode, headed: boolean) => j<RunResult>(post(`/br/incidents/${id}/run`, { mode, headed })),
  report: (id: string) => j<AiReport>(post(`/br/incidents/${id}/report`)),
  exportSpec: (id: string, mode: RunMode) => j<{ file: string }>(post(`/br/incidents/${id}/export`, { mode })),
  setManual: (id: string, manualReproSec: number) =>
    j<Incident>(fetch(`/br/incidents/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ manualReproSec }) })),
  stats: () => j<StatRow[]>(fetch('/br/stats')),
  sessionsByUser: (userId: string) => j<UserSessionRow[]>(fetch(`/br/sessions?userId=${encodeURIComponent(userId)}`)),
  session: (id: string) => j<SessionDetailData>(fetch(`/br/sessions/${encodeURIComponent(id)}`)),
  analyzeCode: (id: string) => j<Incident>(post(`/br/incidents/${id}/code-analysis`)),
  relocate: (id: string) => j<Incident>(post(`/br/incidents/${id}/locate`)),
  setAnchor: (id: string, body: { ts: number } | { use: 'report' }) => j<Incident>(post(`/br/incidents/${id}/anchor`, body)),
  locateInquiry: (body: { userId?: string; sessionId?: string; text: string; sinceHours: number }) =>
    j<InquiryLocateData>(post('/br/inquiries/locate', body)),
  confirmInquiry: (body: { sessionId: string; ts: number; text: string }) =>
    j<{ incident: Incident; created: boolean }>(post('/br/inquiries/confirm', body)),
};

/** 세션 길이: "3분 12초" */
export const fmtDuration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`;
};

export const VERDICT_LABEL: Record<string, string> = {
  reproduced: '재현됨',
  not_reproduced: '미재현',
  env_insufficient: '환경 부족',
};

export const MODE_LABEL: Record<RunMode, string> = {
  fast: '빠른 실행',
  timed: '원래 타이밍',
  latency: '타이밍 + API 지연 재현',
};

export const fmtTime = (ts: number, compact = false) => new Date(ts).toLocaleString('ko-KR', compact
  ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
  : { hour12: false });

export function casePath(value: string) {
  if (!value) return '—';
  try {
    const url = new URL(value, 'http://localhost');
    return url.pathname + url.search;
  } catch {
    return value;
  }
}
