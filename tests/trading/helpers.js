'use strict';
const assert = require('node:assert/strict');
const { setup } = require('../helpers/setup');

const OPEN = ['OPEN', 'PARTIALLY_FILLED'];

/** 가상 시장 참여자까지 준비된 시장 + 사용자 n명 */
async function market(opts = {}, names = ['Alice', 'Bob']) {
  // 엔진(가상 시장 참여자 호가 포함) 검증을 위해 지정가를 켠다. 실제 서비스 기본값은 지정가 꺼짐(시장가만).
  const s = setup({ withMarket: true, ...opts, settings: { 'market.allowLimit': 'true', ...(opts.settings || {}) } });
  const out = await s.trading.bootstrap();
  const users = {};
  for (const n of names) { const r = await s.signup(n); users[n] = r.user; s.tick(); }
  const granted = BigInt(names.length) * 100000000n;
  return { ...s, ...users, users, out, granted };
}

const cash = (s, u) => s.bank.getAccounts(u).then((a) => a[0].availableBalance);
const reserved = (s, u) => s.bank.getAccounts(u).then((a) => a[0].reservedBalance);
const buy = (s, u, ticker, qty, extra = {}) => s.trading.placeOrder(u, { ticker, side: 'BUY', type: 'MARKET', quantity: String(qty), ...extra });
const sell = (s, u, ticker, qty, extra = {}) => s.trading.placeOrder(u, { ticker, side: 'SELL', type: 'MARKET', quantity: String(qty), ...extra });
const limit = (s, u, side, ticker, qty, price, key) => s.trading.placeOrder(u, { ticker, side, type: 'LIMIT', quantity: String(qty), limitPrice: String(price) }, key);

/** 모든 거래 후 항상 성립해야 하는 불변식 */
async function invariants(s, { mmCapital = 200000000000n } = {}) {
  const st = s.store._state();
  // 1) 계좌 예약금 = 미체결 매수 주문의 예약금 합
  for (const a of st.bankAccounts) {
    const sum = st.orders.filter((o) => o.accountId === a.id && o.side === 'BUY' && OPEN.includes(o.status)).reduce((x, o) => x + o.reservedCashCents, 0n);
    assert.equal(a.reservedCents, sum, '예약금 불일치');
  }
  // 2) 보유 주식 예약 수량 = 미체결 매도 주문 잔량 합, 예약 ≤ 보유
  for (const p of st.positions) {
    const sum = st.orders.filter((o) => o.userId === p.userId && o.listingId === p.listingId && o.side === 'SELL' && OPEN.includes(o.status)).reduce((x, o) => x + o.remainingQuantity, 0n);
    assert.equal(p.reservedQuantity, sum, '예약 수량 불일치');
    assert.ok(p.quantity >= p.reservedQuantity && p.quantity >= 0n);
  }
  // 3) 종목별 주식 총량은 변하지 않는다 (시장 참여자 초기 보유량 = 전체)
  const byListing = new Map();
  for (const p of st.positions) byListing.set(p.listingId, (byListing.get(p.listingId) || 0n) + p.quantity);
  for (const [lid, total] of byListing) {
    const l = st.listings.find((x) => x.id === lid);
    const mmInit = 200000000n * 100n / l.referencePriceCents; // 기본 보유 가치 2억 VL
    if (!s._customInventory) assert.equal(total, mmInit, `${l.ticker} 주식 총량 변동`);
  }
  // 4) 원장 검증
  const v = await s.store.verifyLedgerIntegrity();
  assert.equal(v.ok, true, JSON.stringify(v));
  // 5) 돈의 총량 = 가입 지급금 + 시장 참여자 자금 - (수수료 계정으로 간 금액 포함)
  const feeAcc = st.ledgerAccounts.find((x) => x.accountType === 'FEE_REVENUE').id;
  const fees = st.entries.filter((e) => e.ledgerAccountId === feeAcc).reduce((x, e) => x + e.creditCents, 0n);
  const held = st.bankAccounts.reduce((x, a) => x + a.availableCents + a.reservedCents, 0n);
  assert.equal(held + fees, s.granted + mmCapital, '화폐 총량 불일치');
}

module.exports = { market, cash, reserved, buy, sell, limit, invariants, OPEN };
