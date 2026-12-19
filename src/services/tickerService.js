'use strict';

const { resolveMarketSettings, MARKET_KEYS } = require('./marketSettings');
const { nextPrice } = require('./priceModel');

/**
 * 가격 갱신(틱). 주문이 없어도 몇 초마다 모든 종목의 가격이 스스로 움직인다.
 * - 서버가 일시정지(world.paused)면 틱이 진행되지 않는다 → 시간이 흐르지 않는다.
 * - 진행한 틱 수는 DB에 저장되어(sim.state) 서버를 다시 켜도 이어지고, 서버가 둘이어도 한 번만 처리된다.
 * - 가격은 "기준가(reference)"가 움직이고, 가상 시장 참여자의 호가는 주문이 들어올 때 그 기준가로 새로 맞춰진다.
 */
function createTickerService({ store, now = () => new Date(), rng = Math.random, logger = null }) {
  let timer = null;
  let stopped = false;

  async function tick() {
    const st = resolveMarketSettings(await store.getSettings(MARKET_KEYS));
    let info = null;
    await store.transaction(async (tx) => {
      const state = await tx.lockSimState();
      const paused = String((await tx.getSettings(['world.paused']))['world.paused'] ?? 'false').toLowerCase() === 'true';
      if (paused) return; // 일시정지: 시간이 흐르지 않는다
      const t = now();
      if (state.lastTickAt && t.getTime() - state.lastTickAt.getTime() < st.sim.tickSeconds * 800) return; // 다른 서버가 방금 처리했다
      const ticks = state.ticks + 1;
      await tx.saveSimState({ ticks, lastTickAt: t });
      info = { ticks, at: t, rollover: ticks % st.sim.dayTicks === 0 };
    });
    if (!info) return { ran: false, delayMs: st.sim.tickSeconds * 1000 };

    const listings = (await store.listActiveListings()).sort((a, b) => (a.id < b.id ? -1 : 1));
    let moved = 0;
    for (const l0 of listings) {
      await store.transaction(async (tx) => {
        const l = await tx.lockListing(l0.id);
        const next = nextPrice({ refCents: l.referencePriceCents, anchorCents: l.anchorPriceCents, status: l0.financialStatus, volatility: st.sim.volatility, rng });
        const patch = { referencePriceCents: next, lastPriceCents: next };
        if (info.rollover) patch.previousCloseCents = next; // 하루가 끝나면 오늘 가격이 "어제 가격"이 된다
        await tx.updateListing(l.id, patch);
        await tx.recordCandle(l.id, info.at, next, 0n, 0n);
        if (next !== l.referencePriceCents) moved += 1;
      });
    }
    return { ran: true, ticks: info.ticks, rollover: info.rollover, moved, delayMs: st.sim.tickSeconds * 1000 };
  }

  /** 서버 안에서 계속 돌린다. 간격은 매번 설정에서 다시 읽는다. */
  function start() {
    stopped = false;
    const loop = async () => {
      if (stopped) return;
      let delay = 10000;
      try { delay = (await tick()).delayMs; } catch (e) { if (logger) logger.error('ticker_failed', { message: e.message }); }
      if (!stopped) timer = setTimeout(loop, delay);
    };
    timer = setTimeout(loop, 3000);
  }
  function stop() { stopped = true; if (timer) clearTimeout(timer); }

  return { tick, start, stop };
}

module.exports = { createTickerService };
