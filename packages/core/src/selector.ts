/**
 * 요소 단서(ElementHint) → Playwright locator 변환.
 * 우선순위: data-testid > role+name > label > placeholder > text > css  (Playwright 권장 순서)
 */
import type { ElementHint, LocatorSpec } from './types.ts';

const ROLE_WITH_NAME = new Set(['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'heading']);

export function toLocator(h: ElementHint): LocatorSpec {
  if (h.testId) return { strategy: 'testId', value: h.testId };
  if (h.role && ROLE_WITH_NAME.has(h.role) && h.name && h.name.length <= 60) {
    return { strategy: 'role', role: h.role, name: h.name };
  }
  if (h.label) return { strategy: 'label', value: h.label };
  if (h.placeholder) return { strategy: 'placeholder', value: h.placeholder };
  if (h.text && h.text.length <= 60 && h.tag !== 'input') return { strategy: 'text', value: h.text };
  if (h.id) return { strategy: 'css', value: `#${h.id}` };
  return { strategy: 'css', value: h.css || h.tag };
}

export function sameLocator(a?: LocatorSpec, b?: LocatorSpec) {
  return !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
}

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** 생성 코드에 들어갈 locator 표현식 */
export function locatorCode(l: LocatorSpec): string {
  switch (l.strategy) {
    case 'testId':
      return `page.getByTestId(${q(l.value)})`;
    case 'role':
      return `page.getByRole(${q(l.role)}, { name: ${q(l.name)}, exact: true })`;
    case 'label':
      return `page.getByLabel(${q(l.value)}, { exact: true })`;
    case 'placeholder':
      return `page.getByPlaceholder(${q(l.value)}, { exact: true })`;
    case 'text':
      return `page.getByText(${q(l.value)}, { exact: true })`;
    case 'css':
      return `page.locator(${q(l.value)})`;
  }
}

/** 사람이 읽는 locator 설명 */
export function locatorLabel(l: LocatorSpec): string {
  switch (l.strategy) {
    case 'testId':
      return `test id "${l.value}"`;
    case 'role':
      return `${l.role} "${l.name}"`;
    case 'label':
      return `라벨 "${l.value}"`;
    case 'placeholder':
      return `placeholder "${l.value}"`;
    case 'text':
      return `텍스트 "${l.value}"`;
    case 'css':
      return `CSS ${l.value}`;
  }
}

export { q as quote };
