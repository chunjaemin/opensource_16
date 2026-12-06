# <img src="./apps/dashboard/public/media/bug-replay.svg" width="32" height="32" alt=""> Bug Replay

**웹 버그 신고를 실행 가능한 Playwright 테스트로 바꿉니다.**

신고 당시 화면과 사용자의 행동을 기록합니다. 개발자는 대시보드에서 같은 동작을 실행하고, 원래 오류나 화면 상태가 다시 나타났는지 비교할 수 있습니다.

[빠른 시작](#빠른-시작) · [데모](#데모-따라-하기) · [기술 스택](#기술-스택과-사용한-오픈소스) · [평가 결과](#평가-결과) · [팀 회의록](./%ED%9A%8C%EC%9D%98%EB%A1%9D/)

<p align="center">
  <a href="./docs/images/incident-dashboard.png">
    <img src="./docs/images/incident-dashboard.png" width="760" alt="Bug Replay 사건 상세 화면. 왼쪽에는 신고 당시 쇼핑몰과 이벤트 타임라인, 오른쪽에는 재현 경로가 표시됩니다.">
  </a>
  <br>
  <em>쿠폰 적용 후 결제 금액이 0원이 된 데모 신고</em>
</p>

## 빠른 시작

**준비물** Node.js 22 이상, pnpm

```bash
git clone https://github.com/chunjaemin/opensource_16.git
cd opensource_16
pnpm install
pnpm exec playwright install chromium
pnpm dev
```

| 서비스 | 로컬 주소 |
| --- | --- |
| 사건 대시보드 | [localhost:5174](http://localhost:5174) |
| 데모 쇼핑몰 | [localhost:5180](http://localhost:5180) |
| API 서버 | [localhost:4000/br/incidents](http://localhost:4000/br/incidents) |

기본 설정은 사건과 세션을 로컬 `data/`에 저장합니다.

<details>
<summary>선택 설정 · Claude 및 Supabase</summary>

프로젝트 루트에 [`.env.example`](./.env.example)을 복사해 `.env`로 저장한 뒤 필요한 값을 채우세요.

| 환경 변수 | 용도 |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude 분석을 활성화합니다. 비어 있으면 기본 요약과 수집·재현 기능을 사용할 수 있습니다. |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | 두 값을 설정하면 Supabase에 저장합니다. 테이블 정의는 [Supabase 스키마](./supabase/schema.sql)에 있습니다. |

</details>

## 데모 따라 하기

1. **신고하기** 데모 쇼핑몰에서 상품을 열고 `WELCOME10` 쿠폰을 적용합니다. 결제 금액이 `0원`으로 표시되면 **결제 금액에 문제 신고**를 눌러 제보를 보냅니다.

2. **문제 시점 확인하기** 대시보드에서 새 신고를 열고 **신고 당시** 영상과 이벤트 타임라인을 확인합니다. 다른 문제 시점 후보가 표시되면 재현 기준을 바꿀 수 있습니다.

3. **비교하기** **재현 실행**을 누른 뒤 **최근 자동 재실행** 영상과 판정 근거를 확인합니다. 반복 실행할 테스트는 상세 화면에서 회귀 테스트 파일로 저장할 수 있습니다.

데모 서버가 실행 중이면 `pnpm simulate --scenario coupon --count 1`로 쿠폰 신고를 한 건 생성할 수도 있습니다.

## 시스템 구조

```mermaid
flowchart LR
    Demo["데모 웹앱"] --> Capture["rrweb 수집기"]
    Capture --> API["Express 사건 API"]
    API --> Core["재현 계획 생성"]
    Core --> Run["Playwright 실행 · 판정"]
    Run --> Dashboard["개발자 대시보드"]
    API -->|원본 세션| Dashboard
    API -->|선택 설정| AI["Claude 코드 분석"]
    AI --> Dashboard
```

### 기술 스택과 사용한 오픈소스

| 구현 영역 | 사용 기술 | Bug Replay에서 맡은 역할 |
| --- | --- | --- |
| 세션 수집·리플레이 | <img src="https://www.rrweb.io/favicon.png" width="16" height="16" alt="">&nbsp;[rrweb · rrweb-player](https://github.com/rrweb-io/rrweb) | DOM 스냅샷과 사용자 이벤트를 기록하고 신고 당시 화면을 재생 |
| 자동 재현·테스트 | <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/playwright/playwright-original.svg" width="16" height="16" alt="">&nbsp;[Playwright](https://playwright.dev/docs/intro)<br><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/typescript/typescript-original.svg" width="16" height="16" alt="">&nbsp;[TypeScript](https://www.typescriptlang.org/) | Chromium에서 클릭·입력·이동 단계를 실행하고, 실행 결과를 확인하거나 회귀 테스트 파일로 저장 |
| 데모·대시보드 | <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/react/react-original.svg" width="16" height="16" alt="">&nbsp;[React](https://github.com/facebook/react)<br><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/vitejs/vitejs-original.svg" width="16" height="16" alt="">&nbsp;[Vite](https://github.com/vitejs/vite) | 데모 쇼핑몰과 사건 목록, 영상·타임라인, 재현 이력 및 판정 화면 구현 |
| API·저장 | <img src="https://cdn.simpleicons.org/express/64748B" width="16" height="16" alt="">&nbsp;[Express](https://github.com/expressjs/express)<br><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/supabase/supabase-original.svg" width="16" height="16" alt="">&nbsp;[Supabase JS](https://github.com/supabase/supabase-js) | 사건 수집, 원본 세션과 재현 결과 조회. 기본은 로컬 파일 저장소이며 Supabase는 선택 연결 |
| AI 리포트 | <img src="https://cdn.simpleicons.org/anthropic/BD6B50" width="16" height="16" alt="">&nbsp;[Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript)<br><img src="https://cdn.simpleicons.org/zod/408AFF" width="16" height="16" alt="">&nbsp;[Zod](https://github.com/colinhacks/zod) | Claude API 응답을 문제 시점 후보, 증상, 코드 원인 후보, 수정 제안으로 구조화 |

## 핵심 구현과 개선

### 세션 기록을 실행 계획으로 변환

오류나 신고 시점을 기준으로 이벤트를 모으고 연속 입력을 합쳐 클릭·입력·이동 단계로 정리합니다. 요소의 `data-testid`, 접근성 역할과 이름, 레이블을 Playwright 선택자로 변환합니다. [이벤트 전처리](./packages/core/src/preprocess.ts) · [선택자 변환](./packages/core/src/selector.ts)

### 타이밍을 반영하고 재현 근거 기록

즉시 실행, 행동 간격 반영, API 요청 지연 반영을 지원합니다. JavaScript 예외, HTTP 오류, 문제 시점의 화면 값을 근거로 **재현 성공·미재현·환경 부족**을 판정합니다. [재현 실행기](./packages/core/src/runner.ts) · [판정 로직](./packages/core/src/verdict.ts)

### 한 화면에서 원본 영상과 재실행 비교

목록에는 검색과 빠른 상태 필터를, 상세에는 **신고 당시**와 **최근 자동 재실행** 영상 전환을 추가했습니다. 느린 재생, 판정 근거 바로가기, 실행 완료 표시, 독립 스크롤 타임라인을 같은 화면에서 쓸 수 있습니다. [PR #1](https://github.com/chunjaemin/opensource_16/pull/1) · [PR #2](https://github.com/chunjaemin/opensource_16/pull/2)

### 데모 시나리오와 검증 범위 확대

장바구니 수량 불일치, 검색 응답 경합, 모달의 클릭 차단, 중복 주문을 시뮬레이터에 추가했습니다. 쿠폰 시나리오는 API 응답, 결제 금액 `0원` 표시, 신고 접수를 모두 확인합니다. [시나리오와 검증 코드](./scripts/simulate.ts)

## 저장소 구성

| 경로 | 역할 |
| --- | --- |
| [`apps/demo-app`](./apps/demo-app/) | 버그 시나리오가 포함된 React 데모 쇼핑몰 |
| [`apps/dashboard`](./apps/dashboard/) | 사건 검색, 세션 리플레이, 재현·리포트 확인 |
| [`apps/server`](./apps/server/) | Express 수집·저장 API, 재현 실행, AI 분석 |
| [`packages/recorder`](./packages/recorder/) | rrweb 세션 기록과 오류·신고 수집 |
| [`packages/core`](./packages/core/) | 이벤트 정제, 선택자 변환, Playwright 실행 및 판정 |

## 개발 및 평가

### 개발 명령

| 명령 | 동작 |
| --- | --- |
| `pnpm typecheck` | 워크스페이스 TypeScript 검사 |
| `pnpm evaluate --modes fast,timed,latency` | 기록된 사건을 세 모드로 평가하고 `eval-results.md` 갱신 |
| `pnpm test:generated` | `generated-tests/`에 저장한 회귀 테스트 실행 |

### 평가 결과

| 지표 | 2026년 12월 6일 데모 평가 |
| --- | --- |
| 표본 | 데모 버그 8종 × 5건 = 사건 40건, 사건마다 `fast`, `timed`, `latency` 3개 모드 (총 120회) |
| 실행 단계 생성 | 40건 중 40건 |
| 자동 재현 | 40건 중 37건이 하나 이상의 모드에서 재현. 120회 중 재현 성공 93회 · 미재현 6회 · 환경 부족 21회 |
| 재현 성공률 | 환경 부족을 제외한 99회 기준 94%, 전체 120회 기준 78% |
| 자동 재현 시간 | 모드별 평균 2.1~8.3초. 수동 재현 시간은 미측정 |

환경 부족은 장바구니 수량, 중복 주문처럼 앞 단계 상태가 필요한 흐름에서 요소를 찾지 못해 실행이 멈춘 경우입니다. [평가 원본](./eval-results.md) · [1차 평가 (2026년 11월 23일, 4건)](./docs/eval-results-2026-11-23.md)

## 프로젝트 기록

2026 오픈소스 팀 프로젝트 · **16팀 김건우, 천재민, 최준영**

기획부터 데모 검증, 대시보드 통합, 발표 구성까지의 진행 내용은 [회의록](./%ED%9A%8C%EC%9D%98%EB%A1%9D/)에서 볼 수 있습니다.
