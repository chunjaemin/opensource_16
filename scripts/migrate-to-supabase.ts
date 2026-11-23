/**
 * data/ 폴더(파일 저장소)의 세션·사건·실행 결과·AI 리포트를 Supabase로 복사한다.
 *
 * 사용법: pnpm migrate:supabase
 * 사전 조건: supabase/schema.sql 실행, .env에 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 설정
 * 안전장치: Supabase에 사건이 이미 있으면 중단한다 (중복 방지). 원본 data/ 폴더는 건드리지 않는다.
 */
import '../apps/server/src/env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, supabaseConfig } from '../apps/server/src/store/index.ts';
import { createFileStore } from '../apps/server/src/store/file.ts';
import { createSupabaseStore } from '../apps/server/src/store/supabase.ts';

const { url, key } = supabaseConfig();
if (!url || !key) {
  console.error('.env에 SUPABASE_URL과 SUPABASE_SECRET_KEY를 설정하세요.');
  process.exit(1);
}

const src = createFileStore(DATA_DIR);
const dst = createSupabaseStore(url, key);

const existing = await dst.incidents();
if (existing.length) {
  console.error(`Supabase에 이미 사건 ${existing.length}건이 있어 중단합니다. (중복 방지)`);
  process.exit(1);
}

// 1) 세션 + 이벤트
const sessDir = path.join(DATA_DIR, 'sessions');
const ids = fs.existsSync(sessDir) ? fs.readdirSync(sessDir).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6)) : [];
let eventTotal = 0;
for (const id of ids) {
  const meta = await src.session(id);
  const events = await src.events(id);
  if (!events.length) continue;
  await dst.appendEvents(
    { id, source: meta?.source ?? 'user', runId: meta?.runId, userAgent: meta?.userAgent },
    events,
  );
  eventTotal += events.length;
  process.stdout.write('.');
}
console.log(`\n세션 ${ids.length}개, 이벤트 ${eventTotal}개`);

// 2) 사건 → 실행 결과 → 리포트 (외래 키 순서)
const incidents = await src.incidents();
let runTotal = 0;
let reportTotal = 0;
for (const inc of incidents) {
  await dst.addIncident(inc);
  for (const r of await src.runs(inc.id)) {
    await dst.addRun(r);
    runTotal++;
  }
  const rep = await src.report(inc.id);
  if (rep) {
    await dst.setReport(inc.id, rep);
    reportTotal++;
  }
}
console.log(`사건 ${incidents.length}건, 실행 결과 ${runTotal}건, AI 리포트 ${reportTotal}건`);
console.log('완료. 원본 data/ 폴더는 그대로 남아 있습니다.');
