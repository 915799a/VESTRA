'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isPooledUrl, runWithRetry } = require('../src/utils/dbStartup');

test('pooled 주소 감지 (비밀번호가 출력되지 않음)', () => {
  assert.equal(isPooledUrl('postgresql://u:p@ep-cool-123-pooler.ap-southeast-1.aws.neon.tech/db'), true);
  assert.equal(isPooledUrl('postgresql://u:p@ep-cool-123.ap-southeast-1.aws.neon.tech/db'), false);
  assert.equal(isPooledUrl('not a url'), false);
});

test('재시도: 두 번 실패 후 성공하면 true, 계속 실패하면 정해진 횟수 후 false', async () => {
  let n = 0; const waits = [];
  const ok = await runWithRetry(async () => { n += 1; return n >= 3; }, { attempts: 5, delayMs: 7, sleep: async (ms) => waits.push(ms) });
  assert.equal(ok, true); assert.equal(n, 3); assert.deepEqual(waits, [7, 7]);
  let m = 0;
  assert.equal(await runWithRetry(async () => { m += 1; return false; }, { attempts: 4, delayMs: 1, sleep: async () => {} }), false);
  assert.equal(m, 4);
});
