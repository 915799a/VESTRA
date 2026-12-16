'use strict';

/** Neon의 pooled(-pooler) 주소를 쓰면 prisma migrate가 시간 초과(P1002)로 실패하기 쉽다. 주소 자체는 출력하지 않는다. */
function isPooledUrl(databaseUrl) {
  try { return /-pooler\./.test(new URL(databaseUrl).hostname); } catch { return false; }
}

/** fn()이 true를 돌려줄 때까지 재시도. 모두 실패하면 false. */
async function runWithRetry(fn, { attempts = 6, delayMs = 10000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onRetry = () => {} } = {}) {
  for (let i = 1; i <= attempts; i += 1) {
    if (await fn(i)) return true;
    if (i < attempts) { onRetry(i, attempts); await sleep(delayMs); }
  }
  return false;
}

module.exports = { isPooledUrl, runWithRetry };
