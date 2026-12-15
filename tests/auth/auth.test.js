'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('../helpers/setup');

test('회원가입: 계좌 자동 발급 + 가입 지급금 1,000,000 VL + 원장 기록', async () => {
  const { signup, bank, store } = setup();
  const r = await signup('Alice');
  assert.equal(r.account.balance, '1000000.00');
  assert.match(r.account.accountNumber, /^7\d{11}$/);
  const [acc] = await bank.getAccounts(r.user);
  assert.equal(acc.availableBalance, '1000000.00');
  const v = await store.verifyLedgerIntegrity();
  assert.equal(v.ok, true);
  const hist = await bank.transactions(r.user, {});
  assert.equal(hist.items.length, 1);
  assert.equal(hist.items[0].type, 'GRANT');
});

test('회원가입: 지급금은 설정값으로 변경 가능, 0이면 거래 없음', async () => {
  const a = setup({ settings: { 'bank.signupGrant': '5000.50' } });
  assert.equal((await a.signup('Bob')).account.balance, '5000.50');
  const b = setup({ settings: { 'bank.signupGrant': '0' } });
  const r = await b.signup('Carl');
  assert.equal(r.account.balance, '0.00');
  assert.equal((await b.bank.transactions(r.user, {})).total, 0);
});

test('회원가입: 중복 닉네임(대소문자 무시)/이메일 거절', async () => {
  const { signup, auth } = setup();
  await signup('Alice');
  await assert.rejects(() => signup('alice', { email: 'other@test.com' }), { code: 'USERNAME_TAKEN' });
  await assert.rejects(() => auth.register({ username: 'Zed', email: 'ALICE@test.com', password: 'password123' }, {}), { code: 'EMAIL_TAKEN' });
});

test('회원가입: 입력값 검증', async () => {
  const { auth } = setup();
  const base = { username: 'Good_Name', email: 'a@b.com', password: 'password123' };
  for (const bad of [{ username: 'ab' }, { username: 'a b c' }, { username: '<script>' }, { email: 'nope' }, { password: 'short' }, { password: 'good_name' }]) {
    await assert.rejects(() => auth.register({ ...base, ...bad }, {}), { code: 'VALIDATION_ERROR' }, JSON.stringify(bad));
  }
});

test('비밀번호는 해시로 저장되고 평문이 없다', async () => {
  const { signup, store } = setup();
  await signup('Alice');
  const u = await store.findUserByUsernameKey('alice');
  assert.ok(u.passwordHash.startsWith('scrypt$'));
  assert.ok(!u.passwordHash.includes('password123'));
});

test('로그인/세션/로그아웃', async () => {
  const { signup, auth } = setup();
  await signup('Alice');
  const l = await auth.login({ identifier: 'ALICE', password: 'password123' }, { ip: '1.1.1.1' });
  assert.equal((await auth.authenticate(l.session.token)).username, 'Alice');
  const byEmail = await auth.login({ identifier: 'alice@test.com', password: 'password123' }, { ip: '1.1.1.1' });
  assert.ok(byEmail.session.token);
  await auth.logout(l.session.token);
  assert.equal(await auth.authenticate(l.session.token), null);
  assert.equal(await auth.authenticate('garbage'), null);
});

test('로그인 실패: 잘못된 비밀번호/없는 계정은 같은 메시지, 5회 실패 시 429', async () => {
  const { signup, auth } = setup();
  await signup('Alice');
  const e1 = await auth.login({ identifier: 'alice', password: 'wrong-pass' }, { ip: '9.9.9.9' }).catch((e) => e);
  const e2 = await auth.login({ identifier: 'nobody', password: 'wrong-pass' }, { ip: '9.9.9.9' }).catch((e) => e);
  assert.equal(e1.statusCode, 401);
  assert.equal(e1.message, e2.message);
  for (let i = 0; i < 4; i += 1) await auth.login({ identifier: 'alice', password: 'x' + i }, { ip: '9.9.9.9' }).catch(() => {});
  await assert.rejects(() => auth.login({ identifier: 'alice', password: 'password123' }, { ip: '9.9.9.9' }), { code: 'RATE_LIMITED' });
  // 다른 IP는 영향 없음
  assert.ok((await auth.login({ identifier: 'alice', password: 'password123' }, { ip: '8.8.8.8' })).session.token);
});

test('세션 만료', async () => {
  const { signup, auth, clock } = setup();
  const r = await signup('Alice');
  assert.ok(await auth.authenticate(r.session.token));
  clock.t += 8 * 24 * 3600 * 1000;
  assert.equal(await auth.authenticate(r.session.token), null);
});

test('정지된 계정은 로그인/세션 사용 불가', async () => {
  const { signup, auth, store } = setup();
  const r = await signup('Alice');
  await store.setUserStatus(r.user.id, 'SUSPENDED');
  assert.equal(await auth.authenticate(r.session.token), null);
  await assert.rejects(() => auth.login({ identifier: 'alice', password: 'password123' }, { ip: 'x' }), { statusCode: 403 });
});

test('비밀번호 변경: 다른 세션 종료, 현재 세션 유지', async () => {
  const { signup, auth } = setup();
  const r = await signup('Alice');
  const other = await auth.login({ identifier: 'alice', password: 'password123' }, { ip: '1' });
  await assert.rejects(() => auth.changePassword(r.user, { currentPassword: 'bad', newPassword: 'newpassword1' }, r.session.token), { statusCode: 401 });
  await auth.changePassword(r.user, { currentPassword: 'password123', newPassword: 'newpassword1' }, r.session.token);
  assert.ok(await auth.authenticate(r.session.token));
  assert.equal(await auth.authenticate(other.session.token), null);
  await assert.rejects(() => auth.login({ identifier: 'alice', password: 'password123' }, { ip: '2' }), { statusCode: 401 });
  assert.ok((await auth.login({ identifier: 'alice', password: 'newpassword1' }, { ip: '2' })).session.token);
});
