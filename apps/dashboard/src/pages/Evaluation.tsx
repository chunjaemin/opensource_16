import type { RunMode } from '@br/core';
import { useEffect, useState } from 'react';
import { api, MODE_LABEL, type StatRow } from '../api';

const MODES: RunMode[] = ['fast', 'timed', 'latency'];
const pct = (a: number, b: number) => (b ? `${a}/${b} (${Math.round((a / b) * 100)}%)` : '-');

export default function Evaluation() {
  const [rows, setRows] = useState<StatRow[]>([]);
  const [progress, setProgress] = useState('');

  const load = () => api.stats().then(setRows);
  useEffect(() => {
    load();
  }, []);

  const runAll = async () => {
    const list = (await api.incidents()).filter((i) => i.source !== 'replay');
    let n = 0;
    for (const inc of list) {
      for (const m of MODES) {
        setProgress(`${++n}/${list.length * MODES.length} 실행 중 — ${inc.id} (${MODE_LABEL[m]})`);
        await api.run(inc.id, m, false);
      }
      await load();
    }
    setProgress('완료');
  };

  return (
    <div className="panel">
      <div className="row">
        <h2>평가 지표</h2>
        <span className="spacer" />
        <button className="primary" onClick={runAll} disabled={!!progress && progress !== '완료'}>
          모든 사건 × 3개 모드 일괄 재현
        </button>
      </div>
      {progress && <div className="small muted">{progress}</div>}
      <p className="small muted">
        테스트 생성률 = 클릭/입력 단계가 1개 이상 추출된 사건 비율 · 재현률 = 모드별 최근 실행 중 “재현 성공” 비율 · 이벤트 정제 = 구간 내 rrweb 이벤트 수 → 단계 수
      </p>
      <table className="table">
        <thead>
          <tr>
            <th>시나리오</th>
            <th>사건</th>
            <th>테스트 생성률</th>
            <th>이벤트 → 단계</th>
            <th>선택자 일치율</th>
            {MODES.map((m) => <th key={m}>재현률: {MODE_LABEL[m]}</th>)}
            <th>자동 재현 시간</th>
            <th>수동 재현 시간</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.scenario}>
              <td className="nowrap">{r.scenario}</td>
              <td>{r.incidents}</td>
              <td>{pct(r.generated, r.incidents)}</td>
              <td>{r.avgRawEvents} → {r.avgSteps}</td>
              <td>{r.selectorAgreement === null ? '-' : `${r.selectorAgreement}%`}</td>
              {MODES.map((m) => <td key={m}>{pct(r.byMode[m].reproduced, r.byMode[m].runs)}</td>)}
              <td>{r.byMode.timed.avgSec ?? r.byMode.fast.avgSec ?? '-'}초</td>
              <td>{r.manualAvgSec === null ? <span className="muted">미입력</span> : `${r.manualAvgSec}초`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="muted">데이터가 없습니다. <code>pnpm simulate</code>로 시나리오 세션을 만들어 보세요.</p>}
    </div>
  );
}
