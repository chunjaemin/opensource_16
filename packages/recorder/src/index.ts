/**
 * Bug Replay Recorder — 웹앱에 심는 수집 SDK.
 *
 *  - rrweb로 DOM·사용자 행동을 기록
 *  - JS 예외 / Promise 거부 / API 실패를 같은 시간축의 커스텀 이벤트로 기록
 *  - 클릭·입력 순간에 요소 단서(test id, role, label …)를 함께 기록 → 선택자 변환용
 *  - 입력값 마스킹 정책: 기본(원문) / data-mask="shape"(형태 보존) / password·data-mask="secret"(비밀)
 *  - 화면 구석의 [🐞 문제 신고] 버튼 → 오류 없는 UI 버그 신고
 */
import { record } from 'rrweb';

export interface RecorderOptions {
  /** 수집 서버 주소 (기본: 같은 origin) */
  endpoint?: string;
  flushIntervalMs?: number;
  reportButton?: boolean;
  /** 세션 출처 표시 (시뮬레이션 스크립트는 'simulated') */
  source?: 'user' | 'simulated';
}

type Hint = {
  tag: string;
  testId?: string;
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  type?: string;
  id?: string;
  css?: string;
};

const WIDGET_ATTR = 'data-br-widget';
let started = false;

export function initRecorder(opts: RecorderOptions = {}) {
  if (started || typeof window === 'undefined') return;
  started = true;

  const endpoint = opts.endpoint ?? '';
  const replayRunId: string | undefined = (window as any).__BR_REPLAY__;
  const source = replayRunId ? 'replay' : (opts.source ?? ((window as any).__BR_SOURCE__ || 'user'));
  const sessionKey = 'br_session';
  let sessionId = sessionStorage.getItem(sessionKey);
  if (!sessionId) {
    sessionId = (crypto.randomUUID?.() ?? String(Math.random()).slice(2)).replace(/-/g, '').slice(0, 16);
    sessionStorage.setItem(sessionKey, sessionId);
  }

  // 로그인 사용자 ID: identifyUser()로 설정. 새로고침해도 같은 탭이면 유지된다
  const userKey = 'br_user';
  let userId: string | null = sessionStorage.getItem(userKey);

  const originalFetch = window.fetch.bind(window);
  let buffer: unknown[] = [];

  async function flush() {
    if (!buffer.length) return true;
    const events = buffer;
    buffer = [];
    try {
      const response = await originalFetch(`${endpoint}/br/collect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, source, runId: replayRunId, userId, events, userAgent: navigator.userAgent }),
        keepalive: true,
      });
      if (response.ok) return true;
    } catch {
      // 연결이 돌아오면 다음 전송에서 함께 보낸다.
    }
    buffer = events.concat(buffer);
    return false;
  }

  const shapeMask = (v: string) => v.replace(/[A-Za-z]/g, 'x').replace(/[0-9]/g, '0').replace(/[가-힣]/g, '가');

  record({
    emit(e) {
      buffer.push(e);
    },
    maskInputOptions: { password: true },
    maskInputFn: (text, el) => {
      const m = el?.closest?.('[data-mask]')?.getAttribute('data-mask');
      if (m === 'shape') return shapeMask(text);
      if (m === 'secret' || (el as HTMLInputElement)?.type === 'password') return '*'.repeat(text.length);
      return text;
    },
    blockSelector: `[${WIDGET_ATTR}]`,
    sampling: { mousemove: 50, input: 'last' },
  });

  const custom = (tag: string, payload: unknown) => record.addCustomEvent(tag, payload);

  // ---------- 요소 단서 ----------
  const ACTIONABLE = 'button,a[href],input,select,textarea,[role=button],[data-testid]';
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

  function implicitRole(el: Element): string | undefined {
    const tag = el.tagName.toLowerCase();
    const type = (el as HTMLInputElement).type;
    if (el.getAttribute('role')) return el.getAttribute('role')!;
    if (tag === 'button') return 'button';
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      if (type === 'checkbox' || type === 'radio') return type;
      if (type === 'submit' || type === 'button') return 'button';
      if (type === 'search') return 'searchbox';
      if (type === 'password') return undefined;
      return 'textbox';
    }
    if (/^h[1-3]$/.test(tag)) return 'heading';
    return undefined;
  }

  function cssPath(el: Element): string {
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.body && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      const parent: Element | null = cur.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(' > ');
  }

  function hintOf(el: Element): Hint {
    const tag = el.tagName.toLowerCase();
    const input = el as HTMLInputElement;
    const isField = tag === 'textarea' || (tag === 'input' && !['checkbox', 'radio', 'submit', 'button'].includes(input.type));
    const labelEl = (input.labels && input.labels[0]) || null;
    const label = labelEl ? norm(labelEl.textContent) : undefined;
    // innerText는 블록 요소 사이에 줄바꿈을 넣어 Playwright 접근성 이름과 같은 공백 규칙이 된다
    // (textContent는 "👕셔츠29,000원"처럼 붙여 버려 getByRole(name, exact)가 실패한다)
    const text = norm((el as HTMLElement).innerText ?? el.textContent).slice(0, 80) || undefined;
    const hint: Hint = {
      tag,
      testId: el.getAttribute('data-testid') || undefined,
      role: implicitRole(el),
      label,
      placeholder: el.getAttribute('placeholder') || undefined,
      text,
      type: el.getAttribute('type') || undefined,
      id: el.id || undefined,
      css: cssPath(el),
    };
    hint.name = norm(el.getAttribute('aria-label')) || (isField ? label || hint.placeholder : text) || undefined;
    return hint;
  }

  const nodeId = (el: Element) => record.mirror.getId(el);

  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as Element | null;
      if (!target || target.closest(`[${WIDGET_ATTR}]`)) return;
      const el = target.closest(ACTIONABLE) ?? target;
      custom('br:action', { kind: 'click', nodeId: nodeId(el), hint: hintOf(el), url: location.href });
    },
    true,
  );

  const onInput = (e: Event) => {
    const el = e.target as HTMLInputElement | null;
    if (!el || el.closest(`[${WIDGET_ATTR}]`)) return;
    if (!('value' in el)) return;
    const m = el.closest('[data-mask]')?.getAttribute('data-mask');
    const secret = el.type === 'password' || m === 'secret';
    const shape = m === 'shape';
    custom('br:action', {
      kind: 'input',
      nodeId: nodeId(el),
      hint: hintOf(el),
      value: secret ? null : shape ? shapeMask(el.value) : el.value,
      mask: secret ? 'secret' : shape ? 'shape' : 'none',
      secretKey: secret ? el.name || el.type || 'password' : undefined,
      url: location.href,
    });
  };
  document.addEventListener('input', onInput, true);
  document.addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLSelectElement) onInput(e);
  }, true);

  // ---------- 페이지 이동 ----------
  custom('br:nav', { kind: 'load', url: location.href });
  for (const method of ['pushState', 'replaceState'] as const) {
    const orig = history[method].bind(history);
    history[method] = (...args: Parameters<History['pushState']>) => {
      const r = orig(...args);
      custom('br:nav', { kind: method === 'pushState' ? 'push' : 'replace', url: location.href });
      return r;
    };
  }
  window.addEventListener('popstate', () => custom('br:nav', { kind: 'pop', url: location.href }));

  // ---------- 오류 수집 ----------
  let errorFlushTimer: number | undefined;
  const reportError = (payload: Record<string, unknown>) => {
    custom('br:error', { ...payload, page: location.href });
    // 오류 직후의 화면 변화까지 담기 위해 잠시 기다렸다가 전송
    clearTimeout(errorFlushTimer);
    errorFlushTimer = window.setTimeout(flush, 800);
  };

  window.addEventListener('error', (e) => {
    if (e.target && e.target !== window) return;
    reportError({ kind: 'js', name: e.error?.name || 'Error', message: e.error?.message || e.message, stack: e.error?.stack });
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    reportError({ kind: 'promise', name: r?.name || 'UnhandledRejection', message: r?.message ?? String(r), stack: r?.stack });
  });

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const t0 = performance.now();
    try {
      const res = await originalFetch(input, init);
      const duration = performance.now() - t0;
      custom('br:net', { method, url, status: res.status, duration });
      if (res.status >= 400) reportError({ kind: 'http', method, url, status: res.status, message: `${method} ${url} → ${res.status}` });
      return res;
    } catch (err) {
      custom('br:net', { method, url, status: 0, duration: performance.now() - t0 });
      reportError({ kind: 'http', method, url, status: 0, message: `${method} ${url} 네트워크 실패: ${(err as Error).message}` });
      throw err;
    }
  };

  // ---------- 주기적 전송 ----------
  setInterval(flush, opts.flushIntervalMs ?? 2000);
  window.addEventListener('pagehide', () => void flush());

  if (opts.reportButton !== false && !replayRunId) mountReportWidget((text) => {
    custom('br:report', { text, url: location.href });
    return flush();
  });

  function identify(id: string | null) {
    const next = id ? String(id).slice(0, 200) : null;
    if (next === userId) return;
    userId = next;
    if (next) sessionStorage.setItem(userKey, next);
    else sessionStorage.removeItem(userKey);
    // 타임라인에도 남겨 리플레이에서 "언제 로그인/로그아웃했는지" 보이게 한다
    custom('br:identify', { userId: next });
    void flush();
  }

  (window as any).__bugReplay = { sessionId, flush, identify };
}

/**
 * 로그인/로그아웃 시 호출: 이후 전송되는 기록에 사용자 ID가 붙어 대시보드에서 ID로 세션을 찾을 수 있다.
 * (같은 세션의 로그인 전 기록도 서버에서 이 사용자에게 연결된다)
 */
export function identifyUser(userId: string | null) {
  (window as any).__bugReplay?.identify(userId);
}

export function openReportWidget() {
  document.querySelector<HTMLButtonElement>(`[${WIDGET_ATTR}] [data-br-open]`)?.click();
}

function mountReportWidget(onSubmit: (text: string) => Promise<boolean>) {
  const root = document.createElement('div');
  root.setAttribute(WIDGET_ATTR, '');
  root.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999';
  root.innerHTML = `
    <div data-br-status role="status"></div>
    <button data-br-open type="button" aria-label="🐞 문제 신고" aria-haspopup="dialog">문제 신고</button>
    <dialog data-br-panel aria-labelledby="br-report-title">
      <form>
        <h2 id="br-report-title">문제 신고</h2>
        <p>값이나 화면이 예상과 다르게 보인 상황을 알려주세요.</p>
        <p data-br-context></p>
        <label for="br-report-message">어떤 문제가 있었나요?</label>
        <textarea id="br-report-message" data-br-text rows="3" placeholder="어떤 문제가 있었나요?" required></textarea>
        <footer>
          <button data-br-cancel type="button">취소</button>
          <button data-br-send type="submit">신고 보내기</button>
        </footer>
      </form>
    </dialog>`;
  const panel = root.querySelector<HTMLDialogElement>('[data-br-panel]')!;
  const text = root.querySelector<HTMLTextAreaElement>('[data-br-text]')!;
  const context = root.querySelector<HTMLElement>('[data-br-context]')!;
  const status = root.querySelector<HTMLElement>('[data-br-status]')!;
  const send = root.querySelector<HTMLButtonElement>('[data-br-send]')!;
  let statusTimer: number | undefined;
  root.querySelector('[data-br-open]')!.addEventListener('click', () => {
    const heading = document.querySelector('main h1')?.textContent?.trim();
    context.textContent = [heading, location.pathname].filter(Boolean).join(' · ');
    if (!panel.open) panel.showModal();
    text.focus();
  });
  root.querySelector('[data-br-cancel]')!.addEventListener('click', () => panel.close());
  panel.querySelector('form')!.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = text.value.trim();
    if (!message || send.disabled) return;
    send.disabled = true;
    send.textContent = '보내는 중…';
    const sent = await onSubmit(message);
    send.disabled = false;
    send.textContent = '신고 보내기';
    text.value = '';
    panel.close();
    status.textContent = sent ? '문제 신고를 보냈습니다.' : '전송에 실패했습니다. 연결이 복구되면 다시 시도합니다.';
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => { status.textContent = ''; }, 4000);
  });
  const attach = () => document.body.appendChild(root);
  if (document.body) attach();
  else document.addEventListener('DOMContentLoaded', attach);
}
