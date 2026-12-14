'use strict';
// express가 설치된 환경(npm install 이후)에서만 실행됩니다.
const test = require('node:test');
const assert = require('node:assert/strict');

let hasExpress = true;
try { require.resolve('express'); } catch { hasExpress = false; }

const { loadEnv } = require('../src/config/env');
const { createLogger } = require('../src/utils/logger');

async function withServer(checkDb, fn) {
  const { createApp } = require('../src/app');
  const app = createApp({ config: loadEnv({ NODE_ENV: 'test' }), logger: createLogger('error'), checkDb });
  const server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((res) => server.close(res)); }
}

test('GET /api/v1/health - DB 정상이면 200', { skip: !hasExpress && 'express 미설치' }, async () => {
  await withServer(async () => ({ status: 'up', latencyMs: 1 }), async (base) => {
    const r = await fetch(`${base}/api/v1/health`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.data.status, 'ok');
    assert.equal(j.data.database.status, 'up');
    assert.ok(r.headers.get('x-request-id'));
  });
});

test('GET /api/v1/health - DB 다운이면 503', { skip: !hasExpress && 'express 미설치' }, async () => {
  await withServer(async () => ({ status: 'down', reason: 'connection_failed' }), async (base) => {
    const r = await fetch(`${base}/api/v1/health`);
    assert.equal(r.status, 503);
    assert.equal((await r.json()).data.status, 'degraded');
  });
});

test('존재하지 않는 API는 일관된 JSON 404', { skip: !hasExpress && 'express 미설치' }, async () => {
  await withServer(async () => ({ status: 'not_configured' }), async (base) => {
    const r = await fetch(`${base}/api/v1/nope`);
    assert.equal(r.status, 404);
    const j = await r.json();
    assert.equal(j.success, false);
    assert.equal(j.error.code, 'NOT_FOUND');
  });
});

test('정적 파일(index.html) 제공', { skip: !hasExpress && 'express 미설치' }, async () => {
  await withServer(async () => ({ status: 'not_configured' }), async (base) => {
    const r = await fetch(`${base}/`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /VESTRA UNIVERSE/);
  });
});
