-- 002: 세션에 로그인 사용자 ID 저장 (고객 문의 시 사용자 ID로 세션 검색)
-- 이미 schema.sql(최신)로 만든 DB라면 실행하지 않아도 됩니다. 여러 번 실행해도 안전합니다.

alter table br_sessions add column if not exists user_id text;
create index if not exists br_sessions_user on br_sessions (lower(user_id), started_at desc) where user_id is not null;

-- 세션 갱신 함수에 p_user_id 추가 (예전 8개 인자 버전은 지운다)
drop function if exists br_touch_session(text, text, text, text, text, bigint, bigint, integer);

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
    -- 가장 최근에 로그인한 사용자 (로그아웃해도 세션의 사용자 기록은 남긴다)
    user_id       = coalesce(excluded.user_id, br_sessions.user_id);
$$;

revoke execute on function br_touch_session(text, text, text, text, text, bigint, bigint, integer, text) from public, anon, authenticated;
grant  execute on function br_touch_session(text, text, text, text, text, bigint, bigint, integer, text) to service_role;

-- PostgREST가 바뀐 함수 시그니처를 바로 인식하도록
notify pgrst, 'reload schema';
