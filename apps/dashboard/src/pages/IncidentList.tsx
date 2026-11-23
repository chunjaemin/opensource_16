import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtTime, KIND_LABEL, VERDICT_LABEL, type IncidentRow } from '../api';

export default function IncidentList() {
  const [rows, setRows] = useState<IncidentRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .incidents()
        .then((r) => alive && (setRows(r), setError('')))
        .catch((e) => alive && setError(String(e)));
    load();
    const t = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (error) return <div className="panel error">서버에 연결할 수 없습니다: {error}</div>;
  if (!rows) return <div className="panel">불러오는 중…</div>;

  return (
    <div className="panel">
      <h2>사건 목록 <span className="muted small">(3초마다 자동 갱신)</span></h2>
      {rows.length === 0 ? (
        <p className="muted">
          아직 수집된 오류가 없습니다. <a href="http://localhost:5180" target="_blank" rel="noreferrer">데모 앱</a>에서 버그를 일으켜 보거나{' '}
          <code>pnpm simulate</code>를 실행하세요.
        </p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>시각</th>
              <th>유형</th>
              <th>내용</th>
              <th>사용자</th>
              <th>시나리오</th>
              <th>최근 재현</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/incidents/${r.id}`}>{r.id}</Link></td>
                <td className="nowrap">{fmtTime(r.anchorTs)}</td>
                <td>
                  <span className={`badge ${r.kind}`}>{KIND_LABEL[r.kind]}</span>
                  {r.source === 'simulated' && <span className="badge sim">시뮬레이션</span>}
                </td>
                <td>
                  <Link to={`/incidents/${r.id}`}>{r.title}</Link>
                  {r.locate?.status === 'pending' && <span className="muted small"> · 🎯 AI가 문제 시점 분석 중…</span>}
                  {r.locate?.status === 'done' && r.locate.chosenTs && <span className="muted small"> · 🎯 문제 시점 찾음</span>}
                </td>
                <td className="nowrap small">{r.userId ? <Link to={`/users?q=${encodeURIComponent(r.userId)}`}>{r.userId}</Link> : <span className="muted">-</span>}</td>
                <td className="nowrap">{r.scenario}</td>
                <td className="nowrap">{r.lastRun ? `${VERDICT_LABEL[r.lastRun.verdict]} (${r.runCount}회)` : <span className="muted">미실행</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
