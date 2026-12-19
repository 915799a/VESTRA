'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { market, buy, invariants } = require('../trading/helpers');
const { pauseGuard } = require('../../src/http/pauseGuard');
const { createRouteFactory, ADMIN_COOKIE_NAME } = require('../../src/http/adapter');
const { createAdminController } = require('../../src/controllers/adminController');

const PW = 'first-password-123';
const NEW = 'brand-new-password-9';

async function withAdmin(opts, names) {
  const s = await market(opts, names);
  await s.admin.bootstrap({ initialPassword: PW });
  return s;
}
/** 로그인 + 첫 비밀번호 변경까지 끝낸 관리자 */
async function loggedIn(s) {
  const l = await s.admin.login({ username: 'admin', password: PW }, { ip: '1.1.1.1' });
  assert.equal(l.admin.mustChangePassword, true);
  await s.admin.changePassword(l.admin, { currentPassword: PW, newPassword: NEW }, l.session.token, '1.1.1.1');
  const admin = await s.admin.authenticate(l.session.token);
  return { admin, token: l.session.token };
}

test('관리자: 환경변수 첫 비밀번호로 계정 생성(해시 저장) → 로그인 → 첫 비밀번호 변경 전에는 기능 사용 불가', async () => {
  const s = await withAdmin();
  const st = s.store._state();
  assert.ok(!JSON.stringify(st, (k, v) => (typeof v === 'bigint' ? v.toString() : v)).includes(PW), '평문 비밀번호가 저장되면 안 됨');
  const l = await s.admin.login({ username: 'ADMIN', password: PW }, { ip: '1.1.1.1' });
  assert.equal(l.admin.mustChangePassword, true);
  await assert.rejects(() => s.admin.dashboard(l.admin), { code: 'PASSWORD_CHANGE_REQUIRED' });
  await assert.rejects(() => s.admin.setPaused(l.admin, true, 'x'), { code: 'PASSWORD_CHANGE_REQUIRED' });
  await s.admin.changePassword(l.admin, { currentPassword: PW, newPassword: NEW }, l.session.token, 'x');
  const me = await s.admin.authenticate(l.session.token);
  assert.equal(me.mustChangePassword, false);
  assert.ok((await s.admin.dashboard(me)).users);
  await assert.rejects(() => s.admin.login({ username: 'admin', password: PW }, { ip: '2' }), { statusCode: 401 }); // 옛 비밀번호는 무효
  assert.ok((await s.admin.login({ username: 'admin', password: NEW }, { ip: '2' })).session.token);
  assert.equal((await s.admin.bootstrap({ initialPassword: 'another-password-1' })).created, false); // 이미 있으면 덮어쓰지 않음
});

test('관리자 로그인: 잘못된 비밀번호는 401, 5번 실패하면 잠김, 환경변수가 없으면 계정이 없다', async () => {
  const s = await withAdmin();
  for (let i = 0; i < 5; i += 1) await assert.rejects(() => s.admin.login({ username: 'admin', password: 'wrong-wrong-1' }, { ip: '9.9.9.9' }), { statusCode: 401 });
  await assert.rejects(() => s.admin.login({ username: 'admin', password: PW }, { ip: '9.9.9.9' }), { code: 'RATE_LIMITED' });
  const none = await market();
  assert.equal((await none.admin.bootstrap({})).created, false);
  await assert.rejects(() => none.admin.login({ username: 'admin', password: PW }, { ip: '1' }), { statusCode: 401 });
  const logs = await s.admin.auditLogs((await loggedIn(s)).admin, {});
  assert.ok(logs.items.some((x) => x.action === 'ADMIN_LOGIN_FAILED'));
});

test('서버 일시정지: 주문/송금/가입 등 쓰기가 막히고, 재개하면 다시 된다', async () => {
  const s = await withAdmin();
  const { admin } = await loggedIn(s);
  await buy(s, s.Alice, 'LMNT', 1);
  assert.deepEqual(await s.admin.setPaused(admin, true, '1.1.1.1'), { paused: true });
  assert.equal(await s.world.isPaused(), true);
  await assert.rejects(() => buy(s, s.Alice, 'LMNT', 1), { code: 'SERVER_PAUSED' });
  assert.equal((await s.admin.dashboard(admin)).paused, true);
  await s.admin.setPaused(admin, false, '1.1.1.1');
  assert.equal((await buy(s, s.Alice, 'LMNT', 1)).order.status, 'FILLED');
  await invariants(s);
  const acts = (await s.admin.auditLogs(admin, {})).items.map((x) => x.action);
  assert.ok(acts.includes('WORLD_PAUSED') && acts.includes('WORLD_RESUMED'));
});

test('일시정지 미들웨어: GET은 허용, 쓰기는 503, 로그인/로그아웃/관리자는 예외', async () => {
  const s = await withAdmin();
  const { admin } = await loggedIn(s);
  const guard = pauseGuard(s.world);
  const run = async (method, path) => {
    const res = { code: null, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    let passed = false;
    await guard({ method, path, id: 'r' }, res, () => { passed = true; });
    return { passed, res };
  };
  assert.equal((await run('POST', '/bank/transfer')).passed, true); // 정지 전
  await s.admin.setPaused(admin, true, 'x');
  const blocked = await run('POST', '/bank/transfer');
  assert.equal(blocked.passed, false);
  assert.equal(blocked.res.code, 503);
  assert.equal(blocked.res.body.error.code, 'SERVER_PAUSED');
  assert.equal((await run('POST', '/market/orders')).passed, false);
  assert.equal((await run('POST', '/auth/register')).passed, false);
  assert.equal((await run('GET', '/market/stocks')).passed, true);
  assert.equal((await run('POST', '/auth/login')).passed, true);
  assert.equal((await run('POST', '/auth/logout')).passed, true);
  assert.equal((await run('POST', '/admin/world/resume')).passed, true);
});

test('전체 초기화: 확인 문구와 일시정지가 필요하고, 모든 사용자 기록이 사라지며 시장은 처음 상태로 다시 준비된다', async () => {
  const s = await withAdmin();
  const { admin } = await loggedIn(s);
  await buy(s, s.Alice, 'LMNT', 10);
  await s.bank.transfer(s.Alice, { toUsername: 'bob', amount: '1000' });
  const before = s.store._state();
  assert.ok(before.executions.length > 0 && before.entries.length > 0);

  await assert.rejects(() => s.admin.resetAll(admin, {}, 'x'), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => s.admin.resetAll(admin, { confirm: '초기화' }, 'x'), { code: 'PAUSE_REQUIRED' });
  assert.equal(s.store._state().users.length > 0, true); // 아무것도 지워지지 않음

  await s.admin.setPaused(admin, true, 'x');
  const r = await s.admin.resetAll(admin, { confirm: ' 초기화 ' }, 'x');
  assert.equal(r.reset, true);
  assert.equal(r.removed.users, 2);

  const st = s.store._state();
  assert.equal(st.executions.length, 0);
  const mmId = st.users.find((u) => u.accountStatus === 'SYSTEM').id;
  assert.ok(st.positions.length > 0 && st.positions.every((p) => p.userId === mmId)); // 보유 주식은 시장 참여자의 초기 재고뿐
  assert.equal(st.users.filter((u) => u.accountStatus !== 'SYSTEM').length, 0);
  assert.equal(st.users.filter((u) => u.accountStatus === 'SYSTEM').length, 1); // 시장 참여자는 다시 만들어짐
  assert.equal(st.sessions.length, 0);
  assert.equal(st.transfers.length, 0);
  assert.equal(st.orders.length, 550); // 종목당 호가 10개
  const lm = st.listings.find((l) => l.ticker === 'LMNT');
  assert.deepEqual([lm.lastPriceCents, lm.previousCloseCents, lm.volume, lm.turnoverCents], [2500000n, 2500000n, 0n, 0n]);
  assert.equal(st.ledgerAccounts.filter((a) => a.ownerType === 'SYSTEM').length, 2 + 0); // TREASURY, FEE_REVENUE 유지
  assert.equal((await s.store.verifyLedgerIntegrity()).ok, true);
  // 관리자 계정/기록은 유지
  assert.ok((await s.admin.auditLogs(admin, {})).items.some((x) => x.action === 'WORLD_RESET'));
  assert.equal(await s.world.isPaused(), true); // 초기화 후에도 일시정지 유지

  // 다시 시작하면 새로 가입해서 처음부터 할 수 있다 (같은 닉네임도 가능)
  await s.admin.setPaused(admin, false, 'x');
  const again = await s.signup('Alice');
  assert.equal(again.account.balance, '1000000.00');
  assert.equal((await buy(s, again.user, 'LMNT', 1)).order.status, 'FILLED');
  const held = st.bankAccounts.reduce((x, a) => x + a.availableCents + a.reservedCents, 0n);
  const fees = st.entries.filter((e) => e.ledgerAccountId === st.ledgerAccounts.find((a) => a.accountType === 'FEE_REVENUE').id).reduce((x, e) => x + e.creditCents, 0n);
  assert.equal(held + fees, 100000000n + 200000000000n); // 새 가입 지급금 1명 + 시장 참여자 자금
});

test('사용자 정지/복구, 설정 변경(허용된 키만), 원장 검증이 관리자 기록에 남는다', async () => {
  const s = await withAdmin();
  const { admin } = await loggedIn(s);
  const u = (await s.admin.users(admin, { q: 'ali' })).items[0];
  assert.equal(u.username, 'Alice');
  await s.admin.setUserStatus(admin, u.id, { status: 'SUSPENDED' }, 'x');
  await assert.rejects(() => s.auth.login({ identifier: 'alice', password: 'password123' }, { ip: '1' }), { statusCode: 403 });
  await s.admin.setUserStatus(admin, u.id, { status: 'ACTIVE' }, 'x');
  assert.ok((await s.auth.login({ identifier: 'alice', password: 'password123' }, { ip: '1' })).session.token);
  await assert.rejects(() => s.admin.setUserStatus(admin, '00000000-0000-4000-8000-000000000000', { status: 'ACTIVE' }, 'x'), { statusCode: 404 });
  await assert.rejects(() => s.admin.updateSettings(admin, { 'market.feeRate': '5' }, 'x'), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => s.admin.updateSettings(admin, { 'world.paused': 'true' }, 'x'), { code: 'VALIDATION_ERROR' }); // 정지는 전용 버튼으로만
  await assert.rejects(() => s.admin.updateSettings(admin, { 'market.allowLimit': 'true' }, 'x'), { code: 'VALIDATION_ERROR' }); // 지정가는 켤 수 없다
  await s.admin.updateSettings(admin, { 'market.feeRate': '0.01' }, 'x');
  assert.equal((await buy(s, s.Bob, 'LMNT', 1)).fills[0].fee, '250.00'.replace('250.00', '250.00'));
  assert.equal((await s.admin.verifyLedger(admin, 'x')).ok, true);
  const acts = (await s.admin.auditLogs(admin, {})).items.map((x) => x.action);
  for (const a of ['USER_STATUS_CHANGED', 'SETTING_CHANGED', 'LEDGER_VERIFIED']) assert.ok(acts.includes(a), a);
});

test('관리자 컨트롤러: 별도 쿠키(vestra_admin, SameSite=Strict)로 로그인하고 일반 사용자 쿠키로는 접근 불가', async () => {
  const s = await withAdmin();
  const route = createRouteFactory({ authenticate: s.admin.authenticate, config: { isProduction: true }, cookieName: ADMIN_COOKIE_NAME, sameSite: 'strict' });
  const c = createAdminController({ admin: s.admin, world: s.world });
  const fakeRes = () => { const r = { cookies: {}, cleared: [] }; r.cookie = (n, v, o) => { r.cookies[n] = { v, o }; }; r.clearCookie = (n) => r.cleared.push(n); r.status = (x) => { r.statusCode = x; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
  const fakeReq = (o = {}) => ({ method: 'POST', body: o.body, query: {}, params: o.params || {}, ip: '1.1.1.1', headers: { cookie: o.cookie }, get: () => undefined });
  const call = async (h, req) => { const res = fakeRes(); let err = null; await h(req, res, (e) => { err = e; }); return { res, err }; };

  const noAuth = await call(route(c.dashboard), fakeReq());
  assert.equal(noAuth.err.statusCode, 401);
  const login = await call(route(c.login, { auth: false }), fakeReq({ body: { username: 'admin', password: PW } }));
  const ck = login.res.cookies[ADMIN_COOKIE_NAME];
  assert.equal(ck.o.httpOnly, true); assert.equal(ck.o.sameSite, 'strict'); assert.equal(ck.o.secure, true);
  const cookie = `${ADMIN_COOKIE_NAME}=${ck.v}`;
  const me = await call(route(c.me), fakeReq({ cookie }));
  assert.equal(me.res.body.data.admin.mustChangePassword, true);
  assert.equal((await call(route(c.pause), fakeReq({ cookie }))).err.code, 'PASSWORD_CHANGE_REQUIRED');
  // 일반 사용자의 세션 쿠키로는 관리자 API에 접근할 수 없다
  const userLogin = await s.auth.login({ identifier: 'alice', password: 'password123' }, { ip: 'u' });
  assert.equal((await call(route(c.dashboard), fakeReq({ cookie: `vestra_sid=${userLogin.session.token}` }))).err.statusCode, 401);
  assert.equal((await call(route(c.dashboard), fakeReq({ cookie: `${ADMIN_COOKIE_NAME}=${userLogin.session.token}` }))).err.statusCode, 401);
});

test('계정은 두고 돈·주식만 초기화: 닉네임·비밀번호·로그인 상태는 유지, 잔액은 가입 지급금으로, 거래 기록과 가격은 처음으로', async () => {
  const s = await withAdmin();
  const { admin } = await loggedIn(s);
  const alice = await s.auth.login({ identifier: 'alice', password: 'password123' }, { ip: 'a' });
  const { createTickerService } = require('../../src/services/tickerService');
  const ticker = createTickerService({ store: s.store, now: () => new Date(s.clock.t) });
  await ticker.tick();
  await buy(s, s.Alice, 'LMNT', 10);
  await s.bank.transfer(s.Alice, { toUsername: 'bob', amount: '5000' });
  const accBefore = (await s.bank.getAccounts(s.Alice))[0].accountNumber;

  await assert.rejects(() => s.admin.resetKeepAccounts(admin, { confirm: '초기화' }, 'x'), { code: 'PAUSE_REQUIRED' });
  await assert.rejects(() => s.admin.resetKeepAccounts(admin, {}, 'x'), { code: 'VALIDATION_ERROR' });
  await s.admin.setPaused(admin, true, 'x');
  const r = await s.admin.resetKeepAccounts(admin, { confirm: '초기화' }, 'x');
  assert.equal(r.reset, true);
  assert.equal(r.kept, 2);
  assert.equal(r.removed.regranted, 2);

  const st = s.store._state();
  assert.equal(st.users.filter((u) => u.accountStatus !== 'SYSTEM').length, 2); // 계정 유지
  assert.equal((await s.bank.getAccounts(s.Alice))[0].accountNumber, accBefore); // 계좌번호도 그대로
  assert.ok(await s.auth.authenticate(alice.session.token)); // 로그인 상태 유지
  assert.ok((await s.auth.login({ identifier: 'bob', password: 'password123' }, { ip: 'b' })).session.token);
  for (const u of [s.Alice, s.Bob]) {
    const a = (await s.bank.getAccounts(u))[0];
    assert.deepEqual([a.availableBalance, a.reservedBalance], ['1000000.00', '0.00']);
    const h = await s.bank.transactions(u, {});
    assert.equal(h.total, 1); // 이전 기록은 없고 새 가입 지급금 한 건만
    assert.equal(h.items[0].type, 'GRANT');
    assert.equal((await s.trading.portfolio(u)).holdings.length, 0);
  }
  assert.equal(st.executions.length, 0);
  assert.equal(st.transfers.length, 0);
  assert.equal(st.users.filter((u) => u.accountStatus === 'SYSTEM').length, 1); // 시장 참여자는 새로 만들어짐
  assert.equal(st.orders.length, 550);
  const lm = st.listings.find((l) => l.ticker === 'LMNT');
  assert.deepEqual([lm.lastPriceCents, lm.referencePriceCents, lm.previousCloseCents, lm.volume], [2500000n, 2500000n, 2500000n, 0n]);
  assert.deepEqual(st.settings['sim.state'], { ticks: 0, lastTickAt: null });
  assert.equal((await s.store.verifyLedgerIntegrity()).ok, true);
  assert.equal(await s.world.isPaused(), true); // 일시정지 유지
  assert.ok((await s.admin.auditLogs(admin, {})).items.some((x) => x.action === 'WORLD_RESET_KEEP_ACCOUNTS'));
  // 다시 시작하면 바로 거래 가능
  await s.admin.setPaused(admin, false, 'x');
  assert.equal((await buy(s, s.Alice, 'LMNT', 1)).order.status, 'FILLED');
  const held = st.bankAccounts.reduce((x, a) => x + a.availableCents + a.reservedCents, 0n);
  const feeAcc = st.ledgerAccounts.find((a) => a.accountType === 'FEE_REVENUE').id;
  const fees = st.entries.filter((e) => e.ledgerAccountId === feeAcc).reduce((x, e) => x + e.creditCents, 0n);
  assert.equal(held + fees, 200000000n + 200000000000n);
});

test('전체 초기화 때도 가격과 가격 시간(틱)이 처음으로 돌아간다', async () => {
  const s = await withAdmin();
  const { admin } = await loggedIn(s);
  const { createTickerService } = require('../../src/services/tickerService');
  const ticker = createTickerService({ store: s.store, now: () => new Date(s.clock.t) });
  for (let i = 0; i < 3; i += 1) { await ticker.tick(); s.clock.t += 10000; }
  assert.equal(s.store._state().settings['sim.state'].ticks, 3);
  await s.admin.setPaused(admin, true, 'x');
  await s.admin.resetAll(admin, { confirm: '초기화' }, 'x');
  const st = s.store._state();
  assert.deepEqual(st.settings['sim.state'], { ticks: 0, lastTickAt: null });
  assert.ok(st.listings.every((l) => l.lastPriceCents === l.anchorPriceCents && l.referencePriceCents === l.anchorPriceCents));
});

test('관리자 설정: 가격 갱신 간격·출렁임 배율을 바꿀 수 있고 범위를 벗어나면 거절', async () => {
  const s = await withAdmin();
  const { admin } = await loggedIn(s);
  await s.admin.updateSettings(admin, { 'sim.tickSeconds': '5', 'sim.volatility': '2.5', 'sim.dayTicks': '60' }, 'x');
  const raw = s.store._state().settings;
  assert.deepEqual([raw['sim.tickSeconds'], raw['sim.volatility'], raw['sim.dayTicks']], ['5', '2.5', '60']);
  for (const bad of [{ 'sim.tickSeconds': '0' }, { 'sim.tickSeconds': '9999' }, { 'sim.volatility': '9' }, { 'sim.volatility': 'abc' }, { 'sim.dayTicks': '-1' }]) {
    await assert.rejects(() => s.admin.updateSettings(admin, bad, 'x'), { code: 'VALIDATION_ERROR' }, JSON.stringify(bad));
  }
  const dash = await s.admin.dashboard(admin);
  assert.deepEqual(dash.sim, { ticks: 0, lastTickAt: null });
});
