/**
 * AI 리포트 (보조 기능).
 *
 * - AI는 "요약과 원인 가설"만 담당한다. 테스트 코드는 템플릿으로 결정적으로 생성한다.
 * - 입력은 이미 마스킹된 구조화 데이터(단계 설명, 오류 서명, 실행 결과)만 보낸다.
 * - 출력은 JSON 스키마로 강제하며 "관찰된 사실(근거 포함)"과 "가설"을 분리한다.
 * - API 자격 증명이 없거나 호출이 실패하면 규칙 기반 요약으로 대체한다.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod/v4';
import { signalLabel, type AiReport, type Incident, type ReproPlan, type RunResult } from '@br/core';

// 기본 모델: Claude Sonnet 5.5 (BR_AI_MODEL 환경 변수로 바꿀 수 있음)
const MODEL = process.env.BR_AI_MODEL || 'claude-sonnet-5-5';

const ReportSchema = z.object({
  summary: z.string().describe('개발자를 위한 2~3문장 요약'),
  observed: z
    .array(z.object({ fact: z.string(), evidence: z.string().describe('근거 위치. 예: "단계 3", "오류 신호 1", "실행 결과"') }))
    .describe('기록에서 직접 확인되는 사실만'),
  hypotheses: z
    .array(z.object({ cause: z.string(), confidence: z.enum(['low', 'medium', 'high']), reasoning: z.string() }))
    .describe('추정 원인. 사실과 구분'),
  reproSteps: z.array(z.string()).describe('사람이 따라 할 수 있는 재현 절차'),
  suggestedAssertion: z.string().describe('회귀 테스트에 넣을 검증 아이디어 (없으면 빈 문자열)'),
});

const SYSTEM = `당신은 웹 서비스 버그를 분석하는 시니어 QA 엔지니어입니다.
사용자 세션 기록에서 추출한 행동 단계, 오류 신호, 자동 재현 실행 결과가 주어집니다.
규칙:
- 한국어로 작성합니다.
- observed에는 입력 데이터에서 직접 확인되는 사실만 넣고, evidence에 근거 위치(단계 번호, 오류 신호 번호, 실행 결과)를 적습니다.
- 원인 추정은 반드시 hypotheses에만 넣고, 근거의 강도에 맞게 confidence를 정합니다.
- 입력값 중 마스킹된 값은 추측하지 않습니다.
- 신고형(오류 없는 UI 버그)이면 expectedState(신고 시점 화면)를 보고 무엇이 이상한지 추론하고, 올바른 기대값을 검증하는 assertion을 제안합니다.`;

function buildInput(incident: Incident, plan: ReproPlan, runs: RunResult[]) {
  return {
    incident: { kind: incident.kind, title: incident.title, url: incident.url, reportText: incident.reportText },
    steps: plan.steps.map((s, i) => ({
      no: i + 1,
      kind: s.kind,
      description: s.kind === 'goto' ? `${s.path} 이동` : s.description,
      secondsBeforeAnchor: Math.round((plan.anchorTs - s.ts) / 100) / 10,
    })),
    errorSignals: plan.signals.map((s, i) => ({
      no: i + 1,
      label: signalLabel(s),
      stackTop: s.kind === 'js' ? s.stack?.split('\n').slice(0, 4).join('\n') : undefined,
    })),
    expectedState: plan.expectedState,
    recordedApiLatencyMs: plan.latencies,
    reproductionRuns: runs.slice(-5).map((r) => ({ mode: r.mode, verdict: r.verdict, reason: r.reason })),
  };
}

export async function generateReport(incident: Incident, plan: ReproPlan, runs: RunResult[]): Promise<AiReport> {
  try {
    const client = new Anthropic();
    const res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(ReportSchema) },
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify(buildInput(incident, plan, runs), null, 2) }],
    });
    if (res.stop_reason === 'refusal') throw new Error('모델이 요청을 거절했습니다.');
    const out = res.parsed_output;
    if (!out) throw new Error('응답을 스키마로 해석하지 못했습니다.');
    return {
      generatedAt: Date.now(),
      model: res.model,
      fallback: false,
      ...out,
      suggestedAssertion: out.suggestedAssertion || undefined,
    };
  } catch (e) {
    let reason = (e as Error).message;
    if (e instanceof Anthropic.AuthenticationError) reason = 'API 인증 실패 (ANTHROPIC_API_KEY 확인)';
    else if (e instanceof Anthropic.RateLimitError) reason = '요청 한도 초과';
    else if (e instanceof Anthropic.APIConnectionError) reason = 'API 연결 실패';
    else if (/api key|apiKey|authentication|credentials/i.test(reason)) reason = 'API 자격 증명 없음 (ANTHROPIC_API_KEY 미설정)';
    return ruleBasedReport(incident, plan, runs, reason);
  }
}

/** AI를 쓸 수 없을 때의 규칙 기반 요약 */
export function ruleBasedReport(incident: Incident, plan: ReproPlan, runs: RunResult[], reason: string): AiReport {
  const last = runs[runs.length - 1];
  const observed: AiReport['observed'] = plan.steps.map((s, i) => ({
    fact: s.kind === 'goto' ? `${s.path} 페이지로 이동` : s.description,
    evidence: `단계 ${i + 1}`,
  }));
  plan.signals.forEach((s, i) => observed.push({ fact: `오류 발생: ${signalLabel(s)}`, evidence: `오류 신호 ${i + 1}` }));
  if (incident.reportText) observed.push({ fact: `사용자 신고: "${incident.reportText}"`, evidence: '신고' });
  if (last) observed.push({ fact: `자동 재현(${last.mode}): ${last.verdict} — ${last.reason}`, evidence: '실행 결과' });

  const hypotheses: AiReport['hypotheses'] = [];
  for (const s of plan.signals) {
    if (s.kind === 'http') {
      hypotheses.push({ cause: `${s.path} 서버 처리 중 예외 (상태 ${s.status})`, confidence: 'medium', reasoning: '직전 입력값과 함께 서버 로그를 확인해야 합니다.' });
    } else if (/undefined|null/.test(s.message)) {
      hypotheses.push({ cause: '데이터가 준비되기 전에 값에 접근 (비동기 타이밍 문제)', confidence: 'medium', reasoning: `"${s.message}"는 아직 로드되지 않은 객체 접근에서 흔히 발생합니다.` });
    } else if (/regular expression/i.test(s.message)) {
      hypotheses.push({ cause: '사용자 입력을 이스케이프 없이 정규식으로 사용', confidence: 'high', reasoning: '정규식 문법 오류 메시지가 입력 직후 발생했습니다.' });
    } else {
      hypotheses.push({ cause: `${s.name} 예외 처리 누락`, confidence: 'low', reasoning: '스택 트레이스의 최상단 함수를 확인하세요.' });
    }
  }
  if (incident.kind === 'report') {
    hypotheses.push({ cause: '화면 값 계산 로직 오류 (오류 없이 잘못된 값 표시)', confidence: 'low', reasoning: '신고 시점 화면 상태를 기대값과 비교하세요.' });
  }

  return {
    generatedAt: Date.now(),
    model: 'rule-based',
    fallback: true,
    fallbackReason: reason,
    summary: `${incident.title} — 기준점 직전 ${plan.steps.length}개 단계를 추출했습니다.${last ? ` 최근 재현 결과: ${last.verdict}.` : ''}`,
    observed,
    hypotheses,
    reproSteps: plan.steps.map((s) => (s.kind === 'goto' ? `${s.path} 페이지 열기` : s.description)),
    suggestedAssertion: undefined,
  };
}
