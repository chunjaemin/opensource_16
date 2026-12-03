/**
 * 사용자 시뮬레이터: Playwright가 "사람처럼" 데모 앱을 사용하며 버그를 일으킨다.
 * (마우스 배회, 타이핑 지연, 오타 수정, 불필요한 클릭 등 노이즈 포함)
 * 이렇게 만들어진 세션은 실제 사용자 세션과 똑같이 Recorder로 수집된다.
 *
 * 사용법: pnpm simulate [--count 5] [--scenario all|login|search|cart|coupon|cart-count|search-race|modal-overlay|duplicate-order] [--headed]
 * 사전 조건: pnpm dev 실행 중
 */
import { chromium, type Page, type Response } from 'playwright';

const BASE = process.env.BR_DEMO_URL || 'http://localhost:5180';
const args = process.argv.slice(2);
const arg = (k: string, d: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const COUNT = Number(arg('count', '5'));
const SCENARIO = arg('scenario', 'all');
const HEADED = args.includes('--headed');

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pause = (page: Page, a = 200, b = 900) => page.waitForTimeout(rand(a, b));

async function wander(page: Page, n = 3) {
  for (let i = 0; i < n; i++) await page.mouse.move(rand(50, 1200), rand(80, 700), { steps: Math.round(rand(5, 20)) });
}

async function typeLikeHuman(page: Page, locator: ReturnType<Page['getByLabel']>, text: string, typo = Math.random() < 0.4) {
  await locator.click();
  if (typo) {
    await locator.pressSequentially('ㅁ', { delay: rand(60, 140) });
    await pause(page, 150, 400);
    await locator.press('Backspace');
  }
  await locator.pressSequentially(text, { delay: rand(50, 150) });
}

// 데모 API 응답만 검사한다. 다른 API의 오류를 성공으로 잘못 판정하지 않는다.
const isApiResponse = (response: Response, method: string, path: string) =>
  response.request().method() === method && new URL(response.url()).pathname === path;

const isRegexError = (error: Error) =>
  error.name === 'SyntaxError' && /invalid regular expression/i.test(error.message);
const isCartError = (error: Error) =>
  error.name === 'TypeError' && /cannot read properties of undefined \(reading ['"]id['"]\)/i.test(error.message);

const scenarios: Record<string, (page: Page) => Promise<boolean>> = {
  /** 버그 1: '+' 이메일로 로그인 → 500 */
  async login(page) {
    await page.goto(BASE);
    await wander(page);
    await pause(page);
    await page.getByRole('link', { name: '로그인' }).click();
    await pause(page);
    const ids = ['kim', 'lee.dev', 'park', 'choi.qa', 'jung'];
    const email = `${ids[Math.floor(rand(0, ids.length))]}+shop@demo.com`;
    await typeLikeHuman(page, page.getByLabel('이메일'), email);
    if (await page.getByLabel('이메일').inputValue() !== email) return false;
    await pause(page, 200, 600);
    await typeLikeHuman(page, page.getByLabel('비밀번호'), 'test1234', false);
    await wander(page, 1);
    const [response] = await Promise.all([
      page.waitForResponse((r) => isApiResponse(r, 'POST', '/api/login'), { timeout: 5000 }),
      page.getByRole('button', { name: '로그인' }).click(),
    ]);
    if (response.status() !== 500 || response.request().postDataJSON().email !== email) return false;
    await page.getByTestId('login-message').filter({ hasText: '일시적인 서버 오류가 발생했습니다.' }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(1200); // Recorder의 오류 전송 및 화면 기록 여유
    return true;
  },

  /** 버그 2: 검색어에 괄호 → SyntaxError */
  async search(page) {
    await page.goto(BASE);
    await wander(page);
    await page.getByRole('link', { name: '검색', exact: true }).click();
    await pause(page);
    const input = page.getByLabel('검색어');
    await typeLikeHuman(page, input, '셔츠');
    await page.getByRole('button', { name: '검색' }).click();
    await page.getByTestId('search-result-count').filter({ hasText: /^검색 결과 2건$/ }).waitFor({ timeout: 5000 });
    await pause(page, 600, 1200);
    await wander(page, 2);
    await input.fill('');
    const bad = ['셔츠(', '니트(울', '[체크', '셔츠+(오버핏'][Math.floor(rand(0, 4))];
    await typeLikeHuman(page, input, bad, false);
    if (await input.inputValue() !== bad) return false;
    const errors: Error[] = [];
    const onError = (error: Error) => { errors.push(error); };
    page.on('pageerror', onError);
    try {
      await page.getByRole('button', { name: '검색' }).click();
      await page.waitForTimeout(1200);
      return errors.some(isRegexError);
    } finally {
      page.off('pageerror', onError);
    }
  },

  /** 버그 3: 상품 로딩 전에 장바구니 담기 → TypeError (타이밍 의존, 매번 나지는 않음) */
  async cart(page) {
    await page.goto(BASE);
    await page.locator('.card').first().waitFor();
    await wander(page, 2);
    const cards = page.locator('.card');
    await cards.nth(Math.floor(rand(0, await cards.count()))).click();
    await page.waitForTimeout(rand(150, 900)); // 성급한 사용자
    const errors: Error[] = [];
    const onError = (error: Error) => { errors.push(error); };
    page.on('pageerror', onError);
    try {
      await page.getByTestId('add-to-cart').click();
      await page.waitForTimeout(1200);
      return errors.some(isCartError);
    } finally {
      page.off('pageerror', onError);
    }
  },

  /** 버그 4: 쿠폰 적용 후 0원 → 사용자가 직접 신고 (오류 없음) */
  async coupon(page) {
    await page.goto(BASE);
    await page.locator('.card').first().waitFor();
    await wander(page, 2);
    const cards = page.locator('.card');
    await cards.nth(Math.floor(rand(0, await cards.count()))).click();
    await page.getByTestId('original-price').filter({ hasNotText: '-' }).waitFor();
    await pause(page, 500, 1200);
    const original = (await page.getByTestId('original-price').innerText()).trim();
    const final = page.getByTestId('final-price');
    const before = (await final.innerText()).trim();
    if (!/^[1-9][0-9,]*원$/.test(original) || before !== original) return false;
    await typeLikeHuman(page, page.getByLabel('쿠폰 코드'), 'WELCOME10');
    if (await page.getByLabel('쿠폰 코드').inputValue() !== 'WELCOME10') return false;
    const [response] = await Promise.all([
      page.waitForResponse((r) => isApiResponse(r, 'POST', '/api/coupon'), { timeout: 5000 }),
      page.getByRole('button', { name: '쿠폰 적용' }).click(),
    ]);
    if (!response.ok() || response.request().postDataJSON().code !== 'WELCOME10') return false;
    await page.getByTestId('coupon-message').filter({ hasText: '쿠폰 WELCOME10 적용됨' }).waitFor({ timeout: 5000 });
    if ((await final.innerText()).trim() !== '0원') return false;
    await pause(page, 1200, 2000);
    await page.getByRole('button', { name: '🐞 문제 신고' }).click();
    const texts = ['쿠폰 적용했더니 결제 금액이 0원으로 나와요', '할인 쿠폰 쓰니까 가격이 0원이 됐어요. 이대로 결제되나요?', '결제 금액이 이상해요 (0원)'];
    await page.getByPlaceholder('어떤 문제가 있었나요?').pressSequentially(texts[Math.floor(rand(0, texts.length))], { delay: 20 });
    await page.getByRole('button', { name: '신고 보내기', exact: true }).click();
    await page.locator('[data-br-status]').filter({ hasText: '문제 신고를 보냈습니다.' }).waitFor({ timeout: 10000 });
    return true;
  },

  /** 버그 5: 삭제 후 상단 장바구니 수량과 실제 수량 불일치 → 사용자 신고 */
  async 'cart-count'(page) {
    // 기존 재현 실행기와 동일한 격리 방식. 로컬 데모 장바구니만 초기화한다.
    const reset = await page.request.post(new URL('/api/__reset', BASE).toString());
    if (!reset.ok()) throw new Error('데모 장바구니 초기화 실패');
    await page.goto(BASE);
    await page.locator('.card').first().click();
    await page.getByTestId('original-price').filter({ hasNotText: '-' }).waitFor();
    const add = page.getByTestId('add-to-cart');
    const header = page.getByTestId('cart-count');
    await add.click();
    await header.filter({ hasText: /^장바구니 1$/ }).waitFor();
    await pause(page, 250, 500);
    await add.click();
    await header.filter({ hasText: /^장바구니 2$/ }).waitFor();
    await header.click();
    const total = page.getByTestId('cart-total-qty');
    await total.filter({ hasText: /^2개$/ }).waitFor();
    await pause(page, 300, 700);
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    await total.filter({ hasText: /^0개$/ }).waitFor();
    // 실제 목록/금액은 정상이고 상단 수량만 이전 값을 유지해야 성공이다.
    const stale = (await header.innerText()).trim() === '장바구니 2';
    const empty = await page.locator('[data-testid^="cart-item-"]').count() === 0;
    const zeroPrice = (await page.getByTestId('cart-total-price').innerText()).trim() === '0원';
    if (!stale || !empty || !zeroPrice) return false;
    await pause(page, 400, 800);
    await page.getByRole('button', { name: '🐞 문제 신고' }).click();
    await page.getByPlaceholder('어떤 문제가 있었나요?').fill('상품을 삭제했는데 장바구니 상단 수량은 2개이고 실제 상품 수량은 0개예요.');
    await page.getByRole('button', { name: '신고 보내기', exact: true }).click();
    await page.locator('[data-br-status]').filter({ hasText: '문제 신고를 보냈습니다.' }).waitFor();
    return true;
  },

  /** 버그 6: 늦은 이전 검색 응답이 최신 검색 결과를 덮어씀 → 사용자 신고 */
  async 'search-race'(page) {
    await page.goto(BASE);
    await page.getByRole('link', { name: '검색', exact: true }).click();
    const input = page.getByLabel('검색어');
    const submit = page.getByRole('button', { name: '검색', exact: true });
    const cards = page.locator('.card');
    await input.fill('데님');
    // 첫 요청이 실제로 전송된 뒤 두 번째 요청을 보낸다.
    await Promise.all([
      page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname === '/api/search' && url.searchParams.get('q') === '데님';
      }),
      submit.click(),
    ]);
    await input.fill('니트');
    await submit.click();
    // 최신 결과가 먼저 표시되고, 그 다음 이전 결과로 덮이는지 확인한다.
    await cards.filter({ hasText: '울 니트 스웨터' }).waitFor({ timeout: 5000 });
    await cards.filter({ hasText: '와이드 데님 팬츠' }).waitFor({ timeout: 7000 });
    const stale = (await input.inputValue()) === '니트'
      && await cards.count() === 1
      && await cards.filter({ hasText: '와이드 데님 팬츠' }).count() === 1;
    if (!stale) return false;
    await page.getByRole('button', { name: '🐞 문제 신고' }).click();
    await page.getByPlaceholder('어떤 문제가 있었나요?').fill('니트를 검색했는데 잠시 뒤 이전 검색 결과인 데님 상품으로 바뀌어요.');
    await page.getByRole('button', { name: '신고 보내기', exact: true }).click();
    await page.locator('[data-br-status]').filter({ hasText: '문제 신고를 보냈습니다.' }).waitFor();
    return true;
  },

  /** 버그 7: 배송 안내 X 버튼으로 닫은 후 투명 오버레이가 클릭을 가로챔 */
  async 'modal-overlay'(page) {
    await page.goto(BASE);
    await page.locator('.card').first().click();
    await page.getByTestId('original-price').filter({ hasNotText: '-' }).waitFor();
    const trigger = page.getByRole('button', { name: '배송 안내', exact: true });
    const dialog = page.getByRole('dialog', { name: '배송 안내', exact: true });
    const overlay = page.getByTestId('delivery-overlay');
    const add = page.getByTestId('add-to-cart');
    // 정상 닫기 경로를 먼저 확인한다.
    await trigger.click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: '확인', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await overlay.waitFor({ state: 'detached' });
    await add.click({ trial: true });
    // X 닫기 경로에서는 모달만 사라지고 오버레이가 남는다.
    await trigger.click();
    await dialog.getByRole('button', { name: '배송 안내 닫기' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await overlay.waitFor({ state: 'visible' });
    await add.scrollIntoViewIfNeeded();
    const rect = await add.boundingBox();
    if (!rect) return false;
    const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const intercepted = await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y);
      return target?.getAttribute('data-testid') === 'delivery-overlay'
        && getComputedStyle(target).backgroundColor === 'rgba(0, 0, 0, 0)';
    }, point);
    if (!intercepted) return false;
    const header = page.getByTestId('cart-count');
    const before = await header.innerText();
    let cartRequested = false;
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/cart') cartRequested = true;
    });
    // 실제 마우스 클릭으로 가로채기를 기록한다. force click을 사용하지 않는다.
    await page.mouse.click(point.x, point.y);
    await pause(page, 500, 800);
    if (cartRequested || (await header.innerText()) !== before) return false;
    await page.getByRole('button', { name: '🐞 문제 신고' }).click();
    await page.getByPlaceholder('어떤 문제가 있었나요?').fill('배송 안내 모달을 X로 닫은 뒤 장바구니 담기 버튼을 눌러도 반응이 없어요.');
    await page.getByRole('button', { name: '신고 보내기', exact: true }).click();
    await page.locator('[data-br-status]').filter({ hasText: '문제 신고를 보냈습니다.' }).waitFor();
    return true;
  },

  /** 버그 8: 같은 결제 시도의 연속 클릭으로 주문 2건 생성 → 사용자 신고 */
  async 'duplicate-order'(page) {
    const reset = await page.request.post(new URL('/api/__reset', BASE).toString());
    if (!reset.ok()) throw new Error('데모 상태 초기화 실패');
    await page.goto(BASE);
    await page.locator('.card').first().click();
    await page.getByTestId('original-price').filter({ hasNotText: '-' }).waitFor();
    await page.getByTestId('add-to-cart').click();
    await page.getByTestId('cart-count').filter({ hasText: /^장바구니 1$/ }).click();
    await page.getByRole('link', { name: '주문 페이지로 이동', exact: true }).click();
    await page.getByTestId('checkout-total').filter({ hasText: /^29,000원$/ }).waitFor();
    const submit = page.getByTestId('place-order');
    const isOrder = (request: import('playwright').Request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/orders';
    const responses: import('playwright').Response[] = [];
    page.on('response', (response) => { if (isOrder(response.request())) responses.push(response); });
    const [first] = await Promise.all([page.waitForRequest(isOrder), submit.click()]);
    const [second] = await Promise.all([page.waitForRequest(isOrder), submit.click()]);
    const token = first.postDataJSON().checkoutId;
    if (!token || token !== second.postDataJSON().checkoutId) return false;
    // 두 요청 모두 성공 응답을 받고 주문 처리가 끝날 때까지 기다린다.
    await page.getByTestId('place-order').filter({ hasText: '주문하기' }).waitFor();
    await page.getByRole('status').filter({ hasText: '주문 처리 완료' }).waitFor({ timeout: 8000 });
    if (responses.length !== 2 || responses.some((r) => r.status() !== 201)) return false;
    const read = await page.request.get(new URL('/api/orders', BASE).toString());
    if (!read.ok()) return false;
    const orders = await read.json() as { id: string; checkoutId: string; items: { productId: number; qty: number }[]; total: number }[];
    if (orders.length !== 2 || orders[0].id === orders[1].id ||
        !orders.every((o) => o.checkoutId === token && o.total === 29000 && o.items.length === 1 && o.items[0].productId === 1 && o.items[0].qty === 1)) return false;
    await page.getByRole('link', { name: '주문 내역 확인', exact: true }).click();
    await page.getByTestId('order-count').filter({ hasText: /^2건$/ }).waitFor();
    const rows = page.locator('[data-testid^="order-row-"]');
    if (await rows.count() !== 2 || await rows.filter({ hasText: '베이직 셔츠 × 1개' }).count() !== 2 ||
        (await page.getByTestId('orders-total').innerText()).trim() !== '58,000원') return false;
    await page.getByRole('button', { name: '🐞 문제 신고' }).click();
    await page.getByPlaceholder('어떤 문제가 있었나요?').fill('주문하기 버튼을 연속 클릭했더니 같은 상품의 주문이 2건 중복 생성됐어요.');
    await page.getByRole('button', { name: '신고 보내기', exact: true }).click();
    await page.locator('[data-br-status]').filter({ hasText: '문제 신고를 보냈습니다.' }).waitFor();
    return true;
  },

};

async function main() {
  if (!Number.isSafeInteger(COUNT) || COUNT < 1 || COUNT > Math.floor(Number.MAX_SAFE_INTEGER / 6)) {
    throw new Error('--count는 양의 정수여야 합니다.');
  }
  if (SCENARIO !== 'all' && !Object.prototype.hasOwnProperty.call(scenarios, SCENARIO)) {
    throw new Error(`지원하지 않는 시나리오: ${SCENARIO} (all|${Object.keys(scenarios).join('|')})`);
  }
  const names = SCENARIO === 'all' ? Object.keys(scenarios) : [SCENARIO];
  const results: { scenario: string; made: number; attempts: number; missed: number; errors: number }[] = [];
  const browser = await chromium.launch({ headless: !HEADED });
  try {
    for (const name of names) {
      let made = 0;
      let attempts = 0;
      let missed = 0;
      let errors = 0;
      while (made < COUNT && attempts < COUNT * 6) {
        attempts++;
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        try {
          await context.addInitScript(() => ((window as any).__BR_SOURCE__ = 'simulated'));
          const page = await context.newPage();
          const ok = await scenarios[name](page);
          await page.evaluate(() => (window as any).__bugReplay?.flush());
          if (ok) made++;
          else missed++;
          console.log(`[${name}] 시도 ${attempts}: ${ok ? '버그 발생 ✔' : '버그 검증 조건 불충족'}`);
        } catch (e) {
          errors++;
          console.log(`[${name}] 시도 ${attempts} 실패: ${(e as Error).message.split('\n')[0]}`);
        } finally {
          await context.close();
        }
      }
      results.push({ scenario: name, made, attempts, missed, errors });
    }
  } finally {
    await browser.close();
  }
  console.log('\n=== 시뮬레이션 결과 (버그 발생 판정 기준) ===');
  console.table(results.map(({ scenario, made, attempts, missed, errors }) => ({
    시나리오: scenario, 목표: COUNT, 발생확인: made, 전체시도: attempts,
    조건불충족: missed, 실행오류: errors, 목표달성: made === COUNT ? 'PASS' : 'FAIL',
  })));
  if (results.some((r) => r.made !== COUNT)) {
    console.error('일부 시나리오가 목표 발생 횟수를 충족하지 못했습니다.');
    process.exitCode = 1;
  } else {
    console.log('모든 시나리오가 목표 발생 횟수를 충족했습니다.');
  }
  console.log('수집 및 재현 여부는 별도로 대시보드(http://localhost:5174)에서 확인하세요.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
