/**
 * 재현할 때 입력칸에 넣을 값 정하기.
 *
 *  - secret 마스킹(비밀번호 등): 테스트 비밀값 (기본 password=test1234)
 *  - shape 마스킹(이메일 등, "xxxx@xxxx.xxx"처럼 형태만 남음): 그 칸의 테스트 계정 값으로 바꾼다.
 *    단, 마스킹된 값에 테스트 값에는 없는 특수문자가 있으면(예: '+') 그 형태가 버그 원인일 수 있으므로
 *    마스킹된 값을 그대로 넣는다. (예: 'xxxx+xxxx@xxxx.xxx' → 로그인 500 버그가 그대로 재현됨)
 *  - 마스킹 없음: 기록된 값 그대로
 */
import type { LocatorSpec, Step } from './types.ts';

/** 입력칸 이름(label / 접근성 이름 / placeholder) → 테스트 값 */
export const DEFAULT_FIXTURES: Record<string, string> = { 이메일: 'tester@demo.com' };
export const DEFAULT_SECRETS: Record<string, string> = { password: 'test1234' };

export function fieldName(l: LocatorSpec): string {
  switch (l.strategy) {
    case 'role':
      return l.name;
    case 'label':
    case 'placeholder':
    case 'testId':
    case 'text':
    case 'css':
      return l.value;
  }
}

const specials = (s: string) => new Set(s.replace(/[\p{L}\p{N}]/gu, ''));

/** 마스킹된 값의 특수문자를 테스트 값이 모두 가지고 있으면 대신 써도 된다 */
export function fixtureFits(masked: string, fixture: string) {
  const f = specials(fixture);
  return [...specials(masked)].every((c) => f.has(c));
}

export type FillSource = 'recorded' | 'fixture' | 'secret' | 'masked';

export function resolveFillValue(
  step: Extract<Step, { kind: 'fill' }>,
  fixtures: Record<string, string> = DEFAULT_FIXTURES,
  secrets: Record<string, string> = DEFAULT_SECRETS,
): { value: string; source: FillSource; fixtureKey?: string } {
  if (step.mask === 'secret') {
    return { value: secrets[step.secretKey || 'password'] ?? '', source: 'secret' };
  }
  const recorded = step.value ?? '';
  if (step.mask === 'shape') {
    const key = fieldName(step.locator);
    const fixture = fixtures[key];
    if (fixture !== undefined && fixtureFits(recorded, fixture)) return { value: fixture, source: 'fixture', fixtureKey: key };
    return { value: recorded, source: 'masked' };
  }
  return { value: recorded, source: 'recorded' };
}
