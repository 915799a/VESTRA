'use strict';
// 운영 시작: DB 마이그레이션(재시도) → 초기 시드 → 서버 시작
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { isPooledUrl, runWithRetry } = require('../src/utils/dbStartup');

function run(label, script, args = []) {
  const r = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env: process.env });
  if (r.status !== 0) console.error(`[start] ${label} 실패 (코드 ${r.status})`);
  return r.status === 0;
}

(async () => {
  if (!process.env.DATABASE_URL) { console.error('[start] DATABASE_URL이 설정되지 않았습니다.'); process.exit(1); }
  if (isPooledUrl(process.env.DATABASE_URL)) {
    console.warn('[start] 경고: DATABASE_URL이 pooled(-pooler) 주소로 보입니다. 마이그레이션이 시간 초과될 수 있으니 Neon에서 Pooled connection을 끈(direct) 주소를 쓰세요.');
  }
  const prisma = require.resolve('prisma/build/index.js');
  const retry = { attempts: 6, delayMs: 10000, onRetry: (i, n) => console.warn(`[start] ${i}/${n}번째 시도 실패, 10초 뒤 다시 시도합니다 (DB가 깨어나는 중이거나 이전 마이그레이션이 끝나는 중일 수 있음).`) };

  if (!(await runWithRetry(() => run('마이그레이션', prisma, ['migrate', 'deploy']), retry))) process.exit(1);
  if (!(await runWithRetry(() => run('초기 시드', path.join(__dirname, '..', 'prisma', 'seed.js')), { ...retry, attempts: 3 }))) process.exit(1);
  require('../src/server.js');
})();
