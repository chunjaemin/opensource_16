# 7차회의 · 데모 시나리오 확장 및 팀 기능 통합 안건

| 항목 | 내용 |
| --- | --- |
| 프로젝트 | Bug Replay 16팀 |
| 주차 | 4주차 · 2026년 11월 30일~12월 3일 |
| 회의 일시 (편성안) | 2026년 12월 1일 (화) 21:00~21:40 KST |
| 팀원 | 김건우, 천재민, 최준영 |

## 회의 안건

데모에 추가된 버그로 사건을 찾아보는 흐름을 점검한다. 대시보드 개편을 합친 뒤 상세 화면에서 기존 재현 기능도 사용할 수 있는지 확인한다.

## 주요 논의 및 설계 방향

오래 이용한 세션에서 문제를 찾느라 처음부터 영상을 볼 필요가 없도록 사건 앞뒤 구간을 먼저 보여준다. 오랫동안 활동이 없다가 돌아오면 별도 세션으로 기록한다.

## 개발 진행 사항

장바구니 수량 불일치, 비동기 검색 응답 경합, 모달 오버레이가 클릭을 막는 데모가 추가됐다. 사건 구간 재생과 휴면 후 세션 분리도 적용됐다. 12월 1일 대시보드 개편 PR #1이 `main`에 병합됐고, 이어서 리포트 상세의 기존 2단 구성과 AI 영역을 복원하는 변경이 들어갔다.

## 후속 작업

다음 회차에서는 팀 상세 화면의 배치를 유지하면서 개별 재현 버튼, 실행 이력과 판정 근거, 신고 당시와 최신 재실행 영상 전환을 다시 연결한다.

## 참고 자료

[장바구니 수량 불일치](https://github.com/chunjaemin/opensource_16/commit/07d433c) · [비동기 검색 응답 경합](https://github.com/chunjaemin/opensource_16/commit/33cc448) · [모달 오버레이](https://github.com/chunjaemin/opensource_16/commit/21c0bee67d08d9641ae13830994eed7d6368343a) · [사건 구간과 세션 분리](https://github.com/chunjaemin/opensource_16/commit/3bb05601d993f32a4f08a4ae52d9c85609caa158) · [대시보드 통합 PR #1](https://github.com/chunjaemin/opensource_16/pull/1) · [팀 상세 화면 복원](https://github.com/chunjaemin/opensource_16/commit/cad94a4)
