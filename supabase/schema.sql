-- Bug Replay 저장소 스키마 (Supabase / Postgres)
-- Supabase 대시보드 → SQL Editor에 붙여 넣고 한 번 실행하세요. 여러 번 실행해도 안전합니다.
--
-- 접근 정책: 모든 테이블에 RLS를 켜고 정책을 만들지 않는다.
--   → 브라우저용 anon 키로는 아무것도 읽거나 쓸 수 없고,
--     서버(secret 키 또는 service_role 키)만 접근한다. 세션 기록에는 사용자 행동이 담기므로 공개하면 안 된다.

-- 세션: 한 브라우저 탭의 기록 단위
create table if not exists br_sessions (
  id            text primary key,
  source        text not null check (source in ('user', 'simulated', 'replay')),
  run_id        text,
  user_agent    text,
  first_url     text,
  started_at    bigint not null,
  last_event_at bigint not null,
  event_count   integer not null default 0,
  user_id       text  -- 로그인 사용자 ID (문의 시 검색용)
);
create index if not exists br_sessions_user on br_sessions (lower(user_id), started_at desc) where user_id is not null;

-- rrweb 이벤트 원본 (세션당 수백~수천 행)
create table if not exists br_events (
  id         bigserial primary key,
  session_id text   not null references br_sessions (id) on delete cascade,
  ts         bigint not null,
  event      jsonb  not null
);
create index if not exists br_events_session_ts on br_events (session_id, ts, id);

-- 사건(오류/신고). 본문은 앱 타입(Incident)을 그대로 jsonb로 보관하고, 조회에 쓰는 값만 열로 뺀다.
create table if not exists br_incidents (
  id         text primary key,
  session_id text   not null,
  anchor_ts  bigint not null,
  created_at bigint not null,
  data       jsonb  not null
);
create index if not exists br_incidents_anchor on br_incidents (anchor_ts desc);

-- 재현 실행 결과
create table if not exists br_runs (
  id          text primary key,
  incident_id text   not null references br_incidents (id) on delete cascade,
  started_at  bigint not null,
  data        jsonb  not null
);
create index if not exists br_runs_incident on br_runs (incident_id, started_at);

-- AI 리포트 (사건당 최신 1개)
create table if not exists br_reports (
  incident_id text primary key references br_incidents (id) on delete cascade,
  data        jsonb not null
);

alter table br_sessions  enable row level security;
alter table br_events    enable row level security;
alter table br_incidents enable row level security;
alter table br_runs      enable row level security;
alter table br_reports   enable row level security;

-- 테이블 권한: 서버 역할(service_role)에만 준다. anon/authenticated(브라우저)에는 주지 않는다.
-- (최근 Supabase 프로젝트는 새 테이블에 API 역할 권한을 자동으로 주지 않아 이 줄이 없으면 permission denied)
grant select, insert, update, delete on br_sessions, br_events, br_incidents, br_runs, br_reports to service_role;
grant usage, select on sequence br_events_id_seq to service_role;
revoke all on br_sessions, br_events, br_incidents, br_runs, br_reports from anon, authenticated;
revoke all on sequence br_events_id_seq from anon, authenticated;

-- 이벤트를 받을 때마다 세션 메타를 원자적으로 갱신 (동시 전송에도 개수가 어긋나지 않게)
create or replace function br_touch_session(
  p_id text, p_source text, p_run_id text, p_user_agent text, p_first_url text,
  p_min_ts bigint, p_max_ts bigint, p_count integer, p_user_id text
) returns void
language sql
security invoker
set search_path = public
as $$
  insert into br_sessions (id, source, run_id, user_agent, first_url, started_at, last_event_at, event_count, user_id)
  values (p_id, p_source, p_run_id, p_user_agent, p_first_url, p_min_ts, p_max_ts, p_count, p_user_id)
  on conflict (id) do update set
    started_at    = least(br_sessions.started_at, excluded.started_at),
    last_event_at = greatest(br_sessions.last_event_at, excluded.last_event_at),
    event_count   = br_sessions.event_count + excluded.event_count,
    first_url     = coalesce(br_sessions.first_url, excluded.first_url),
    user_id       = coalesce(excluded.user_id, br_sessions.user_id);
$$;

revoke execute on function br_touch_session(text, text, text, text, text, bigint, bigint, integer, text) from public, anon, authenticated;
grant  execute on function br_touch_session(text, text, text, text, text, bigint, bigint, integer, text) to service_role;
