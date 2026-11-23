/**
 * 프로젝트 루트의 .env를 읽어 process.env에 넣는다 (Node 20.12+ 내장 기능).
 * 다른 모듈보다 먼저 import되어야 한다 (index.ts 첫 줄).
 * 이미 설정된 환경 변수는 덮어쓰지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';

const ENV_FILE = path.resolve(import.meta.dirname, '../../../.env');

if (fs.existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
  console.log('[env] .env 로드됨');
}
