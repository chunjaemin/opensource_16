/**
 * 사용자 시뮬레이터: Playwright가 "사람처럼" 데모 앱을 사용하며 버그를 일으킨다.
 * (마우스 배회, 타이핑 지연, 오타 수정, 불필요한 클릭 등 노이즈 포함)
 * 이렇게 만들어진 세션은 실제 사용자 세션과 똑같이 Recorder로 수집된다.
 *
 * 사용법: pnpm simulate [--count 5] [--scenario all|login|search|cart|coupon] [--headed]
 * 사전 조건: pnpm dev 실행 중
 */
import { chromium, type Page } from 'playwright';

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

const scenarios: Record<string, (page: Page) => Promise<boolean>> = {
  /** 버그 1: '+' 이메일로 로그인 → 500 */
  async login(page) {
    await page.goto(BASE);
    await wander(page);
    await pause(page);
    await page.getByRole('link', { name: '로그인' }).click();
    await pause(page);
    const ids = ['kim', 'lee.dev', 'park', 'choi.qa', 'jung'];
    await typeLikeHuman(page, page.getByLabel('이메일'), `${ids[Math.floor(rand(0, ids.length))]}+shop@demo.com`);
    await pause(page, 200, 600);
    await typeLikeHuman(page, page.getByLabel('비밀번호'), 'test1234', false);
    await wander(page, 1);
    await page.getByRole('button', { name: '로그인' }).click();
    await page.waitForTimeout(1200);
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
    await pause(page, 600, 1200);
    await wander(page, 2);
    await input.fill('');
    const bad = ['셔츠(', '니트(울', '[체크', '셔츠+(오버핏'][Math.floor(rand(0, 4))];
    await typeLikeHuman(page, input, bad, false);
    await page.getByRole('button', { name: '검색' }).click();
    await page.waitForTimeout(1200);
    return true;
  },

  /** 버그 3: 상품 로딩 전에 장바구니 담기 → TypeError (타이밍 의존, 매번 나지는 않음) */
  async cart(page) {
    let errored = false;
    page.on('pageerror', () => (errored = true));
    await page.goto(BASE);
    await page.locator('.card').first().waitFor();
    await wander(page, 2);
    const cards = page.locator('.card');
    await cards.nth(Math.floor(rand(0, await cards.count()))).click();
    await page.waitForTimeout(rand(150, 900)); // 성급한 사용자
    await page.getByRole('button', { name: '장바구니 담기' }).click();
    await page.waitForTimeout(1200);
    return errored;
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
    await typeLikeHuman(page, page.getByLabel('쿠폰 코드'), 'WELCOME10');
    await page.getByRole('button', { name: '쿠폰 적용' }).click();
    await pause(page, 1200, 2000);
    await page.getByRole('button', { name: '🐞 문제 신고' }).click();
    const texts = ['쿠폰 적용했더니 결제 금액이 0원으로 나와요', '할인 쿠폰 쓰니까 가격이 0원이 됐어요. 이대로 결제되나요?', '결제 금액이 이상해요 (0원)'];
    await page.getByPlaceholder('어떤 문제가 있었나요?').pressSequentially(texts[Math.floor(rand(0, texts.length))], { delay: 20 });
    await page.getByRole('button', { name: '보내기' }).click();
    await page.waitForTimeout(800);
    return true;
  },
};

async function main() {
  const names = SCENARIO === 'all' ? Object.keys(scenarios) : [SCENARIO];
  const browser = await chromium.launch({ headless: !HEADED });
  for (const name of names) {
    let made = 0;
    let attempts = 0;
    while (made < COUNT && attempts < COUNT * 6) {
      attempts++;
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript(() => ((window as any).__BR_SOURCE__ = 'simulated'));
      const page = await context.newPage();
      try {
        const ok = await scenarios[name](page);
        await page.evaluate(() => (window as any).__bugReplay?.flush());
        if (ok) made++;
        console.log(`[${name}] 시도 ${attempts}: ${ok ? '버그 발생 ✔' : '버그 미발생 (타이밍이 맞지 않음)'}`);
      } catch (e) {
        console.log(`[${name}] 시도 ${attempts} 실패: ${(e as Error).message.split('\n')[0]}`);
      }
      await context.close();
    }
  }
  await browser.close();
  console.log('완료. 대시보드(http://localhost:5174)에서 확인하세요.');
}

main();
