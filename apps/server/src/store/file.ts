/**
 * 파일 기반 저장소 (data/ 폴더). Supabase 설정이 없을 때 쓰는 기본값.
 *  - sessions/<id>.jsonl : rrweb 이벤트 (한 줄에 이벤트 하나)
 *  - db.json             : 세션 메타, 사건(incident), 실행 결과, AI 리포트
 * 서버 프로세스 하나가 메모리에 들고 있다가 파일로 쓴다. (서버 실행 중 db.json을 직접 고치면 덮어써짐)
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AiReport, Incident, RunResult, SessionMeta } from '@br/core';
import { safeId, type Store } from './types.ts';

interface DB {
  sessions: Record<string, SessionMeta>;
  incidents: Incident[];
  runs: Record<string, RunResult[]>;
  reports: Record<string, AiReport>;
}

export function createFileStore(dataDir: string): Store {
  const SESS_DIR = path.join(dataDir, 'sessions');
  const DB_FILE = path.join(dataDir, 'db.json');
  fs.mkdirSync(SESS_DIR, { recursive: true });

  const db: DB = fs.existsSync(DB_FILE)
    ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
    : { sessions: {}, incidents: [], runs: {}, reports: {} };

  let saveTimer: NodeJS.Timeout | undefined;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 1)), 200);
  }

  // 이전 버전은 동일 ID를 두 번 저장했다. 조회와 수정에 쓰던 첫 레코드를 보존한다.
  const uniqueIncidents = new Map<string, Incident>();
  for (const incident of db.incidents) {
    if (!uniqueIncidents.has(incident.id)) uniqueIncidents.set(incident.id, incident);
  }
  if (uniqueIncidents.size !== db.incidents.length) {
    db.incidents = [...uniqueIncidents.values()];
    save();
  }

  return {
    kind: 'file',

    async appendEvents(meta, events) {
      const id = safeId(meta.id);
      fs.appendFileSync(path.join(SESS_DIR, `${id}.jsonl`), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
      const s = db.sessions[id] ?? { ...meta, id, startedAt: events[0]?.timestamp ?? Date.now(), lastEventAt: 0, eventCount: 0 };
      s.eventCount += events.length;
      s.lastEventAt = Math.max(s.lastEventAt, ...events.map((e) => e.timestamp));
      s.startedAt = Math.min(s.startedAt, ...events.map((e) => e.timestamp));
      if (!s.firstUrl) {
        const meta4 = events.find((e) => e.type === 4);
        if (meta4) s.firstUrl = meta4.data.href;
      }
      if (meta.userId) s.userId = meta.userId; // 가장 최근에 로그인한 사용자
      db.sessions[id] = s;
      save();
    },

    async sessionsByUser(query, limit = 100) {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      return Object.values(db.sessions)
        .filter((s) => s.source !== 'replay' && s.userId?.toLowerCase().includes(q))
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, limit);
    },

    async incidentsBySessions(sessionIds) {
      const set = new Set(sessionIds);
      return db.incidents.filter((i) => set.has(i.sessionId));
    },

    async events(sessionId) {
      const file = path.join(SESS_DIR, `${safeId(sessionId)}.jsonl`);
      if (!fs.existsSync(file)) return [];
      return fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
        .sort((a, b) => a.timestamp - b.timestamp);
    },

    async session(id) {
      return db.sessions[safeId(id)];
    },

    async incidents() {
      return db.incidents.slice();
    },
    async incident(id) {
      return db.incidents.find((i) => i.id === id);
    },
    async addIncident(i) {
      db.incidents.push(i);
      save();
    },
    async updateIncident(i) {
      const idx = db.incidents.findIndex((x) => x.id === i.id);
      if (idx >= 0) db.incidents[idx] = i;
      save();
    },

    async runs(incidentId) {
      return db.runs[incidentId] ?? [];
    },
    async addRun(r) {
      (db.runs[r.incidentId] ??= []).push(r);
      save();
    },

    async report(incidentId) {
      return db.reports[incidentId];
    },
    async setReport(incidentId, r) {
      db.reports[incidentId] = r;
      save();
    },

    async clearAll() {
      db.sessions = {};
      db.incidents = [];
      db.runs = {};
      db.reports = {};
      for (const f of fs.readdirSync(SESS_DIR)) fs.unlinkSync(path.join(SESS_DIR, f));
      save();
    },
  };
}
