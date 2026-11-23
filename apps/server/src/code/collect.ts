/**
 * 관련 코드 수집 (코드 원인 분석의 입력).
 *
 * 코드베이스 전체를 AI에 보내지 않고, 사건의 "증거"에서 출발해 규칙으로 관련 코드만 고른다.
 *   ① JS 오류   스택 트레이스의 앱 코드 프레임 → 소스맵으로 원본 줄 복원 + 함수 이름으로 교차 확인
 *   ② API 실패  오류 난 API 경로 → 서버의 라우트 정의 (demoApi.post('/login', ...))
 *   ③ 화면 값   문제 시점에 틀린 값을 보인 요소의 data-testid → 그 요소를 그리는 컴포넌트
 *   ④ API 호출  문제 직전에 호출한 API → 프론트의 호출 코드 + 서버의 처리 코드
 *   ⑤ 마지막 클릭  문제 직전에 누른 버튼의 글자 → 그 버튼이 있는 컴포넌트
 * 찾은 줄을 감싸는 함수 단위로 잘라 줄 번호와 함께 넘긴다.
 *
 * 데모 한정 사항
 *  - 소스는 같은 컴퓨터의 저장소에서 읽는다. 실서비스라면 배포 버전(커밋)을 기록에 남기고
 *    그 버전의 소스와 빌드 때 올려 둔 소스맵을 써야 한다.
 *  - 데모 코드에는 정답이 주석으로 적혀 있어(// BUG: ...) AI에 보내기 전에 주석을 지운다 (BR_KEEP_COMMENTS=1이면 유지).
 */
import fs from 'node:fs';
import path from 'node:path';
import { SourceMapConsumer } from 'source-map-js';
import { normPath, Tags, type CodeSnippet, type Incident, type NetPayload, type ReproPlan, type RREvent } from '@br/core';

export type { CodeSnippet };

export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** 분석 대상 앱의 소스 위치 (이 폴더 밖은 읽지 않는다) */
const FRONTEND_DIR = 'apps/demo-app/src';
const BACKEND_DIR = 'apps/server/src';
/** 백엔드에서 Bug Replay 자체 코드는 제외 (분석 대상 앱 코드만) */
const BACKEND_EXCLUDE = /(^|\/)(index|ai|env)\.ts$|\/store\/|\/code\//;
const SOURCE_EXT = /\.(tsx?|jsx?)$/;
const MAX_FUNC_LINES = 70;
const CONTEXT_LINES = 12;
const MAX_SNIPPETS = 8;

export interface CodeHit {
  file: string; // 저장소 기준 경로
  line: number; // 1부터
  reason: string;
}


// ---------------------------------------------------------------------------
// 파일 읽기
// ---------------------------------------------------------------------------

function listSources(dir: string): string[] {
  const abs = path.join(REPO_ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (SOURCE_EXT.test(e.name)) out.push(path.relative(REPO_ROOT, p).replace(/\\/g, '/'));
    }
  };
  walk(abs);
  return out;
}

const fileCache = new Map<string, string[]>();
function readLines(rel: string): string[] {
  if (!fileCache.has(rel)) fileCache.set(rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').split(/\r?\n/));
  return fileCache.get(rel)!;
}

function frontendFiles() {
  return listSources(FRONTEND_DIR);
}
function backendFiles() {
  return listSources(BACKEND_DIR).filter((f) => !BACKEND_EXCLUDE.test(f.slice(BACKEND_DIR.length)));
}

/** 파일들에서 정규식에 맞는 줄 */
function grep(files: string[], re: RegExp): { file: string; line: number }[] {
  const hits: { file: string; line: number }[] = [];
  for (const f of files) {
    readLines(f).forEach((l, i) => {
      if (re.test(l)) hits.push({ file: f, line: i + 1 });
    });
  }
  return hits;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------------------
// ① 스택 트레이스 → 원본 줄
// ---------------------------------------------------------------------------

interface Frame {
  fn?: string;
  url: string;
  line: number;
  col: number;
}

function parseStack(stack: string): Frame[] {
  const frames: Frame[] = [];
  for (const l of stack.split('\n')) {
    const m = l.match(/at (?:(?:new )?([\w$.<>]+) )?\(?(https?:\/\/[^)\s]+):(\d+):(\d+)\)?/);
    if (m) frames.push({ fn: m[1]?.split('.').pop(), url: m[2], line: Number(m[3]), col: Number(m[4]) });
  }
  return frames;
}

const smCache = new Map<string, SourceMapConsumer | null>();
/** Vite 개발 서버가 주는 변환된 파일의 인라인 소스맵 */
async function sourceMapFor(url: string): Promise<SourceMapConsumer | null> {
  const key = url.split('?')[0];
  if (smCache.has(key)) return smCache.get(key)!;
  let consumer: SourceMapConsumer | null = null;
  try {
    const res = await fetch(key, { signal: AbortSignal.timeout(3000) });
    const text = await res.text();
    const m = text.match(/\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)/);
    if (m) consumer = new SourceMapConsumer(JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')));
  } catch {
    /* 개발 서버가 꺼져 있으면 함수 이름으로만 찾는다 */
  }
  smCache.set(key, consumer);
  return consumer;
}

/** URL의 /src/App.tsx → 저장소 경로 apps/demo-app/src/App.tsx */
function frameFile(url: string): string | undefined {
  const p = new URL(url).pathname;
  if (!p.startsWith('/src/')) return undefined; // node_modules, 수집 SDK 등은 제외
  const rel = `${FRONTEND_DIR}${p.slice('/src'.length)}`;
  return fs.existsSync(path.join(REPO_ROOT, rel)) ? rel : undefined;
}

async function stackHits(stack: string, label: string): Promise<CodeHit[]> {
  const hits: CodeHit[] = [];
  const frames = parseStack(stack).filter((f) => frameFile(f.url));
  for (const [i, f] of frames.slice(0, 3).entries()) {
    const file = frameFile(f.url)!;
    let mapped: number | undefined;
    const sm = await sourceMapFor(f.url);
    if (sm) {
      const pos = sm.originalPositionFor({ line: f.line, column: f.col });
      if (pos.line) mapped = pos.line;
    }
    // 함수 이름으로 교차 확인 (기록 이후 코드가 바뀌었으면 소스맵 줄이 엇나갈 수 있다)
    const def = f.fn ? grep([file], new RegExp(`(function\\s+${esc(f.fn)}\\b|(const|let)\\s+${esc(f.fn)}\\s*=)`))[0] : undefined;
    const range = def ? enclosingRange(file, def.line) : undefined;
    const inFn = mapped && range && mapped >= range.start && mapped <= range.end;
    const where = `${label} 스택 ${i + 1}번째 프레임${f.fn ? ` (${f.fn})` : ''}`;
    if (mapped && (inFn || !def)) hits.push({ file, line: mapped, reason: `${where}: 소스맵으로 복원한 원본 줄` });
    else if (def) hits.push({ file, line: def.line, reason: `${where}: 함수 이름으로 찾은 위치 (기록 이후 코드가 바뀌어 줄 번호는 다를 수 있음)` });
  }
  return hits;
}

// ---------------------------------------------------------------------------
// ② ④ API 경로 → 서버 라우트 / 프론트 호출 코드
// ---------------------------------------------------------------------------

/** "/api/products/:id" ↔ 라우트 정의 '/products/:id' (마운트 경로 /api 생략 허용) */
function routeHits(method: string, apiPath: string, reason: string): CodeHit[] {
  const out: CodeHit[] = [];
  const re = /\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/;
  for (const f of backendFiles()) {
    readLines(f).forEach((l, i) => {
      const m = l.match(re);
      if (!m || m[1].toUpperCase() !== method) return;
      const route = m[2].replace(/:\w+/g, ':id');
      if (apiPath === route || apiPath.endsWith(route)) out.push({ file: f, line: i + 1, reason });
    });
  }
  return out;
}

/** 프론트에서 그 API를 부르는 줄: '/api/coupon' 또는 `/api/products/${id}` */
function callerHits(apiPath: string, reason: string): CodeHit[] {
  const pattern = apiPath
    .split('/')
    .map((seg) => (seg === ':id' ? '\\$\\{[^}]+\\}' : esc(seg)))
    .join('/');
  return grep(frontendFiles(), new RegExp(`['"\`]${pattern}(['"\`?]|$)`)).map((h) => ({ ...h, reason }));
}

// ---------------------------------------------------------------------------
// 함수 단위로 자르기
// ---------------------------------------------------------------------------

const FN_START =
  /^(\s*)(export\s+(default\s+)?)?((async\s+)?function\s+[\w$]+|(const|let)\s+[\w$]+\s*=\s*(async\s*)?(\([^)]*\)|[\w$]+)\s*=>|[\w$]+\.(get|post|put|patch|delete)\()/;

/** 줄을 감싸는 가장 가까운 함수(또는 라우트 핸들러)의 범위 */
function enclosingRange(file: string, line: number): { start: number; end: number } {
  const lines = readLines(file);
  for (let i = line - 1; i >= 0 && i >= line - 1 - 150; i--) {
    const m = lines[i].match(FN_START);
    if (!m) continue;
    const indent = m[1].length;
    // 같은 들여쓰기의 닫는 줄 찾기
    for (let j = i + 1; j < lines.length && j < i + 400; j++) {
      const t = lines[j];
      if (t.trim() && t.length - t.trimStart().length === indent && /^\s*[})]/.test(t)) {
        if (j + 1 >= line) return { start: i + 1, end: j + 1 };
        break; // 이 함수는 해당 줄 전에 끝남 → 더 바깥 함수를 찾는다
      }
    }
  }
  return { start: Math.max(1, line - CONTEXT_LINES), end: Math.min(lines.length, line + CONTEXT_LINES) };
}

/** 주석 제거 (문자열 안의 // 는 보존, 줄 번호 유지) */
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') {
        out += n ?? '';
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      // JSX 주석 {/* ... */} 이면 바깥 중괄호도 함께 지운다 (일반 객체 {}는 건드리지 않는다)
      const jsxOpen = /\{\s*$/.exec(out);
      i += 2;
      let newlines = '';
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') newlines += '\n';
        i++;
      }
      i += 2;
      const close = /^\s*\}/.exec(src.slice(i));
      if (jsxOpen && close) {
        out = out.slice(0, jsxOpen.index) + jsxOpen[0].slice(1).replace(/[^\n]/g, '');
        i += close[0].length;
      }
      out += newlines;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function buildSnippets(hits: CodeHit[]): CodeSnippet[] {
  const keep = process.env.BR_KEEP_COMMENTS === '1';
  // 파일별 범위를 모아 겹치면 합친다
  const byFile = new Map<string, { start: number; end: number; reasons: string[]; focus: number[] }[]>();
  for (const h of hits) {
    let r = enclosingRange(h.file, h.line);
    if (r.end - r.start + 1 > MAX_FUNC_LINES) {
      // 큰 함수(컴포넌트)는 증거 줄 주변만
      r = { start: Math.max(r.start, h.line - CONTEXT_LINES), end: Math.min(r.end, h.line + CONTEXT_LINES) };
    }
    const list = byFile.get(h.file) ?? [];
    const overlap = list.find((x) => r.start <= x.end + 2 && r.end >= x.start - 2);
    if (overlap) {
      overlap.start = Math.min(overlap.start, r.start);
      overlap.end = Math.max(overlap.end, r.end);
      if (!overlap.reasons.includes(h.reason)) overlap.reasons.push(h.reason);
      if (!overlap.focus.includes(h.line)) overlap.focus.push(h.line);
    } else {
      list.push({ ...r, reasons: [h.reason], focus: [h.line] });
    }
    byFile.set(h.file, list);
  }

  const snippets: CodeSnippet[] = [];
  for (const [file, ranges] of byFile) {
    const src = readLines(file).join('\n');
    const lines = (keep ? src : stripComments(src)).split('\n');
    for (const r of ranges.sort((a, b) => a.start - b.start)) {
      const width = String(r.end).length;
      const code = lines
        .slice(r.start - 1, r.end)
        .map((l, k) => `${String(r.start + k).padStart(width)}| ${l.replace(/\s+$/, '')}`)
        .join('\n');
      snippets.push({ file, startLine: r.start, endLine: r.end, code, reasons: r.reasons, focusLines: r.focus.sort((a, b) => a - b) });
    }
  }
  // 증거가 강한 순서: 오류 스택·오류 신호 > 문제 시점 화면 값 > 직전 API > 마지막 클릭
  const rank = (sn: CodeSnippet) =>
    Math.min(
      ...sn.reasons.map((r) => (r.startsWith('오류 신호') ? 0 : r.startsWith('문제 시점 화면 값') ? 1 : r.startsWith('문제 직전 호출') ? 2 : 3)),
    );
  return snippets.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_SNIPPETS);
}

// ---------------------------------------------------------------------------
// 사건 → 관련 코드
// ---------------------------------------------------------------------------

export async function collectCode(incident: Incident, plan: ReproPlan, events: RREvent[]): Promise<CodeSnippet[]> {
  fileCache.clear(); // 분석할 때마다 최신 코드를 읽는다
  const hits: CodeHit[] = [];

  // ① JS 오류 스택 / ② API 실패
  for (const [i, s] of plan.signals.entries()) {
    if (s.kind === 'js' && s.stack) hits.push(...(await stackHits(s.stack, `오류 신호 ${i + 1}`)));
    if (s.kind === 'http') {
      const label = `오류 신호 ${i + 1}: ${s.method} ${s.path} → ${s.status}`;
      hits.push(...routeHits(s.method, s.path, `${label} 을 처리하는 서버 코드`));
      hits.push(...callerHits(s.path, `${label} 을 호출하는 화면 코드`));
    }
  }

  // ③ 문제 시점의 화면 값
  for (const key of Object.keys(plan.expectedState ?? {})) {
    for (const h of grep(frontendFiles(), new RegExp(`data-testid=["'{]?\\s*["'\`]?${esc(key)}["'\`]`))) {
      hits.push({ ...h, reason: `문제 시점 화면 값 "${key}" = "${plan.expectedState![key]}" 을 그리는 코드` });
    }
  }

  // ④ 문제 직전(구간 안)에 호출한 API
  if (incident.kind !== 'error' || plan.signals.every((s) => s.kind !== 'http')) {
    const seen = new Set<string>();
    for (const ev of events) {
      if (ev.timestamp < plan.windowStart || ev.timestamp > plan.anchorTs) continue;
      if (ev.type !== 5 || ev.data.tag !== Tags.net) continue;
      const p = ev.data.payload as NetPayload;
      const key = `${p.method.toUpperCase()} ${normPath(p.url)}`;
      if (seen.has(key) || /^GET \/api\/products$/.test(key)) continue; // 목록 조회는 대개 무관
      seen.add(key);
      const [method, apiPath] = key.split(' ');
      hits.push(...routeHits(method, apiPath, `문제 직전 호출된 ${key} (${p.status}) 를 처리하는 서버 코드`));
      hits.push(...callerHits(apiPath, `문제 직전 호출된 ${key} 를 부르는 화면 코드`));
    }
  }

  // ⑤ 문제 직전 마지막 클릭 버튼
  const lastClick = [...plan.steps].reverse().find((s) => s.kind === 'click');
  if (lastClick && lastClick.kind === 'click' && lastClick.locator.strategy === 'role' && lastClick.locator.role === 'button') {
    const name = lastClick.locator.name;
    // 같은 글자의 링크(내비게이션)와 구분하려고 <button 이 있는 줄만
    for (const h of grep(frontendFiles(), new RegExp(`<button[^>]*>\\s*${esc(name)}\\s*<`))) {
      hits.push({ ...h, reason: `문제 직전에 누른 버튼 "${name}"` });
    }
  }

  return buildSnippets(hits);
}
