'use strict';
// Express 없이 어댑터/컨트롤러 계층을 검증한다 (가짜 req/res 사용).
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('../helpers/setup');
const { createRouteFactory, csrfGuard, readCookie, COOKIE_NAME } = require('../../src/http/adapter');
const { createAuthController } = require('../../src/controllers/authController');
const { createBankController } = require('../../src/controllers/bankController');

function fakeRes() {
  const res = { cookies: {}, cleared: [], headers: {} };
  res.cookie = (n, v, o) => { res.cookies[n] = { v, o }; };
  res.clearCookie = (n) => { res.cleared.push(n); };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const fakeReq = ({ method = 'GET', body, query, params, cookie, headers = {} } = {}) => ({
  method, body, query, params, ip: '1.2.3.4', headers: { cookie, ...headers },
  get: (h) => ({ ...headers }[h.toLowerCase()]),
});

async function call(handler, req) {
  const res = fakeRes();
  let err = null;
  await handler(req, res, (e) => { err = e; });
  return { res, err };
}

test('readCookie: 여러 쿠키 중 이름으로 찾기', () => {
  assert.equal(readCookie('a=1; vestra_sid=tok%2Fen; b=2', COOKIE_NAME), 'tok/en');
  assert.equal(readCookie(undefined, COOKIE_NAME), null);
  assert.equal(readCookie('x=1', COOKIE_NAME), null);
});

test('가입 → 쿠키 설정(HttpOnly, SameSite=Lax) → 인증 필요한 API 호출 → 로그아웃', async () => {
  const s = setup();
  const services = { auth: s.auth, bank: s.bank };
  const route = createRouteFactory({ authenticate: s.auth.authenticate, config: { isProduction: true } });
  const ac = createAuthController(services);
  const bc = createBankController(services);

  const reg = await call(route(ac.register, { auth: false }), fakeReq({ method: 'POST', body: { username: 'Alice', email: 'a@t.com', password: 'password123' } }));
  assert.equal(reg.err, null);
  assert.equal(reg.res.statusCode, 201);
  const c = reg.res.cookies[COOKIE_NAME];
  assert.equal(c.o.httpOnly, true);
  assert.equal(c.o.sameSite, 'lax');
  assert.equal(c.o.secure, true);
  assert.ok(!JSON.stringify(reg.res.body).includes('password'));
  const cookie = `${COOKIE_NAME}=${c.v}`;

  const me = await call(route(ac.me), fakeReq({ cookie }));
  assert.equal(me.res.body.data.user.username, 'Alice');
  assert.equal(me.res.body.data.accounts[0].availableBalance, '1000000.00');

  const noAuth = await call(route(bc.accounts), fakeReq({}));
  assert.equal(noAuth.err.statusCode, 401);
  const badTok = await call(route(bc.accounts), fakeReq({ cookie: `${COOKIE_NAME}=forged` }));
  assert.equal(badTok.err.statusCode, 401);
  assert.deepEqual(badTok.res.cleared, [COOKIE_NAME]);

  const dep = await call(route(bc.deposit), fakeReq({ method: 'POST', cookie, body: { amount: '10' }, headers: { 'idempotency-key': 'key-12345678' } }));
  assert.equal(dep.res.statusCode, 201);
  assert.equal(dep.res.body.data.balanceAfter, '1000010.00');
  const dep2 = await call(route(bc.deposit), fakeReq({ method: 'POST', cookie, body: { amount: '10' }, headers: { 'idempotency-key': 'key-12345678' } }));
  assert.equal(dep2.res.body.data.replayed, true);

  const bad = await call(route(bc.deposit), fakeReq({ method: 'POST', cookie, body: { amount: '10' }, headers: { 'idempotency-key': 'x' } }));
  assert.equal(bad.err.code, 'VALIDATION_ERROR');

  const hist = await call(route(bc.transactions), fakeReq({ cookie, query: { type: ['DEPOSIT', 'x'], pageSize: '1' } }));
  assert.equal(hist.res.body.data.items.length, 1);

  const out = await call(route(ac.logout, { auth: false }), fakeReq({ method: 'POST', cookie }));
  assert.deepEqual(out.res.cleared, [COOKIE_NAME]);
  const after = await call(route(ac.me), fakeReq({ cookie }));
  assert.equal(after.err.statusCode, 401);
});

test('csrfGuard: 다른 출처의 POST 거절, 같은 출처/Origin 없음 허용, GET은 통과', () => {
  const g = csrfGuard();
  const run = (req) => { const res = fakeRes(); let passed = false; g(req, res, () => { passed = true; }); return { passed, res }; };
  const mk = (method, origin) => ({ method, get: (h) => ({ origin, host: 'vestra.onrender.com' }[h.toLowerCase()]) });
  assert.equal(run(mk('POST', 'https://evil.example')).passed, false);
  assert.equal(run(mk('POST', 'https://evil.example')).res.statusCode, 403);
  assert.equal(run(mk('POST', 'https://vestra.onrender.com')).passed, true);
  assert.equal(run(mk('POST', undefined)).passed, true);
  assert.equal(run(mk('POST', 'not a url')).passed, false);
  assert.equal(run(mk('GET', 'https://evil.example')).passed, true);
});
