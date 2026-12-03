<img src="./apps/dashboard/public/media/bug-replay.svg" width="48" height="48" alt="">

# Bug Replay

**웹 버그 신고를 실행 가능한 Playwright 테스트로 바꿉니다.**

Bug Replay는 문제가 발생했을 때의 클릭, 입력, 화면 변화, 오류를 기록합니다. 개발자는 대시보드에서 신고 당시 화면을 확인하고 같은 동작을 다시 실행해, 원래 오류나 화면 상태가 다시 나타났는지 비교할 수 있습니다.

[빠른 시작](#빠른-시작) · [데모 따라 하기](#데모-따라-하기) · [평가 결과](./eval-results.md) · [팀 회의록](./%ED%9A%8C%EC%9D%98%EB%A1%9D/)

![Bug Replay 사건 상세 화면. 왼쪽에는 신고 당시 쇼핑몰 화면과 이벤트 타임라인, 오른쪽에는 재현 경로가 표시된다.](./docs/images/incident-dashboard.png)

*쿠폰 적용 후 결제 금액이 0원으로 표시된 데모 신고. Claude API 키 없이 실행한 화면입니다.*

## 주요 기능

| 기능 | 무엇을 할 수 있나요? |
| --- | --- |
| 세션 기록 및 리플레이 | rrweb으로 사용자 행동과 화면 변화를 기록합니다. JavaScript 예외, 실패한 API 요청, 사용자 신고를 사건으로 남기고 타임라인에서 해당 시점으로 이동합니다. |
| Playwright 자동 재현 | 기록을 클릭·입력·이동 단계로 변환해 브라우저에서 다시 실행합니다. 원본과 최신 재실행을 비교하고, 실행 이력과 성공·미재현·환경 부족의 판정 근거를 확인합니다. |
| AI 리포트 | Claude를 설정하면 문제 발생 전후의 행동, 관찰된 증상, 관련 코드와 원인 후보를 정리합니다. 판정 근거는 브라우저 실행 결과에서 확인할 수 있습니다. |
| 사건 관리 | 목록에서 사건을 검색하거나 상태로 필터링합니다. 사용자 ID로 세션을 찾고 고객 문의를 관련 사건에 연결할 수 있습니다. |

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

기본 설정은 사건과 세션을 로컬 `data/`에 저장합니다. AI 리포트 또는 Supabase를 연결하려면 프로젝트 루트에 [`.env.example`](./.env.example)을 복사해 `.env`로 저장한 뒤 해당 값을 채우세요.

| 환경 변수 | 용도 |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude 분석을 활성화합니다. 비어 있으면 기본 요약과 수집·재현 기능을 사용할 수 있습니다. |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | 두 값을 설정하면 Supabase에 저장합니다. 테이블 정의는 [Supabase 스키마](./supabase/schema.sql)에 있습니다. |

## 데모 따라 하기

1. **신고하기** 데모 쇼핑몰에서 상품을 열고 `WELCOME10` 쿠폰을 적용합니다. 결제 금액이 `0원`으로 표시되면 **결제 금액에 문제 신고**를 눌러 제보를 보냅니다.
2. **문제 시점 확인하기** 대시보드에서 새 신고를 열고 **신고 당시** 영상과 이벤트 타임라인을 확인합니다. 다른 문제 시점 후보가 표시되면 재현 기준을 바꿀 수 있습니다.
3. **비교하기** **재현 실행**을 누른 뒤 **최근 자동 재실행** 영상과 판정 근거를 확인합니다. 반복 실행할 테스트는 상세 화면에서 회귀 테스트 파일로 저장할 수 있습니다.

데모 서버가 실행 중이면 `pnpm simulate --scenario coupon --count 1`로 쿠폰 신고를 한 건 생성할 수도 있습니다.

## 저장소 구성

| 경로 | 역할 |
| --- | --- |
| [`apps/demo-app`](./apps/demo-app/) | 버그 시나리오가 포함된 React 데모 쇼핑몰 |
| [`apps/dashboard`](./apps/dashboard/) | 사건 검색, 세션 리플레이, 재현·리포트 확인 |
| [`apps/server`](./apps/server/) | Express 수집·저장 API, 재현 실행, AI 분석 |
| [`packages/recorder`](./packages/recorder/) | rrweb 세션 기록과 오류·신고 수집 |
| [`packages/core`](./packages/core/) | 이벤트 정제, 선택자 변환, Playwright 실행 및 판정 |

## 개발 및 평가

| 명령 | 동작 |
| --- | --- |
| `pnpm typecheck` | 워크스페이스 TypeScript 검사 |
| `pnpm evaluate --modes fast,timed,latency` | 기록된 사건을 세 모드로 평가하고 `eval-results.md` 갱신 |
| `pnpm test:generated` | `generated-tests/`에 저장한 회귀 테스트 실행 |

[평가 결과](./eval-results.md)는 자체 데모의 로그인 API 오류, 검색 예외, 장바구니 타이밍, 쿠폰 가격 이상을 각각 한 건씩 측정한 기록입니다. `fast`는 동작을 바로 실행하고, `timed`는 기록된 행동 간격을 사용하며, `latency`는 API 응답 지연도 반영합니다.

## 프로젝트 기록

2026 오픈소스 팀 프로젝트 · **16팀 김건우, 천재민, 최준영**

기획부터 데모 검증, 대시보드 통합, 발표 구성까지의 진행 내용은 [회의록](./%ED%9A%8C%EC%9D%98%EB%A1%9D/)에서 볼 수 있습니다.
