import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, casePath, fmtTime, KIND_LABEL, VERDICT_LABEL, type IncidentRow } from '../api';

const PAGE_SIZE = 6;
const KIND_OPTIONS = Object.entries(KIND_LABEL);
const STATUS_OPTIONS = Object.entries(VERDICT_LABEL);

export default function IncidentList() {
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<IncidentRow[] | null>(null);
  const [error, setError] = useState('');
  const query = params.get('q') ?? '';
  const kind = params.get('kind') ?? '';
  const status = params.get('status') ?? '';
  const olderFirst = params.get('order') === 'oldest';

  useEffect(() => {
    let alive = true;
    let timer: number;
    const load = async () => {
      try {
        const next = await api.incidents();
        if (alive) { setRows(next); setError(''); }
      } catch (cause) {
        if (alive) setError(String(cause));
      } finally {
        if (alive) timer = window.setTimeout(load, 3000);
      }
    };
    void load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);

  const update = (key: string, value: string, replace = false) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next, { replace });
  };

  const data = rows ?? [];
  const term = query.trim().toLowerCase();
  const filtered = data.filter((row) =>
    (!kind || row.kind === kind) &&
    (!status || (row.lastRun?.verdict ?? 'unrun') === status) &&
    (!term || [row.id, row.title, row.url, row.userId, row.scenario].some((value) => value?.toLowerCase().includes(term))),
  ).sort((a, b) => olderFirst ? a.anchorTs - b.anchorTs : b.anchorTs - a.anchorTs);
  const lastPage = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageNumber = Number.parseInt(params.get('page') ?? '', 10) || 1;
  const page = Math.max(1, Math.min(lastPage, pageNumber));
  const start = (page - 1) * PAGE_SIZE;
  const pageRows = filtered.slice(start, start + PAGE_SIZE);
  const returnTo = params.size ? `/?${params.toString()}` : '/';

  return (
    <section className="incident-index" aria-labelledby="incident-list-title">
      <header className="page-heading">
        <h1 id="incident-list-title">사건 목록</h1>
        <div className="list-overview">
          {rows && <p>전체 {data.length}건 · 재현됨 {data.filter((row) => row.lastRun?.verdict === 'reproduced').length}건 · 미실행 {data.filter((row) => !row.lastRun).length}건</p>}
          <span className="live-indicator">3초마다 자동 갱신</span>
        </div>
      </header>
      <div className="incident-filters">
        <label className="incident-search">
          <span className="sr-only">사건 검색</span>
          <input type="search" value={query} placeholder="사건 ID, 제목, 발생 경로 검색" onChange={(event) => update('q', event.target.value, true)} />
          <img src="/media/search.svg" alt="" />
        </label>
        <select aria-label="사건 유형" value={kind} onChange={(event) => update('kind', event.target.value)}>
          <option value="">전체 유형</option>
          {KIND_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="재현 상태" value={status} onChange={(event) => update('status', event.target.value)}>
          <option value="">모든 재현 상태</option>
          {STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          <option value="unrun">미실행</option>
        </select>
        <select className="incident-sort" aria-label="사건 정렬" value={olderFirst ? 'oldest' : ''} onChange={(event) => update('order', event.target.value)}>
          <option value="">최근 발생순</option><option value="oldest">오래된 순</option>
        </select>
      </div>
      {error && <p className="callout warn" role="alert">사건을 갱신하지 못했습니다. {error}</p>}
      {!rows && !error && <p className="empty" role="status">사건을 불러오는 중…</p>}
      {rows && !data.length && <p className="empty">수집된 사건이 없습니다. <a href="http://localhost:5180">DemoShop</a>에서 문제를 신고해 보세요.</p>}
      {!!data.length && !filtered.length && <p className="empty" role="status">검색 조건에 맞는 사건이 없습니다.</p>}
      {!!pageRows.length && (
        <>
          <table className="table incident-table">
            <thead><tr>
              <th scope="col">사건 ID</th><th scope="col">문제</th><th scope="col">출처</th>
              <th scope="col">최근 재현</th><th scope="col">사용자</th><th scope="col">발생 시각</th>
            </tr></thead>
            <tbody>{pageRows.map((row) => {
              const verdict = row.lastRun?.verdict ?? 'unrun';
              const detail = `/incidents/${row.id}`;
              return (
                <tr key={row.id}>
                  <td className="incident-key"><Link to={detail} state={{ returnTo }}>{row.id}</Link></td>
                  <td className="incident-title">
                    <Link to={detail} state={{ returnTo }}>{row.title.replace(/^(사용자 신고|고객 문의):\s*/, '')}</Link>
                    <span className="incident-path" title={row.scenario}>{casePath(row.url)}</span>
                    {row.locate?.status === 'pending' && <span className="muted small">문제 시점 분석 중</span>}
                    {row.locate?.status === 'done' && row.locate.chosenTs && <span className="muted small">문제 시점 찾음</span>}
                  </td>
                  <td className="incident-kind">{KIND_LABEL[row.kind]}{row.source === 'simulated' && <span className="simulation-label">시뮬레이션</span>}</td>
                  <td className="incident-state"><span className={`incident-verdict ${verdict}`} title={row.runCount ? `실행 ${row.runCount}회` : undefined}>{row.lastRun ? VERDICT_LABEL[row.lastRun.verdict] : '미실행'}</span></td>
                  <td className="incident-user">{row.userId ? <Link to={`/users?q=${encodeURIComponent(row.userId)}`}>{row.userId}</Link> : <span className="muted">—</span>}</td>
                  <td className="incident-clock"><time dateTime={new Date(row.anchorTs).toISOString()} title={fmtTime(row.anchorTs)}>{fmtTime(row.anchorTs, true)}</time></td>
                </tr>
              );
            })}</tbody>
          </table>
          <div className="incident-pagination">
            <span>{filtered.length}건 중 {start + 1}–{start + pageRows.length}건</span>
            <nav aria-label="사건 목록 페이지">
              <button className="text-button" disabled={page === 1} onClick={() => update('page', String(page - 1))}>이전</button>
              <button className="text-button" disabled={page >= lastPage} onClick={() => update('page', String(page + 1))}>다음</button>
            </nav>
          </div>
        </>
      )}
    </section>
  );
}
