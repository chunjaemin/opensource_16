/**
 * 평가 스크립트: 수집된 모든 사건을 3개 모드(fast/timed/latency)로 재현하고 지표를 출력한다.
 * 결과는 eval-results.md 로 저장된다.
 *
 * 사용법: pnpm evaluate [--modes fast,timed,latency]
 * 사전 조건: pnpm dev 실행 중, 사건이 수집되어 있음 (pnpm simulate)
 */
import fs from 'node:fs';
import type { Incident, RunMode, RunResult } from '@br/core';

const SERVER = process.env.BR_SERVER || 'http://localhost:4000';
const DEFAULT_MODES: RunMode[] = ['fast', 'timed', 'latency'];

type EvaluationIncident = Pick<Incident, 'id' | 'source'> & { scenario: string };

interface ScenarioStats {
  scenario: string;
  incidents: number;
  generated: number;
  avgRawEvents: number;
  avgSteps: number;
  selectorAgreement: number | null;
  byMode: Record<RunMode, { reproduced: number; runs: number; avgSec: number | null }>;
  manualAvgSec: number | null;
}

function parseModes(args: string[]): RunMode[] {
  if (!args.length) return DEFAULT_MODES;
  if (args.length !== 2 || args[0] !== '--modes') {
    throw new Error('사용법: pnpm evaluate [--modes fast,timed,latency]');
  }
  const modes = args[1].split(',').map((mode) => mode.trim());
  if (!modes.every((mode): mode is RunMode => DEFAULT_MODES.some((valid) => valid === mode))) {
    throw new Error(`지원하지 않는 실행 모드: ${args[1]} (fast, timed, latency 중 선택)`);
  }
  return [...new Set(modes)];
}

async function requestJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(SERVER + path, options);
  if (!response.ok) {
    throw new Error(`${options?.method ?? 'GET'} ${path}: HTTP ${response.status}`);
  }
  return response.json();
}

async function main() {
  const modes = parseModes(process.argv.slice(2));
  const incidents = (await requestJson<EvaluationIncident[]>('/br/incidents')).filter((i) => i.source !== 'replay');
  if (!incidents.length) throw new Error('평가할 사건이 없습니다. pnpm simulate로 사건을 먼저 수집하세요.');
  console.log(`사건 ${incidents.length}건 × 모드 ${modes.length}개 재현 실행`);
  for (const inc of incidents) {
    const line: string[] = [];
    for (const m of modes) {
      const r = await requestJson<RunResult>(`/br/incidents/${inc.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: m }),
      });
      line.push(`${m}=${r.verdict}`);
    }
    console.log(`${inc.id} [${inc.scenario}] ${line.join('  ')}`);
  }

  const stats = await requestJson<ScenarioStats[]>('/br/stats');
  const pct = (a: number, b: number) => (b ? `${a}/${b} (${Math.round((a / b) * 100)}%)` : '-');
  const header = [
    '시나리오', '사건', '테스트 생성률', '이벤트→단계', '선택자 일치율',
    ...modes.map((m) => `재현률(${m})`),
    ...modes.map((m) => `자동 재현 시간(${m}, 초)`),
    '수동 재현 시간(초)',
  ];
  const rows = stats.map((r) => [
    r.scenario,
    r.incidents,
    pct(r.generated, r.incidents),
    `${r.avgRawEvents}→${r.avgSteps}`,
    r.selectorAgreement === null ? '-' : `${r.selectorAgreement}%`,
    ...modes.map((m) => pct(r.byMode[m].reproduced, r.byMode[m].runs)),
    ...modes.map((m) => r.byMode[m].avgSec ?? '-'),
    r.manualAvgSec ?? '(미입력)',
  ]);
  const md = [
    `# Bug Replay 평가 결과 (${new Date().toLocaleString('ko-KR')})`,
    '',
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
    '',
    '- 테스트 생성률: 클릭/입력 단계가 1개 이상 추출된 사건 비율',
    '- 재현률: 모드별 최근 실행 결과 중 "재현 성공" 비율',
    '- 자동 재현 시간: 사건별 최근 실행 시간의 모드별 평균',
    '- 수동 재현 시간: 대시보드 사건 상세 화면에서 직접 입력',
  ].join('\n');
  fs.writeFileSync('eval-results.md', md);
  console.log('\n' + md);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
