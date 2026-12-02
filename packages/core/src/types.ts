/**
 * Bug Replay 공통 타입.
 * Recorder(브라우저) · Server · Pipeline · Runner · Dashboard가 모두 이 타입을 공유한다.
 */

/** rrweb 이벤트 (필요한 필드만 느슨하게 정의) */
export interface RREvent {
  type: number;
  data: any;
  timestamp: number;
}

/** rrweb EventType / IncrementalSource / MouseInteractions / NodeType 숫자값 */
export const EventType = {
  DomContentLoaded: 0,
  Load: 1,
  FullSnapshot: 2,
  IncrementalSnapshot: 3,
  Meta: 4,
  Custom: 5,
} as const;

export const IncrementalSource = {
  Mutation: 0,
  MouseMove: 1,
  MouseInteraction: 2,
  Scroll: 3,
  ViewportResize: 4,
  Input: 5,
} as const;

export const MouseInteractions = { Click: 2 } as const;

export const NodeType = {
  Document: 0,
  DocumentType: 1,
  Element: 2,
  Text: 3,
  CDATA: 4,
  Comment: 5,
} as const;

/** Recorder가 남기는 커스텀 이벤트 태그 */
export const Tags = {
  action: 'br:action',
  nav: 'br:nav',
  error: 'br:error',
  net: 'br:net',
  report: 'br:report',
  identify: 'br:identify',
} as const;

/** 기록 시점에 Recorder가 계산한 요소 단서 (선택자 생성용) */
export interface ElementHint {
  tag: string;
  testId?: string;
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  type?: string;
  id?: string;
  css?: string;
}

/** 입력값 마스킹 정책 */
export type MaskPolicy = 'none' | 'shape' | 'secret';

export interface ActionPayload {
  kind: 'click' | 'input';
  nodeId: number;
  hint: ElementHint;
  /** input일 때 값. secret 정책이면 null */
  value?: string | null;
  mask?: MaskPolicy;
  /** secret 정책일 때 테스트 픽스처 키 (예: password) */
  secretKey?: string;
  url: string;
}

export interface NavPayload {
  kind: 'load' | 'push' | 'replace' | 'pop';
  url: string;
}

export interface ErrorPayload {
  kind: 'js' | 'promise' | 'http';
  name?: string;
  message: string;
  stack?: string;
  method?: string;
  url?: string;
  status?: number;
  /** 오류가 발생한 페이지 URL */
  page?: string;
}

export interface NetPayload {
  method: string;
  url: string;
  status: number;
  duration: number;
}

export interface ReportPayload {
  text: string;
  url: string;
}

/** 재현 판정에 쓰는 오류 서명 */
export type Signal =
  | { kind: 'js'; name: string; message: string; stack?: string; ts: number }
  | { kind: 'http'; method: string; path: string; status: number; ts: number };

/** error: 자동 감지 오류 / report: 🐞 신고 버튼 / inquiry: 고객 문의(사람이 시점을 확인해 만든 사건) */
export type AnchorKind = 'error' | 'report' | 'inquiry';

export interface Incident {
  id: string;
  sessionId: string;
  kind: AnchorKind;
  title: string;
  /** 기준점(오류 발생 / 신고) 시각 */
  anchorTs: number;
  url: string;
  signals: Signal[];
  reportText?: string;
  createdAt: number;
  source: SessionSource;
  /** 사건이 생길 때 로그인되어 있던 사용자 (없으면 비로그인) */
  userId?: string;
  /** 신고형: 사용자가 신고 버튼을 누른 시각 (anchorTs는 AI가 찾은 문제 시점으로 옮겨질 수 있다) */
  reportedAt?: number;
  /** 신고형: AI가 신고 문장으로 문제 시점을 찾은 결과 */
  locate?: IncidentLocate;
  /** AI가 관련 코드를 읽고 찾은 원인 위치·수정 제안 */
  codeAnalysis?: CodeAnalysis;
  /** 평가용: 사람이 직접 재현하는 데 걸린 시간(초) */
  manualReproSec?: number;
}

export type SessionSource = 'user' | 'simulated' | 'replay';

export interface LocateCandidate {
  /** 타임라인 항목 시각 (기준점은 이 순간의 결과가 화면에 나타난 뒤로 조금 밀린다) */
  ts: number;
  entryText: string;
  reason: string;
  confidence: 'low' | 'medium' | 'high';
}

/** 코드 원인 분석에 쓴 코드 조각 (줄 번호 포함) */
export interface CodeSnippet {
  file: string;
  startLine: number;
  endLine: number;
  /** "123| 코드" 형식, 주석 제거 반영 */
  code: string;
  /** 이 코드를 수집한 이유 (어떤 증거에서 왔는지) */
  reasons: string[];
  /** 증거가 직접 가리킨 줄 */
  focusLines: number[];
}

export interface CodeAnalysis {
  status: 'pending' | 'done' | 'failed';
  snippets?: CodeSnippet[];
  rootCause?: {
    file: string;
    line: number;
    side: 'frontend' | 'backend' | 'both' | 'unknown';
    confidence: 'low' | 'medium' | 'high';
    title: string;
    /** 원인 흐름: 단계마다 한 문장 + 코드 위치 + 실제 값 계산 */
    chain?: { what: string; where: string; calc: string }[];
    /** 예전 형식(줄글 설명) */
    explanation?: string;
  } | null;
  otherSuspects?: { file: string; line: number; reason: string; confidence: 'low' | 'medium' | 'high' }[];
  /** 관찰된 현상 ↔ 코드 연결 */
  evidence?: { observation: string; code: string }[];
  fixes?: { file: string; description: string; pros?: string[]; cons?: string[]; diff: string }[];
  caveats?: string;
  model?: string;
  error?: string;
  at: number;
}

export interface IncidentLocate {
  status: 'pending' | 'done' | 'failed';
  /** bug: 결함 / usage: 사용법 혼란 / no_record: 맞는 기록 없음 */
  classification?: 'bug' | 'usage' | 'no_record';
  summary?: string;
  candidates?: LocateCandidate[];
  /** 기준점으로 쓰고 있는 후보의 ts (없으면 신고 시각 사용 중) */
  chosenTs?: number;
  /** 사람이 바꾼 기준점인지 */
  manual?: boolean;
  model?: string;
  fallback?: boolean;
  fallbackReason?: string;
  error?: string;
  at: number;
}

export interface SessionMeta {
  id: string;
  source: SessionSource;
  runId?: string;
  startedAt: number;
  lastEventAt: number;
  eventCount: number;
  userAgent?: string;
  firstUrl?: string;
  /** 세션 중 로그인한 사용자 ID (문의가 들어왔을 때 이 값으로 세션을 찾는다) */
  userId?: string;
}

/** Playwright locator 명세 */
export type LocatorSpec =
  | { strategy: 'testId'; value: string }
  | { strategy: 'role'; role: string; name: string }
  | { strategy: 'label'; value: string }
  | { strategy: 'placeholder'; value: string }
  | { strategy: 'text'; value: string }
  | { strategy: 'css'; value: string };

export type Step =
  | { kind: 'goto'; path: string; ts: number; delayBefore: number }
  | {
      kind: 'click';
      locator: LocatorSpec;
      /** rrweb 스냅샷 복원으로 만든 locator (비교용) */
      snapshotLocator?: LocatorSpec;
      ts: number;
      delayBefore: number;
      description: string;
    }
  | {
      kind: 'fill';
      locator: LocatorSpec;
      snapshotLocator?: LocatorSpec;
      value: string | null;
      mask: MaskPolicy;
      secretKey?: string;
      ts: number;
      delayBefore: number;
      description: string;
    };

/** 재현 계획: 전처리 결과물. 코드 생성과 실행의 입력 */
export interface ReproPlan {
  incidentId: string;
  anchorTs: number;
  anchorKind: AnchorKind;
  windowStart: number;
  steps: Step[];
  signals: Signal[];
  /** 신고형(UI 버그): 신고 시점 화면 상태 (data-testid → 텍스트) */
  expectedState?: Record<string, string>;
  /** 기록된 API 응답 지연 (method path → ms) */
  latencies: Record<string, number>;
  stats: {
    rawEventsInWindow: number;
    steps: number;
    selectorAgreement: { compared: number; agreed: number };
  };
}

export type RunMode = 'fast' | 'timed' | 'latency';

export type Verdict = 'reproduced' | 'not_reproduced' | 'env_insufficient';

export interface StepResult {
  index: number;
  ok: boolean;
  error?: string;
  matchedCount?: number;
}

export interface RunResult {
  id: string;
  incidentId: string;
  mode: RunMode;
  verdict: Verdict;
  reason: string;
  startedAt: number;
  durationMs: number;
  steps: StepResult[];
  observed: Signal[];
  matchedSignal?: Signal;
  stateDiff?: { key: string; expected: string; actual: string | null; match: boolean }[];
  /** 실행 당시의 판정 기준. 오래된 실행에는 이 필드가 없을 수 있다. */
  basis?: { anchorTs: number; signals: Signal[] };
  /** 화면 값을 비교한 자동 재실행 영상의 시각 */
  replayEvidenceTs?: number;
  replaySessionId?: string;
}

export interface AiReport {
  generatedAt: number;
  model: string;
  /** AI 미사용 시 규칙 기반 요약 */
  fallback: boolean;
  fallbackReason?: string;
  summary: string;
  /** 증상: 기대 vs 실제, 세부 증상, 발생 조건 (예전 리포트에는 없음) */
  symptom?: { title: string; expected: string; actual: string; details: string[]; conditions: string[] };
  observed: { fact: string; evidence: string }[];
  hypotheses: { cause: string; confidence: 'low' | 'medium' | 'high'; reasoning: string }[];
  reproSteps: string[];
  suggestedAssertion?: string;
}
