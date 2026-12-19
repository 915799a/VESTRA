'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { market, cash, buy, sell, invariants } = require('./helpers');
const { createTickerService } = require('../../src/services/tickerService');
const { nextPrice } = require('../../src/services/priceModel');
const { ladder, tickCents } = require('../../src/services/marketMath');
const { parseRate } = require('../../src/utils/money');

/** 재현 가능한 난수 */
function seeded(seed = 7) { let x = seed; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; }
const mkTicker = (s, seed) => createTickerService({ store: s.store, now: () => new Date(s.clock.t), rng: seeded(seed) });
const L = (s, t) => s.store._state().listings.find((x) => x.ticker === t);

test('가격 모델: 같은 난수면 같은 결과, 1 VL 단위 정수, 기준 가격의 50~200% 안', () => {
  const args = { refCents: 2500000n, anchorCents: 2500000n, status: 'GROWTH', volatility: 1 };
  assert.equal(nextPrice({ ...args, rng: seeded(1) }), nextPrice({ ...args, rng: seeded(1) }));
  let p = 2500000n;
  const rng = seeded(3);
  for (let i = 0; i < 5000; i += 1) {
    p = nextPrice({ refCents: p, anchorCents: 2500000n, status: 'CRISIS', volatility: 5, rng });
    assert.equal(p % tickCents(p), 0n);
    assert.equal(p % 100n, 0n);
    assert.ok(p >= 1250000n && p <= 5000000n, `범위 밖: ${p}`);
  }
});

test('가격 모델: 변동 0이면 안 움직이고(기준가에 있을 때), 불안한 회사일수록 더 크게 움직이며 기준 가격으로 되돌아온다', () => {
  assert.equal(nextPrice({ refCents: 2500000n, anchorCents: 2500000n, status: 'STABLE', volatility: 0, rng: seeded(2) }), 2500000n);
  const spread = (status) => { let p = 2500000n; const rng = seeded(11); let sum = 0; for (let i = 0; i < 3000; i += 1) { const n = nextPrice({ refCents: p, anchorCents: 2500000n, status, volatility: 1, rng }); sum += Math.abs(Number(n - p)); p = n; } return sum; };
  assert.ok(spread('CRISIS') > spread('STABLE') * 2);
  // 기준보다 많이 올라 있으면 평균적으로 내려온다
  let down = 0; const rng = seeded(5);
  for (let i = 0; i < 400; i += 1) if (nextPrice({ refCents: 3500000n, anchorCents: 2500000n, status: 'STABLE', volatility: 1, rng }) < 3500000n) down += 1;
  assert.ok(down > 350);
});

test('틱: 주문이 없어도 모든 종목의 가격이 스스로 움직이고, 현재가=기준가, 소수점 없음, 1분봉에 기록', async () => {
  const s = await market({}, ['Alice']);
  const t = mkTicker(s);
  const before = new Map(s.store._state().listings.map((l) => [l.ticker, l.lastPriceCents]));
  const r = await t.tick();
  assert.equal(r.ran, true);
  assert.equal(r.ticks, 1);
  assert.ok(r.moved >= 40, `움직인 종목 ${r.moved}`);
  for (const l of s.store._state().listings) {
    assert.equal(l.lastPriceCents, l.referencePriceCents);
    assert.equal(l.lastPriceCents % 100n, 0n);
  }
  assert.ok([...before].some(([k, v]) => L(s, k).lastPriceCents !== v));
  const c = await s.trading.chart('LMNT', '1h');
  assert.equal(c.candles.length, 1);
  assert.equal(c.candles[0].volume, '0');
  assert.equal(c.currentPrice, formatVl(L(s, 'LMNT').lastPriceCents));
});
const formatVl = (c) => `${c / 100n}.00`;

test('틱: 간격이 지나야 다음 틱, 같은 시각에 두 번 부르면 한 번만 (서버가 둘이어도 안전)', async () => {
  const s = await market({}, ['Alice']);
  const t = mkTicker(s);
  assert.equal((await t.tick()).ran, true);
  assert.equal((await t.tick()).ran, false);
  s.clock.t += 5000; // 기본 10초 간격의 80%(8초) 미만
  assert.equal((await t.tick()).ran, false);
  s.clock.t += 5000;
  const r = await t.tick();
  assert.equal(r.ran, true);
  assert.equal(r.ticks, 2);
  // 동시에 여러 번 불러도 한 번만 처리
  s.clock.t += 10000;
  const rs = await Promise.all([t.tick(), t.tick(), t.tick()]);
  assert.equal(rs.filter((x) => x.ran).length, 1);
  assert.equal(s.store._state().settings['sim.state'].ticks, 3);
});

test('일시정지: 가격 시간이 흐르지 않고(틱 수도 그대로), 재개하면 이어서 움직인다', async () => {
  const s = await market({}, ['Alice']);
  const t = mkTicker(s);
  await t.tick();
  const frozen = new Map(s.store._state().listings.map((l) => [l.ticker, l.lastPriceCents]));
  s.store._state().settings['world.paused'] = 'true';
  for (let i = 0; i < 5; i += 1) { s.clock.t += 10000; assert.equal((await t.tick()).ran, false); }
  assert.equal(s.store._state().settings['sim.state'].ticks, 1);
  for (const l of s.store._state().listings) assert.equal(l.lastPriceCents, frozen.get(l.ticker));
  s.store._state().settings['world.paused'] = 'false';
  s.clock.t += 10000;
  const r = await t.tick();
  assert.equal(r.ran, true);
  assert.equal(r.ticks, 2); // 멈춘 동안은 세지 않는다
});

test('하루가 지나면(기본 144틱) 어제 가격이 오늘 가격으로 바뀐다', async () => {
  const s = await market({ settings: { 'sim.dayTicks': '3' } }, ['Alice']);
  const t = mkTicker(s);
  for (let i = 0; i < 2; i += 1) { await t.tick(); s.clock.t += 10000; }
  assert.equal(L(s, 'LMNT').previousCloseCents, 2500000n); // 아직 어제 가격 = 처음 가격
  const r = await t.tick();
  assert.equal(r.rollover, true);
  const l = L(s, 'LMNT');
  assert.equal(l.previousCloseCents, l.lastPriceCents);
  const d = await s.trading.orderbook('LMNT');
  assert.equal(d.previousClose, d.lastPrice);
});

test('가격이 움직여도 옛(싼/비싼) 호가로 거래할 수 없다: 주문 직전에 호가가 현재 가격에 맞춰진다', async () => {
  const s = await market({ settings: { 'sim.volatility': '5' } }, ['Alice']);
  const t = mkTicker(s, 21);
  for (let i = 0; i < 6; i += 1) { await t.tick(); s.clock.t += 10000; }
  const ref = L(s, 'LMNT').referencePriceCents;
  assert.notEqual(ref, 2500000n);
  const r = await buy(s, s.Alice, 'LMNT', 1);
  const expectedAsk = ladder(ref, { levels: 5, halfSpread: parseRate('0.002'), step: parseRate('0.002'), levelValueCents: 500000000n }).find((x) => x.side === 'SELL').priceCents;
  assert.equal(r.fills[0].price, `${expectedAsk / 100n}.00`);
  const ob = await s.trading.orderbook('LMNT');
  assert.equal(ob.asks[0].price, `${expectedAsk / 100n}.00`);
  assert.equal(ob.lastPrice, `${ref / 100n}.00`);
  await invariants(s);
});

test('가격이 계속 움직이는 동안 사고팔아도 돈·주식·원장이 어긋나지 않고, 평가는 현재가로 계산된다', async () => {
  const s = await market({ settings: { 'sim.volatility': '3' } }, ['Alice', 'Bob']);
  const t = mkTicker(s, 99);
  for (let round = 0; round < 8; round += 1) {
    await t.tick(); s.clock.t += 10000;
    await buy(s, s.Alice, 'LMNT', 2).catch(() => {});
    await buy(s, s.Bob, 'CLDN', 3).catch(() => {});
    if (round % 2) { await sell(s, s.Alice, 'LMNT', 1).catch(() => {}); await sell(s, s.Bob, 'CLDN', 1).catch(() => {}); }
  }
  await invariants(s);
  const pf = await s.trading.portfolio(s.Alice);
  const h = pf.holdings[0];
  assert.equal(h.currentPrice, `${L(s, 'LMNT').lastPriceCents / 100n}.00`);
  assert.equal(BigInt(h.value.split('.')[0]), BigInt(h.quantity) * (L(s, 'LMNT').lastPriceCents / 100n));
  assert.ok(BigInt((await cash(s, s.Alice)).replace('.', '')) >= 0n);
});

test('방향성이 없어서 한 종목을 계속 사고팔아도 평균적으로 이득을 보지 못한다 (스프레드만큼 손해)', async () => {
  const s = await market({}, ['Alice']);
  const t = mkTicker(s, 1234);
  const start = BigInt((await cash(s, s.Alice)).replace('.', ''));
  for (let i = 0; i < 40; i += 1) { await t.tick(); s.clock.t += 10000; await buy(s, s.Alice, 'HRVS', 20); await sell(s, s.Alice, 'HRVS', 20); }
  const end = BigInt((await cash(s, s.Alice)).replace('.', ''));
  assert.ok(end < start, `사고 바로 파는 것만 반복하면 손해: ${start} → ${end}`);
  await invariants(s);
});
