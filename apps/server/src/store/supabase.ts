/**
 * Supabase(Postgres) 저장소. 테이블은 supabase/schema.sql 참고.
 *
 * - 서버 전용: service_role 키를 쓴다. 테이블은 RLS로 잠겨 있어 브라우저(anon 키)에서는 접근할 수 없다.
 * - rrweb 이벤트는 br_events에 한 행씩 저장하고, 읽을 때는 1000행 제한을 넘기 위해 페이지 단위로 가져온다.
 * - 사건·실행 결과·리포트 본문은 앱 타입 그대로 jsonb(data)에 넣는다.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AiReport, Incident, RREvent, RunResult, SessionMeta } from '@br/core';
import { safeId, type Store } from './types.ts';

const PAGE = 1000; // PostgREST 기본 최대 행 수
const INSERT_CHUNK = 500;

function must<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`[supabase] ${what} 실패: ${res.error.message}`);
  return res.data;
}

/** 목록 조회: 오류면 예외, 결과가 없으면 빈 배열 */
function rows<T>(res: { data: T[] | null; error: { message: string } | null }, what: string): T[] {
  return must(res, what) ?? [];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMeta(row: any): SessionMeta {
  const s: SessionMeta = {
    id: row.id,
    source: row.source,
    startedAt: Number(row.started_at),
    lastEventAt: Number(row.last_event_at),
    eventCount: row.event_count,
  };
  if (row.run_id) s.runId = row.run_id;
  if (row.user_agent) s.userAgent = row.user_agent;
  if (row.first_url) s.firstUrl = row.first_url;
  if (row.user_id) s.userId = row.user_id;
  return s;
}

let warnedNoUserId = false;

export function createSupabaseStore(url: string, serviceRoleKey: string): Store {
  const sb: SupabaseClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    kind: 'supabase',

    async appendEvents(meta, events) {
      const id = safeId(meta.id);
      const ts = events.map((e) => e.timestamp);
      const meta4 = events.find((e) => e.type === 4);
      // 세션 행을 먼저 만들어야 이벤트의 외래 키가 맞는다
      const base = {
        p_id: id,
        p_source: meta.source,
        p_run_id: meta.runId ?? null,
        p_user_agent: meta.userAgent ?? null,
        p_first_url: meta4 ? meta4.data.href : null,
        p_min_ts: Math.min(...ts),
        p_max_ts: Math.max(...ts),
        p_count: events.length,
      };
      let touched = await sb.rpc('br_touch_session', { ...base, p_user_id: meta.userId ?? null });
      if (touched.error?.code === 'PGRST202') {
        // 002_user_id.sql을 아직 실행하지 않은 DB: 사용자 ID 없이 저장 (수집은 멈추지 않게)
        if (!warnedNoUserId) console.warn('[supabase] br_touch_session에 p_user_id가 없습니다. supabase/migrations/002_user_id.sql을 실행하세요.');
        warnedNoUserId = true;
        touched = await sb.rpc('br_touch_session', base);
      }
      must(touched, '세션 갱신');
      const rows = events.map((e) => ({ session_id: id, ts: e.timestamp, event: e }));
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
        must(await sb.from('br_events').insert(rows.slice(i, i + INSERT_CHUNK)), '이벤트 저장');
      }
    },

    async events(sessionId) {
      const out: RREvent[] = [];
      for (let from = 0; ; from += PAGE) {
        const data = rows(
          await sb
            .from('br_events')
            .select('event')
            .eq('session_id', safeId(sessionId))
            .order('ts', { ascending: true })
            .order('id', { ascending: true })
            .range(from, from + PAGE - 1),
          '이벤트 조회',
        );
        out.push(...data.map((r) => r.event as RREvent));
        if (data.length < PAGE) break;
      }
      return out;
    },

    async session(id) {
      const row = must(await sb.from('br_sessions').select('*').eq('id', safeId(id)).maybeSingle(), '세션 조회');
      return row ? toMeta(row) : undefined;
    },

    async sessionsByUser(query, limit = 100) {
      const q = query.trim();
      if (!q) return [];
      // ilike 패턴 문자(% _ \)는 글자 그대로 찾도록 이스케이프
      const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const data = rows(
        await sb
          .from('br_sessions')
          .select('*')
          .ilike('user_id', pattern)
          .neq('source', 'replay')
          .order('started_at', { ascending: false })
          .limit(limit),
        '사용자 세션 검색',
      );
      return data.map(toMeta);
    },

    async incidentsBySessions(sessionIds) {
      if (!sessionIds.length) return [];
      const data = rows(
        await sb.from('br_incidents').select('data').in('session_id', sessionIds).order('anchor_ts', { ascending: true }),
        '세션별 사건 조회',
      );
      return data.map((r) => r.data as Incident);
    },

    async incidents() {
      const data = rows(await sb.from('br_incidents').select('data').order('created_at', { ascending: true }), '사건 목록 조회');
      return data.map((r) => r.data as Incident);
    },
    async incident(id) {
      const row = must(await sb.from('br_incidents').select('data').eq('id', id).maybeSingle(), '사건 조회');
      return (row?.data as Incident | undefined) ?? undefined;
    },
    async addIncident(i) {
      must(
        await sb.from('br_incidents').insert({ id: i.id, session_id: i.sessionId, anchor_ts: i.anchorTs, created_at: i.createdAt, data: i }),
        '사건 저장',
      );
    },
    async updateIncident(i) {
      // 기준 시각이 AI 분석으로 바뀔 수 있으므로 열 값도 함께 갱신
      must(await sb.from('br_incidents').update({ data: i, anchor_ts: i.anchorTs }).eq('id', i.id), '사건 수정');
    },

    async runs(incidentId) {
      const data = rows(
        await sb.from('br_runs').select('data').eq('incident_id', incidentId).order('started_at', { ascending: true }),
        '실행 결과 조회',
      );
      return data.map((r) => r.data as RunResult);
    },
    async addRun(r) {
      must(await sb.from('br_runs').insert({ id: r.id, incident_id: r.incidentId, started_at: r.startedAt, data: r }), '실행 결과 저장');
    },

    async report(incidentId) {
      const row = must(await sb.from('br_reports').select('data').eq('incident_id', incidentId).maybeSingle(), '리포트 조회');
      return (row?.data as AiReport | undefined) ?? undefined;
    },
    async setReport(incidentId, r) {
      must(await sb.from('br_reports').upsert({ incident_id: incidentId, data: r }), '리포트 저장');
    },

    async clearAll() {
      // 사건을 지우면 실행 결과·리포트가, 세션을 지우면 이벤트가 cascade로 함께 지워진다
      must(await sb.from('br_incidents').delete().neq('id', ''), '사건 삭제');
      must(await sb.from('br_sessions').delete().neq('id', ''), '세션 삭제');
    },
  };
}
