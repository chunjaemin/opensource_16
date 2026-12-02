/**
 * 데모 쇼핑몰 API — 일부러 버그를 심어 둔 실험 대상 서버.
 *
 *  [버그 1] 로그인: 이메일에 '+'가 들어가면 500 (서버 측 이메일 정규화 오류)
 *  [버그 3] 상품 상세: 응답이 300~1500ms 랜덤 지연 → 프론트의 race condition 유발
 *  [버그 4] 쿠폰: 할인율을 0.1이 아닌 10(퍼센트)으로 내려줌 → 프론트에서 가격 0원 (오류 없는 UI 버그)
 *  (버그 2: 검색 특수문자 예외는 프론트엔드에 있음)
 */
import { Router } from 'express';

export const products = [
  { id: 1, name: '베이직 셔츠', price: 29000, description: '매일 입기 좋은 면 셔츠' },
  { id: 2, name: '와이드 데님 팬츠', price: 49000, description: '편안한 핏의 데님' },
  { id: 3, name: '울 니트 스웨터', price: 59000, description: '따뜻한 울 혼방 니트' },
  { id: 4, name: '체크 셔츠 (오버핏)', price: 35000, description: '오버핏 체크 패턴 셔츠' },
  { id: 5, name: '캔버스 스니커즈', price: 45000, description: '가벼운 캔버스화' },
];

let cart: { productId: number; qty: number }[] = [];

type DemoOrder = {
  id: string;
  checkoutId: string;
  items: { productId: number; qty: number; name: string; price: number }[];
  total: number;
};
let orders: DemoOrder[] = [];
let nextOrder = 1;

export const demoApi = Router();

demoApi.post('/__reset', (_req, res) => {
  cart = [];
  orders = [];
  nextOrder = 1;
  res.json({ ok: true });
});

/**
 * 시연용 계정. 비밀번호는 재현 실행기가 마스킹된 비밀번호 자리에 넣는 값(test1234)과 같게 둔다.
 * (버그 1: 이메일에 '+'가 있으면 계정 확인 전에 500 → 'tester+shop@demo.com'으로 재현)
 */
const ACCOUNTS = [{ email: 'tester@demo.com', password: 'test1234', name: '테스터' }];

demoApi.post('/login', (req, res) => {
  const { email = '', password = '' } = req.body ?? {};
  if (String(email).includes('+')) {
    // BUG: plus-addressing 이메일을 정규화하다 예외 발생
    res.status(500).json({ error: 'Internal Server Error' });
    return;
  }
  const account = ACCOUNTS.find((a) => a.email === String(email).trim().toLowerCase());
  if (!account || password !== account.password) {
    res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    return;
  }
  // userId: 계정 식별자 (데모에서는 이메일). 고객 문의가 오면 이 값으로 세션을 찾는다
  res.json({ token: 'demo-token', name: account.name, userId: account.email });
});

demoApi.get('/products', (_req, res) => {
  res.json(products.map(({ id, name, price }) => ({ id, name, price })));
});

demoApi.get('/products/:id', (req, res) => {
  const p = products.find((x) => x.id === Number(req.params.id));
  const delay = 300 + Math.random() * 1200; // BUG 유발 요인: 느리고 들쭉날쭉한 응답
  setTimeout(() => (p ? res.json(p) : res.status(404).json({ error: 'not found' })), delay);
});

demoApi.get('/search', (req, res) => {
  const q = String(req.query.q ?? '').toLowerCase();
  const results = products.filter((p) => p.name.toLowerCase().includes(q));
  // [버그 6] 이전 검색 응답이 늦게 도착하는 상황을 재현한다.
  // '데님' 검색 직후 '니트'를 검색하면 두 응답의 순서가 뒤집힌다.
  const delay = q === '데님' ? 2500 : q === '니트' ? 100 : 0;
  if (delay > 0) setTimeout(() => res.json(results), delay);
  else res.json(results);
});

demoApi.get('/cart', (_req, res) => res.json(cart));

demoApi.post('/cart', (req, res) => {
  const productId = Number(req.body?.productId);
  const item = cart.find((c) => c.productId === productId);
  if (item) item.qty++;
  else cart.push({ productId, qty: 1 });
  res.json(cart);
});

// 장바구니의 특정 상품 수량 변경
demoApi.patch('/cart/:productId', (req, res) => {
  const productId = Number(req.params.productId);
  const qty = req.body?.qty;
  const item = cart.find((c) => c.productId === productId);
  if (!item) {
    res.status(404).json({ error: '상품을 찾을 수 없습니다.' });
    return;
  }
  if (!Number.isSafeInteger(qty) || qty < 1) {
    res.status(400).json({ error: '수량은 1 이상의 정수여야 합니다.' });
    return;
  }
  item.qty = qty;
  res.json(cart);
});

// 장바구니에서 상품 삭제
demoApi.delete('/cart/:productId', (req, res) => {
  const productId = Number(req.params.productId);
  cart = cart.filter((c) => c.productId !== productId);
  res.json(cart);
});

demoApi.post('/coupon', (req, res) => {
  const code = String(req.body?.code ?? '').trim().toUpperCase();
  if (code === 'WELCOME10') {
    // BUG: 다른 API는 비율(0.1)을 쓰는데 이 API만 퍼센트(10)를 반환
    res.json({ code, discount: 10 });
    return;
  }
  res.status(400).json({ error: '유효하지 않은 쿠폰입니다.' });
});

// 데모 주문은 실제 결제를 수행하지 않으며 서버 메모리에만 저장한다.
demoApi.get('/orders', (_req, res) => res.json(orders));

demoApi.post('/orders', (req, res) => {
  const checkoutId = req.body?.checkoutId;
  if (typeof checkoutId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(checkoutId)) {
    res.status(400).json({ error: '잘못된 주문 요청입니다.' });
    return;
  }
  const items: DemoOrder['items'] = [];
  for (const item of cart) {
    const product = products.find((p) => p.id === item.productId);
    if (!product || !Number.isSafeInteger(item.qty) || item.qty < 1) {
      res.status(400).json({ error: '유효하지 않은 장바구니입니다.' });
      return;
    }
    items.push({ productId: product.id, qty: item.qty, name: product.name, price: product.price });
  }
  if (!items.length) {
    res.status(400).json({ error: '장바구니가 비어 있습니다.' });
    return;
  }
  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  if (!Number.isSafeInteger(total)) {
    res.status(400).json({ error: '주문 금액이 유효하지 않습니다.' });
    return;
  }
  // [버그 8] 같은 checkoutId가 이미 처리됐는지 확인하지 않아 중복 주문이 생성된다.
  const order: DemoOrder = {
    id: `ORD-${String(nextOrder++).padStart(3, '0')}`,
    checkoutId, items, total,
  };
  orders.push(order);
  // 느린 응답 동안 사용자가 다시 클릭하는 상황을 재현한다.
  // 주문 후에도 장바구니를 유지하는 것은 데모 반복 실험을 위한 정책이다.
  setTimeout(() => res.status(201).json(order), 1500);
});
