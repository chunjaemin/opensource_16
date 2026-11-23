/**
 * 평가 스크립트: 수집된 모든 사건을 3개 모드(fast/timed/latency)로 재현하고 지표를 출력한다.
 * 결과는 eval-results.md 로 저장된다.
 *
 * 사용법: pnpm evaluate [--modes fast,timed,latency]
 * 사전 조건: pnpm dev 실행 중, 사건이 수집되어 있음 (pnpm simulate)
 */
import fs from 'node:fs';

const SERVER = process.env.BR_SERVER || 'http://localhost:4000';
const args = process.argv.slice(2);
const mi = args.indexOf('--modes');
const MODES = (mi >= 0 ? args[mi + 1] : 'fast,timed,latency').split(',');

const get = async (p: string) => (await fetch(SERVER + p)).json();
const post = async (p: string, body: unknown) =>
  (await fetch(SERVER + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

async function main() {
  const incidents: any[] = (await get('/br/incidents')).filter((i: any) => i.source !== 'replay');
  console.log(`사건 ${incidents.length}건 × 모드 ${MODES.length}개 재현 실행`);
  for (const inc of incidents) {
    const line: string[] = [];
    for (const m of MODES) {
      const r = await post(`/br/incidents/${inc.id}/run`, { mode: m });
      line.push(`${m}=${r.verdict}`);
    }
    console.log(`${inc.id} [${inc.scenario}] ${line.join('  ')}`);
  }

  const stats: any[] = await get('/br/stats');
  const pct = (a: number, b: number) => (b ? `${a}/${b} (${Math.round((a / b) * 100)}%)` : '-');
  const header = ['시나리오', '사건', '테스트 생성률', '이벤트→단계', '선택자 일치율', ...MODES.map((m) => `재현률(${m})`), '자동 재현 시간(초)', '수동 재현 시간(초)'];
  const rows = stats.map((r) => [
    r.scenario,
    r.incidents,
    pct(r.generated, r.incidents),
    `${r.avgRawEvents}→${r.avgSteps}`,
    r.selectorAgreement === null ? '-' : `${r.selectorAgreement}%`,
    ...MODES.map((m) => pct(r.byMode[m].reproduced, r.byMode[m].runs)),
    r.byMode.timed?.avgSec ?? '-',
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
    '- 수동 재현 시간: 대시보드 사건 상세 화면에서 직접 입력',
  ].join('\n');
  fs.writeFileSync('eval-results.md', md);
  console.log('\n' + md);
}

main();
