'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { market, cash, reserved, buy, sell, limit, invariants } = require('./helpers');

const price = (s, t) => s.trading.orderbook(t);

test('시장 준비: 가상 시장 참여자(SYSTEM)가 모든 종목에 매수·매도 호가 5단계를 깐다', async () => {
  const s = await market();
  assert.equal(s.out.enabled, true);
  const mm = await s.store.getMarketMaker();
  assert.equal(s.store._state().users.find((u) => u.id === mm.user.id).accountStatus, 'SYSTEM');
  const ob = await price(s, 'LMNT');
  assert.deepEqual(ob.asks.map((x) => x.price), ['25050.00', '25100.00', '25150.00', '25200.00', '25250.00']);
  assert.deepEqual(ob.bids.map((x) => x.price), ['24950.00', '24900.00', '24850.00', '24800.00', '24750.00']);
  assert.equal(ob.asks[0].quantity, '199');
  for (const l of s.store._state().listings) {
    const open = s.store._state().orders.filter((o) => o.listingId === l.id && ['OPEN'].includes(o.status));
    assert.equal(open.length, 10, l.ticker);
  }
  await invariants(s);
  // 다시 준비해도 중복 생성/자금 증가가 없다
  await s.trading.bootstrap();
  await invariants(s);
  assert.equal(s.store._state().orders.length, 550);
});

test('시스템 계정은 로그인/송금 불가, 예약된 닉네임은 가입 불가', async () => {
  const s = await market();
  await assert.rejects(() => s.auth.login({ identifier: 'vex_mm', password: 'disabled' }, { ip: '1' }), (e) => [401, 403].includes(e.statusCode));
  await assert.rejects(() => s.bank.lookup(s.Alice, 'vex_mm'), { statusCode: 404 });
  await assert.rejects(() => s.signup('VEX_MM'), { code: 'VALIDATION_ERROR' });
  const acc = s.store._state().bankAccounts.find((a) => a.userId === (s.store._state().users.find((u) => u.accountStatus === 'SYSTEM')).id);
  await assert.rejects(() => s.bank.transfer(s.Alice, { toAccountNumber: acc.accountNumber, amount: '1' }), { statusCode: 422 });
});

test('시장가 매수: 최우선 매도 호가에 체결, 현금/보유/현재가/거래량 반영, 호가 보충', async () => {
  const s = await market();
  const r = await buy(s, s.Alice, 'LMNT', 10);
  assert.equal(r.order.status, 'FILLED');
  assert.deepEqual(r.fills, [{ price: '25050.00', quantity: '10', fee: '0.00', total: '250500.00' }]);
  assert.equal(await cash(s, s.Alice), '749500.00');
  const pf = await s.trading.portfolio(s.Alice);
  assert.equal(pf.holdings[0].quantity, '10');
  assert.equal(pf.holdings[0].averageCost, '25050.00');
  assert.equal((await s.trading.orderbook('LMNT')).lastPrice, '25000.00'); // 현재가는 가격 갱신(틱)이 정한다. 체결가(25,050)가 아니다
  assert.equal((await s.trading.orderbook('LMNT')).asks[0].quantity, '199'); // 소진된 호가를 다시 채움
  const l = s.store._state().listings.find((x) => x.ticker === 'LMNT');
  assert.equal(l.volume, 10n);
  assert.equal(l.turnoverCents, 25050000n);
  await invariants(s);
});

test('왕복 거래(사고 바로 팔기)는 스프레드만큼 손해 → 돈이 복사되지 않는다', async () => {
  const s = await market();
  await buy(s, s.Alice, 'LMNT', 10);
  const r = await sell(s, s.Alice, 'LMNT', 10);
  assert.equal(r.fills[0].price, '24950.00');
  assert.equal(await cash(s, s.Alice), '999000.00'); // 10주 × 100 VL 손해
  const pf = await s.trading.portfolio(s.Alice);
  assert.equal(pf.holdings.length, 0);
  assert.equal(pf.summary.realizedPnl, '-1000.00');
  await invariants(s);
});

test('큰 수량을 사서 가격을 밀어 올린 뒤 되파는 차익거래가 불가능하다', async () => {
  const s = await market({ settings: { 'market.mm.levelValue': '300000' } }, ['Alice']);
  const start = BigInt((await cash(s, s.Alice)).replace('.', ''));
  for (let i = 0; i < 6; i += 1) { await buy(s, s.Alice, 'LMNT', 5).catch(() => {}); }
  const pos = (await s.trading.portfolio(s.Alice)).holdings[0];
  await sell(s, s.Alice, 'LMNT', Number(pos.quantity));
  assert.ok(BigInt((await cash(s, s.Alice)).replace('.', '')) < start);
  await invariants(s);
});

test('지정가 매수: 스프레드 안쪽이면 호가에 올라가고 현금을 예약, 취소하면 돌려받는다', async () => {
  const s = await market();
  const r = await limit(s, s.Alice, 'BUY', 'LMNT', 5, 25000);
  assert.equal(r.order.status, 'OPEN');
  assert.equal(r.order.reservedCash, '125000.00');
  assert.equal(await cash(s, s.Alice), '875000.00');
  assert.equal(await reserved(s, s.Alice), '125000.00');
  const ob = await price(s, 'LMNT');
  assert.equal(ob.bids[0].price, '25000.00');
  assert.equal(ob.bids[0].quantity, '5');
  await invariants(s);
  const c = await s.trading.cancelOrder(s.Alice, r.order.id);
  assert.equal(c.order.status, 'CANCELLED');
  assert.equal(await cash(s, s.Alice), '1000000.00');
  assert.equal(await reserved(s, s.Alice), '0.00');
  assert.equal((await s.trading.cancelOrder(s.Alice, r.order.id)).order.status, 'CANCELLED'); // 다시 취소해도 안전
  await invariants(s);
});

test('사용자끼리 체결: 먼저 낸 호가의 가격으로 체결(시장 참여자보다 유리하면 먼저)', async () => {
  const s = await market();
  await buy(s, s.Alice, 'LMNT', 10);
  const ask = await limit(s, s.Alice, 'SELL', 'LMNT', 5, 25040);
  assert.equal(ask.order.status, 'OPEN');
  assert.equal((await price(s, 'LMNT')).asks[0].price, '25040.00');
  const r = await buy(s, s.Bob, 'LMNT', 5);
  assert.deepEqual(r.fills.map((f) => f.price), ['25040.00']);
  assert.equal(await cash(s, s.Bob), '874800.00');
  assert.equal(await cash(s, s.Alice), '874700.00'); // 749,500 + 5 × 25,040
  assert.equal((await s.trading.getOrder(s.Alice, ask.order.id)).order.status, 'FILLED');
  assert.equal((await price(s, 'LMNT')).lastPrice, '25000.00'); // 체결해도 현재가는 그대로
  await invariants(s);
});

test('지정가는 유리한 가격으로 체결되고 남은 예약금은 돌려받는다', async () => {
  const s = await market();
  const r = await limit(s, s.Bob, 'BUY', 'LMNT', 5, 25100);
  assert.equal(r.order.status, 'FILLED');
  assert.deepEqual(r.fills.map((f) => f.price), ['25050.00']);
  assert.equal(await cash(s, s.Bob), '874750.00'); // 5 × 25,050 만 지불
  assert.equal(await reserved(s, s.Bob), '0.00');
  await invariants(s);
});

test('부분 체결: 일부만 체결되고 나머지는 호가에 남는다', async () => {
  const s = await market();
  await buy(s, s.Alice, 'LMNT', 10);
  await limit(s, s.Alice, 'SELL', 'LMNT', 10, 25040);
  const r = await limit(s, s.Bob, 'BUY', 'LMNT', 15, 25040);
  assert.equal(r.order.status, 'PARTIALLY_FILLED');
  assert.equal(r.order.filledQuantity, '10');
  assert.equal(r.order.remainingQuantity, '5');
  assert.equal(r.order.averageFillPrice, '25040.00');
  assert.equal(r.order.reservedCash, '125200.00'); // 남은 5주 × 25,040
  assert.equal(await reserved(s, s.Bob), '125200.00');
  assert.equal((await price(s, 'LMNT')).bids[0].price, '25040.00');
  await invariants(s);
  await s.trading.cancelOrder(s.Bob, r.order.id);
  assert.equal(await reserved(s, s.Bob), '0.00');
  await invariants(s);
});

test('시장가 주문은 체결 가능한 만큼만 체결하고 나머지는 취소', async () => {
  const s = await market({ settings: { 'market.mm.levelValue': '100000' } }, ['Alice']);
  const depth = (await price(s, 'LMNT')).asks.reduce((x, a) => x + Number(a.quantity), 0);
  const r = await buy(s, s.Alice, 'LMNT', 100);
  assert.equal(r.order.status, 'CANCELLED');
  assert.ok(Number(r.order.filledQuantity) > 0 && Number(r.order.filledQuantity) <= depth);
  assert.equal(r.order.remainingQuantity, String(100 - Number(r.order.filledQuantity)));
  await invariants(s);
});

test('체결할 호가가 없으면 시장가 주문은 거절 (주문이 남지 않음)', async () => {
  const s = await market({ settings: { 'market.mm.enabled': 'false' } }, ['Alice']);
  await assert.rejects(() => buy(s, s.Alice, 'LMNT', 1), { code: 'NO_LIQUIDITY' });
  assert.equal(s.store._state().orders.length, 0);
});

test('자기 주문과 체결될 수 있는 주문은 거절', async () => {
  const s = await market();
  await buy(s, s.Alice, 'LMNT', 10);
  await limit(s, s.Alice, 'SELL', 'LMNT', 5, 25040);
  await assert.rejects(() => limit(s, s.Alice, 'BUY', 'LMNT', 5, 25050), { code: 'SELF_TRADE' });
  await assert.rejects(() => buy(s, s.Alice, 'LMNT', 1), { code: 'SELF_TRADE' });
  await invariants(s);
});

test('잔액/보유 수량 부족 거절, 상태는 그대로', async () => {
  const s = await market();
  await assert.rejects(() => limit(s, s.Alice, 'BUY', 'LMNT', 100, 25000), { code: 'INSUFFICIENT_FUNDS' });
  const big = await buy(s, s.Alice, 'LMNT', 900); // 살 수 있는 만큼(약 39주)만 체결되고 나머지는 취소
  assert.equal(big.order.status, 'CANCELLED');
  assert.ok(Number(big.order.filledQuantity) > 0 && Number(big.order.filledQuantity) < 40);
  assert.ok(BigInt((await cash(s, s.Alice)).replace('.', '')) >= 0n);
  await assert.rejects(() => buy(s, s.Alice, 'LMNT', 1), { code: 'INSUFFICIENT_FUNDS' }); // 현금이 더 없으면 거절
  await assert.rejects(() => sell(s, s.Alice, 'CLDN', 1), { code: 'INSUFFICIENT_SHARES' });
  await assert.rejects(() => limit(s, s.Alice, 'SELL', 'CLDN', 1, 31300), { code: 'INSUFFICIENT_SHARES' });
  await assert.rejects(() => sell(s, s.Alice, 'LMNT', 100000), { code: 'INSUFFICIENT_SHARES' }); // 보유보다 많이 팔 수 없음
  await invariants(s);
});

test('입력 검증: 호가 단위, 가격 범위(±30%), 수량, 종목, 주문 종류', async () => {
  const s = await market();
  const place = (o) => s.trading.placeOrder(s.Alice, o);
  const base = { ticker: 'LMNT', side: 'BUY', type: 'LIMIT', quantity: '1', limitPrice: '25000' };
  await assert.rejects(() => place({ ...base, limitPrice: '25005' }), { code: 'VALIDATION_ERROR' }); // 호가 단위 10 VL
  await assert.rejects(() => place({ ...base, limitPrice: '17000' }), { code: 'PRICE_OUT_OF_BAND' });
  await assert.rejects(() => place({ ...base, limitPrice: '33000' }), { code: 'PRICE_OUT_OF_BAND' });
  await assert.rejects(() => place({ ...base, quantity: '0' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => place({ ...base, quantity: '1.5' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => place({ ...base, quantity: '-3' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => place({ ...base, quantity: '2000000' }), { code: 'QUANTITY_LIMIT' });
  await assert.rejects(() => place({ ...base, side: 'HOLD' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => place({ ...base, type: 'STOP' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => place({ ...base, limitPrice: undefined }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => place({ ...base, type: 'MARKET' }), { code: 'VALIDATION_ERROR' }); // 시장가에 가격 금지
  await assert.rejects(() => place({ ...base, ticker: 'ZZZZ' }), { statusCode: 404 });
  await assert.rejects(() => place({ ...base, ticker: "LM'NT" }), { code: 'VALIDATION_ERROR' });
  assert.equal((await place({ ...base, ticker: 'lmnt' })).order.status, 'OPEN'); // 소문자 종목 코드 허용
  await invariants(s);
});

test('중복 주문 방지: 같은 Idempotency-Key는 한 번만 체결', async () => {
  const s = await market();
  const key = 'order-key-0001';
  const a = await s.trading.placeOrder(s.Alice, { ticker: 'LMNT', side: 'BUY', type: 'MARKET', quantity: '3' }, key);
  const b = await s.trading.placeOrder(s.Alice, { ticker: 'LMNT', side: 'BUY', type: 'MARKET', quantity: '3' }, key);
  assert.equal(a.replayed, false); assert.equal(b.replayed, true);
  assert.equal(b.order.id, a.order.id);
  assert.equal((await s.trading.portfolio(s.Alice)).holdings[0].quantity, '3');
  await assert.rejects(() => s.trading.placeOrder(s.Alice, { ticker: 'LMNT', side: 'BUY', type: 'MARKET', quantity: '4' }, key), { code: 'IDEMPOTENCY_KEY_REUSED' });
  const rs = await Promise.all(Array.from({ length: 5 }, () => s.trading.placeOrder(s.Bob, { ticker: 'LMNT', side: 'BUY', type: 'MARKET', quantity: '1' }, 'same-key-9999')));
  assert.equal(rs.filter((r) => !r.replayed).length, 1);
  assert.equal((await s.trading.portfolio(s.Bob)).holdings[0].quantity, '1');
  await invariants(s);
});

test('시장 정지(CLOSED/HALTED)이면 주문 거절, 취소는 가능', async () => {
  const s = await market();
  const r = await limit(s, s.Alice, 'BUY', 'LMNT', 1, 25000);
  s.store._state().settings['market.status'] = 'HALTED';
  await assert.rejects(() => buy(s, s.Bob, 'LMNT', 1), { code: 'MARKET_CLOSED' });
  assert.equal((await s.trading.cancelOrder(s.Alice, r.order.id)).order.status, 'CANCELLED');
  s.store._state().settings['market.status'] = 'OPEN';
  const l = s.store._state().listings.find((x) => x.ticker === 'LMNT'); l.status = 'HALTED';
  await assert.rejects(() => buy(s, s.Bob, 'LMNT', 1), { code: 'TRADING_HALTED' });
  await invariants(s);
});

test('수수료: 매수·매도 각각 체결대금 × 수수료율, 수수료는 수수료 계정으로 (돈 총량 유지)', async () => {
  const s = await market({ settings: { 'market.feeRate': '0.01' } });
  const r = await buy(s, s.Alice, 'LMNT', 10);
  assert.equal(r.fills[0].fee, '2505.00');
  assert.equal(r.fills[0].total, '253005.00');
  assert.equal(await cash(s, s.Alice), '746995.00');
  const sold = await sell(s, s.Alice, 'LMNT', 10);
  assert.equal(sold.fills[0].fee, '2495.00'); // 24,950 × 10 × 1%
  assert.equal(sold.fills[0].total, '247005.00');
  const l = await s.trading.portfolioTransactions(s.Alice, {});
  assert.deepEqual(l.items.map((x) => x.side), ['SELL', 'BUY']);
  await invariants(s);
});

test('수수료 포함 지정가 예약: 예약금 = 주문금액 + 수수료', async () => {
  const s = await market({ settings: { 'market.feeRate': '0.01' } });
  const r = await limit(s, s.Alice, 'BUY', 'LMNT', 10, 25000);
  assert.equal(r.order.reservedCash, '252500.00');
  await s.trading.cancelOrder(s.Alice, r.order.id);
  assert.equal(await cash(s, s.Alice), '1000000.00');
  await invariants(s);
});

test('포트폴리오: 평균 단가, 평가금액, 손익, 총자산', async () => {
  const s = await market();
  await buy(s, s.Alice, 'LMNT', 10);
  await buy(s, s.Alice, 'CLDN', 5);
  const pf = await s.trading.portfolio(s.Alice);
  assert.equal(pf.holdings.length, 2);
  const lm = pf.holdings.find((h) => h.ticker === 'LMNT');
  assert.deepEqual([lm.quantity, lm.averageCost, lm.currentPrice, lm.value, lm.unrealizedPnl], ['10', '25050.00', '25000.00', '250000.00', '-500.00']); // 25,050에 샀고 현재가는 25,000 → 스프레드만큼 평가손
  // 현재가가 움직이면(가격 갱신) 평가손익이 변한다
  await limit(s, s.Alice, 'SELL', 'LMNT', 2, 25040);
  await buy(s, s.Bob, 'LMNT', 2);
  const pf2 = await s.trading.portfolio(s.Alice);
  const lm2 = pf2.holdings.find((h) => h.ticker === 'LMNT');
  assert.equal(lm2.currentPrice, '25000.00');
  assert.equal(lm2.quantity, '8');
  assert.equal(pf2.summary.realizedPnl, '-20.00');
  const total = BigInt(pf2.summary.totalAssets.replace('.', ''));
  assert.equal(total, BigInt(pf2.summary.cash.replace('.', '')) + BigInt(pf2.summary.reservedCash.replace('.', '')) + BigInt(pf2.summary.stockValue.replace('.', '')));
  await invariants(s);
});

test('호가창/체결 내역에는 개인 정보가 없다, 호가는 가격별로 합쳐진다', async () => {
  const s = await market();
  await limit(s, s.Alice, 'BUY', 'LMNT', 3, 25000);
  await limit(s, s.Bob, 'BUY', 'LMNT', 4, 25000);
  const ob = await price(s, 'LMNT');
  assert.deepEqual(ob.bids[0], { price: '25000.00', quantity: '7', orders: 2 });
  assert.ok(!JSON.stringify(ob).includes('userId') && !JSON.stringify(ob).includes('Alice'));
  await buy(s, s.Alice, 'LMNT', 1);
  const ex = await s.trading.executions('LMNT');
  assert.equal(ex.items.length, 1);
  assert.deepEqual(Object.keys(ex.items[0]).sort(), ['executedAt', 'price', 'quantity']);
});

test('차트: 같은 분의 체결은 하나의 캔들로 합쳐진다', async () => {
  const s = await market();
  s.clock.t = Date.UTC(2026, 11, 16, 10, 1, 0); // 15분 경계에 걸리지 않도록 시계를 고정
  await buy(s, s.Alice, 'LMNT', 1);
  await buy(s, s.Alice, 'LMNT', 2);
  const c = await s.trading.chart('LMNT', '1h');
  assert.equal(c.candles.length, 1);
  assert.deepEqual([c.candles[0].open, c.candles[0].close, c.candles[0].volume], ['25050.00', '25050.00', '3']);
  s.clock.t += 5 * 60000;
  await sell(s, s.Alice, 'LMNT', 1);
  const c2 = await s.trading.chart('LMNT', '1h');
  assert.equal(c2.candles.length, 2);
  assert.equal(c2.candles[1].close, '24950.00');
  assert.equal((await s.trading.chart('LMNT', '1d')).candles.length, 1); // 15분 단위로 합쳐짐
  await assert.rejects(() => s.trading.chart('LMNT', '7y'), { code: 'VALIDATION_ERROR' });
});

test('주문 목록/상세/취소 권한: 남의 주문은 보이지 않고 취소할 수 없다', async () => {
  const s = await market();
  const r = await limit(s, s.Alice, 'BUY', 'LMNT', 1, 25000);
  await assert.rejects(() => s.trading.cancelOrder(s.Bob, r.order.id), { statusCode: 404 });
  await assert.rejects(() => s.trading.getOrder(s.Bob, r.order.id), { statusCode: 404 });
  await assert.rejects(() => s.trading.cancelOrder(s.Alice, 'not-a-uuid'), { statusCode: 404 });
  assert.equal((await s.trading.listOrders(s.Bob, {})).total, 0);
  const open = await s.trading.listOrders(s.Alice, { status: 'open' });
  assert.equal(open.total, 1);
  await buy(s, s.Alice, 'CLDN', 1);
  assert.equal((await s.trading.listOrders(s.Alice, { status: 'closed' })).total, 1);
  assert.equal((await s.trading.listOrders(s.Alice, { ticker: 'cldn' })).total, 1);
  await assert.rejects(() => s.trading.listOrders(s.Alice, { status: 'weird' }), { code: 'VALIDATION_ERROR' });
  const filled = (await s.trading.listOrders(s.Alice, { status: 'closed' })).items[0];
  await assert.rejects(() => s.trading.cancelOrder(s.Alice, filled.id), { code: 'ORDER_NOT_CANCELLABLE' });
});

test('미체결 주문 개수 제한', async () => {
  const s = await market({ settings: { 'market.maxOpenOrders': '2' } });
  await limit(s, s.Alice, 'BUY', 'LMNT', 1, 25000);
  await limit(s, s.Alice, 'BUY', 'LMNT', 1, 24990);
  await assert.rejects(() => limit(s, s.Alice, 'BUY', 'LMNT', 1, 24980), { code: 'TOO_MANY_OPEN_ORDERS' });
});

test('동시 주문: 여러 사용자가 동시에 사고팔아도 예약/보유/원장 불변식 유지', async () => {
  const s = await market({}, ['Alice', 'Bob', 'Cara']);
  await buy(s, s.Alice, 'LMNT', 20);
  const jobs = [];
  for (let i = 0; i < 6; i += 1) {
    jobs.push(buy(s, s.Bob, 'LMNT', 2).catch(() => null));
    jobs.push(limit(s, s.Alice, 'SELL', 'LMNT', 2, 25030 + i * 0).catch(() => null));
    jobs.push(limit(s, s.Cara, 'BUY', 'LMNT', 2, 25030).catch(() => null));
    jobs.push(buy(s, s.Cara, 'CLDN', 1).catch(() => null));
  }
  await Promise.all(jobs);
  await invariants(s);
  for (const u of [s.Alice, s.Bob, s.Cara]) assert.ok(BigInt((await cash(s, u)).replace('.', '')) >= 0n);
});

test('가상 시장 참여자의 재고가 바닥나면 더 이상 매도 호가를 내지 않는다 (무한 공급 아님)', async () => {
  const s = await market({ settings: { 'market.mm.inventoryValue': '200000', 'market.mm.levelValue': '100000' } }, ['Alice']);
  s._customInventory = true;
  const shares = s.store._state().positions.find((p) => p.listingId === s.store._state().listings.find((l) => l.ticker === 'LMNT').id).quantity;
  assert.ok(shares <= 8n);
  await buy(s, s.Alice, 'LMNT', Number(shares)).catch(() => {});
  const ob = await price(s, 'LMNT');
  assert.equal(ob.asks.length, 0);
  await invariants(s);
});

test('거래 내역(은행)에 주식 체결이 표시되고 수수료는 내가 낸 것만 보인다', async () => {
  const s = await market({ settings: { 'market.feeRate': '0.01' } });
  await buy(s, s.Alice, 'LMNT', 10);
  await sell(s, s.Alice, 'LMNT', 10);
  const h = await s.bank.transactions(s.Alice, { type: 'TRADE' });
  assert.equal(h.total, 2);
  assert.deepEqual([h.items[0].direction, h.items[0].fee, h.items[0].delta], ['IN', '2495.00', '247005.00']);
  assert.deepEqual([h.items[1].direction, h.items[1].fee, h.items[1].delta], ['OUT', '2505.00', '-253005.00']);
  assert.match(h.items[1].description, /LMNT 10주 @ 25050\.00/);
});

test('시장 목록에 거래량/거래대금이 반영되고 정렬할 수 있다', async () => {
  const s = await market();
  const { createMarketService } = require('../../src/services/marketService');
  const { createMemoryMarketStore } = require('../helpers/memoryMarketStore');
  const ms = createMemoryMarketStore(s.market);
  // 거래소 데이터를 시장 서비스와 같은 원본으로 공유하도록 거래 결과를 반영
  await buy(s, s.Alice, 'LMNT', 7);
  const l = s.store._state().listings.find((x) => x.ticker === 'LMNT');
  const dl = ms._data.listings.find((x) => x.id === l.id);
  dl.lastPriceCents = l.lastPriceCents; dl.volume = l.volume; dl.turnoverCents = l.turnoverCents;
  const market2 = createMarketService({ store: ms });
  const top = await market2.listStocks({ sort: 'volume', pageSize: '1' });
  assert.equal(top.items[0].ticker, 'LMNT');
  assert.deepEqual([top.items[0].volume, top.items[0].turnover], ['7', '175350.00']);
});

test('기본 설정: 지정가는 쓸 수 없고 시장가만 가능 (type 생략 = 시장가)', async () => {
  const s = await market({ settings: { 'market.allowLimit': 'false' } });
  await assert.rejects(() => limit(s, s.Alice, 'BUY', 'LMNT', 1, 25000), { code: 'LIMIT_DISABLED' });
  const r = await s.trading.placeOrder(s.Alice, { ticker: 'LMNT', side: 'BUY', quantity: 2 });
  assert.equal(r.order.type, 'MARKET');
  assert.equal(r.order.status, 'FILLED');
  assert.equal((await s.trading.listOrders(s.Alice, { status: 'open' })).total, 0); // 사용자에게는 미체결 주문이 생기지 않는다
  await invariants(s);
});

test('소수점 없는 가격·금액: 모든 호가와 체결가가 1 VL 단위 정수, 수수료도 정수', async () => {
  const s = await market({ settings: { 'market.feeRate': '0.003' } });
  for (const o of s.store._state().orders) assert.equal(o.limitPriceCents % 100n, 0n, `호가 ${o.limitPriceCents}`);
  const r = await buy(s, s.Alice, 'HRVS', 7); // 저가주 (2,900 VL대)
  assert.ok(r.fills.every((f) => /\.00$/.test(f.price) && /\.00$/.test(f.fee) && /\.00$/.test(f.total)));
  const sold = await sell(s, s.Alice, 'HRVS', 7);
  assert.ok(sold.fills.every((f) => /\.00$/.test(f.price) && /\.00$/.test(f.fee) && /\.00$/.test(f.total)));
  await invariants(s);
});
