/**
 * 재현 판정: 재실행 중 관찰된 결과가 원래 기준점과 같은가?
 *  - 오류형: 오류 서명(JS: 타입+메시지 / HTTP: 메서드+경로+상태코드)이 일치하면 재현
 *  - 신고형·문의형: 문제 시점(신고 또는 확인된 문의 시점)의 화면 상태(data-testid 텍스트)에 다시 도달하면 재현
 *  - 단계 실행 자체가 실패하면 "환경 부족" (인증·데이터·선택자 문제 등)
 */
import { signalLabel } from './preprocess.ts';
import type { ReproPlan, RunResult, Signal, StepResult, Verdict } from './types.ts';

export function matchSignal(expected: Signal, observed: Signal): boolean {
  if (expected.kind === 'js' && observed.kind === 'js') {
    if (expected.name !== observed.name) return false;
    const a = expected.message;
    const b = observed.message;
    return a === b || a.includes(b) || b.includes(a);
  }
  if (expected.kind === 'http' && observed.kind === 'http') {
    return expected.method === observed.method && expected.path === observed.path && expected.status === observed.status;
  }
  return false;
}

export function judge(
  plan: ReproPlan,
  observed: Signal[],
  steps: StepResult[],
  stateDiff?: RunResult['stateDiff'],
): { verdict: Verdict; reason: string; matchedSignal?: Signal } {
  const failed = steps.find((s) => !s.ok);

  if (plan.anchorKind === 'error') {
    for (const exp of plan.signals) {
      const hit = observed.find((o) => matchSignal(exp, o));
      if (hit) return { verdict: 'reproduced', reason: `원래 오류와 동일한 신호 관찰: ${signalLabel(hit)}`, matchedSignal: hit };
    }
    if (failed) return { verdict: 'env_insufficient', reason: `단계 ${failed.index + 1} 실행 실패: ${failed.error}` };
    const others = observed.length ? ` (다른 신호 ${observed.length}건: ${observed.map(signalLabel).join(', ')})` : '';
    return { verdict: 'not_reproduced', reason: `모든 단계를 실행했지만 원래 오류가 다시 나타나지 않음${others}` };
  }

  if (failed) return { verdict: 'env_insufficient', reason: `단계 ${failed.index + 1} 실행 실패: ${failed.error}` };
  if (!stateDiff || stateDiff.length === 0) {
    return { verdict: 'env_insufficient', reason: '비교할 문제 시점 화면 상태가 없음' };
  }
  const mismatched = stateDiff.filter((d) => !d.match);
  if (mismatched.length === 0) {
    return { verdict: 'reproduced', reason: `문제 시점과 같은 화면 상태에 도달 (${stateDiff.map((d) => `${d.key}="${d.expected}"`).join(', ')})` };
  }
  return {
    verdict: 'not_reproduced',
    reason: `화면 상태 불일치: ${mismatched.map((d) => `${d.key} 기대 "${d.expected}" / 실제 "${d.actual ?? '(없음)'}"`).join(', ')}`,
  };
}
