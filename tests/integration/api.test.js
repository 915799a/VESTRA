'use strict';
// 실제 Express로 전체 HTTP 흐름을 검증한다. express가 설치된 환경(npm install 이후)에서만 실행된다.
const test = require('node:test');
const assert = require('node:assert/strict');

let hasExpress = true;
try { require.resolve('express'); } catch { hasExpress = false; }
const skip = !hasExpress && 'express 미설치';

const { loadEnv } = require('../../src/config/env');
const { createLogger } = require('../../src/utils/logger');
const { setup } = require('../helpers/setup');
const { createMarketService } = require('../../src/services/marketService');
const { createMemoryMarketStore } = require('../helpers/memoryMarketStore');

async function withApp(fn) {
  const { createApp } = require('../../src/app');
  const s = setup();
  const app = createApp({
    config: loadEnv({ NODE_ENV: 'test' }), logger: createLogger('error'),
    checkDb: async () => ({ status: 'up' }), services: { auth: s.auth, bank: s.bank, market: createMarketService({ store: createMemoryMarketStore() }), store: s.store },
  });
  const server = await new Promise((res) => { const x = app.listen(0, '127.0.0.1', () => res(x)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((res) => server.close(res)); }
}

function client(base) {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.startsWith('vestra_sid=;') || /Expires=Thu, 01 Jan 1970/.test(sc) ? '' : sc.split(';')[0];
    const json = await r.json().catch(() => null);
    return { status: r.status, json, setCookie: sc };
  };
}

test('HTTP 전체 흐름: 가입 → 내 정보 → 송금 → 내역 → 로그아웃', { skip }, async () => {
  await withApp(async (base) => {
    const a = client(base);
    const b = client(base);
    const r1 = await a('POST', '/api/v1/auth/register', { username: 'Alice', email: 'a@t.com', password: 'password123' });
    assert.equal(r1.status, 201);
    assert.match(r1.setCookie, /HttpOnly/i);
    assert.match(r1.setCookie, /SameSite=Lax/i);
    const r2 = await b('POST', '/api/v1/auth/register', { username: 'Bob', email: 'b@t.com', password: 'password123' });
    assert.equal(r2.status, 201);

    assert.equal((await a('GET', '/api/v1/auth/me')).json.data.user.username, 'Alice');
    assert.equal((await a('POST', '/api/v1/bank/deposit', { amount: '100' })).status, 404); // 입금 기능 없음
    assert.equal((await a('POST', '/api/v1/bank/withdraw', { amount: '100' })).status, 404); // 출금 기능 없음
    const look = await a('GET', '/api/v1/bank/lookup?q=bob');
    assert.equal(look.json.data.username, 'Bob');
    const tr = await a('POST', '/api/v1/bank/transfer', { toUsername: 'Bob', amount: '50.5', memo: 'hi' }, { 'idempotency-key': 'tr-key-00001' });
    assert.equal(tr.status, 201);
    assert.equal(tr.json.data.balanceAfter, '999949.50');
    const hist = await b('GET', '/api/v1/bank/transactions?pageSize=5');
    assert.equal(hist.json.data.items[0].counterparty, 'Alice');
    assert.equal(hist.json.data.items[0].direction, 'IN');
    const accs = await a('GET', '/api/v1/bank/accounts');
    assert.equal(accs.json.data.accounts[0].availableBalance, '999949.50');
    assert.equal((await a('POST', '/api/v1/auth/logout', {})).status, 200);
    assert.equal((await a('GET', '/api/v1/auth/me')).status, 401);
  });
});

test('HTTP: 인증 없이 은행 API 접근 401, 잘못된 JSON 400, 다른 출처 403, 잘못된 입력 400', { skip }, async () => {
  await withApp(async (base) => {
    const c = client(base);
    assert.equal((await c('GET', '/api/v1/bank/accounts')).status, 401);
    const bad = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, 'INVALID_JSON');
    const evil = await c('POST', '/api/v1/auth/login', { identifier: 'a', password: 'b' }, { origin: 'https://evil.example' });
    assert.equal(evil.status, 403);
    const inv = await c('POST', '/api/v1/auth/register', { username: 'x', email: 'bad', password: '1' });
    assert.equal(inv.status, 400);
    assert.equal(inv.json.error.code, 'VALIDATION_ERROR');
    assert.equal((await c('GET', '/api/v1/health')).json.data.status, 'ok');
  });
});

test('HTTP 시장 API: 로그인 필요, 55개 종목, 상세/기업/검색, 잘못된 입력', { skip }, async () => {
  await withApp(async (base) => {
    const c = client(base);
    assert.equal((await c('GET', '/api/v1/market/stocks')).status, 401);
    assert.equal((await c('GET', '/api/v1/companies')).status, 401);
    await c('POST', '/api/v1/auth/register', { username: 'Alice', email: 'a@t.com', password: 'password123' });

    const sum = await c('GET', '/api/v1/market/summary');
    assert.equal(sum.json.data.listedCount, 55);
    const list = await c('GET', '/api/v1/market/stocks?pageSize=60&sort=name');
    assert.equal(list.json.data.total, 55);
    assert.equal((await c('GET', '/api/v1/market/stocks?q=%EB%A3%A8%EB%AF%B8%EC%98%A8')).json.data.items[0].ticker, 'LMNT');
    assert.equal((await c('GET', '/api/v1/market/stocks?industry=GAME')).json.data.total, 5);
    assert.equal((await c('GET', '/api/v1/market/stocks?sort=bogus')).status, 400);
    assert.equal((await c('GET', '/api/v1/market/stocks?q[]=a')).json.success, true); // 배열 쿼리는 무시

    const d = await c('GET', '/api/v1/market/stocks/lmnt');
    assert.equal(d.json.data.price, '25000.00');
    assert.equal((await c('GET', '/api/v1/market/stocks/NOPE')).status, 404);

    const companies = await c('GET', '/api/v1/companies?pageSize=60');
    assert.equal(companies.json.data.total, 55);
    const id = companies.json.data.items[0].id;
    assert.equal((await c('GET', `/api/v1/companies/${id}`)).status, 200);
    assert.equal((await c('GET', `/api/v1/companies/${id}/financials`)).json.data.financials.length, 2);
    assert.equal((await c('GET', `/api/v1/companies/${id}/executives`)).json.data.executives[0].position, 'CEO');
    assert.equal((await c('GET', '/api/v1/companies/not-a-uuid')).status, 404);
  });
});
