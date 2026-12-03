/**
 * 재현 실행기 (문제 ③: 실제 브라우저에서 다시 실행해 보기).
 *
 * 생성된 테스트 코드와 같은 의미로 재현 계획을 Playwright로 실행하고,
 * 실행 중 관찰한 오류·API 실패·화면 상태를 바탕으로 재현 여부를 판정한다.
 *
 * 실행 모드
 *  - fast    : 대기 없이 바로 실행
 *  - timed   : 원래 사용자의 행동 간격을 유지
 *  - latency : timed + 기록된 API 응답 지연을 page.route로 주입 (타이밍 의존 버그용)
 */
import { chromium, type Locator, type Page } from 'playwright';
import { normMessage, normPath } from './preprocess.ts';
import type { LocatorSpec, ReproPlan, RunMode, RunResult, Signal, StepResult } from './types.ts';
import { judge } from './verdict.ts';
import { DEFAULT_FIXTURES, DEFAULT_SECRETS, resolveFillValue } from './fixtures.ts';

export interface RunOptions {
  runId: string;
  baseUrl: string; // 데모 앱 (예: http://localhost:5180)
  apiBase: string; // 데모 API 서버 (예: http://localhost:4000)
  mode: RunMode;
  headed?: boolean;
  secrets?: Record<string, string>;
  /** 형태 보존 마스킹 칸에 넣을 테스트 값 (입력칸 이름 → 값) */
  fixtures?: Record<string, string>;
}

const STEP_TIMEOUT = 5000;

function resolve(page: Page, l: LocatorSpec): Locator {
  switch (l.strategy) {
    case 'testId':
      return page.getByTestId(l.value);
    case 'role':
      return page.getByRole(l.role as Parameters<Page['getByRole']>[0], { name: l.name, exact: true });
    case 'label':
      return page.getByLabel(l.value, { exact: true });
    case 'placeholder':
      return page.getByPlaceholder(l.value, { exact: true });
    case 'text':
      return page.getByText(l.value, { exact: true });
    case 'css':
      return page.locator(l.value);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runPlan(plan: ReproPlan, opts: RunOptions): Promise<RunResult> {
  const startedAt = Date.now();
  const observed: Signal[] = [];
  const seen = new Set<string>();
  const pushSignal = (s: Signal) => {
    const key = s.kind === 'js' ? `js|${s.name}|${s.message}` : `http|${s.method}|${s.path}|${s.status}`;
    if (seen.has(key)) return;
    seen.add(key);
    observed.push(s);
  };

  // 격리: 서버 상태 초기화
  try {
    await fetch(`${opts.apiBase}/api/__reset`, { method: 'POST' });
  } catch {
    /* 서버가 없으면 판정에서 드러난다 */
  }

  const browser = await chromium.launch({ headless: !opts.headed, slowMo: opts.headed ? 120 : 0 });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // 재현 실행임을 앱(Recorder)에 알린다.
  // 주의: 함수 형태로 넘기면 tsx/esbuild가 `__name(...)` 헬퍼를 끼워 넣어 브라우저에서 ReferenceError가 난다.
  //       그래서 브라우저에 들어가는 코드는 문자열로 전달한다.
  await context.addInitScript({ content: `window.__BR_REPLAY__ = ${JSON.stringify(opts.runId)};` });

  const page = await context.newPage();
  // JS 예외·처리되지 않은 Promise 거부는 Playwright의 pageerror로 관찰한다 (브라우저 쪽 스크립트 불필요)
  page.on('pageerror', (e) => {
    pushSignal({ kind: 'js', name: e.name || 'Error', message: normMessage(e.message || ''), stack: e.stack, ts: Date.now() });
  });
  page.on('response', (r) => {
    if (r.status() >= 500) {
      pushSignal({ kind: 'http', method: r.request().method(), path: normPath(r.url()), status: r.status(), ts: Date.now() });
    }
  });

  if (opts.mode === 'latency') {
    await page.route('**/api/**', async (route) => {
      const key = `${route.request().method()} ${normPath(route.request().url())}`;
      const d = plan.latencies[key];
      if (d) await sleep(d);
      await route.continue();
    });
  }

  const secrets = { ...DEFAULT_SECRETS, ...opts.secrets };
  const fixtures = { ...DEFAULT_FIXTURES, ...opts.fixtures };
  const stepResults: StepResult[] = [];
  for (let i = 0; i < plan.steps.length; i++) {
    const s = plan.steps[i];
    if (opts.mode !== 'fast' && i > 0 && s.delayBefore > 50) await sleep(Math.min(s.delayBefore, 5000));
    try {
      if (s.kind === 'goto') {
        await page.goto(new URL(s.path, opts.baseUrl).toString(), { waitUntil: 'domcontentloaded' });
        stepResults.push({ index: i, ok: true });
        continue;
      }
      const loc = resolve(page, s.locator);
      await loc.first().waitFor({ state: 'visible', timeout: STEP_TIMEOUT });
      const matchedCount = await loc.count();
      if (s.kind === 'click') {
        await loc.first().click({ timeout: STEP_TIMEOUT });
      } else {
        const { value } = resolveFillValue(s, fixtures, secrets);
        await loc.first().fill(value, { timeout: STEP_TIMEOUT });
      }
      stepResults.push({ index: i, ok: true, matchedCount });
    } catch (e) {
      stepResults.push({ index: i, ok: false, error: (e as Error).message.split('\n')[0] });
      break;
    }
  }
  await sleep(1500);

  let stateDiff: RunResult['stateDiff'];
  let replayEvidenceTs: number | undefined;
  if (plan.anchorKind !== 'error' && plan.expectedState) {
    const keys = Object.keys(plan.expectedState);
    const snapshot = await page.evaluate((ks: string[]) => {
      const values = ks.map((k) => {
        const el = document.querySelector(`[data-testid="${CSS.escape(k)}"]`) as HTMLElement | null;
        if (!el) return null;
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
        return (el.textContent || '').replace(/\s+/g, ' ').trim();
      });
      const timestamp = (window as any).__bugReplay?.markReplayEvidence?.();
      return { values, timestamp: typeof timestamp === 'number' ? timestamp : undefined };
    }, keys);
    replayEvidenceTs = snapshot.timestamp;
    stateDiff = keys.map((k, idx) => ({
      key: k,
      expected: plan.expectedState![k],
      actual: snapshot.values[idx],
      match: snapshot.values[idx] === plan.expectedState![k],
    }));
  }

  // 재현 실행 자체도 rrweb로 기록되므로, 그 세션 ID를 남겨 대시보드에서 볼 수 있게 한다
  let replaySessionId: string | undefined;
  let replayFlushed = false;
  try {
    const recording = await page.evaluate(async () => {
      const br = (window as any).__bugReplay;
      if (!br) return undefined;
      const delivered = await br.flush();
      return { id: br.sessionId as string, delivered: delivered === true };
    });
    replaySessionId = recording?.id;
    replayFlushed = recording?.delivered ?? false;
  } catch {
    /* ignore */
  }
  await browser.close();

  const { verdict, reason, matchedSignal } = judge(plan, observed, stepResults, stateDiff);
  return {
    id: opts.runId,
    incidentId: plan.incidentId,
    mode: opts.mode,
    verdict,
    reason,
    startedAt,
    durationMs: Date.now() - startedAt,
    steps: stepResults,
    observed,
    matchedSignal,
    stateDiff,
    basis: { anchorTs: plan.anchorTs, signals: plan.signals },
    replayEvidenceTs: replayFlushed ? replayEvidenceTs : undefined,
    replaySessionId,
  };
}
