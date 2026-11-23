import { defineConfig } from '@playwright/test';

/** 대시보드에서 "회귀 테스트로 저장"한 테스트를 실행하는 설정 (pnpm test:generated) */
export default defineConfig({
  testDir: './generated-tests',
  timeout: 60_000,
  use: {
    baseURL: process.env.BR_DEMO_URL || 'http://localhost:5180',
    trace: 'retain-on-failure',
  },
  reporter: [['list']],
});
