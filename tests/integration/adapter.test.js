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
  await call(route(ac.register, { auth: false }), fakeReq({ method: 'POST', body: { username: 'Bob', email: 'b@t.com', password: 'password123' } }));

  const me = await call(route(ac.me), fakeReq({ cookie }));
  assert.equal(me.res.body.data.user.username, 'Alice');
  assert.equal(me.res.body.data.accounts[0].availableBalance, '1000000.00');

  const noAuth = await call(route(bc.accounts), fakeReq({}));
  assert.equal(noAuth.err.statusCode, 401);
  const badTok = await call(route(bc.accounts), fakeReq({ cookie: `${COOKIE_NAME}=forged` }));
  assert.equal(badTok.err.statusCode, 401);
  assert.deepEqual(badTok.res.cleared, [COOKIE_NAME]);

  const send = (extra) => call(route(bc.transfer), fakeReq({ method: 'POST', cookie, body: { toUsername: 'Bob', amount: '10' }, ...extra }));
  const dep = await send({ headers: { 'idempotency-key': 'key-12345678' } });
  assert.equal(dep.res.statusCode, 201);
  assert.equal(dep.res.body.data.balanceAfter, '999990.00');
  const dep2 = await send({ headers: { 'idempotency-key': 'key-12345678' } });
  assert.equal(dep2.res.body.data.replayed, true);
  assert.equal(dep2.res.body.data.balanceAfter, '999990.00');

  const bad = await send({ headers: { 'idempotency-key': 'x' } });
  assert.equal(bad.err.code, 'VALIDATION_ERROR');
  assert.equal(bc.deposit, undefined);

  const hist = await call(route(bc.transactions), fakeReq({ cookie, query: { type: ['TRANSFER', 'x'], pageSize: '1' } }));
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

test('시장 컨트롤러: 인증 필요, 배열 쿼리 무시, 결과 전달', async () => {
  const { createMarketController } = require('../../src/controllers/marketController');
  const { createMarketService } = require('../../src/services/marketService');
  const { createMemoryMarketStore } = require('../helpers/memoryMarketStore');
  const s = setup();
  const market = createMarketService({ store: createMemoryMarketStore() });
  const route = createRouteFactory({ authenticate: s.auth.authenticate, config: { isProduction: false } });
  const mc = createMarketController({ market });
  const reg = await call(route(createAuthController({ auth: s.auth, bank: s.bank }).register, { auth: false }),
    fakeReq({ method: 'POST', body: { username: 'Alice', email: 'a@t.com', password: 'password123' } }));
  const cookie = `${COOKIE_NAME}=${reg.res.cookies[COOKIE_NAME].v}`;

  assert.equal((await call(route(mc.stocks), fakeReq({}))).err.statusCode, 401);
  const ok = await call(route(mc.stocks), fakeReq({ cookie, query: { q: ['x', 'y'], industry: 'SEMI', pageSize: '60' } }));
  assert.equal(ok.res.body.data.total, 5);
  const one = await call(route(mc.stock), fakeReq({ cookie, params: { ticker: 'lmnt' } }));
  assert.equal(one.res.body.data.companyName, '루미온 테크');
  const miss = await call(route(mc.stock), fakeReq({ cookie, params: { ticker: 'NOPE' } }));
  assert.equal(miss.err.statusCode, 404);
  const sum = await call(route(mc.summary), fakeReq({ cookie }));
  assert.equal(sum.res.body.data.listedCount, 55);
});

test('거래 컨트롤러: 인증 필요, 주문/취소/포트폴리오 흐름(Express 없이)', async () => {
  const { createTradingController } = require('../../src/controllers/tradingController');
  const s = setup({ withMarket: true });
  await s.trading.bootstrap();
  const route = createRouteFactory({ authenticate: s.auth.authenticate, config: { isProduction: false } });
  const tc = createTradingController({ trading: s.trading });
  const reg = await call(route(createAuthController({ auth: s.auth, bank: s.bank }).register, { auth: false }),
    fakeReq({ method: 'POST', body: { username: 'Alice', email: 'a@t.com', password: 'password123' } }));
  const cookie = `${COOKIE_NAME}=${reg.res.cookies[COOKIE_NAME].v}`;

  assert.equal((await call(route(tc.portfolio), fakeReq({}))).err.statusCode, 401);
  const o = await call(route(tc.placeOrder), fakeReq({ method: 'POST', cookie, body: { ticker: 'LMNT', side: 'BUY', type: 'MARKET', quantity: 3 }, headers: { 'idempotency-key': 'ctrl-key-0001' } }));
  assert.equal(o.res.statusCode, 201);
  const o2 = await call(route(tc.placeOrder), fakeReq({ method: 'POST', cookie, body: { ticker: 'LMNT', side: 'BUY', type: 'MARKET', quantity: 3 }, headers: { 'idempotency-key': 'ctrl-key-0001' } }));
  assert.equal(o2.res.statusCode, 200);
  const pf = await call(route(tc.portfolio), fakeReq({ cookie }));
  assert.equal(pf.res.body.data.holdings[0].quantity, '3');
  const ob = await call(route(tc.orderbook), fakeReq({ cookie, params: { ticker: 'lmnt' } }));
  assert.equal(ob.res.body.data.bids.length, 5);
  const bad = await call(route(tc.placeOrder), fakeReq({ method: 'POST', cookie, body: { ticker: 'LMNT', side: 'BUY', type: 'LIMIT', quantity: '1', limitPrice: '1' } }));
  assert.equal(bad.err.code, 'PRICE_OUT_OF_BAND');
  const lim = await call(route(tc.placeOrder), fakeReq({ method: 'POST', cookie, body: { ticker: 'LMNT', side: 'BUY', type: 'LIMIT', quantity: '1', limitPrice: '25000' } }));
  const c = await call(route(tc.cancelOrder), fakeReq({ method: 'POST', cookie, params: { id: lim.res.body.data.order.id } }));
  assert.equal(c.res.body.data.order.status, 'CANCELLED');
});
