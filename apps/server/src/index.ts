/**
 * Bug Replay 서버 (포트 4000)
 *   /api/*  데모 쇼핑몰 API (버그 포함)
 *   /br/*   수집·분석·재현 API (대시보드가 사용)
 */
import './env.ts'; // 반드시 첫 import: .env를 다른 모듈보다 먼저 읽는다
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPlan,
  buildTimeline,
  extractAnchors,
  generateSpec,
  settleAnchor,
  signalLabel,
  urlAt,
  type Incident,
  type RREvent,
  type RunMode,
  type RunResult,
  type SessionSource,
} from '@br/core';
import { runPlan } from '@br/core/runner';
import { analyzeCode, generateReport, locateInquiry, maskInquiryText } from './ai.ts';
import { collectCode } from './code/collect.ts';
import { demoApi } from './demoApi.ts';
import { store } from './store/index.ts';

const PORT = Number(process.env.PORT || 4000);
const DEMO_URL = process.env.BR_DEMO_URL || 'http://localhost:5180';
const API_BASE = `http://localhost:${PORT}`;
const GENERATED_DIR = path.resolve(import.meta.dirname, '../../../generated-tests');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

app.use('/api', demoApi);

/** async 핸들러의 예외를 500 응답으로 바꾼다 (Express 4는 Promise 거부를 잡지 않아 요청이 멈춘다) */
function ah(fn: (req: express.Request, res: express.Response) => Promise<void>): express.RequestHandler {
  return (req, res) => {
    fn(req, res).catch((e: Error) => {
      console.error(`[error] ${req.method} ${req.path}:`, e.message);
      if (!res.headersSent) res.status(e.message === 'not found' ? 404 : 500).json({ error: e.message });
    });
  };
}

// ---------------- 수집 ----------------
const MERGE_WINDOW_MS = 2000;

/** 지금까지의 가장 큰 번호 + 1 (사건을 지워도 번호가 겹치지 않게) */
function nextIncidentId(all: Incident[]) {
  const max = all.reduce((m, i) => Math.max(m, Number(i.id.replace(/^INC-/, '')) || 0), 0);
  return `INC-${String(max + 1).padStart(3, '0')}`;
}

/** 수집 요청은 한 번에 하나씩 처리한다 (동시 요청이 같은 사건 번호를 받거나 사건이 중복 생성되지 않게) */
let collectQueue: Promise<unknown> = Promise.resolve();
function serialCollect<T>(job: () => Promise<T>): Promise<T> {
  const p = collectQueue.then(job, job);
  collectQueue = p.catch(() => undefined);
  return p;
}

app.post('/br/collect', ah(async (req, res) => {
  const { sessionId, source = 'user', runId, events = [], userAgent } = req.body ?? {};
  const userId = typeof req.body?.userId === 'string' && req.body.userId.trim() ? req.body.userId.trim().slice(0, 200) : undefined;
  if (!sessionId || !Array.isArray(events) || !events.length) {
    res.status(400).json({ error: 'sessionId, events 필요' });
    return;
  }
  await serialCollect(() => collect(sessionId, source as SessionSource, runId, userAgent, userId, events as RREvent[]));
  res.json({ ok: true });
}));

async function collect(
  sessionId: string,
  source: SessionSource,
  runId: string | undefined,
  userAgent: string | undefined,
  userId: string | undefined,
  events: RREvent[],
) {
  await store.appendEvents({ id: sessionId, source, runId, userAgent, userId }, events);

  if (source !== 'replay') {
    const anchors = extractAnchors(events);
    if (!anchors.length) return;
    const all = await store.incidents();
    for (const a of anchors) {
      const existing = all.find(
        (i) => i.sessionId === sessionId && i.kind === a.kind && a.kind === 'error' && Math.abs(i.anchorTs - a.ts) <= MERGE_WINDOW_MS,
      );
      if (existing && a.signal) {
        if (!existing.signals.some((s) => signalLabel(s) === signalLabel(a.signal!))) existing.signals.push(a.signal);
        await store.updateIncident(existing);
        continue;
      }
      const inc: Incident = {
        id: nextIncidentId(all),
        sessionId,
        kind: a.kind,
        title: a.kind === 'report' ? `사용자 신고: ${a.reportText}` : signalLabel(a.signal!),
        anchorTs: a.ts,
        url: a.url || '',
        signals: a.signal ? [a.signal] : [],
        reportText: a.reportText,
        createdAt: Date.now(),
        source,
        ...(userId ? { userId } : {}),
        ...(a.kind === 'report' ? { reportedAt: a.ts, locate: { status: 'pending' as const, at: Date.now() } } : {}),
      };
      await store.addIncident(inc);
      all.push(inc);
      console.log(`[collect] 새 사건 ${inc.id}: ${inc.title}`);
      // 응답을 기다리게 하지 않고 뒤에서 AI 분석을 시작한다
      // 신고: 문제 시점 찾기 → (끝나면) 코드 원인 분석·리포트 / 그 외: 바로 코드 원인 분석·리포트
      if (inc.kind === 'report') void analyzeReport(inc.id);
      else void runFollowUps(inc.id);
    }
  }
}

// ---------------- 신고 → AI가 문제 시점 찾기 ----------------
/**
 * 신고형 사건: 신고 버튼을 누른 순간이 아니라 "문제가 화면에 드러난 순간"을 기준점으로 삼는다.
 *  1) 신고 직전까지의 기록을 요약 타임라인으로 만들고 (규칙이 의심 지점 표시)
 *  2) AI가 신고 문장과 맞는 순간(후보)을 고른다 — AI를 못 쓰면 규칙 기반
 *  3) 1순위 후보로 기준점을 옮긴다. 후보가 없으면 신고 시각을 그대로 쓴다.
 * 사람은 사건 화면에서 다른 후보로 바꾸거나 신고 시각으로 되돌릴 수 있다.
 */
const analyzing = new Set<string>();

async function analyzeReport(id: string) {
  if (analyzing.has(id)) return;
  analyzing.add(id);
  try {
    const inc = await store.incident(id);
    if (!inc || inc.kind !== 'report') return;
    const reportTs = inc.reportedAt ?? inc.anchorTs;
    const events = (await store.events(inc.sessionId)).filter((e) => e.timestamp <= reportTs);
    // 신고 자체는 후보에서 뺀다 (문제가 일어난 순간을 찾는 것이 목적)
    const entries = buildTimeline(events).filter((e) => e.kind !== 'report');
    const session = await store.session(inc.sessionId);

    let locate: NonNullable<Incident['locate']>;
    let anchorTs = reportTs;
    try {
      const r = await locateInquiry(inc.reportText || inc.title, [
        { sessionId: inc.sessionId, startedAt: session?.startedAt ?? events[0]?.timestamp ?? reportTs, entries },
      ]);
      const candidates = r.candidates.map((c) => {
        const e = entries.find((x) => x.id === c.entryId)!;
        return { ts: e.ts, entryText: e.text, reason: c.reason, confidence: c.confidence };
      });
      if (candidates[0]) anchorTs = Math.min(settleAnchor(events, candidates[0].ts), reportTs);
      locate = {
        status: 'done',
        classification: r.classification,
        summary: r.summary,
        candidates,
        ...(candidates[0] ? { chosenTs: candidates[0].ts } : {}),
        model: r.model,
        fallback: r.fallback,
        ...(r.fallbackReason ? { fallbackReason: r.fallbackReason } : {}),
        at: Date.now(),
      };
    } catch (e) {
      locate = { status: 'failed', error: (e as Error).message, at: Date.now() };
    }

    // 분석하는 동안 바뀌었을 수 있으니 최신 사건에 반영한다
    const fresh = await store.incident(id);
    if (!fresh) return;
    fresh.reportedAt = reportTs;
    fresh.anchorTs = anchorTs;
    fresh.url = urlAt(events, anchorTs) || fresh.url;
    fresh.locate = locate;
    await store.updateIncident(fresh);
    console.log(
      `[locate] ${id}: ${locate.status}${locate.chosenTs ? ` → 신고 ${Math.round((reportTs - anchorTs) / 1000)}초 전 "${locate.candidates?.[0]?.entryText}"` : ' (신고 시각 유지)'}`,
    );
    // 기준점이 정해졌으니 그 시점 기준으로 코드 원인 분석·리포트를 만든다
    void runFollowUps(id);
  } catch (e) {
    console.error(`[locate] ${id} 실패:`, (e as Error).message);
  } finally {
    analyzing.delete(id);
  }
}

// ---------------- 조회 ----------------
async function planFor(inc: Incident) {
  return buildPlan(await store.events(inc.sessionId), inc);
}

/** 평가용 시나리오 분류 */
export function scenarioOf(inc: Incident): string {
  const p = (() => {
    try {
      return new URL(inc.url, 'http://x').pathname;
    } catch {
      return inc.url;
    }
  })();
  if (inc.kind === 'inquiry') return '고객 문의';
  if (inc.kind === 'report') {
    if (p === '/orders' || p === '/orders/' || p === '/checkout' || p === '/checkout/') return '중복 주문 (UI·신고)';
    if (p === '/cart' || p === '/cart/') return '장바구니 수량 (UI·신고)';
    if (p === '/search' || p === '/search/') return '검색 응답 순서 (UI·신고)';
    if (p.startsWith('/products/') && /배송 안내|오버레이|모달/i.test(inc.reportText ?? '')) return '모달 클릭 차단 (UI·신고)';
    return '쿠폰 가격 (UI·신고)';
  }
  if (p.startsWith('/login') || inc.signals.some((s) => s.kind === 'http' && s.path.includes('login'))) return '로그인 (API 500)';
  if (p.startsWith('/search') || inc.signals.some((s) => s.kind === 'js' && /regular expression/i.test(s.message))) return '검색 (JS 예외)';
  if (p.startsWith('/products')) return '장바구니 (타이밍)';
  return '기타';
}

app.get('/br/incidents', ah(async (_req, res) => {
  const incidents = (await store.incidents()).slice().sort((a, b) => b.anchorTs - a.anchorTs);
  const list = await Promise.all(
    incidents.map(async (i) => {
      const runs = await store.runs(i.id);
      return { ...i, scenario: scenarioOf(i), lastRun: runs[runs.length - 1] ?? null, runCount: runs.length };
    }),
  );
  res.json(list);
}));

app.get('/br/incidents/:id', ah(async (req, res) => {
  const inc = await store.incident(req.params.id);
  if (!inc) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const [plan, session, runs, report] = await Promise.all([
    planFor(inc),
    store.session(inc.sessionId),
    store.runs(inc.id),
    store.report(inc.id),
  ]);
  // 분석 결과가 없는 예전 사건: 처음 열 때 한 번 자동 실행 (신고형은 문제 시점 찾기가 끝난 뒤)
  const locating = inc.locate?.status === 'pending' || analyzing.has(inc.id);
  if (!locating && !codeAnalyzing.has(inc.id) && !reportGenerating.has(inc.id)) {
    if (!inc.codeAnalysis) {
      inc.codeAnalysis = { status: 'pending', at: Date.now() };
      void runFollowUps(inc.id);
    } else if (!report) void runReport(inc.id);
  }
  res.json({
    reportPending: reportGenerating.has(inc.id) || (locating && !report),
    incident: { ...inc, scenario: scenarioOf(inc) },
    session,
    plan,
    code: {
      fast: generateSpec(plan, inc, 'fast'),
      timed: generateSpec(plan, inc, 'timed'),
      latency: generateSpec(plan, inc, 'latency'),
    },
    runs,
    report: report ?? null,
  });
}));

/** POST /br/incidents/:id/locate → 신고 AI 분석 (다시) 실행. 결과는 사건의 locate에 저장된다 */
app.post('/br/incidents/:id/locate', ah(async (req, res) => {
  const inc = await store.incident(req.params.id);
  if (!inc) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  if (inc.kind !== 'report') {
    res.status(400).json({ error: '신고형 사건만 분석할 수 있습니다.' });
    return;
  }
  inc.reportedAt ??= inc.anchorTs;
  inc.locate = { ...(inc.locate ?? {}), status: 'pending', at: Date.now() };
  await store.updateIncident(inc);
  void analyzeReport(inc.id);
  res.json(inc);
}));

// ---------------- 코드 원인 분석 ----------------
const codeAnalyzing = new Set<string>();

/** 증거 → 관련 코드 수집(규칙) → AI가 원인 위치·수정 제안. 결과는 사건의 codeAnalysis에 저장 */
async function runCodeAnalysis(id: string) {
  if (codeAnalyzing.has(id)) return;
  codeAnalyzing.add(id);
  try {
    const inc = await store.incident(id);
    if (!inc) return;
    const events = await store.events(inc.sessionId);
    const plan = buildPlan(events, inc);
    let result: NonNullable<Incident['codeAnalysis']>;
    try {
      const snippets = await collectCode(inc, plan, events);
      const ai = await analyzeCode(inc, plan, await store.runs(id), snippets);
      result = { ...ai, snippets, at: Date.now() };
    } catch (e) {
      result = { status: 'failed', error: (e as Error).message, at: Date.now() };
    }
    const fresh = await store.incident(id);
    if (!fresh) return;
    fresh.codeAnalysis = result;
    await store.updateIncident(fresh);
    console.log(
      `[code] ${id}: ${result.status}${result.rootCause ? ` → ${result.rootCause.file}:${result.rootCause.line} (${result.rootCause.confidence})` : ''}`,
    );
  } finally {
    codeAnalyzing.delete(id);
  }
}

// ---------------- AI 리포트 ----------------
const reportGenerating = new Set<string>();

async function runReport(id: string) {
  if (reportGenerating.has(id)) return;
  reportGenerating.add(id);
  try {
    const inc = await store.incident(id);
    if (!inc) return;
    await store.setReport(id, await generateReport(inc, await planFor(inc), await store.runs(id)));
    console.log(`[report] ${id}: 생성됨`);
  } catch (e) {
    console.error(`[report] ${id} 실패:`, (e as Error).message);
  } finally {
    reportGenerating.delete(id);
  }
}

/** 기준점이 정해진 뒤 이어서 할 분석: 코드 원인 분석 → (그 결과를 반영해) AI 리포트 */
async function runFollowUps(id: string) {
  const inc = await store.incident(id);
  if (!inc) return;
  if (!codeAnalyzing.has(id)) {
    inc.codeAnalysis = { status: 'pending', at: Date.now() };
    await store.updateIncident(inc);
  }
  reportGenerating.add(id); // 코드 분석 동안에도 화면에 '리포트 생성 중'으로 보이게
  try {
    await runCodeAnalysis(id);
  } finally {
    reportGenerating.delete(id);
  }
  await runReport(id);
}

/** POST /br/incidents/:id/code-analysis → 코드 원인 분석 (다시) 실행 */
app.post('/br/incidents/:id/code-analysis', ah(async (req, res) => {
  const inc = await store.incident(req.params.id);
  if (!inc) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  if (codeAnalyzing.has(inc.id)) {
    res.json(inc);
    return;
  }
  inc.codeAnalysis = { status: 'pending', at: Date.now() };
  await store.updateIncident(inc);
  void runFollowUps(inc.id); // 코드 분석 후 리포트도 새로 만든다
  res.json(inc);
}));

/**
 * POST /br/incidents/:id/anchor { ts } 또는 { use: 'report' }
 * 사람이 기준점을 다른 후보로 바꾸거나 신고 시각으로 되돌린다.
 */
app.post('/br/incidents/:id/anchor', ah(async (req, res) => {
  const inc = await store.incident(req.params.id);
  if (!inc) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  if (inc.kind !== 'report') {
    res.status(400).json({ error: '신고형 사건만 기준점을 바꿀 수 있습니다.' });
    return;
  }
  const reportTs = inc.reportedAt ?? inc.anchorTs;
  const events = (await store.events(inc.sessionId)).filter((e) => e.timestamp <= reportTs);
  if (req.body?.use === 'report') {
    inc.anchorTs = reportTs;
    if (inc.locate) {
      delete inc.locate.chosenTs;
      inc.locate.manual = true;
    }
  } else {
    const ts = Number(req.body?.ts);
    if (!Number.isFinite(ts) || ts > reportTs || !inc.locate?.candidates?.some((c) => c.ts === ts)) {
      res.status(400).json({ error: 'ts는 AI 후보 중 하나여야 합니다.' });
      return;
    }
    inc.anchorTs = Math.min(settleAnchor(events, ts), reportTs);
    inc.locate = { ...inc.locate, chosenTs: ts, manual: true };
  }
  inc.reportedAt = reportTs;
  inc.url = urlAt(events, inc.anchorTs) || inc.url;
  await store.updateIncident(inc);
  // 기준점이 바뀌면 재현 절차가 달라지므로 분석도 새로 한다
  void runFollowUps(inc.id);
  res.json(inc);
}));

app.patch('/br/incidents/:id', ah(async (req, res) => {
  const inc = await store.incident(req.params.id);
  if (!inc) {
    res.status(404).end();
    return;
  }
  if (typeof req.body?.manualReproSec === 'number') inc.manualReproSec = req.body.manualReproSec;
  await store.updateIncident(inc);
  res.json(inc);
}));

// ---------------- 사용자 검색 (고객 문의 대응) ----------------
/** GET /br/sessions?userId=kim  → 그 사용자의 세션(최근 순)과 세션별 사건 */
app.get('/br/sessions', ah(async (req, res) => {
  const q = typeof req.query.userId === 'string' ? req.query.userId : '';
  if (!q.trim()) {
    res.status(400).json({ error: 'userId 필요' });
    return;
  }
  const sessions = await store.sessionsByUser(q);
  const incidents = await store.incidentsBySessions(sessions.map((s) => s.id));
  res.json(
    sessions.map((s) => ({
      ...s,
      incidents: incidents
        .filter((i) => i.sessionId === s.id)
        .map((i) => ({ id: i.id, kind: i.kind, title: i.title, anchorTs: i.anchorTs })),
    })),
  );
}));

/** GET /br/sessions/:id → 세션 정보 + 이 세션의 사건 (사건 없이 세션만 볼 때) */
app.get('/br/sessions/:id', ah(async (req, res) => {
  const session = await store.session(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const incidents = await store.incidentsBySessions([session.id]);
  res.json({ session, incidents });
}));

// ---------------- 고객 문의 추적 ----------------
const INQUIRY_MAX_SESSIONS = 5;
const LINK_WINDOW_MS = 5000;

/**
 * POST /br/inquiries/locate { userId | sessionId, text, sinceHours? }
 *  1) 사용자 ID(또는 세션 ID)로 세션을 찾고 기간으로 좁힌다
 *  2) 이미 자동 감지된 사건이 있으면 함께 돌려준다 (그 사건으로 바로 연결 가능)
 *  3) 세션을 요약 타임라인으로 바꿔 AI가 문의와 맞는 순간(후보)을 고른다 — 실패하면 규칙 기반
 * 사건은 만들지 않는다. 사람이 후보를 확인한 뒤 /confirm으로 만든다.
 */
app.post('/br/inquiries/locate', ah(async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
  const userId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
  const sinceHours = Number(req.body?.sinceHours) > 0 ? Number(req.body.sinceHours) : 24 * 7;
  if (!text || (!userId && !sessionId)) {
    res.status(400).json({ error: '문의 내용(text)과 사용자 ID(userId) 또는 세션 ID(sessionId)가 필요합니다.' });
    return;
  }

  let sessions = sessionId
    ? [await store.session(sessionId)].filter((s): s is NonNullable<typeof s> => !!s)
    : await store.sessionsByUser(userId);
  const since = Date.now() - sinceHours * 3600_000;
  sessions = sessions.filter((s) => s.lastEventAt >= since).slice(0, INQUIRY_MAX_SESSIONS);

  const existing = await store.incidentsBySessions(sessions.map((s) => s.id));
  const loaded = await Promise.all(sessions.map(async (s) => ({ s, events: await store.events(s.id) })));
  const inputs = loaded.map(({ s, events }) => ({ sessionId: s.id, startedAt: s.startedAt, entries: buildTimeline(events) }));

  const result = inputs.length
    ? await locateInquiry(text, inputs)
    : { classification: 'no_record' as const, summary: '기간 안에 이 사용자의 세션이 없습니다.', candidates: [], model: '-', fallback: false };

  const byKey = new Map(inputs.flatMap((i) => i.entries.map((e) => [`${i.sessionId}|${e.id}`, e] as const)));
  const candidates = result.candidates.map((c) => {
    const entry = byKey.get(`${c.sessionId}|${c.entryId}`)!;
    const events = loaded.find((l) => l.s.id === c.sessionId)!.events;
    // 이 순간 근처에 이미 자동 감지된 사건이 있으면 새로 만들 필요 없이 그 사건으로 연결
    const linked = existing.find((i) => i.sessionId === c.sessionId && Math.abs(i.anchorTs - entry.ts) <= LINK_WINDOW_MS);
    return { ...c, ts: entry.ts, entryText: entry.text, url: urlAt(events, entry.ts), linkedIncidentId: linked?.id ?? null };
  });

  res.json({
    ...result,
    candidates,
    sessions: sessions.map((s) => ({ ...s, timelineLength: inputs.find((i) => i.sessionId === s.id)?.entries.length ?? 0 })),
    existing: existing.map((i) => ({ id: i.id, kind: i.kind, title: i.title, anchorTs: i.anchorTs, sessionId: i.sessionId })),
  });
}));

/**
 * POST /br/inquiries/confirm { sessionId, ts, text }
 * 사람이 확인한 순간으로 "문의형" 사건을 만든다. 이후는 기존 파이프라인(재현 절차·테스트·재현 실행·AI 리포트) 그대로.
 */
app.post('/br/inquiries/confirm', ah(async (req, res) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
  const ts = Number(req.body?.ts);
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
  if (!sessionId || !Number.isFinite(ts) || !text) {
    res.status(400).json({ error: 'sessionId, ts, text가 필요합니다.' });
    return;
  }
  const session = await store.session(sessionId);
  if (!session) {
    res.status(404).json({ error: '세션을 찾을 수 없습니다.' });
    return;
  }
  const inc = await serialCollect(async () => {
    const all = await store.incidents();
    const near = all.find((i) => i.sessionId === sessionId && Math.abs(i.anchorTs - ts) <= LINK_WINDOW_MS);
    if (near) return { incident: near, created: false };
    const events = await store.events(sessionId);
    const anchorTs = settleAnchor(events, ts);
    const incident: Incident = {
      id: nextIncidentId(all),
      sessionId,
      kind: 'inquiry',
      // 목록에 보이는 제목은 연락처 등을 가린다 (원문은 reportText에만)
      title: `고객 문의: ${(() => {
        const t = maskInquiryText(text);
        return t.length > 60 ? `${t.slice(0, 60)}…` : t;
      })()}`,
      anchorTs,
      url: urlAt(events, anchorTs),
      signals: [],
      reportText: text,
      createdAt: Date.now(),
      source: session.source,
      ...(session.userId ? { userId: session.userId } : {}),
    };
    await store.addIncident(incident);
    console.log(`[inquiry] 새 사건 ${incident.id}: ${incident.title}`);
    return { incident, created: true };
  });
  res.json(inc);
}));

app.get('/br/sessions/:id/events', ah(async (req, res) => {
  res.json(await store.events(req.params.id));
}));

// ---------------- 재현 실행 ----------------
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const p = queue.then(job, job);
  queue = p.catch(() => undefined);
  return p;
}

export async function runIncident(id: string, mode: RunMode, headed = false): Promise<RunResult> {
  const inc = await store.incident(id);
  if (!inc) throw new Error('not found');
  const plan = await planFor(inc);
  return enqueue(async () => {
    const runId = `RUN-${Date.now().toString(36)}`;
    const result = await runPlan(plan, { runId, baseUrl: DEMO_URL, apiBase: API_BASE, mode, headed });
    await store.addRun(result);
    console.log(`[run] ${id} (${mode}) → ${result.verdict}: ${result.reason}`);
    return result;
  });
}

app.post('/br/incidents/:id/run', ah(async (req, res) => {
  const mode = (['fast', 'timed', 'latency'].includes(req.body?.mode) ? req.body.mode : 'timed') as RunMode;
  res.json(await runIncident(req.params.id, mode, !!req.body?.headed));
}));

app.post('/br/incidents/:id/report', ah(async (req, res) => {
  const inc = await store.incident(req.params.id);
  if (!inc) {
    res.status(404).end();
    return;
  }
  const report = await generateReport(inc, await planFor(inc), await store.runs(inc.id));
  await store.setReport(inc.id, report);
  res.json(report);
}));

app.post('/br/incidents/:id/export', ah(async (req, res) => {
  const inc = await store.incident(req.params.id);
  if (!inc) {
    res.status(404).end();
    return;
  }
  const mode = (req.body?.mode as RunMode) || 'timed';
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  const file = path.join(GENERATED_DIR, `${inc.id}.spec.ts`);
  fs.writeFileSync(file, generateSpec(await planFor(inc), inc, mode));
  res.json({ file: path.relative(path.resolve(GENERATED_DIR, '..'), file) });
}));

// ---------------- 평가 지표 ----------------
app.get('/br/stats', ah(async (_req, res) => {
  const incidents = (await store.incidents()).filter((i) => i.source !== 'replay');
  // 사건별 재현 계획과 실행 결과를 한 번씩만 불러온다
  const loaded = new Map(
    await Promise.all(incidents.map(async (i) => [i.id, { plan: await planFor(i), runs: await store.runs(i.id) }] as const)),
  );
  const groups = new Map<string, Incident[]>();
  for (const i of incidents) {
    const k = scenarioOf(i);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const modes: RunMode[] = ['fast', 'timed', 'latency'];
  const rows = [...groups.entries()].map(([scenario, list]) => {
    let generated = 0;
    let rawEvents = 0;
    let steps = 0;
    let agreeCompared = 0;
    let agreed = 0;
    for (const i of list) {
      const { plan } = loaded.get(i.id)!;
      if (plan.steps.some((s) => s.kind !== 'goto')) generated++;
      rawEvents += plan.stats.rawEventsInWindow;
      steps += plan.stats.steps;
      agreeCompared += plan.stats.selectorAgreement.compared;
      agreed += plan.stats.selectorAgreement.agreed;
    }
    const byMode = Object.fromEntries(
      modes.map((m) => {
        const latest = list.map((i) => loaded.get(i.id)!.runs.filter((r) => r.mode === m).pop()).filter(Boolean) as RunResult[];
        return [
          m,
          {
            runs: latest.length,
            reproduced: latest.filter((r) => r.verdict === 'reproduced').length,
            avgSec: latest.length ? Math.round(latest.reduce((s, r) => s + r.durationMs, 0) / latest.length / 100) / 10 : null,
          },
        ];
      }),
    );
    const manual = list.filter((i) => typeof i.manualReproSec === 'number');
    return {
      scenario,
      incidents: list.length,
      generated,
      avgRawEvents: Math.round(rawEvents / list.length),
      avgSteps: Math.round((steps / list.length) * 10) / 10,
      selectorAgreement: agreeCompared ? Math.round((agreed / agreeCompared) * 100) : null,
      byMode,
      manualAvgSec: manual.length ? Math.round(manual.reduce((s, i) => s + i.manualReproSec!, 0) / manual.length) : null,
    };
  });
  res.json(rows);
}));

app.post('/br/__clear', ah(async (_req, res) => {
  await store.clearAll();
  res.json({ ok: true });
}));

// 예전에 저장된 사건 중 페이지 URL이 비었거나 API 주소가 들어간 것을 세션 기록으로 보정한다
async function backfillIncidentUrls() {
  for (const inc of await store.incidents()) {
    if (inc.url && !inc.url.includes('/api/')) continue;
    const anchor = extractAnchors(await store.events(inc.sessionId)).find((a) => a.ts === inc.anchorTs);
    if (anchor?.url && anchor.url !== inc.url) {
      inc.url = anchor.url;
      await store.updateIncident(inc);
      console.log(`[backfill] ${inc.id} url → ${inc.url}`);
    }
  }
}

try {
  await backfillIncidentUrls();
} catch (e) {
  // 저장소 연결 문제를 시작 시점에 바로 알 수 있게 한다 (서버는 계속 뜬다)
  console.error('[store] 시작 점검 실패:', (e as Error).message);
}

app.listen(PORT, () => {
  console.log(`Bug Replay 서버: http://localhost:${PORT}  (데모 앱: ${DEMO_URL}, 저장소: ${store.kind})`);
});
