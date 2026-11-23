import type { AiReport, Incident, RREvent, RunResult, SessionMeta } from '@br/core';

export type NewSessionMeta = Omit<SessionMeta, 'startedAt' | 'lastEventAt' | 'eventCount'>;

/**
 * 저장소 인터페이스. 구현체: file(data/ 폴더), supabase(Postgres).
 * 서버 코드는 이 인터페이스에만 의존한다.
 */
export interface Store {
  readonly kind: 'file' | 'supabase';

  appendEvents(meta: NewSessionMeta, events: RREvent[]): Promise<void>;
  /** 세션의 rrweb 이벤트 전체 (시간순) */
  events(sessionId: string): Promise<RREvent[]>;
  session(id: string): Promise<SessionMeta | undefined>;
  /** 사용자 ID(부분 일치, 대소문자 무시)로 세션 검색. 재현 실행 세션은 제외, 최근 순 */
  sessionsByUser(query: string, limit?: number): Promise<SessionMeta[]>;
  /** 여러 세션에 속한 사건 */
  incidentsBySessions(sessionIds: string[]): Promise<Incident[]>;

  incidents(): Promise<Incident[]>;
  incident(id: string): Promise<Incident | undefined>;
  addIncident(i: Incident): Promise<void>;
  updateIncident(i: Incident): Promise<void>;

  /** 사건의 재현 실행 결과 (오래된 순) */
  runs(incidentId: string): Promise<RunResult[]>;
  addRun(r: RunResult): Promise<void>;

  report(incidentId: string): Promise<AiReport | undefined>;
  setReport(incidentId: string, r: AiReport): Promise<void>;

  clearAll(): Promise<void>;
}

export const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '');
