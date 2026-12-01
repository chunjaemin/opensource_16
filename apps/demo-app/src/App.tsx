import { identifyUser, openReportWidget } from '@br/recorder';
import { useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';

interface LoginUser {
  name: string;
  userId: string;
}

const USER_STORAGE = 'demo_user';
const loadUser = (): LoginUser | null => {
  try {
    return JSON.parse(localStorage.getItem(USER_STORAGE) || 'null');
  } catch {
    return null;
  }
};

interface Product {
  id: number;
  name: string;
  price: number;
  description?: string;
}

interface CartItem {
  productId: number;
  qty: number;
}

interface DemoOrder {
  id: string;
  checkoutId: string;
  items: { productId: number; qty: number; name: string; price: number }[];
  total: number;
}

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const PRODUCT_PHOTOS: Readonly<Record<number, string>> = {
  1: 'basic-shirt',
  2: 'wide-jeans',
  3: 'knit-sweater',
  4: 'check-shirt',
  5: 'canvas-sneakers',
};

function ProductPhoto({ product, large = false }: { product?: Product; large?: boolean }) {
  const photo = product && PRODUCT_PHOTOS[product.id];
  return (
    <div className={`thumb${large ? ' big' : ''}`} aria-hidden="true">
      {photo && <img src={`/media/${photo}.jpg`} alt="" loading={large ? 'eager' : 'lazy'} />}
    </div>
  );
}

export default function App() {
  const [cartCount, setCartCount] = useState(0);
  const [user, setUser] = useState<LoginUser | null>(loadUser);

  // 로그인 상태를 수집 SDK에 알린다 → 이후 기록에 사용자 ID가 붙는다
  useEffect(() => {
    identifyUser(user?.userId ?? null);
  }, [user]);

  useEffect(() => {
    let active = true;
    fetch('/api/cart')
      .then((r) => { if (!r.ok) throw new Error('cart'); return r.json(); })
      .then((items: CartItem[]) => {
        if (active) setCartCount(items.reduce((sum, item) => sum + item.qty, 0));
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const login = (u: LoginUser) => {
    localStorage.setItem(USER_STORAGE, JSON.stringify(u));
    setUser(u);
  };
  const logout = () => {
    localStorage.removeItem(USER_STORAGE);
    setUser(null);
  };

  return (
    <div className="shop">
      <header className="shop-header">
        <div className="shop-top">
          <Link to="/" className="logo">DemoShop</Link>
          <nav className="shop-nav" aria-label="쇼핑몰">
            <NavLink to="/" end>상품</NavLink>
            <NavLink to="/search">검색</NavLink>
            <NavLink to="/orders">주문 내역</NavLink>
          </nav>
          <div className="shop-account">
            <Link to="/search" className="shop-search-icon" aria-label="상품 찾기">
              <img src="/media/search.svg" alt="" />
            </Link>
            {user ? (
              <>
                <span className="user">{user.name}님</span>
                <button type="button" className="linklike" onClick={logout}>로그아웃</button>
              </>
            ) : (
              <Link className="linklike" to="/login">로그인</Link>
            )}
            <Link to="/cart" className="cart" data-testid="cart-count">장바구니 {cartCount}</Link>
          </div>
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/search" element={<Search />} />
          <Route path="/login" element={<Login onLogin={login} />} />
          <Route path="/cart" element={<CartPage onChanged={setCartCount} />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/products/:id" element={<ProductPage onAdded={setCartCount} />} />
        </Routes>
      </main>
    </div>
  );
}

function ProductCard({ p }: { p: Product }) {
  return (
    <Link to={`/products/${p.id}`} className="card" aria-label={`👕 ${p.name} ${won(p.price)}`}>
      <ProductPhoto product={p} />
      <div className="name">{p.name}</div>
      <div className="price">{won(p.price)}</div>
    </Link>
  );
}

function Home() {
  const [list, setList] = useState<Product[]>([]);
  useEffect(() => {
    fetch('/api/products').then((r) => r.json()).then(setList);
  }, []);
  return (
    <>
      <div className="shop-heading">
        <h1>상품 둘러보기</h1>
        <Link className="linklike" to="/search">상품 검색</Link>
      </div>
      <div className="catalog-heading"><strong>전체 상품</strong><span>{list.length}개</span></div>
      <div className="grid">{list.map((p) => <ProductCard key={p.id} p={p} />)}</div>
      <footer className="shop-footer"><strong>DemoShop</strong><span>테스트 쇼핑몰</span></footer>
    </>
  );
}

/** [버그 2] 검색어를 이스케이프 없이 정규식으로 사용 → '(' 등 입력 시 SyntaxError */
function Search() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Product[] | null>(null);

  const onSearch = () => {
    const pattern = new RegExp(query, 'i'); // BUG: 사용자 입력을 그대로 정규식으로 사용
    fetch(`/api/search?q=${encodeURIComponent(query)}`)
      .then((r) => r.json())
      // [버그 6] 최신 요청인지 확인하지 않고 응답을 반영한다.
      // 늦게 도착한 이전 응답이 최신 검색 결과를 덮어쓸 수 있다.
      .then((data: Product[]) => setResults(data.filter((p) => pattern.test(p.name))));
  };

  return (
    <>
      <h1>상품 검색</h1>
      <form className="search-form" onSubmit={(event) => { event.preventDefault(); onSearch(); }}>
        <label className="sr-only" htmlFor="q">검색어</label>
        <input id="q" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="예: 셔츠" />
        <button className="primary" type="submit">검색</button>
      </form>
      <p data-testid="search-result-count" className="search-result-count" role="status">
        {results === null ? '' : `검색 결과 ${results.length}건`}
      </p>
      {results?.length === 0 && (
        <div className="shop-empty">
          <strong>검색 결과가 없습니다</strong>
          <p>다른 상품 이름으로 검색해 보세요.</p>
        </div>
      )}
      <div className="grid">{results?.map((p) => <ProductCard key={p.id} p={p} />)}</div>
    </>
  );
}

/** [버그 1] 서버가 '+'가 포함된 이메일에 500을 반환 */
function Login({ onLogin }: { onLogin: (u: LoginUser) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const navigate = useNavigate();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (res.status >= 500) {
      setMessage('일시적인 서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error);
      return;
    }
    onLogin({ name: data.name, userId: data.userId });
    navigate('/');
  };

  return (
    <section className="login-page">
      <h1>로그인</h1>
      <form className="form" onSubmit={submit}>
        <label htmlFor="email">이메일</label>
        {/* data-mask="shape": 개인정보는 가리되 '+', '@' 같은 형태는 보존 */}
        <input id="email" type="email" data-mask="shape" value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="password">비밀번호</label>
        <input id="password" type="password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button className="primary" type="submit">로그인</button>
        <div data-testid="login-message" className={message ? 'shop-error' : undefined} role="status">{message}</div>
        <div className="demo-account"><strong>시연용 계정</strong><code>tester@demo.com / test1234</code></div>
      </form>
    </section>
  );
}

/**
 * [버그 3] 상품 정보 로딩 전에도 '장바구니 담기'가 활성화 → product가 undefined면 TypeError
 * [버그 4] 쿠폰 API가 할인율을 퍼센트(10)로 반환 → 최종 가격이 0원으로 표시 (오류 없음)
 */
function ProductPage({ onAdded }: { onAdded: (n: number) => void }) {
  const { id } = useParams();
  const [product, setProduct] = useState<Product>();
  const [coupon, setCoupon] = useState('');
  const [discount, setDiscount] = useState(0);
  const [couponMsg, setCouponMsg] = useState('');
  const [couponInvalid, setCouponInvalid] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [deliveryOverlay, setDeliveryOverlay] = useState(false);

  const openDelivery = () => {
    setDeliveryOverlay(true);
    setDeliveryOpen(true);
  };
  const confirmDelivery = () => {
    setDeliveryOpen(false);
    setDeliveryOverlay(false);
  };
  const closeDelivery = () => {
    setDeliveryOpen(false);
    // [버그 7] X로 닫으면 모달만 사라지고 투명한 오버레이가 남아 클릭을 가로챈다.
    // setDeliveryOverlay(false) 누락
  };

  useEffect(() => {
    setProduct(undefined);
    setDeliveryOpen(false);
    setDeliveryOverlay(false);
    fetch(`/api/products/${id}`).then((r) => r.json()).then(setProduct);
  }, [id]);

  const addToCart = async () => {
    // BUG: 로딩 중인지 확인하지 않음
    const productId = product!.id;
    const res = await fetch('/api/cart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId }),
    });
    const cart: { qty: number }[] = await res.json();
    onAdded(cart.reduce((s, c) => s + c.qty, 0));
  };

  const applyCoupon = async () => {
    setCouponMsg('');
    setCouponInvalid(false);
    const res = await fetch('/api/coupon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: coupon }),
    });
    if (!res.ok) {
      setCouponInvalid(true);
      setCouponMsg('유효하지 않은 쿠폰입니다.');
      return;
    }
    const data = await res.json();
    setDiscount(data.discount); // BUG: 0.1이어야 하는데 10이 들어옴
    setCouponMsg(`쿠폰 ${data.code} 적용됨`);
  };

  const finalPrice = product ? Math.max(0, Math.round(product.price * (1 - discount))) : 0;

  return (
    <>
      <nav className="shop-breadcrumb" aria-label="현재 위치">
        <Link to="/">전체 상품</Link>{product && <span>› {product.name}</span>}
      </nav>
      <div className="detail">
        <ProductPhoto product={product} large />
        <section className="product-info" aria-busy={!product}>
        {product?.id === 2 && <span className="product-tag">인디고</span>}
        <h1 data-testid="product-name">{product ? product.name : '불러오는 중…'}</h1>
        {product?.description && <p className="muted">{product.description}</p>}
        <div className="purchase">
          <div className="price-line">
            정가 <span data-testid="original-price">{product ? won(product.price) : '-'}</span>
          </div>
          <div className="price-line strong">
            결제 금액 <span data-testid="final-price" className={product && finalPrice === 0 ? 'price-warning' : undefined}>{product ? won(finalPrice) : '-'}</span>
          </div>
          <div className="coupon">
            <label htmlFor="coupon">쿠폰 코드</label>
            <div className="coupon-controls">
              <input id="coupon" value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="WELCOME10" aria-invalid={couponInvalid} />
              <button className="primary" onClick={applyCoupon}>쿠폰 적용</button>
            </div>
            <div data-testid="coupon-message" className={couponInvalid ? 'coupon-error' : 'coupon-status'} role="status">{couponMsg}</div>
          </div>
          <button className="primary product-cart" data-testid="add-to-cart" onClick={addToCart}>장바구니 담기</button>
        </div>
        <button type="button" className="linklike delivery-trigger" onClick={openDelivery}>배송 안내</button>
        {document.querySelector('[data-br-open]') && (
          <button type="button" data-br-widget="" className="linklike product-report" onClick={openReportWidget}>결제 금액에 문제 신고</button>
        )}
        </section>
      </div>
      {deliveryOverlay && (
        <div className={`delivery-overlay${deliveryOpen ? ' is-open' : ''}`}
          data-testid="delivery-overlay" aria-hidden="true" />
      )}
      {deliveryOpen && (
        <section className="delivery-modal" role="dialog" aria-label="배송 안내" aria-modal="true"
          onKeyDown={(event) => { if (event.key === 'Escape') confirmDelivery(); }}>
          <div className="delivery-modal-heading">
            <h2>배송 안내</h2>
            <button type="button" className="delivery-close" aria-label="배송 안내 닫기" onClick={closeDelivery}>×</button>
          </div>
          <p>일반 배송은 주문 후 영업일 기준 2~3일 정도 소요됩니다.</p>
          <p className="muted">배송비 3,000원 · 50,000원 이상 무료 배송</p>
          <button type="button" className="primary" onClick={confirmDelivery} autoFocus>확인</button>
        </section>
      )}
    </>
  );
}

/** 장바구니 관리 — 정상 동작을 기준으로 이후 버그 시나리오를 추가한다. */
function CartPage({ onChanged }: { onChanged: (n: number) => void }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const read = async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('조회 실패');
      return response.json();
    };
    Promise.all([read('/api/cart'), read('/api/products')])
      .then(([cart, catalog]: [CartItem[], Product[]]) => {
        if (!active) return;
        setItems(cart);
        setProducts(catalog);
        onChanged(cart.reduce((sum, item) => sum + item.qty, 0));
      })
      .catch(() => { if (active) setError('장바구니를 불러오지 못했습니다.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [onChanged]);

  const updateQuantity = async (productId: number, qty: number) => {
    if (busy || qty < 0) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/cart/${productId}`, {
        method: qty === 0 ? 'DELETE' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        ...(qty === 0 ? {} : { body: JSON.stringify({ qty }) }),
      });
      if (!response.ok) throw new Error('변경 실패');
      const cart: CartItem[] = await response.json();
      setItems(cart);
      // [버그 5] 삭제 성공 후 상단 장바구니 수량 갱신 누락 (stale state).
      // 수량 변경(PATCH)은 정상적으로 반영되지만 삭제(DELETE)는 목록만 갱신된다.
      if (qty !== 0) onChanged(cart.reduce((sum, item) => sum + item.qty, 0));
    } catch {
      setError('장바구니를 변경하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };

  const count = items.reduce((sum, item) => sum + item.qty, 0);
  const total = items.reduce((sum, item) =>
    sum + (products.find((product) => product.id === item.productId)?.price ?? 0) * item.qty, 0);

  return (
    <section className="cart-page">
      <div className="shop-heading">
        <h1>장바구니</h1>
        <Link className="linklike" to="/">쇼핑 계속하기</Link>
      </div>
      {error && <p className="shop-error" role="alert">{error}</p>}
      {loading ? <p role="status">불러오는 중…</p> : (
        <>
          {!error && items.length === 0 && <div className="shop-empty">장바구니가 비어 있습니다.</div>}
          <div className="cart-layout">
            <div className="cart-items">
              {items.map((item) => {
                const product = products.find((p) => p.id === item.productId);
                return (
                  <article className="cart-item" key={item.productId} data-testid={`cart-item-${item.productId}`}>
                    <ProductPhoto product={product} />
                    <div>
                      <Link className="name" to={`/products/${item.productId}`}>{product?.name ?? `상품 ${item.productId}`}</Link>
                      <div className="price">{product ? won(product.price) : '-'}</div>
                      <div className="cart-controls">
                        <button type="button" aria-label="수량 감소" disabled={busy || item.qty <= 1} onClick={() => updateQuantity(item.productId, item.qty - 1)}>−</button>
                        <span data-testid={`cart-qty-${item.productId}`}>{item.qty}</span>
                        <button type="button" aria-label="수량 증가" disabled={busy} onClick={() => updateQuantity(item.productId, item.qty + 1)}>+</button>
                        <button type="button" className="linklike" disabled={busy} onClick={() => updateQuantity(item.productId, 0)}>삭제</button>
                      </div>
                    </div>
                    <strong>{product ? won(product.price * item.qty) : '-'}</strong>
                  </article>
                );
              })}
            </div>
            <aside className="cart-summary">
              <h2>주문 요약</h2>
              <div className="price-line">전체 상품 수량 <strong data-testid="cart-total-qty">{count}개</strong></div>
              <div className="price-line strong">총 상품 금액 <span data-testid="cart-total-price">{won(total)}</span></div>
              {count > 0 && !busy && !error && <Link className="checkout-link" to="/checkout">주문 페이지로 이동</Link>}
            </aside>
          </div>
        </>
      )}
    </section>
  );
}


async function readDemoData<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('조회 실패');
  return res.json();
}

function CheckoutPage() {
  const [checkoutId] = useState(() => crypto.randomUUID());
  const [items, setItems] = useState<CartItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(0);
  const [completed, setCompleted] = useState<DemoOrder[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([readDemoData<CartItem[]>('/api/cart'), readDemoData<Product[]>('/api/products')])
      .then(([cart, catalog]) => { if (active) { setItems(cart); setProducts(catalog); } })
      .catch(() => { if (active) setError('주문 정보를 불러오지 못했습니다.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const total = items.reduce((sum, item) =>
    sum + (products.find((p) => p.id === item.productId)?.price ?? 0) * item.qty, 0);

  const placeOrder = async () => {
    if (loading || !items.length || completed.length > 0) return;
    // [버그 8] pending 상태를 확인하지 않아 응답 전 연속 클릭이 모두 전송된다.
    setPending((n) => n + 1);
    setError('');
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkoutId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '주문 실패');
      setCompleted((prev) => [...prev, data as DemoOrder]);
    } catch (e) {
      setError(e instanceof Error ? e.message : '주문 실패');
    } finally {
      setPending((n) => n - 1);
    }
  };

  return (
    <section className="checkout-page">
      <div className="shop-heading"><h1>주문 및 결제</h1><Link className="linklike" to="/cart">장바구니로 돌아가기</Link></div>
      <p className="muted">테스트 주문입니다. 실제 결제 및 배송은 진행되지 않습니다. 주문 후 장바구니는 유지됩니다.</p>
      {error && <p className="shop-error" role="alert">{error}</p>}
      {loading ? <p role="status">불러오는 중…</p> : (
        <div className="cart-layout">
          <div>
            {items.length === 0 && <div className="shop-empty">장바구니가 비어 있습니다.</div>}
            {items.map((item) => {
              const product = products.find((p) => p.id === item.productId);
              return <article className="cart-item" key={item.productId}>
                <ProductPhoto product={product} />
                <div><strong>{product?.name ?? `상품 ${item.productId}`}</strong><p className="muted">수량 {item.qty}개</p></div>
                <strong>{product ? won(product.price * item.qty) : '-'}</strong>
              </article>;
            })}
            <div className="checkout-details"><h2>배송 및 결제 정보</h2><p>배송지: 테스트용 주소 (개인정보 입력 없음)</p><p>결제 방법: 데모 결제</p></div>
          </div>
          <aside className="cart-summary">
            <h2>주문 요약</h2>
            <div className="price-line strong">총 주문 금액 <span data-testid="checkout-total">{won(total)}</span></div>
            <button className="primary checkout-submit" type="button" data-testid="place-order"
              disabled={items.length === 0 || completed.length > 0 || (Boolean(error) && products.length === 0)} onClick={placeOrder}>주문하기</button>
            <p role="status" className="muted">{pending > 0 ? '주문 처리 중…' : completed.length > 0 ? '주문 처리 완료' : ''}</p>
            {completed.length > 0 && <Link className="checkout-link" to="/orders">주문 내역 확인</Link>}
          </aside>
        </div>
      )}
    </section>
  );
}

function OrdersPage() {
  const [orders, setOrders] = useState<DemoOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    readDemoData<DemoOrder[]>('/api/orders')
      .then((data) => { if (active) setOrders(data); })
      .catch(() => { if (active) setError('주문 내역을 불러오지 못했습니다.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return (
    <section className="orders-page">
      <div className="shop-heading"><h1>주문 내역</h1><Link className="linklike" to="/">쇼핑 계속하기</Link></div>
      {error && <p className="shop-error" role="alert">{error}</p>}
      {loading ? <p role="status">불러오는 중…</p> : !error && <>
        <div className="catalog-heading"><strong>전체 주문</strong><span data-testid="order-count">{orders.length}건</span></div>
        {orders.length === 0 && <div className="shop-empty">아직 주문 내역이 없습니다.</div>}
        <div className="order-list">
          {orders.map((order) => <article className="order-row" key={order.id} data-testid={`order-row-${order.id}`}>
            <strong>{order.id}</strong>
            <div>{order.items.map((item) => <p key={item.productId}>{item.name} × {item.qty}개</p>)}</div>
            <strong>{won(order.total)}</strong>
          </article>)}
        </div>
        <div className="price-line strong">전체 주문 금액 <span data-testid="orders-total">{won(orders.reduce((sum, order) => sum + order.total, 0))}</span></div>
      </>}
    </section>
  );
}
