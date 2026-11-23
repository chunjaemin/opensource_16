/**
 * 파일 기반 저장소 (data/ 폴더).
 *  - sessions/<id>.jsonl : rrweb 이벤트 (한 줄에 이벤트 하나)
 *  - db.json             : 세션 메타, 사건(incident), 실행 결과, AI 리포트
 * 학습·시연용으로 충분하며, 필요하면 SQLite/Postgres로 교체할 수 있게 인터페이스를 분리했다.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AiReport, Incident, RREvent, RunResult, SessionMeta } from '@br/core';

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');
const SESS_DIR = path.join(DATA_DIR, 'sessions');
const DB_FILE = path.join(DATA_DIR, 'db.json');
fs.mkdirSync(SESS_DIR, { recursive: true });

interface DB {
  sessions: Record<string, SessionMeta>;
  incidents: Incident[];
  runs: Record<string, RunResult[]>;
  reports: Record<string, AiReport>;
}

const db: DB = fs.existsSync(DB_FILE)
  ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
  : { sessions: {}, incidents: [], runs: {}, reports: {} };

let saveTimer: NodeJS.Timeout | undefined;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 1)), 200);
}

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '');

export const store = {
  appendEvents(meta: Omit<SessionMeta, 'startedAt' | 'lastEventAt' | 'eventCount'>, events: RREvent[]) {
    const id = safeId(meta.id);
    const file = path.join(SESS_DIR, `${id}.jsonl`);
    fs.appendFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
    const s = db.sessions[id] ?? { ...meta, id, startedAt: events[0]?.timestamp ?? Date.now(), lastEventAt: 0, eventCount: 0 };
    s.eventCount += events.length;
    s.lastEventAt = Math.max(s.lastEventAt, ...events.map((e) => e.timestamp));
    s.startedAt = Math.min(s.startedAt, ...events.map((e) => e.timestamp));
    if (!s.firstUrl) {
      const meta4 = events.find((e) => e.type === 4);
      if (meta4) s.firstUrl = meta4.data.href;
    }
    db.sessions[id] = s;
    save();
  },

  events(sessionId: string): RREvent[] {
    const file = path.join(SESS_DIR, `${safeId(sessionId)}.jsonl`);
    if (!fs.existsSync(file)) return [];
    return fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as RREvent)
      .sort((a, b) => a.timestamp - b.timestamp);
  },

  session: (id: string) => db.sessions[safeId(id)],
  incidents: () => db.incidents,
  incident: (id: string) => db.incidents.find((i) => i.id === id),

  addIncident(i: Incident) {
    db.incidents.push(i);
    save();
  },
  updateIncident(i: Incident) {
    save();
    return i;
  },

  runs: (incidentId: string) => db.runs[incidentId] ?? [],
  addRun(r: RunResult) {
    (db.runs[r.incidentId] ??= []).push(r);
    save();
  },

  report: (incidentId: string) => db.reports[incidentId],
  setReport(incidentId: string, r: AiReport) {
    db.reports[incidentId] = r;
    save();
  },

  clearAll() {
    db.sessions = {};
    db.incidents = [];
    db.runs = {};
    db.reports = {};
    for (const f of fs.readdirSync(SESS_DIR)) fs.unlinkSync(path.join(SESS_DIR, f));
    save();
  },
};
