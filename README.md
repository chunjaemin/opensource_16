<p align="center">
  <img src="./apps/dashboard/public/media/bug-replay.svg" width="64" height="64" alt="">
</p>

<h1 align="center">Bug Replay</h1>

<p align="center">
  <strong>신고 당시 화면을 확인하고, 같은 버그를 브라우저에서 다시 실행합니다.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-087EA4?style=flat-square&logo=react&logoColor=white" alt="React">
  <img src="https://img.shields.io/badge/rrweb-31486B?style=flat-square" alt="rrweb">
  <img src="https://img.shields.io/badge/Playwright-2E6B45?style=flat-square" alt="Playwright">
  <img src="https://img.shields.io/badge/Node.js-22%2B-2D6046?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22 이상">
</p>

<p align="center">
  <a href="./docs/artifacts/bug-replay-demo.mp4?raw=true"><strong>시연 영상</strong></a> ·
  <a href="./docs/SETUP.md"><strong>설치와 실행</strong></a> ·
  <a href="./docs/GUIDE.md"><strong>사용 가이드</strong></a> ·
  <a href="./docs/FINAL_REPORT.md"><strong>최종 결과 보고서</strong></a>
</p>

## 신고 한 건에서 재현 근거까지

> 쿠폰을 적용했더니 결제 금액이 0원이 됐어요.

이 신고를 받은 개발자는 당시 화면을 다시 묻지 않아도 됩니다. **신고 당시** 영상을 재생하면 가격이 바뀐 순간을 찾을 수 있습니다. **재현 실행**을 누르면 Playwright가 기록에서 뽑은 동작을 브라우저에서 수행하고, 개발자는 새 실행 기록과 원본을 같은 사건 상세 화면에서 비교합니다.

<p align="center">
  <a href="./docs/images/verdict-evidence.png">
    <img src="./docs/images/verdict-evidence.png" width="820" alt="Bug Replay 사건 상세. 왼쪽에는 재생 화면과 타임라인, 오른쪽에는 결제 금액 기대값과 실제값이 일치한 재현 성공 근거가 표시됩니다.">
  </a>
  <br>
  <sub>쿠폰 오류 재현 결과. 왼쪽에서 영상과 타임라인을 보고 오른쪽에서 판정 근거를 확인합니다.</sub>
</p>

| 쇼핑몰에서 신고 | 대시보드에서 원본 재생 | 새 실행 결과 비교 |
| :--- | :--- | :--- |
| [![상품 화면에 표시된 결제 금액 문제 신고 창](./docs/images/report-coupon.png)](./docs/images/report-coupon.png) | [![신고 당시 세션과 타임라인이 재생 중인 모습](./docs/images/original-session.png)](./docs/images/original-session.png) | [![최신 자동 재실행 영상과 재현 결과](./docs/images/reproduced-session.png)](./docs/images/reproduced-session.png) |
| WELCOME10을 적용해 0원으로 표시된 문제를 신고합니다. | 원본 영상을 재생하고 가격이 바뀐 이벤트로 이동합니다. | 자동 재실행 영상과 기대값·실제값을 확인합니다. |

[쿠폰 데모 따라 하기](./docs/GUIDE.md) · [전체 시연 영상 다운로드](./docs/artifacts/bug-replay-demo.mp4?raw=true)

## 빠른 시작

Node.js 22 이상과 pnpm이 필요합니다. 기본 설정은 로컬 파일에 사건을 저장합니다. Claude 분석과 Supabase 저장소는 선택 사항입니다.

```bash
git clone https://github.com/chunjaemin/opensource_16.git
cd opensource_16
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

| 서비스 | 주소 |
| --- | --- |
| 데모 쇼핑몰 | [localhost:5180](http://localhost:5180) |
| 개발자 대시보드 | [localhost:5174](http://localhost:5174) |
| 사건 API | [localhost:4000/br/incidents](http://localhost:4000/br/incidents) |

[환경 변수, 빌드, 테스트 명령](./docs/SETUP.md)

## 기록을 테스트로 바꾸는 방식

```mermaid
flowchart LR
    Demo["데모 쇼핑몰"] --> Capture["rrweb 세션 기록"]
    Capture --> API["사건 수집"]
    API --> Plan["이벤트 정제 · 실행 계획"]
    Plan --> Run["Playwright 실행 · 판정"]
    Run --> Dashboard["개발자 대시보드"]
    API -->|원본 세션| Dashboard
```

- **실행 계획 생성** · 문제 시점 앞의 클릭, 입력, 페이지 이동을 추리고 당시의 요소 정보를 Playwright 선택자로 바꿉니다. [전처리 코드](./packages/core/src/preprocess.ts)
- **재현 판정** · 원래 오류 신호나 신고 당시 화면 값을 새 기록과 비교해 재현 성공, 미재현, 환경 부족을 표시합니다. [판정 코드](./packages/core/src/verdict.ts)
- **판정 근거 확인** · 타임라인과 영상에서 해당 장면을 열고 실행 내역을 봅니다. 확인한 절차는 Playwright 테스트 파일로 저장할 수 있습니다. [사건 상세와 개선 과정](./docs/REPORT.md)

### 기술 스택

| 영역 | 사용 기술 | 역할 |
| --- | --- | --- |
| 세션 기록 | <img src="https://www.rrweb.io/favicon.png" width="16" height="16" alt=""> [rrweb](https://github.com/rrweb-io/rrweb) | 화면 녹화, 사용자 이벤트 수집, 세션 재생 |
| 자동 재현 | <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/playwright/playwright-original.svg" width="16" height="16" alt=""> [Playwright](https://playwright.dev/docs/intro) | Chromium에서 사용자 동작 실행 및 결과 관찰 |
| 웹 화면 | <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/react/react-original.svg" width="16" height="16" alt=""> [React](https://github.com/facebook/react) · [Vite](https://github.com/vitejs/vite) | 데모 쇼핑몰과 개발자 대시보드 |
| API·저장 | [Express](https://github.com/expressjs/express) · 로컬 파일 · [Supabase](https://github.com/supabase/supabase-js) | 세션, 사건, 재현 결과 저장과 조회 |
| 리포트 | [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript) · [Zod](https://github.com/colinhacks/zod) | 문제 시점 후보, 코드 원인 후보, 수정 제안을 구조화. 키가 없으면 기본 요약 제공 |

## 검증 결과

| 지표 | 2026년 12월 6일 결과 |
| --- | ---: |
| 평가 범위 | 버그 8종 · 사건 40건 · 실행 120회 |
| 실행 단계 생성 | 40/40건 |
| 한 모드 이상에서 재현 성공 | 37/40건 |
| 전체 실행 중 재현 성공 | 93/120회 (78%) |

환경 부족은 21회, 미재현은 6회였습니다. 환경 부족을 제외하면 99회 중 93회(94%)가 재현됐습니다. 이 수치는 자체 데모의 결과이며 수동 재현 시간은 이번 평가에 기록되지 않았습니다. [평가 원본](./eval-results.md) · [평가 방법과 한계](./docs/FINAL_REPORT.md)

## 프로젝트 문서

| 문서 | 내용 |
| --- | --- |
| [설치와 실행](./docs/SETUP.md) | 개발 환경, 서비스 주소, 선택 설정, 빌드와 문제 해결 |
| [사용 가이드](./docs/GUIDE.md) | 쿠폰 신고, 원본 영상 재생, 자동 재현, 판정 근거, 테스트 저장 |
| [개발 보고서](./docs/REPORT.md) | 수집부터 판정까지의 구조, 코드 위치, 대시보드 통합 과정 |
| [최종 결과 보고서](./docs/FINAL_REPORT.md) | 구현 범위, 2차 평가, 한계, 팀 역할 |
| [팀 회의록](./%ED%9A%8C%EC%9D%98%EB%A1%9D/) | 문제 정의부터 발표 준비까지 8개 회차 |

**오픈소스기초설계 16팀** · 김건우, 천재민, 최준영
