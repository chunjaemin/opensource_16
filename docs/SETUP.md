# 설치와 실행

Bug Replay는 하나의 pnpm 워크스페이스에서 수집 API, 데모 쇼핑몰, 개발자 대시보드를 함께 실행합니다. 기본 설정으로 쿠폰 신고부터 자동 재현까지 실습할 수 있습니다.

## 1. 개발 환경 준비

| 준비물 | 용도 |
| --- | --- |
| Git | 저장소 내려받기 |
| Node.js 22 이상과 pnpm | TypeScript 워크스페이스 실행 |
| Playwright Chromium | 자동 재현, 시뮬레이터, 생성한 테스트 실행 |

```bash
git clone https://github.com/chunjaemin/opensource_16.git
cd opensource_16
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

Linux에서 Chromium 시스템 라이브러리가 누락됐다는 메시지가 나오면 `pnpm exec playwright install --with-deps chromium`을 실행합니다.

## 2. 실행 확인

| 서비스 | 주소 | 확인할 내용 |
| --- | --- | --- |
| 데모 쇼핑몰 | [localhost:5180](http://localhost:5180) | 상품이 보이고 상품 상세를 열 수 있는지 |
| 개발자 대시보드 | [localhost:5174](http://localhost:5174) | 사건 목록이 열리는지 |
| 사건 API | [localhost:4000/br/incidents](http://localhost:4000/br/incidents) | 사건 목록 JSON이 내려오는지 |

처음 실행하면 로컬의 `data/`에 기록이 쌓입니다. 사건 목록이 비어 있으면 [쿠폰 데모](./GUIDE.md)를 따라 신고를 만들거나, 서버를 켜 둔 상태에서 두 번째 터미널로 한 건을 생성하세요.

```bash
pnpm simulate --scenario coupon --count 1
```

## 3. Claude와 Supabase 연결

선택 기능이 필요하면 프로젝트 루트에서 [`.env.example`](../.env.example)을 복사해 `.env`를 만듭니다. 평소에는 키 설정 없이 로컬 파일 저장 및 규칙 기반 요약을 사용할 수 있습니다.

| 환경 변수 | 설정 |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude를 통한 문제 시점 후보, 코드 분석, 리포트 생성 |
| `BR_AI_MODEL` | 선택 사항. Claude 모델을 지정할 때 설정 |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Supabase 저장소 사용 시 둘 다 설정. 기존 `SUPABASE_SERVICE_ROLE_KEY`도 지원 |

Supabase 프로젝트의 SQL Editor에서 [저장소 스키마](../supabase/schema.sql)를 먼저 적용하고 서버를 다시 실행합니다. 이전 로컬 파일을 옮기는 작업은 `pnpm migrate:supabase`로 따로 실행할 수 있습니다.

## 4. 빌드와 검증

| 명령 | 확인할 내용 |
| --- | --- |
| `pnpm typecheck` | 워크스페이스 TypeScript 검사 |
| `pnpm --filter @br/dashboard build` | 대시보드 번들 빌드 |
| `pnpm --filter @br/demo-app build` | 데모 쇼핑몰 번들 빌드 |
| `pnpm evaluate --modes fast,timed,latency` | 저장된 사건을 세 모드로 실행하고 `eval-results.md`를 현재 결과로 갱신 |
| `pnpm test:generated` | 대시보드에서 `generated-tests/`에 내보낸 테스트 실행 |

시뮬레이션과 자동 재현에는 실행 중인 API와 데모 쇼핑몰이 필요합니다. 전체 실험 절차와 기존 측정값은 [최종 결과 보고서](./FINAL_REPORT.md)에 있습니다.

## 문제가 생길 때

| 증상 | 확인할 것 |
| --- | --- |
| 화면은 열리는데 사건을 못 불러옴 | `pnpm dev` 출력에서 API가 4000번 포트로 실행됐는지 확인합니다. |
| Playwright가 Chromium을 못 찾음 | 프로젝트 루트에서 `pnpm exec playwright install chromium`을 다시 실행합니다. |
| AI 키 오류가 표시됨 | 기본 요약으로 당시 기록을 볼 수 있습니다. AI 분석이 필요하면 키와 모델 설정을 확인하고 서버를 재시작합니다. |
| 실행 결과가 환경 부족으로 표시됨 | 판정 근거에서 멈춘 단계와 선택자를 봅니다. 장바구니와 주문 흐름은 이전 동작으로 만들어진 상태의 영향을 받습니다. |

[README로 돌아가기](../README.md)
