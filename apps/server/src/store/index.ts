/**
 * 저장소 선택: SUPABASE_URL과 SUPABASE_SERVICE_ROLE_KEY가 있으면 Supabase, 없으면 data/ 폴더.
 * (반드시 env.ts가 먼저 로드된 뒤 import되어야 한다)
 */
import path from 'node:path';
import { createFileStore } from './file.ts';
import { createSupabaseStore } from './supabase.ts';
import type { Store } from './types.ts';

export type { Store } from './types.ts';

export const DATA_DIR = path.resolve(import.meta.dirname, '../../../../data');

/** 서버용 비밀 키: 새 방식(sb_secret_...) 우선, 예전 service_role 키도 허용 */
export function supabaseConfig() {
  const url = process.env.SUPABASE_URL || undefined;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || undefined;
  return { url, key };
}

function pickStore(): Store {
  const { url, key } = supabaseConfig();
  if (url && key) return createSupabaseStore(url, key);
  if (url || key) console.warn('[store] SUPABASE_URL과 SUPABASE_SECRET_KEY 둘 다 있어야 합니다. 파일 저장소를 씁니다.');
  return createFileStore(DATA_DIR);
}

export const store: Store = pickStore();
