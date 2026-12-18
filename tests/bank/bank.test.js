'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('../helpers/setup');

async function twoUsers(opts) {
  const s = setup(opts);
  const a = await s.signup('Alice');
  s.tick();
  const b = await s.signup('Bob');
  s.tick();
  return { ...s, a: a.user, b: b.user, aAcc: a.account.accountNumber, bAcc: b.account.accountNumber };
}
const bal = async (bank, u) => (await bank.getAccounts(u))[0].availableBalance;

test('입금/출금 기능은 제공하지 않는다 (돈이 새로 생기지 않음)', async () => {
  const { bank } = await twoUsers();
  assert.equal(bank.deposit, undefined);
  assert.equal(bank.withdraw, undefined);
  const { createBankController } = require('../../src/controllers/bankController');
  const c = createBankController({ bank });
  assert.equal(c.deposit, undefined);
  assert.equal(c.withdraw, undefined);
  assert.deepEqual(await bank.policy(), { currency: 'VL', transferFeeRate: '0' });
});

test('통화량 보존: 가입 지급금 외에는 돈이 늘지 않고, 수수료는 수수료 계정으로 간다', async () => {
  const { bank, a, b, aAcc, bAcc, store } = await twoUsers({ settings: { 'bank.transferFeeRate': '0.01' } });
  await bank.transfer(a, { toAccountNumber: bAcc, amount: '1000' });
  await bank.transfer(b, { toAccountNumber: aAcc, amount: '333' });
  await bank.transfer(a, { toUsername: 'bob', amount: '1' });
  const total = BigInt((await bal(bank, a)).replace('.', '')) + BigInt((await bal(bank, b)).replace('.', ''));
  const st = store._state();
  const feeAcc = st.ledgerAccounts.find((x) => x.accountType === 'FEE_REVENUE').id;
  const fees = st.entries.filter((e) => e.ledgerAccountId === feeAcc).reduce((s, e) => s + e.creditCents, 0n);
  assert.ok(fees > 0n);
  assert.equal(total + fees, 2n * 100000000n); // 사용자 잔액 합 + 수수료 = 지급금 합계 (2명 × 1,000,000 VL)
  const treasury = st.ledgerAccounts.find((x) => x.accountType === 'TREASURY').id;
  const issued = st.entries.filter((e) => e.ledgerAccountId === treasury).reduce((s, e) => s + e.debitCents, 0n);
  assert.equal(issued, 2n * 100000000n); // 발행은 가입 지급금뿐
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
});

test('금액 검증: 0, 음수, 소수 3자리, 문자열', async () => {
  const { bank, a } = await twoUsers();
  for (const amount of ['0', '-5', '1.001', 'abc', undefined, null]) {
    await assert.rejects(() => bank.transfer(a, { amount, toUsername: 'bob' }), { code: 'VALIDATION_ERROR' }, String(amount));
  }
});

test('송금: 계좌번호로 송금, 양쪽 잔액/내역/원장 갱신', async () => {
  const { bank, a, b, bAcc, store, tick } = await twoUsers();
  const r = await bank.transfer(a, { toAccountNumber: bAcc, amount: '250000', memo: '용돈' });
  assert.equal(r.balanceAfter, '750000.00');
  assert.equal(r.receiver.username, 'Bob');
  assert.equal(await bal(bank, a), '750000.00');
  assert.equal(await bal(bank, b), '1250000.00');
  tick();
  const ha = (await bank.transactions(a, {})).items[0];
  const hb = (await bank.transactions(b, {})).items[0];
  assert.deepEqual([ha.direction, ha.counterparty, ha.delta, ha.memo], ['OUT', 'Bob', '-250000.00', '용돈']);
  assert.deepEqual([hb.direction, hb.counterparty, hb.delta, hb.balanceAfter], ['IN', 'Alice', '250000.00', '1250000.00']);
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
});

test('송금: 닉네임(대소문자 무시)으로도 가능, 하이픈 포함 계좌번호 허용', async () => {
  const { bank, a, bAcc } = await twoUsers();
  await bank.transfer(a, { toUsername: 'BOB', amount: '1' });
  const dashed = `${bAcc.slice(0, 4)}-${bAcc.slice(4, 8)}-${bAcc.slice(8)}`;
  await bank.transfer(a, { toAccountNumber: dashed, amount: '1' });
  assert.equal(await bal(bank, a), '999998.00');
});

test('송금: 잔액 초과/본인/없는 계좌/정지 계정/잘못된 번호 거절', async () => {
  const { bank, a, b, aAcc, bAcc, store } = await twoUsers();
  await assert.rejects(() => bank.transfer(a, { toUsername: 'bob', amount: '1000001' }), { code: 'INSUFFICIENT_FUNDS' });
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: aAcc, amount: '1' }), { code: 'SELF_TRANSFER' });
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: '700000000000', amount: '1' }), { code: 'NOT_FOUND' });
  await assert.rejects(() => bank.transfer(a, { toUsername: 'ghost', amount: '1' }), { code: 'NOT_FOUND' });
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: '123', amount: '1' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => bank.transfer(a, { amount: '1' }), { code: 'VALIDATION_ERROR' });
  await store.setUserStatus(b.id, 'SUSPENDED');
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: bAcc, amount: '1' }), { code: 'RECEIVER_UNAVAILABLE' });
  assert.equal(await bal(bank, a), '1000000.00');
});

test('전액 송금 가능, 잔액은 0이 되고 음수가 되지 않는다', async () => {
  const { bank, a, bAcc } = await twoUsers();
  const r = await bank.transfer(a, { toAccountNumber: bAcc, amount: '1000000.00' });
  assert.equal(r.balanceAfter, '0.00');
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: bAcc, amount: '1' }), { code: 'INSUFFICIENT_FUNDS' });
});

test('사용자 간 계좌 분리: 남의 accountId로 접근 불가', async () => {
  const { bank, a, b, bAcc } = await twoUsers();
  const bId = (await bank.getAccounts(b))[0].id;
  await assert.rejects(() => bank.getAccount(a, bId), { statusCode: 404 });
  await assert.rejects(() => bank.transfer(a, { accountId: bId, toAccountNumber: bAcc, amount: '1' }), { statusCode: 404 });
  await assert.rejects(() => bank.transactions(a, { accountId: bId }), { statusCode: 404 });
  assert.equal(await bal(bank, b), '1000000.00');
});

test('중복 송금 방지: 같은 Idempotency-Key는 한 번만 처리', async () => {
  const { bank, a, bAcc, b, store } = await twoUsers();
  const key = 'abcdef123456';
  const r1 = await bank.transfer(a, { toAccountNumber: bAcc, amount: '100' }, key);
  const r2 = await bank.transfer(a, { toAccountNumber: bAcc, amount: '100' }, key);
  assert.equal(r1.replayed, false);
  assert.equal(r2.replayed, true);
  assert.equal(r2.transactionId, r1.transactionId);
  assert.equal(r2.balanceAfter, r1.balanceAfter);
  assert.equal(await bal(bank, a), '999900.00');
  assert.equal(await bal(bank, b), '1000100.00');
  // 같은 키로 다른 금액을 보내면 거절
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: bAcc, amount: '1' }, key), { code: 'IDEMPOTENCY_KEY_REUSED' });
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
});

test('동시 요청 중복: 같은 키로 동시에 5번 보내도 1번만 처리', async () => {
  const { bank, a, bAcc } = await twoUsers();
  const rs = await Promise.all(Array.from({ length: 5 }, () => bank.transfer(a, { toAccountNumber: bAcc, amount: '10' }, 'same-key-1234')));
  assert.equal(new Set(rs.map((r) => r.transactionId)).size, 1);
  assert.equal(rs.filter((r) => !r.replayed).length, 1);
  assert.equal(await bal(bank, a), '999990.00');
});

test('다른 사용자의 같은 키는 서로 영향 없음', async () => {
  const { bank, a, b, aAcc, bAcc } = await twoUsers();
  await bank.transfer(a, { toAccountNumber: bAcc, amount: '5' }, 'shared-key-1');
  const r = await bank.transfer(b, { toAccountNumber: aAcc, amount: '5' }, 'shared-key-1');
  assert.equal(r.replayed, false);
});

test('동시 송금: 잔액 이상으로 빠져나가지 않는다 (음수 잔액 불가)', async () => {
  const { bank, a, bAcc, b, store } = await twoUsers();
  const results = await Promise.allSettled(Array.from({ length: 10 }, () => bank.transfer(a, { toAccountNumber: bAcc, amount: '300000' })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
  assert.equal(results.filter((r) => r.status === 'rejected' && r.reason.code === 'INSUFFICIENT_FUNDS').length, 7);
  assert.equal(await bal(bank, a), '100000.00');
  assert.equal(await bal(bank, b), '1900000.00');
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
});

test('서로 동시에 송금해도 교착/불일치 없음', async () => {
  const { bank, a, b, aAcc, bAcc, store } = await twoUsers();
  await Promise.all([
    ...Array.from({ length: 5 }, () => bank.transfer(a, { toAccountNumber: bAcc, amount: '10' })),
    ...Array.from({ length: 5 }, () => bank.transfer(b, { toAccountNumber: aAcc, amount: '10' })),
  ]);
  assert.equal(await bal(bank, a), '1000000.00');
  assert.equal(await bal(bank, b), '1000000.00');
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
});

test('거래 중 오류 시 전체 롤백 (한쪽만 반영되지 않음)', async () => {
  const { bank, a, b, bAcc, store } = await twoUsers();
  const origTx = store.transaction.bind(store);
  store.transaction = (fn) => origTx((view) => fn({ ...view, createTransfer: async () => { throw new Error('boom'); } }));
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: bAcc, amount: '1000' }), /boom/);
  store.transaction = origTx;
  assert.equal(await bal(bank, a), '1000000.00');
  assert.equal(await bal(bank, b), '1000000.00');
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
  assert.equal((await bank.transactions(a, {})).total, 1); // 가입 지급금만
});

test('수수료: 설정값대로 부과되고 원장에 수수료 계정 대변으로 기록', async () => {
  const { bank, a, b, bAcc, store } = await twoUsers({ settings: { 'bank.transferFeeRate': '0.01' } });
  const t = await bank.transfer(a, { toAccountNumber: bAcc, amount: '1000' });
  assert.equal(t.fee, '10.00');
  assert.equal(t.total, '1010.00');
  assert.equal(t.balanceAfter, '998990.00');
  assert.equal(await bal(bank, b), '1001000.00');
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
  const h = (await bank.transactions(a, { type: 'TRANSFER' })).items[0];
  assert.equal(h.fee, '10.00');
  assert.equal(h.delta, '-1010.00');
  assert.equal((await bank.transactions(b, {})).items[0].fee, '0.00'); // 받는 사람은 수수료 없음
});

test('수수료 때문에 잔액이 모자라면 거절', async () => {
  const { bank, a, bAcc } = await twoUsers({ settings: { 'bank.transferFeeRate': '0.01' } });
  await assert.rejects(() => bank.transfer(a, { toAccountNumber: bAcc, amount: '1000000' }), { code: 'INSUFFICIENT_FUNDS' });
});

test('송금 조회(lookup): 마스킹된 정보만 반환', async () => {
  const { bank, a, bAcc } = await twoUsers();
  const r = await bank.lookup(a, bAcc);
  assert.equal(r.username, 'Bob');
  assert.equal(r.accountNumberMasked, `${bAcc.slice(0, 4)}-****-${bAcc.slice(8)}`);
  assert.equal(r.isSelf, false);
  assert.equal((await bank.lookup(a, 'alice')).isSelf, true);
  assert.equal((await bank.lookup(a, 'BOB')).username, 'Bob');
  await assert.rejects(() => bank.lookup(a, 'ghost'), { statusCode: 404 });
});

test('거래 내역: 페이지네이션, 유형/기간 필터, 최신순', async () => {
  const { bank, a, bAcc, tick } = await twoUsers();
  for (let i = 1; i <= 6; i += 1) { await bank.transfer(a, { toAccountNumber: bAcc, amount: String(i) }); tick(); }
  const p1 = await bank.transactions(a, { pageSize: '4', page: '1' });
  assert.equal(p1.total, 7); // 가입 지급금 1 + 송금 6
  assert.equal(p1.totalPages, 2);
  assert.equal(p1.items[0].amount, '6.00');
  const p2 = await bank.transactions(a, { pageSize: '4', page: '2' });
  assert.equal(p2.items.length, 3);
  assert.equal(p2.items[2].type, 'GRANT');
  assert.equal((await bank.transactions(a, { type: 'transfer' })).total, 6);
  assert.equal((await bank.transactions(a, { type: 'GRANT' })).total, 1);
  await assert.rejects(() => bank.transactions(a, { type: 'NOPE' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => bank.transactions(a, { from: 'not-a-date' }), { code: 'VALIDATION_ERROR' });
  assert.equal((await bank.transactions(a, { from: '2999-01-01' })).total, 0);
});

test('거래 명세서: 기초/기말 잔액과 합계', async () => {
  const { bank, a, b, aAcc, bAcc, clock, tick } = await twoUsers({ settings: { 'bank.transferFeeRate': '0.01' } });
  const start = new Date(clock.t + 500);
  tick(1000);
  await bank.transfer(b, { toAccountNumber: aAcc, amount: '200' }); tick(); // Alice 입금 +200
  await bank.transfer(a, { toAccountNumber: bAcc, amount: '100' }); tick(); // 수수료 1.00
  await bank.transfer(a, { toAccountNumber: bAcc, amount: '50' }); // 수수료 0.5 → 1 VL 미만은 내림해서 0
  const end = new Date(clock.t + 1000);
  const st = await bank.statement(a, { from: start.toISOString(), to: end.toISOString() });
  assert.equal(st.openingBalance, '1000000.00');
  assert.equal(st.totalIn, '200.00');
  assert.equal(st.totalOut, '151.00');
  assert.equal(st.totalFees, '1.00');
  assert.equal(st.closingBalance, '1000049.00');
  assert.equal(st.items.length, 3);
  assert.equal(st.items[0].direction, 'IN');
  await assert.rejects(() => bank.statement(a, {}), { code: 'VALIDATION_ERROR' });
});

test('원장 검증기는 불일치를 실제로 잡아낸다', async () => {
  const { bank, a, bAcc, store } = await twoUsers();
  await bank.transfer(a, { toAccountNumber: bAcc, amount: '10' });
  assert.equal((await store.verifyLedgerIntegrity()).ok, true);
  store._state().bankAccounts[0].availableCents += 1n; // 일부러 캐시 훼손
  const v = await store.verifyLedgerIntegrity();
  assert.equal(v.ok, false);
  assert.equal(v.balanceMismatches.length, 1);
});

test('정책 조회: 기본값과 설정값 반영', async () => {
  const e = await twoUsers({ settings: { 'bank.transferFeeRate': '0.0125' } });
  assert.deepEqual(await e.bank.policy(), { currency: 'VL', transferFeeRate: '0.0125' });
});

test('송금 금액은 소수점 없는 정수만, 수수료도 1 VL 단위로 내림', async () => {
  const { bank, a, bAcc } = await twoUsers({ settings: { 'bank.transferFeeRate': '0.015' } });
  for (const amount of ['10.5', '0.5', '100.01']) await assert.rejects(() => bank.transfer(a, { toAccountNumber: bAcc, amount }), { code: 'VALIDATION_ERROR' }, amount);
  const r = await bank.transfer(a, { toAccountNumber: bAcc, amount: '1001' }); // 1.5% = 15.015 → 15
  assert.equal(r.fee, '15.00');
  assert.equal(r.balanceAfter, '998984.00');
  assert.equal((await bank.transfer(a, { toAccountNumber: bAcc, amount: '10' })).fee, '0.00'); // 0.15 → 0
});
