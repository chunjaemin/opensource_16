import { identifyUser } from '@br/recorder';
import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';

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

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;

export default function App() {
  const [cartCount, setCartCount] = useState(0);
  const [user, setUser] = useState<LoginUser | null>(loadUser);

  // 로그인 상태를 수집 SDK에 알린다 → 이후 기록에 사용자 ID가 붙는다
  useEffect(() => {
    identifyUser(user?.userId ?? null);
  }, [user]);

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
      <div className="announcement">EVERYDAY ESSENTIALS · 매일을 위한 편안한 옷</div>
      <header>
        <Link to="/" className="logo"><span className="brand-mark" aria-hidden="true">DEMO<br/>SHOP</span><span>DemoShop</span></Link>
        <nav>
          <Link to="/">홈</Link>
          <Link to="/search">검색</Link>
          {user ? (
            <>
              <span className="user">{user.name}님</span>
              <button type="button" className="linklike" onClick={logout}>로그아웃</button>
            </>
          ) : (
            <Link to="/login">로그인</Link>
          )}
          <span className="cart" data-testid="cart-count">장바구니 {cartCount}</span>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/search" element={<Search />} />
          <Route path="/login" element={<Login onLogin={login} />} />
          <Route path="/products/:id" element={<ProductPage onAdded={setCartCount} />} />
        </Routes>
      </main>
      <footer className="shop-footer"><strong>DemoShop</strong><p>일상을 위한 베이직웨어</p><small>웹 오류 분석 프로젝트용 데모 스토어 · 실제 결제 없음</small></footer>
    </div>
  );
}

function ProductArt({ id, big = false }: { id: number; big?: boolean }) {
  return <div className={`thumb${big ? ' big' : ''}`}><img src={`/images/product-${id >= 1 && id <= 5 ? id : 1}.svg`} alt="" /></div>;
}

function ProductCard({ p }: { p: Product }) {
  return (
    <Link to={`/products/${p.id}`} className="card">
      <ProductArt id={p.id} />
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
      <section className="hero">
        <div className="hero-copy"><span className="eyebrow">DAILY COLLECTION / 01</span><h1>매일 입는 옷,<br/>매일의 편안함.</h1><p>기본에 충실한 디자인. 당신의 일상을 채우는 베이직웨어.</p><a className="hero-cta" href="#recommendations">상품 둘러보기</a></div>
        <div className="hero-art"><ProductArt id={1} /><ProductArt id={2} /></div>
      </section>
      <section className="collection-heading" id="recommendations"><div><span className="eyebrow">ESSENTIAL PICKS</span><h1>오늘의 추천 상품</h1></div><span className="muted">{list.length}개 상품</span></section>
      <div className="grid">{list.map((p) => <ProductCard key={p.id} p={p} />)}</div>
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
      .then((data: Product[]) => setResults(data.filter((p) => pattern.test(p.name))));
  };

  return (
    <>
      <h1>상품 검색</h1>
      <div className="row">
        <label htmlFor="q">검색어</label>
        <input id="q" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="예: 셔츠" />
        <button onClick={onSearch}>검색</button>
      </div>
      <div data-testid="search-result-count" className="muted">
        {results === null ? '' : `검색 결과 ${results.length}건`}
      </div>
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
    <>
      <h1>로그인</h1>
      <form className="form" onSubmit={submit}>
        <label htmlFor="email">이메일</label>
        {/* data-mask="shape": 개인정보는 가리되 '+', '@' 같은 형태는 보존 */}
        <input id="email" type="email" data-mask="shape" value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="password">비밀번호</label>
        <input id="password" type="password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit">로그인</button>
        <div data-testid="login-message" className="error">{message}</div>
        <div className="muted">시연용 계정: tester@demo.com / test1234</div>
      </form>
    </>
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

  useEffect(() => {
    setProduct(undefined);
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
    const res = await fetch('/api/coupon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: coupon }),
    });
    if (!res.ok) {
      setCouponMsg('유효하지 않은 쿠폰입니다.');
      return;
    }
    const data = await res.json();
    setDiscount(data.discount); // BUG: 0.1이어야 하는데 10이 들어옴
    setCouponMsg(`쿠폰 ${data.code} 적용됨`);
  };

  const finalPrice = product ? Math.max(0, Math.round(product.price * (1 - discount))) : 0;

  return (
    <div className="detail">
      <ProductArt id={Number(id)} big />
      <div>
        <h1 data-testid="product-name">{product ? product.name : '불러오는 중…'}</h1>
        <p className="muted">{product?.description}</p>
        <div className="price-line">
          정가 <span data-testid="original-price">{product ? won(product.price) : '-'}</span>
        </div>
        <div className="price-line strong">
          결제 금액 <span data-testid="final-price">{product ? won(finalPrice) : '-'}</span>
        </div>
        <button className="primary" data-testid="add-to-cart" onClick={addToCart}>장바구니 담기</button>

        <div className="coupon">
          <label htmlFor="coupon">쿠폰 코드</label>
          <input id="coupon" value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="WELCOME10" />
          <button onClick={applyCoupon}>쿠폰 적용</button>
          <div data-testid="coupon-message" className="muted">{couponMsg}</div>
        </div>
      </div>
    </div>
  );
}
