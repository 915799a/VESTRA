'use strict';

const { feeOf } = require('../utils/money');

const SCALE = 1000000n;

/** 호가 단위(센트): 1,000 VL 미만 0.10 / 10,000 VL 미만 1 / 그 이상 10 */
function tickCents(priceCents) {
  if (priceCents < 100000n) return 10n;
  if (priceCents < 1000000n) return 100n;
  return 1000n;
}
const isOnTick = (priceCents) => priceCents % tickCents(priceCents) === 0n;
const floorTo = (v, t) => (v / t) * t;
const ceilTo = (v, t) => ((v + t - 1n) / t) * t;

/** 지정가 매수 시 묶어두는 금액 = 주문금액 + 수수료 */
function reserveFor(qty, limitCents, feeRate) {
  const notional = qty * limitCents;
  return notional + feeOf(notional, feeRate);
}

/** 사용 가능 현금으로 살 수 있는 최대 수량(수수료 포함, 최대 maxQty) */
function affordableQty(maxQty, priceCents, availableCents, feeRate) {
  const cost = (q) => q * priceCents + feeOf(q * priceCents, feeRate);
  let q = (availableCents * SCALE) / (priceCents * (SCALE + feeRate));
  if (q > maxQty) q = maxQty;
  while (q > 0n && cost(q) > availableCents) q -= 1n;
  while (q < maxQty && cost(q + 1n) <= availableCents) q += 1n;
  return q;
}

/** 기준가 주변의 가상 시장 참여자 호가 사다리 (매도는 올림, 매수는 내림 → 항상 스프레드가 남는다) */
function ladder(refCents, { levels, halfSpread, step, levelValueCents }) {
  const tick = tickCents(refCents);
  const out = [];
  for (let k = 0n; k < BigInt(levels); k += 1n) {
    const up = SCALE + halfSpread + k * step;
    const down = SCALE - halfSpread - k * step;
    const ask = ceilTo((refCents * up) / SCALE + ((refCents * up) % SCALE > 0n ? 1n : 0n), tick);
    const bid = floorTo((refCents * down) / SCALE, tick);
    const qty = (levelValueCents / ask) > 0n ? levelValueCents / ask : 1n;
    out.push({ side: 'SELL', priceCents: ask, qty }, { side: 'BUY', priceCents: bid > 0n ? bid : tick, qty });
  }
  return out;
}

module.exports = { tickCents, isOnTick, reserveFor, affordableQty, ladder, floorTo, ceilTo };
