import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, casePath, fmtDuration, fmtTime, KIND_SHORT, type UserSessionRow } from '../api';

/**
 * 사용자 검색: 고객 문의가 들어오면 사용자 ID(이메일 등)로 그 사람의 세션을 찾아 바로 재생한다.
 * 🐞 신고 버튼을 누르지 않고 이메일·전화로 문의한 경우에도 세션을 찾을 수 있다.
 */
export default function UserSearch() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [rows, setRows] = useState<UserSessionRow[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setInput(q);
    if (!q.trim()) {
      setRows(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError('');
    api
      .sessionsByUser(q)
      .then((r) => alive && setRows(r))
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [q]);

  return (
    <div className="user-search-page">
      <header className="page-heading">
        <h1>사용자 검색</h1>
        <p>로그인한 사용자의 세션과 연결된 사건을 확인합니다.</p>
      </header>
      <form
        className="row gap"
        onSubmit={(e) => {
          e.preventDefault();
          setParams(input.trim() ? { q: input.trim() } : {});
        }}
      >
        <input
          className="search"
          type="search"
          aria-label="사용자 ID"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="사용자 ID (예: kim@demo.com, 일부만 입력해도 됨)"
        />
        <button className="primary" type="submit" disabled={!input.trim()}>
          검색
        </button>
      </form>
      <p className="muted small">
        로그인한 사용자의 세션만 찾을 수 있습니다. 로그인 전 기록도 같은 탭에서 이어서 로그인했다면 함께 연결됩니다.
      </p>

      {error && <div className="callout warn" role="alert">{error}</div>}
      {loading && <p className="empty" role="status">검색 중…</p>}
      {!loading && rows && rows.length === 0 && <p className="empty" role="status">"{q}"에 해당하는 세션이 없습니다.</p>}
      {!loading && rows && rows.length > 0 && (
        <section className="panel">
          <h2>세션 {rows.length}건</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="사용자 세션 목록">
            <table className="table">
              <thead>
                <tr>
                  <th>사용자</th>
                  <th>시작</th>
                  <th>길이</th>
                  <th>첫 페이지</th>
                  <th>이 세션의 사건</th>
                  <th>관련 작업</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td className="nowrap">{s.userId}</td>
                    <td className="nowrap">{fmtTime(s.startedAt)}</td>
                    <td className="nowrap">{fmtDuration(s.lastEventAt - s.startedAt)}</td>
                    <td className="small">{s.firstUrl ? casePath(s.firstUrl) : '—'}</td>
                    <td>
                      {s.incidents.length === 0 ? (
                        <span className="muted small">없음</span>
                      ) : (
                        s.incidents.map((i) => (
                          <div key={i.id} className="small">
                            <span className={`badge ${i.kind}`}>{KIND_SHORT[i.kind]}</span>
                            <Link to={`/incidents/${i.id}`}>{i.id}</Link> {i.title}
                          </div>
                        ))
                      )}
                    </td>
                    <td className="nowrap">
                      <Link to={`/sessions/${s.id}`}>▶ 세션 재생</Link>
                      <br />
                      <Link className="small" to={`/inquiry?q=${encodeURIComponent(s.userId ?? "")}`}>문의 추적 →</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
