/**
 * rrweb 스냅샷 복원기 (문제 ②: 노드 ID → 실제 DOM 요소).
 *
 * rrweb의 노드 ID는 기록 당시 페이지에서만 의미가 있다. 이 클래스는
 * FullSnapshot + Mutation 이벤트를 순서대로 적용해 "특정 시점의 DOM"을
 * 메모리에 재구성하고, 노드 ID로 요소의 태그·속성·텍스트를 조회할 수 있게 한다.
 * 브라우저 없이 Node 환경에서 동작한다.
 */
import { EventType, IncrementalSource, NodeType, type ElementHint, type RREvent } from './types.ts';

export interface VNode {
  id: number;
  type: number;
  tagName?: string;
  attributes: Record<string, string>;
  textContent?: string;
  parentId: number | null;
  children: number[];
}

export class SnapshotMirror {
  nodes = new Map<number, VNode>();
  href = '';

  apply(ev: RREvent) {
    if (ev.type === EventType.Meta) {
      this.href = ev.data.href;
    } else if (ev.type === EventType.FullSnapshot) {
      this.nodes.clear();
      this.addTree(ev.data.node, null);
    } else if (ev.type === EventType.IncrementalSnapshot && ev.data.source === IncrementalSource.Mutation) {
      this.applyMutation(ev.data);
    } else if (ev.type === EventType.IncrementalSnapshot && ev.data.source === IncrementalSource.Input) {
      const n = this.nodes.get(ev.data.id);
      if (n) n.attributes.value = ev.data.text ?? '';
    }
  }

  private addTree(sn: any, parentId: number | null, nextId?: number | null) {
    const node: VNode = {
      id: sn.id,
      type: sn.type,
      tagName: sn.tagName,
      attributes: {},
      textContent: sn.textContent,
      parentId,
      children: [],
    };
    if (sn.attributes) {
      for (const [k, v] of Object.entries(sn.attributes)) {
        if (typeof v === 'string' || typeof v === 'number') node.attributes[k] = String(v);
        else if (v === true) node.attributes[k] = '';
      }
    }
    this.nodes.set(sn.id, node);
    if (parentId != null) {
      const parent = this.nodes.get(parentId);
      if (parent) {
        const idx = nextId != null ? parent.children.indexOf(nextId) : -1;
        if (idx >= 0) parent.children.splice(idx, 0, sn.id);
        else parent.children.push(sn.id);
      }
    }
    for (const child of sn.childNodes ?? []) this.addTree(child, sn.id);
  }

  private remove(id: number) {
    const node = this.nodes.get(id);
    if (!node) return;
    for (const c of [...node.children]) this.remove(c);
    if (node.parentId != null) {
      const p = this.nodes.get(node.parentId);
      if (p) p.children = p.children.filter((c) => c !== id);
    }
    this.nodes.delete(id);
  }

  private applyMutation(m: any) {
    for (const r of m.removes ?? []) this.remove(r.id);
    // adds는 부모가 먼저 오지 않을 수 있으므로 해결될 때까지 반복
    let pending = [...(m.adds ?? [])];
    for (let guard = 0; pending.length && guard < 50; guard++) {
      const rest: any[] = [];
      for (const a of pending) {
        if (this.nodes.has(a.parentId)) {
          if (this.nodes.has(a.node.id)) this.remove(a.node.id);
          this.addTree(a.node, a.parentId, a.nextId);
        } else rest.push(a);
      }
      if (rest.length === pending.length) break;
      pending = rest;
    }
    for (const t of m.texts ?? []) {
      const n = this.nodes.get(t.id);
      if (n) n.textContent = t.value ?? '';
    }
    for (const a of m.attributes ?? []) {
      const n = this.nodes.get(a.id);
      if (!n) continue;
      for (const [k, v] of Object.entries(a.attributes)) {
        if (v === null) delete n.attributes[k];
        else if (typeof v === 'string') n.attributes[k] = v;
      }
    }
  }

  get(id: number) {
    return this.nodes.get(id);
  }

  /** 하위 텍스트를 이어 붙인다 (script/style 제외) */
  textOf(id: number): string {
    const n = this.nodes.get(id);
    if (!n) return '';
    if (n.type === NodeType.Text) return n.textContent ?? '';
    if (n.tagName === 'script' || n.tagName === 'style') return '';
    // 블록 요소 경계에는 공백을 넣는다 (브라우저 innerText / Playwright 접근성 이름과 같은 규칙)
    return n.children
      .map((c) => {
        const t = this.textOf(c);
        const child = this.nodes.get(c);
        return child?.tagName && BLOCK_TAGS.has(child.tagName) ? ` ${t} ` : t;
      })
      .join('');
  }

  private parent(n: VNode) {
    return n.parentId != null ? this.nodes.get(n.parentId) : undefined;
  }

  private findElement(pred: (n: VNode) => boolean): VNode | undefined {
    for (const n of this.nodes.values()) if (n.type === NodeType.Element && pred(n)) return n;
    return undefined;
  }

  /** 복원된 DOM에서 Recorder와 같은 규칙으로 요소 단서를 계산한다 */
  hintFor(id: number): ElementHint | undefined {
    let n = this.nodes.get(id);
    if (!n) return undefined;
    if (n.type === NodeType.Text) n = this.parent(n);
    // 클릭 대상은 가장 가까운 "조작 가능한" 조상으로 올린다
    let cur: VNode | undefined = n;
    while (cur) {
      if (cur.type === NodeType.Element && isActionable(cur)) break;
      cur = this.parent(cur);
    }
    const el = cur ?? n;
    if (!el || el.type !== NodeType.Element) return undefined;

    const tag = el.tagName!;
    const at = el.attributes;
    const hint: ElementHint = { tag };
    if (at['data-testid']) hint.testId = at['data-testid'];
    if (at.id) hint.id = at.id;
    if (at.type) hint.type = at.type;
    if (at.placeholder) hint.placeholder = at.placeholder;
    hint.role = at.role || implicitRole(tag, at.type, at.href !== undefined);

    // label: <label for=id> 또는 감싸는 <label>
    let label: string | undefined;
    if (at.id) {
      const l = this.findElement((x) => x.tagName === 'label' && x.attributes.for === at.id);
      if (l) label = norm(this.textOf(l.id));
    }
    if (!label) {
      let p = this.parent(el);
      while (p) {
        if (p.tagName === 'label') {
          label = norm(this.textOf(p.id));
          break;
        }
        p = this.parent(p);
      }
    }
    if (label) hint.label = label;

    const text = norm(this.textOf(el.id));
    if (text) hint.text = text.slice(0, 80);
    hint.name = norm(at['aria-label'] || '') || (isTextField(tag, at.type) ? label || at.placeholder : text) || undefined;
    return hint;
  }

  /** 모든 data-testid 요소의 텍스트 (UI 상태 비교용) */
  testIdState(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const n of this.nodes.values()) {
      if (n.type !== NodeType.Element) continue;
      const tid = n.attributes['data-testid'];
      if (!tid) continue;
      const isField = isTextField(n.tagName!, n.attributes.type);
      out[tid] = isField ? n.attributes.value ?? '' : norm(this.textOf(n.id));
    }
    return out;
  }
}

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure',
  'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre',
  'section', 'table', 'tr', 'td', 'th', 'ul',
]);

export function norm(s: string) {
  return s.replace(/\s+/g, ' ').trim();
}

function isActionable(n: VNode) {
  const t = n.tagName;
  return (
    t === 'button' ||
    t === 'a' ||
    t === 'input' ||
    t === 'select' ||
    t === 'textarea' ||
    n.attributes.role === 'button' ||
    n.attributes['data-testid'] !== undefined
  );
}

export function isTextField(tag: string, type?: string) {
  if (tag === 'textarea') return true;
  if (tag !== 'input') return false;
  return !type || ['text', 'email', 'password', 'search', 'tel', 'url', 'number'].includes(type);
}

export function implicitRole(tag: string, type: string | undefined, hasHref: boolean): string | undefined {
  switch (tag) {
    case 'button':
      return 'button';
    case 'a':
      return hasHref ? 'link' : undefined;
    case 'select':
      return 'combobox';
    case 'textarea':
      return 'textbox';
    case 'input':
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'submit' || type === 'button') return 'button';
      if (type === 'search') return 'searchbox';
      if (type === 'password') return undefined; // Playwright는 password에 role을 부여하지 않는다
      return 'textbox';
    case 'h1':
    case 'h2':
    case 'h3':
      return 'heading';
    default:
      return undefined;
  }
}
