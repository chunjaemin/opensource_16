# Bug Replay 개발 보고서

## 문제 정의

화면이나 글로 버그를 제보받으면 개발자는 어떤 행동이 문제를 일으켰는지 찾아 재현해야 합니다. Bug Replay는 신고 당시 화면과 행동을 기록하고, 같은 행동을 별도의 브라우저에서 다시 실행해 원래 증상과 비교할 수 있게 합니다.

쿠폰을 적용하고 가격이 0원으로 바뀌는 사례는 화면에 증상이 나타납니다. 리포트는 결제 금액의 기대값과 재실행에서 관찰한 값이 일치했는지 보여줍니다.

## 기록에서 실행 결과까지

```mermaid
flowchart LR
    Shop["데모 쇼핑몰"] --> Recorder["rrweb 수집기"]
    Recorder --> API["Express 사건 API"]
    API --> Store["파일 또는 Supabase 저장소"]
    API --> Plan["이벤트 정제 · 실행 계획"]
    Plan --> Runner["Playwright 실행"]
    Runner --> Verdict["오류와 화면 값 비교"]
    Store --> Dashboard["개발자 대시보드"]
    Verdict --> Dashboard
    API --> Report["Claude 또는 기본 요약"]
    Report --> Dashboard
```

| 단계 | 핵심 구현 | 소스 |
| --- | --- | --- |
| 기록 | rrweb 세션과 함께 클릭, 입력, 네트워크 상태, 예외, 사용자 신고를 서버에 전송 | [수집기](../packages/recorder/) |
| 실행 계획 | 문제 시점 앞의 이벤트를 추려 페이지 이동·클릭·입력으로 정리하고 요소 정보를 Playwright 선택자로 변환 | [이벤트 전처리](../packages/core/src/preprocess.ts) · [선택자](../packages/core/src/selector.ts) |
| 자동 실행 | 행동을 즉시 실행하거나 기록된 간격과 API 응답 지연을 적용 | [실행기](../packages/core/src/runner.ts) |
| 결과 비교 | 원래 오류 신호 또는 신고 시점의 화면 값을 재실행 결과와 비교 | [판정](../packages/core/src/verdict.ts) |
| 화면 표시 | 원본과 재실행 영상 전환, 타임라인 이동, 판정 근거, 코드 원인 후보 확인 | [사건 상세](../apps/dashboard/src/pages/IncidentDetail.tsx) |

## 실행 결과를 분류하는 기준

| 판정 | 기준 |
| --- | --- |
| 재현 성공 | 원래 오류와 일치하는 신호가 관찰되거나 신고 당시의 화면 값이 나타남 |
| 미재현 | 단계는 실행했지만 원래 오류 또는 화면 값이 나타나지 않음 |
| 환경 부족 | 선택자를 찾지 못하는 등 실행 단계를 끝내기 어렵거나 비교에 필요한 근거가 없음 |

쿠폰 사례에서는 선택자가 클릭됐는지 확인한 뒤, 재실행 시 결제 금액도 0원인지 비교합니다. AI가 제시한 원인 후보는 정제된 근거와 소스 코드로 검토할 수 있도록 판정과 함께 표시합니다.

## 팀 통합 중 해결한 문제

대시보드 디자인을 합친 뒤 사건 상세에서 재현 버튼과 원본·재실행 전환이 빠진 것을 확인했습니다. 기존 화면 배치를 살리면서 두 기능과 판정 근거 이동을 복구했습니다. 완료 시 최신 재실행을 볼 수 있게 연결하고 이벤트 타임라인이 패널 안에서 스크롤되도록 수정했습니다. [대시보드 개편 PR #1](https://github.com/chunjaemin/opensource_16/pull/1) · [사건 상세 개선 PR #2](https://github.com/chunjaemin/opensource_16/pull/2)

## 저장소 구조

```text
apps/demo-app/     버그 8종이 포함된 데모 쇼핑몰
apps/dashboard/    사건, 세션, 실행 결과를 보는 개발자 화면
apps/server/       사건 API, 저장소, AI 분석
packages/recorder/ rrweb 수집기
packages/core/     이벤트 전처리, 재현 계획, 실행과 판정
scripts/           데모 시뮬레이터와 평가 스크립트
supabase/          저장소 스키마
```

반복 평가 방법과 실패 사례는 [최종 결과 보고서](./FINAL_REPORT.md), 기획과 결정 과정은 [팀 회의록](../%ED%9A%8C%EC%9D%98%EB%A1%9D/)에서 볼 수 있습니다.

[README로 돌아가기](../README.md)
