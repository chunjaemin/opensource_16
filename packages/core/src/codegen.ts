/**
 * 재현 계획 → Playwright Test 코드 (템플릿 기반, 결정적 생성).
 *
 * 생성된 테스트는 "회귀 테스트" 의미를 가진다:
 *   버그가 남아 있으면 실패하고, 버그를 고치면 통과한다.
 * 그대로 tests 폴더에 넣어 CI에서 같은 버그의 재발을 막는 용도로 쓸 수 있다.
 */
import { signalLabel } from './preprocess.ts';
import { locatorCode, quote } from './selector.ts';
import { resolveFillValue } from './fixtures.ts';
import type { Incident, ReproPlan, RunMode } from './types.ts';

export function generateSpec(plan: ReproPlan, incident: Incident, mode: RunMode = 'timed'): string {
  const L: string[] = [];
  L.push(`import { test, expect } from '@playwright/test';`);
  L.push('');
  L.push(`// Bug Replay 자동 생성 테스트`);
  L.push(`// 사건: ${incident.id} (${incident.title})`);
  L.push(`// 세션: ${incident.sessionId}  기준 시각: ${new Date(incident.anchorTs).toISOString()}`);
  L.push(`// 이 테스트는 버그가 남아 있으면 실패하고, 수정되면 통과합니다.`);
  L.push('');
  L.push(`test(${quote(`[${incident.id}] ${incident.title}`)}, async ({ page, request }) => {`);
  L.push(`  // 격리: 데모 서버 상태 초기화`);
  L.push(`  await request.post('http://localhost:4000/api/__reset');`);
  L.push('');
  L.push(`  const pageErrors: string[] = [];`);
  L.push(`  page.on('pageerror', (e) => pageErrors.push(\`\${e.name}: \${e.message}\`));`);
  L.push(`  const failedRequests: string[] = [];`);
  L.push(`  page.on('response', (r) => {`);
  L.push(`    if (r.status() >= 500) failedRequests.push(\`\${r.request().method()} \${new URL(r.url()).pathname} \${r.status()}\`);`);
  L.push(`  });`);

  if (mode === 'latency' && Object.keys(plan.latencies).length) {
    L.push('');
    L.push(`  // 기록된 API 응답 지연을 그대로 재현 (타이밍 의존 버그용)`);
    L.push(`  const latencies: Record<string, number> = ${JSON.stringify(plan.latencies)};`);
    L.push(`  await page.route('**/api/**', async (route) => {`);
    L.push(`    const u = new URL(route.request().url());`);
    L.push(`    const key = \`\${route.request().method()} \${u.pathname.replace(/\\/\\d+(?=\\/|$)/g, '/:id')}\`;`);
    L.push(`    if (latencies[key]) await new Promise((r) => setTimeout(r, latencies[key]));`);
    L.push(`    await route.continue();`);
    L.push(`  });`);
  }
  L.push('');

  plan.steps.forEach((s, i) => {
    if (mode !== 'fast' && s.delayBefore > 50 && i > 0) {
      L.push(`  await page.waitForTimeout(${Math.min(s.delayBefore, 5000)}); // 원래 사용자의 대기 시간`);
    }
    if (s.kind === 'goto') {
      L.push(`  await page.goto(${quote(s.path)});`);
    } else if (s.kind === 'click') {
      L.push(`  await ${locatorCode(s.locator)}.first().click(); // ${s.description}`);
    } else {
      const r = resolveFillValue(s);
      const v =
        r.source === 'secret'
          ? `process.env.BR_SECRET_${(s.secretKey || 'value').toUpperCase()} ?? ${quote(r.value)}`
          : quote(r.value);
      const note =
        r.source === 'secret'
          ? ' // 마스킹된 값 → 테스트 픽스처'
          : r.source === 'fixture'
            ? ` // 형태 보존 마스킹(${s.value}) → 테스트 계정 값`
            : r.source === 'masked'
              ? ' // 형태 보존 마스킹 값 그대로 (특수문자가 버그 원인일 수 있음)'
              : '';
      L.push(`  await ${locatorCode(s.locator)}.first().fill(${v});${note}`);
    }
  });
  L.push(`  await page.waitForTimeout(1500);`);
  L.push('');

  if (plan.anchorKind === 'error') {
    for (const sig of plan.signals) {
      if (sig.kind === 'js') {
        L.push(`  // 원래 관찰된 오류: ${signalLabel(sig)}`);
        L.push(`  expect(pageErrors.filter((e) => e.includes(${quote(sig.message.slice(0, 80))}))).toEqual([]);`);
      } else {
        L.push(`  // 원래 관찰된 API 실패: ${signalLabel(sig)}`);
        const re = `^${sig.method} ${sig.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:id/g, '\\d+')} `;
        L.push(`  expect(failedRequests.filter((r) => /${re.replace(/\//g, '\\/')}/.test(r))).toEqual([]);`);
      }
    }
  } else {
    L.push(`  // ${incident.kind === 'inquiry' ? '고객 문의' : '사용자 신고'}: "${(incident.reportText || '').replace(/\n/g, ' ')}"`);
    L.push(`  // 문제 시점에 관찰된(버그) 화면 상태가 다시 나타나면 안 된다.`);
    L.push(`  // TODO: 올바른 기대값을 알고 있다면 toHaveText(기대값)으로 바꾸세요.`);
    for (const [k, v] of Object.entries(plan.expectedState ?? {})) {
      L.push(`  await expect(page.getByTestId(${quote(k)})).not.toHaveText(${quote(v)});`);
    }
  }
  L.push(`});`);
  L.push('');
  return L.join('\n');
}
