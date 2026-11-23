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
  extractAnchors,
  generateSpec,
  signalLabel,
  type Incident,
  type RREvent,
  type RunMode,
  type RunResult,
  type SessionSource,
} from '@br/core';
import { runPlan } from '@br/core/runner';
import { generateReport } from './ai.ts';
import { demoApi } from './demoApi.ts';
import { store } from './store.ts';

const PORT = Number(process.env.PORT || 4000);
const DEMO_URL = process.env.BR_DEMO_URL || 'http://localhost:5180';
const API_BASE = `http://localhost:${PORT}`;
const GENERATED_DIR = path.resolve(import.meta.dirname, '../../../generated-tests');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

app.use('/api', demoApi);

// ---------------- 수집 ----------------
const MERGE_WINDOW_MS = 2000;

function nextIncidentId() {
  const n = store.incidents().length + 1;
  return `INC-${String(n).padStart(3, '0')}`;
}

app.post('/br/collect', (req, res) => {
  const { sessionId, source = 'user', runId, events = [], userAgent } = req.body ?? {};
  if (!sessionId || !Array.isArray(events) || !events.length) {
    res.status(400).json({ error: 'sessionId, events 필요' });
    return;
  }
  store.appendEvents({ id: sessionId, source: source as SessionSource, runId, userAgent }, events as RREvent[]);

  if (source !== 'replay') {
    for (const a of extractAnchors(events as RREvent[])) {
      const existing = store
        .incidents()
        .find((i) => i.sessionId === sessionId && i.kind === a.kind && a.kind === 'error' && Math.abs(i.anchorTs - a.ts) <= MERGE_WINDOW_MS);
      if (existing && a.signal) {
        if (!existing.signals.some((s) => signalLabel(s) === signalLabel(a.signal!))) existing.signals.push(a.signal);
        store.updateIncident(existing);
        continue;
      }
      const inc: Incident = {
        id: nextIncidentId(),
        sessionId,
        kind: a.kind,
        title: a.kind === 'report' ? `사용자 신고: ${a.reportText}` : signalLabel(a.signal!),
        anchorTs: a.ts,
        url: a.url || '',
        signals: a.signal ? [a.signal] : [],
        reportText: a.reportText,
        createdAt: Date.now(),
        source: source as SessionSource,
      };
      store.addIncident(inc);
      console.log(`[collect] 새 사건 ${inc.id}: ${inc.title}`);
    }
  }
  res.json({ ok: true });
});

// ---------------- 조회 ----------------
function planFor(inc: Incident) {
  return buildPlan(store.events(inc.sessionId), inc);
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
  if (inc.kind === 'report') return '쿠폰 가격 (UI·신고)';
  if (p.startsWith('/login') || inc.signals.some((s) => s.kind === 'http' && s.path.includes('login'))) return '로그인 (API 500)';
  if (p.startsWith('/search') || inc.signals.some((s) => s.kind === 'js' && /regular expression/i.test(s.message))) return '검색 (JS 예외)';
  if (p.startsWith('/products')) return '장바구니 (타이밍)';
  return '기타';
}

app.get('/br/incidents', (_req, res) => {
  const list = store
    .incidents()
    .slice()
    .sort((a, b) => b.anchorTs - a.anchorTs)
    .map((i) => {
      const runs = store.runs(i.id);
      return { ...i, scenario: scenarioOf(i), lastRun: runs[runs.length - 1] ?? null, runCount: runs.length };
    });
  res.json(list);
});

app.get('/br/incidents/:id', (req, res) => {
  const inc = store.incident(req.params.id);
  if (!inc) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const plan = planFor(inc);
  res.json({
    incident: { ...inc, scenario: scenarioOf(inc) },
    session: store.session(inc.sessionId),
    plan,
    code: {
      fast: generateSpec(plan, inc, 'fast'),
      timed: generateSpec(plan, inc, 'timed'),
      latency: generateSpec(plan, inc, 'latency'),
    },
    runs: store.runs(inc.id),
    report: store.report(inc.id) ?? null,
  });
});

app.patch('/br/incidents/:id', (req, res) => {
  const inc = store.incident(req.params.id);
  if (!inc) {
    res.status(404).end();
    return;
  }
  if (typeof req.body?.manualReproSec === 'number') inc.manualReproSec = req.body.manualReproSec;
  store.updateIncident(inc);
  res.json(inc);
});

app.get('/br/sessions/:id/events', (req, res) => {
  res.json(store.events(req.params.id));
});

// ---------------- 재현 실행 ----------------
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const p = queue.then(job, job);
  queue = p.catch(() => undefined);
  return p;
}

export async function runIncident(id: string, mode: RunMode, headed = false): Promise<RunResult> {
  const inc = store.incident(id);
  if (!inc) throw new Error('not found');
  const plan = planFor(inc);
  return enqueue(async () => {
    const runId = `RUN-${Date.now().toString(36)}`;
    const result = await runPlan(plan, { runId, baseUrl: DEMO_URL, apiBase: API_BASE, mode, headed });
    store.addRun(result);
    console.log(`[run] ${id} (${mode}) → ${result.verdict}: ${result.reason}`);
    return result;
  });
}

app.post('/br/incidents/:id/run', async (req, res) => {
  const mode = (['fast', 'timed', 'latency'].includes(req.body?.mode) ? req.body.mode : 'timed') as RunMode;
  try {
    res.json(await runIncident(req.params.id, mode, !!req.body?.headed));
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/br/incidents/:id/report', async (req, res) => {
  const inc = store.incident(req.params.id);
  if (!inc) {
    res.status(404).end();
    return;
  }
  const report = await generateReport(inc, planFor(inc), store.runs(inc.id));
  store.setReport(inc.id, report);
  res.json(report);
});

app.post('/br/incidents/:id/export', (req, res) => {
  const inc = store.incident(req.params.id);
  if (!inc) {
    res.status(404).end();
    return;
  }
  const mode = (req.body?.mode as RunMode) || 'timed';
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  const file = path.join(GENERATED_DIR, `${inc.id}.spec.ts`);
  fs.writeFileSync(file, generateSpec(planFor(inc), inc, mode));
  res.json({ file: path.relative(path.resolve(GENERATED_DIR, '..'), file) });
});

// ---------------- 평가 지표 ----------------
app.get('/br/stats', (_req, res) => {
  const incidents = store.incidents().filter((i) => i.source !== 'replay');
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
      const plan = planFor(i);
      if (plan.steps.some((s) => s.kind !== 'goto')) generated++;
      rawEvents += plan.stats.rawEventsInWindow;
      steps += plan.stats.steps;
      agreeCompared += plan.stats.selectorAgreement.compared;
      agreed += plan.stats.selectorAgreement.agreed;
    }
    const byMode = Object.fromEntries(
      modes.map((m) => {
        const latest = list.map((i) => store.runs(i.id).filter((r) => r.mode === m).pop()).filter(Boolean) as RunResult[];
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
});

app.post('/br/__clear', (_req, res) => {
  store.clearAll();
  res.json({ ok: true });
});

// 예전에 저장된 사건 중 페이지 URL이 비었거나 API 주소가 들어간 것을 세션 기록으로 보정한다
function backfillIncidentUrls() {
  for (const inc of store.incidents()) {
    if (inc.url && !inc.url.includes('/api/')) continue;
    const anchor = extractAnchors(store.events(inc.sessionId)).find((a) => a.ts === inc.anchorTs);
    if (anchor?.url && anchor.url !== inc.url) {
      inc.url = anchor.url;
      store.updateIncident(inc);
      console.log(`[backfill] ${inc.id} url → ${inc.url}`);
    }
  }
}
backfillIncidentUrls();

app.listen(PORT, () => {
  console.log(`Bug Replay 서버: http://localhost:${PORT}  (데모 앱: ${DEMO_URL})`);
});
