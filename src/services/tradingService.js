'use strict';

const {
  StoreConflictError, StoreNegativeBalanceError,
  validation, notFound, forbidden, conflict, unprocessable,
} = require('../utils/errors');
const { parseAmount, formatCents, feeWhole: feeOf } = require('../utils/money');
const { validateIdempotencyKey, str } = require('../utils/validate');
const { resolveMarketSettings, MARKET_KEYS } = require('./marketSettings');
const { tickCents, isOnTick, reserveFor, affordableQty, ladder } = require('./marketMath');
const { creditFromTreasury } = require('./ledgerOps');
const { generateAccountNumber } = require('./accountNumber');

const OPEN = ['OPEN', 'PARTIALLY_FILLED'];
const CLOSED = ['FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCALE = 1000000n;
const MM_USERNAME = 'vex_mm';
const bpOf = (num, den) => (den === 0n ? null : (num * 10000n) / den);
const min = (a, b) => (a < b ? a : b);
const RANGES = {
  '1h': [3600, 60], '1d': [86400, 900], '1w': [7 * 86400, 3600], '1m': [30 * 86400, 14400],
  '3m': [90 * 86400, 43200], '6m': [180 * 86400, 86400], '1y': [365 * 86400, 86400], all: [null, 86400],
};

function createTradingService({ store, now = () => new Date() }) {
  // ------------------------------------------------------------------ 보기 변환
  const listingMap = async () => new Map((await store.listActiveListings()).map((l) => [l.id, l]));

  function orderView(o, listing) {
    return {
      id: o.id,
      ticker: listing ? listing.ticker : null,
      companyName: listing ? listing.companyName : null,
      side: o.side,
      type: o.orderType,
      quantity: o.quantity.toString(),
      filledQuantity: o.filledQuantity.toString(),
      remainingQuantity: o.remainingQuantity.toString(),
      limitPrice: o.limitPriceCents === null ? null : formatCents(o.limitPriceCents),
      averageFillPrice: o.filledQuantity > 0n ? formatCents(o.filledNotionalCents / o.filledQuantity) : null,
      reservedCash: formatCents(o.reservedCashCents),
      status: o.status,
      cancelable: OPEN.includes(o.status),
      createdAt: o.createdAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------ 입력 검증
  function parseOrderInput(body) {
    const ticker = str(body.ticker).trim().toUpperCase();
    if (!/^[A-Z]{2,6}$/.test(ticker)) throw validation('종목 코드가 올바르지 않습니다.');
    const side = str(body.side).trim().toUpperCase();
    if (!['BUY', 'SELL'].includes(side)) throw validation('주문 방향은 BUY(매수) 또는 SELL(매도)여야 합니다.');
    const type = str(body.type !== undefined ? body.type : body.orderType).trim().toUpperCase() || 'MARKET';
    if (!['MARKET', 'LIMIT'].includes(type)) throw validation('주문 유형은 MARKET(시장가) 또는 LIMIT(지정가)여야 합니다.');
    const q = typeof body.quantity === 'number' ? String(body.quantity) : str(body.quantity).trim();
    if (!/^\d{1,10}$/.test(q) || BigInt(q) < 1n) throw validation('수량은 1 이상의 정수여야 합니다.');
    let limitCents = null;
    const hasLimit = body.limitPrice !== undefined && body.limitPrice !== null && body.limitPrice !== '';
    if (type === 'LIMIT') {
      limitCents = parseAmount(body.limitPrice);
      if (limitCents === null) throw validation('지정가 주문은 올바른 가격을 입력해야 합니다.');
    } else if (hasLimit) {
      throw validation('시장가 주문에는 가격을 입력할 수 없습니다.');
    }
    return { ticker, side, type, quantity: BigInt(q), limitCents };
  }

  // ------------------------------------------------------------------ 예약 해제/취소 (트랜잭션 안에서 호출)
  async function releaseOrder(tx, o, status) {
    if (o.side === 'BUY' && o.reservedCashCents > 0n) {
      await tx.adjustBalances(o.accountId, { availableDelta: o.reservedCashCents, reservedDelta: -o.reservedCashCents });
    }
    if (o.side === 'SELL' && o.remainingQuantity > 0n) {
      const pos = await tx.getPosition(o.userId, o.listingId);
      pos.reservedQuantity -= o.remainingQuantity;
      await tx.savePosition(pos);
    }
    await tx.updateOrder(o.id, { status, reservedCashCents: 0n });
  }

  // ------------------------------------------------------------------ 체결 1건
  async function executeFill(tx, ctx, buy, sell, qty, priceCents) {
    const { listing, feeRate } = ctx;
    const notional = qty * priceCents;
    const buyFee = feeOf(notional, feeRate);
    const sellFee = feeOf(notional, feeRate);
    const pay = notional + buyFee;
    const proceeds = notional - sellFee;

    // 구매자 현금
    let buyerBal;
    if (buy.orderType === 'LIMIT') {
      const portion = buy.remainingQuantity === qty ? buy.reservedCashCents : min(buy.reservedCashCents, reserveFor(qty, buy.limitPriceCents, feeRate));
      if (pay > portion) throw new Error('내부 오류: 예약금보다 큰 체결 대금');
      buyerBal = await tx.adjustBalances(buy.accountId, { availableDelta: portion - pay, reservedDelta: -portion });
      buy.reservedCashCents -= portion;
    } else {
      buyerBal = await tx.adjustBalances(buy.accountId, { availableDelta: -pay, reservedDelta: 0n });
    }
    // 판매자 현금
    const sellerBal = await tx.adjustBalances(sell.accountId, { availableDelta: proceeds, reservedDelta: 0n });
    ctx.bal.set(buy.accountId, buyerBal);
    ctx.bal.set(sell.accountId, sellerBal);

    // 보유 주식
    const bp = (await tx.getPosition(buy.userId, listing.id)) || { userId: buy.userId, listingId: listing.id, quantity: 0n, reservedQuantity: 0n, costBasisCents: 0n, realizedPnlCents: 0n };
    bp.quantity += qty; bp.costBasisCents += pay;
    await tx.savePosition(bp);
    const sp = await tx.getPosition(sell.userId, listing.id);
    const costRemoved = sp.quantity === qty ? sp.costBasisCents : (sp.costBasisCents * qty) / sp.quantity;
    sp.quantity -= qty; sp.reservedQuantity -= qty; sp.costBasisCents -= costRemoved; sp.realizedPnlCents += proceeds - costRemoved;
    await tx.savePosition(sp);

    // 주문 상태
    for (const o of [buy, sell]) {
      o.remainingQuantity -= qty; o.filledQuantity += qty; o.filledNotionalCents += notional;
      o.status = o.remainingQuantity === 0n ? 'FILLED' : 'PARTIALLY_FILLED';
      if (o !== ctx.incoming) {
        await tx.updateOrder(o.id, { remainingQuantity: o.remainingQuantity, filledQuantity: o.filledQuantity, filledNotionalCents: o.filledNotionalCents, reservedCashCents: o.reservedCashCents, status: o.status });
      }
    }

    // 원장 (차변 = 대변): 구매자 pay = 판매자 proceeds + 수수료
    const feeAcc = await tx.getSystemLedgerAccount('FEE_REVENUE');
    const ltx = await tx.createLedgerTransaction({
      type: 'TRADE', idempotencyKey: null, description: `체결 ${listing.ticker} ${qty}주 @ ${formatCents(priceCents)}`,
      amountCents: notional, feeCents: buyFee + sellFee, memo: null,
    });
    const entries = [
      { ledgerAccountId: ctx.accounts.get(buy.accountId).ledgerAccountId, debitCents: pay, creditCents: 0n, balanceAfterCents: buyerBal.availableCents + buyerBal.reservedCents },
      { ledgerAccountId: ctx.accounts.get(sell.accountId).ledgerAccountId, debitCents: 0n, creditCents: proceeds, balanceAfterCents: sellerBal.availableCents + sellerBal.reservedCents },
    ];
    if (buyFee + sellFee > 0n) entries.push({ ledgerAccountId: feeAcc.id, debitCents: 0n, creditCents: buyFee + sellFee, balanceAfterCents: null });
    await tx.addLedgerEntries(ltx.id, entries);

    await tx.insertExecution({
      listingId: listing.id, buyOrderId: buy.id, sellOrderId: sell.id, buyerUserId: buy.userId, sellerUserId: sell.userId,
      priceCents, quantity: qty, buyFeeCents: buyFee, sellFeeCents: sellFee, ledgerTransactionId: ltx.id, executedAt: ltx.createdAt,
    });
    // 현재가(lastPrice)는 가격 갱신(틱)이 정한다. 체결은 거래량·거래대금만 늘린다.
    await tx.updateListing(listing.id, { volumeDelta: qty, turnoverDeltaCents: notional });
    await tx.recordCandle(listing.id, ltx.createdAt, priceCents, qty, notional);
    ctx.lastPriceCents = priceCents;
    const incomingIsBuy = ctx.incoming === buy;
    ctx.fills.push({ price: formatCents(priceCents), quantity: qty.toString(), fee: formatCents(incomingIsBuy ? buyFee : sellFee), total: formatCents(incomingIsBuy ? pay : proceeds) });
  }

  // ------------------------------------------------------------------ 가상 시장 참여자 호가 보충
  async function refreshLiquidity(tx, { listing, mm, st }) {
    const targets = ladder(listing.referencePriceCents, st.mm);
    const mine = await tx.listOpenOrdersForUser({ listingId: listing.id, userId: mm.user.id });
    const kept = new Set();
    for (const o of mine) {
      const key = `${o.side}:${o.limitPriceCents}`;
      const t = targets.find((x) => x.side === o.side && x.priceCents === o.limitPriceCents);
      if (t && o.remainingQuantity >= t.qty && !kept.has(key)) { kept.add(key); continue; }
      await releaseOrder(tx, o, 'CANCELLED');
    }
    const firstNonMm = async (side) => (await tx.listOpenOrders({ listingId: listing.id, side, limit: 200 })).find((o) => o.userId !== mm.user.id) || null;
    const userBid = await firstNonMm('BUY');
    const userAsk = await firstNonMm('SELL');

    for (const t of targets) {
      if (kept.has(`${t.side}:${t.priceCents}`)) continue;
      if (t.side === 'SELL') {
        if (userBid && userBid.limitPriceCents >= t.priceCents) continue; // 교차 호가는 만들지 않는다
        const pos = await tx.getPosition(mm.user.id, listing.id);
        const avail = pos ? pos.quantity - pos.reservedQuantity : 0n;
        const q = min(t.qty, avail);
        if (q <= 0n) continue;
        pos.reservedQuantity += q;
        await tx.savePosition(pos);
        await tx.insertOrder({
          userId: mm.user.id, accountId: mm.account.id, listingId: listing.id, orderType: 'LIMIT', side: 'SELL',
          quantity: q, remainingQuantity: q, limitPriceCents: t.priceCents, status: 'OPEN',
        });
      } else {
        if (userAsk && userAsk.limitPriceCents <= t.priceCents) continue;
        const bal = (await tx.lockBankAccounts([mm.account.id])).get(mm.account.id);
        const q = affordableQty(t.qty, t.priceCents, bal.availableCents, st.feeRate);
        if (q <= 0n) continue;
        const reserve = reserveFor(q, t.priceCents, st.feeRate);
        await tx.adjustBalances(mm.account.id, { availableDelta: -reserve, reservedDelta: reserve });
        await tx.insertOrder({
          userId: mm.user.id, accountId: mm.account.id, listingId: listing.id, orderType: 'LIMIT', side: 'BUY',
          quantity: q, remainingQuantity: q, limitPriceCents: t.priceCents, reservedCashCents: reserve, status: 'OPEN',
        });
      }
    }
  }

  /**
   * 가격이 움직였으면 가상 시장 참여자의 호가를 지금 기준가에 맞춰 새로 올린다.
   * 주문 직전에 실행해서, 오래된(싼) 호가로 사고 파는 일이 없게 한다.
   */
  async function freshenLiquidity(listingId) {
    const st = resolveMarketSettings(await store.getSettings(MARKET_KEYS));
    if (!st.mm.enabled) return;
    const mm = await store.getMarketMaker();
    if (!mm) return;
    await store.transaction(async (tx) => {
      const listing = await tx.lockListing(listingId);
      if (listing.status === 'DELISTED') return;
      await tx.lockBankAccounts([mm.account.id]);
      await refreshLiquidity(tx, { listing, mm, st });
    });
  }

  // ------------------------------------------------------------------ 주문 접수
  async function executePlace(tx, { user, account, listing0, input, dbKey }) {
    const listing = await tx.lockListing(listing0.id); // 종목 단위로 주문 처리를 한 줄로 세운다 (같은 종목의 동시 매칭 방지)
    if (dbKey) {
      const ex = await tx.findOrderByIdempotencyKey(dbKey);
      if (ex) return { ...replayOrder(ex, input), order: orderView(ex, listing0) };
    }
    const st = resolveMarketSettings(await tx.getSettings(MARKET_KEYS));
    if (st.paused) throw unprocessable('SERVER_PAUSED', '지금은 서버가 잠시 멈춰 있어요. 조금만 기다려 주세요.');
    if (st.status !== 'OPEN') throw unprocessable('MARKET_CLOSED', '지금은 거래할 수 없는 시간입니다. (시장 정지)');
    if (listing.status !== 'LISTED') throw unprocessable('TRADING_HALTED', '거래가 정지된 종목입니다.');
    if (input.type === 'LIMIT' && !st.allowLimit) throw unprocessable('LIMIT_DISABLED', '지정가 주문은 지원하지 않아요. 바로 사고파는 시장가로 주문해 주세요.');
    if (input.quantity > st.maxOrderQuantity) throw unprocessable('QUANTITY_LIMIT', `1회 최대 주문 수량은 ${st.maxOrderQuantity}주입니다.`);

    if (input.type === 'LIMIT') {
      if (!isOnTick(input.limitCents)) throw validation(`호가 단위(${formatCents(tickCents(input.limitCents))} VL)에 맞지 않는 가격입니다.`);
      const lo = (listing.previousCloseCents * (SCALE - st.priceBand)) / SCALE;
      const hi = (listing.previousCloseCents * (SCALE + st.priceBand)) / SCALE;
      if (input.limitCents < lo || input.limitCents > hi) {
        throw unprocessable('PRICE_OUT_OF_BAND', `지정가는 전일 종가 대비 ±${Number(st.priceBand) / 10000}% 범위(${formatCents(lo)} ~ ${formatCents(hi)} VL) 안이어야 합니다.`);
      }
      if ((await tx.countOpenOrders(user.id)) >= st.maxOpenOrders) throw unprocessable('TOO_MANY_OPEN_ORDERS', `미체결 주문은 최대 ${st.maxOpenOrders}개까지 가능합니다.`);
    }

    const mm = st.mm.enabled ? await tx.getMarketMaker() : null;
    const opposite = input.side === 'BUY' ? 'SELL' : 'BUY';
    const book = await tx.listOpenOrders({ listingId: listing.id, side: opposite, limit: 1000 });
    const candidates = [];
    let cum = 0n;
    for (const m of book) {
      if (cum >= input.quantity) break;
      if (input.type === 'LIMIT' && (input.side === 'BUY' ? m.limitPriceCents > input.limitCents : m.limitPriceCents < input.limitCents)) break;
      if (m.userId === user.id) throw unprocessable('SELF_TRADE', '내가 낸 반대 주문과 체결될 수 있어 주문할 수 없습니다. 먼저 기존 주문을 취소해 주세요.');
      candidates.push(m);
      cum += m.remainingQuantity;
    }

    // 계좌 잠금: 내 계좌 + 상대 계좌들 + 가상 시장 참여자를 id 순서로 한 번에 잠가 교착을 막는다
    const ids = new Set([account.id, ...candidates.map((c) => c.accountId)]);
    if (mm) ids.add(mm.account.id);
    const accounts = await tx.lockBankAccounts([...ids]);
    const me = accounts.get(account.id);
    if (me.status !== 'ACTIVE') throw forbidden('사용할 수 없는 계좌입니다.');
    const ctx = {
      listing, feeRate: st.feeRate, accounts, fills: [], lastPriceCents: listing.lastPriceCents, incoming: null,
      bal: new Map([...accounts].map(([id, a]) => [id, { availableCents: a.availableCents, reservedCents: a.reservedCents }])),
    };

    // 예약
    let reservedCash = 0n;
    if (input.side === 'BUY' && input.type === 'LIMIT') {
      reservedCash = reserveFor(input.quantity, input.limitCents, st.feeRate);
      if (me.availableCents < reservedCash) throw unprocessable('INSUFFICIENT_FUNDS', '사용 가능 잔액이 부족합니다.');
      ctx.bal.set(me.id, await tx.adjustBalances(me.id, { availableDelta: -reservedCash, reservedDelta: reservedCash }));
    } else if (input.side === 'BUY' && me.availableCents <= 0n) {
      throw unprocessable('INSUFFICIENT_FUNDS', '사용 가능 잔액이 부족합니다.');
    }
    if (input.side === 'SELL') {
      const pos = await tx.getPosition(user.id, listing.id);
      const avail = pos ? pos.quantity - pos.reservedQuantity : 0n;
      if (!pos || input.quantity > avail) throw unprocessable('INSUFFICIENT_SHARES', `매도 가능한 수량이 부족합니다. (매도 가능 ${avail}주)`);
      pos.reservedQuantity += input.quantity;
      await tx.savePosition(pos);
    }

    const order = await tx.insertOrder({
      userId: user.id, accountId: me.id, listingId: listing.id, orderType: input.type, side: input.side,
      quantity: input.quantity, remainingQuantity: input.quantity, limitPriceCents: input.limitCents, reservedCashCents: reservedCash,
      idempotencyKey: dbKey, status: 'OPEN',
    });
    ctx.incoming = order;

    // 매칭 (가격 우선, 같은 가격은 먼저 낸 주문 우선; 체결가는 먼저 호가를 낸 쪽의 가격)
    for (const maker of candidates) {
      if (order.remainingQuantity === 0n) break;
      let q = min(order.remainingQuantity, maker.remainingQuantity);
      if (input.side === 'BUY' && input.type === 'MARKET') {
        q = affordableQty(q, maker.limitPriceCents, ctx.bal.get(me.id).availableCents, st.feeRate);
        if (q === 0n) break;
      }
      const [buy, sell] = input.side === 'BUY' ? [order, maker] : [maker, order];
      await executeFill(tx, ctx, buy, sell, q, maker.limitPriceCents);
    }

    // 마무리
    if (order.filledQuantity === 0n && input.type === 'MARKET') {
      throw unprocessable(input.side === 'BUY' && order.remainingQuantity > 0n && book.length ? 'INSUFFICIENT_FUNDS' : 'NO_LIQUIDITY',
        input.side === 'BUY' && book.length ? '사용 가능 잔액이 부족해 체결할 수 없습니다.' : '체결 가능한 호가가 없습니다.');
    }
    let finalStatus = order.status;
    if (order.remainingQuantity > 0n) {
      if (input.type === 'LIMIT') {
        finalStatus = order.filledQuantity > 0n ? 'PARTIALLY_FILLED' : 'OPEN';
      } else {
        finalStatus = 'CANCELLED'; // 시장가: 체결 가능한 만큼만 체결하고 나머지는 취소
        await releaseOrder(tx, order, 'CANCELLED');
      }
    } else {
      finalStatus = 'FILLED';
    }
    await tx.updateOrder(order.id, {
      remainingQuantity: order.remainingQuantity, filledQuantity: order.filledQuantity, filledNotionalCents: order.filledNotionalCents,
      reservedCashCents: finalStatus === 'CANCELLED' ? 0n : order.reservedCashCents, status: finalStatus,
    });
    order.status = finalStatus;
    if (finalStatus === 'CANCELLED') order.reservedCashCents = 0n;

    // 가상 시장 참여자 호가 보충
    if (mm) {
      const fresh = await tx.lockListing(listing.id);
      await refreshLiquidity(tx, { listing: fresh, mm, st });
    }
    const balance = ctx.bal.get(me.id);
    return {
      order: orderView(order, listing0), fills: ctx.fills, replayed: false,
      balance: { available: formatCents(balance.availableCents), reserved: formatCents(balance.reservedCents) },
    };
  }

  function replayOrder(ex, input) {
    if (ex.side !== input.side || ex.orderType !== input.type || ex.quantity !== input.quantity) {
      throw conflict('IDEMPOTENCY_KEY_REUSED', '이미 다른 내용의 요청에 사용된 요청 키입니다.');
    }
    return { order: orderView(ex, null), fills: [], replayed: true, balance: null };
  }

  async function primaryAccount(user) {
    const list = await store.listBankAccountsForUser(user.id);
    if (!list.length) throw notFound('계좌를 찾을 수 없습니다.');
    return list[0];
  }

  async function placeOrder(user, body, rawKey) {
    const input = parseOrderInput(body);
    const key = validateIdempotencyKey(rawKey);
    const dbKey = key ? `order:${user.id}:${key}` : null;
    const account = await primaryAccount(user);
    const listing0 = await store.getListingByTicker(input.ticker);
    if (!listing0 || listing0.status === 'DELISTED') throw notFound('종목을 찾을 수 없습니다.');
    if (dbKey) {
      const ex = await store.findOrderByIdempotencyKey(dbKey);
      if (ex) return { ...replayOrder(ex, input), order: orderView(ex, listing0) };
    }
    await freshenLiquidity(listing0.id);
    try {
      return await store.transaction((tx) => executePlace(tx, { user, account, listing0, input, dbKey }));
    } catch (e) {
      if (e instanceof StoreConflictError && e.field === 'idempotency_key' && dbKey) {
        const ex = await store.findOrderByIdempotencyKey(dbKey);
        if (ex) return { ...replayOrder(ex, input), order: orderView(ex, listing0) };
      }
      if (e instanceof StoreNegativeBalanceError) throw unprocessable('INSUFFICIENT_FUNDS', '사용 가능 잔액이 부족합니다.');
      throw e;
    }
  }

  // ------------------------------------------------------------------ 취소/조회
  async function cancelOrder(user, id) {
    if (!UUID_RE.test(str(id))) throw notFound('주문을 찾을 수 없습니다.');
    const o0 = await store.getOrder(id);
    if (!o0 || o0.userId !== user.id) throw notFound('주문을 찾을 수 없습니다.');
    const listing = await store.getListingById(o0.listingId);
    return store.transaction(async (tx) => {
      await tx.lockListing(o0.listingId);
      const o = await tx.getOrder(id);
      if (o.status === 'CANCELLED') return { order: orderView(o, listing) };
      if (!OPEN.includes(o.status)) throw unprocessable('ORDER_NOT_CANCELLABLE', '이미 체결되었거나 종료된 주문은 취소할 수 없습니다.');
      await tx.lockBankAccounts([o.accountId]);
      await releaseOrder(tx, o, 'CANCELLED');
      return { order: orderView(await tx.getOrder(id), listing) };
    });
  }

  async function getOrder(user, id) {
    if (!UUID_RE.test(str(id))) throw notFound('주문을 찾을 수 없습니다.');
    const o = await store.getOrder(id);
    if (!o || o.userId !== user.id) throw notFound('주문을 찾을 수 없습니다.');
    return { order: orderView(o, await store.getListingById(o.listingId)) };
  }

  async function listOrders(user, query) {
    const filter = str(query.status).toLowerCase();
    const statuses = filter === 'open' ? OPEN : filter === 'closed' ? CLOSED : null;
    if (filter && !statuses && filter !== 'all') throw validation('status는 open, closed, all 중 하나여야 합니다.');
    let listingId;
    if (query.ticker) {
      const l = await store.getListingByTicker(str(query.ticker).trim().toUpperCase());
      if (!l) throw notFound('종목을 찾을 수 없습니다.');
      listingId = l.id;
    }
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(query.pageSize, 10) || 20));
    const { rows, total } = await store.listUserOrders({ userId: user.id, statuses, listingId, offset: (page - 1) * pageSize, limit: pageSize });
    const map = await listingMap();
    return { items: rows.map((o) => orderView(o, map.get(o.listingId))), page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  // ------------------------------------------------------------------ 시장 데이터 (모든 사용자 공통, 개인정보 없음)
  async function listingOrThrow(tickerRaw) {
    const ticker = str(tickerRaw).trim().toUpperCase();
    const l = /^[A-Z]{2,6}$/.test(ticker) ? await store.getListingByTicker(ticker) : null;
    if (!l || l.status === 'DELISTED') throw notFound('종목을 찾을 수 없습니다.');
    return l;
  }

  async function orderbook(tickerRaw) {
    const l = await listingOrThrow(tickerRaw);
    await freshenLiquidity(l.id);
    const l2 = (await store.getListingById(l.id)) || l;
    const levels = (rows, desc) => {
      const m = new Map();
      for (const o of rows) {
        const k = o.limitPriceCents.toString();
        const cur = m.get(k) || { priceCents: o.limitPriceCents, quantity: 0n, orders: 0 };
        cur.quantity += o.remainingQuantity; cur.orders += 1; m.set(k, cur);
      }
      return [...m.values()].sort((a, b) => (a.priceCents < b.priceCents ? -1 : 1) * (desc ? -1 : 1)).slice(0, 10)
        .map((x) => ({ price: formatCents(x.priceCents), quantity: x.quantity.toString(), orders: x.orders }));
    };
    const [bids, asks] = await Promise.all([
      store.listOpenOrders({ listingId: l.id, side: 'BUY', limit: 500 }), store.listOpenOrders({ listingId: l.id, side: 'SELL', limit: 500 }),
    ]);
    const st = resolveMarketSettings(await store.getSettings(MARKET_KEYS));
    const rate = st.feeRate;
    const feeRate = rate === 0n ? '0' : (Number(rate) / 1e6).toString();
    return {
      ticker: l2.ticker, lastPrice: formatCents(l2.lastPriceCents), previousClose: formatCents(l2.previousCloseCents),
      asks: levels(asks, false), bids: levels(bids, true),
      rules: {
        marketStatus: st.status, listingStatus: l.status, feeRate, tick: formatCents(tickCents(l.lastPriceCents)),
        priceLow: formatCents((l.previousCloseCents * (SCALE - st.priceBand)) / SCALE), priceHigh: formatCents((l.previousCloseCents * (SCALE + st.priceBand)) / SCALE),
        maxQuantity: st.maxOrderQuantity.toString(),
      },
    };
  }

  async function executions(tickerRaw, limitRaw) {
    const l = await listingOrThrow(tickerRaw);
    const limit = Math.min(100, Math.max(1, parseInt(limitRaw, 10) || 30));
    const rows = await store.listExecutions({ listingId: l.id, limit });
    return { ticker: l.ticker, items: rows.map((e) => ({ price: formatCents(e.priceCents), quantity: e.quantity.toString(), executedAt: e.executedAt.toISOString() })) };
  }

  async function chart(tickerRaw, rangeRaw) {
    const l = await listingOrThrow(tickerRaw);
    const range = str(rangeRaw || '1d').toLowerCase();
    if (!RANGES[range]) throw validation(`range는 ${Object.keys(RANGES).join(', ')} 중 하나여야 합니다.`);
    const [span, bucketSec] = RANGES[range];
    const from = span ? new Date(now().getTime() - span * 1000) : new Date(0);
    const rows = await store.listCandles(l.id, from);
    const bucketMs = bucketSec * 1000;
    const out = new Map();
    for (const c of rows) {
      const k = Math.floor(c.bucketStart.getTime() / bucketMs) * bucketMs;
      const cur = out.get(k);
      if (!cur) out.set(k, { t: k, o: c.openCents, h: c.highCents, l: c.lowCents, c: c.closeCents, v: c.volume });
      else { cur.h = cur.h > c.highCents ? cur.h : c.highCents; cur.l = cur.l < c.lowCents ? cur.l : c.lowCents; cur.c = c.closeCents; cur.v += c.volume; }
    }
    return {
      ticker: l.ticker, range, bucketSeconds: bucketSec, currentPrice: formatCents(l.lastPriceCents),
      candles: [...out.values()].map((x) => ({ time: new Date(x.t).toISOString(), open: formatCents(x.o), high: formatCents(x.h), low: formatCents(x.l), close: formatCents(x.c), volume: x.v.toString() })),
    };
  }

  // ------------------------------------------------------------------ 포트폴리오
  async function portfolio(user) {
    const account = await primaryAccount(user);
    const map = await listingMap();
    const allPositions = await store.listPositions(user.id);
    const positions = allPositions.filter((p) => p.quantity > 0n);
    let stockValue = 0n; let costBasis = 0n; let dayPnl = 0n;
    const realized = allPositions.reduce((x, p) => x + p.realizedPnlCents, 0n); // 전량 매도한 종목의 실현손익도 포함
    const holdings = positions.map((p) => {
      const l = map.get(p.listingId);
      const value = p.quantity * l.lastPriceCents;
      const pnl = value - p.costBasisCents;
      stockValue += value; costBasis += p.costBasisCents; dayPnl += p.quantity * (l.lastPriceCents - l.previousCloseCents);
      const avg = (p.costBasisCents * 2n + p.quantity) / (2n * p.quantity);
      const rate = bpOf(pnl, p.costBasisCents < 0n ? -p.costBasisCents : p.costBasisCents);
      return {
        ticker: l.ticker, companyName: l.companyName, quantity: p.quantity.toString(), reservedQuantity: p.reservedQuantity.toString(),
        sellableQuantity: (p.quantity - p.reservedQuantity).toString(), averageCost: formatCents(avg), currentPrice: formatCents(l.lastPriceCents),
        value: formatCents(value), costBasis: formatCents(p.costBasisCents), unrealizedPnl: formatCents(pnl), unrealizedPnlRate: rate === null ? null : formatCents(rate),
        realizedPnl: formatCents(p.realizedPnlCents),
      };
    }).sort((a, b) => (BigInt(b.value.replace('.', '')) > BigInt(a.value.replace('.', '')) ? 1 : -1));
    const cash = account.availableCents; const reserved = account.reservedCents;
    const unreal = stockValue - costBasis;
    const rate = bpOf(unreal, costBasis);
    return {
      summary: {
        totalAssets: formatCents(cash + reserved + stockValue), cash: formatCents(cash), reservedCash: formatCents(reserved), stockValue: formatCents(stockValue),
        costBasis: formatCents(costBasis), unrealizedPnl: formatCents(unreal), unrealizedPnlRate: rate === null ? null : formatCents(rate),
        realizedPnl: formatCents(realized), todayPnl: formatCents(dayPnl),
      },
      holdings,
    };
  }

  async function portfolioTransactions(user, query) {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(query.pageSize, 10) || 20));
    const { rows, total } = await store.listUserExecutions({ userId: user.id, offset: (page - 1) * pageSize, limit: pageSize });
    const map = await listingMap();
    return {
      items: rows.map((e) => {
        const buy = e.buyerUserId === user.id; const l = map.get(e.listingId);
        const notional = e.priceCents * e.quantity; const fee = buy ? e.buyFeeCents : e.sellFeeCents;
        return {
          id: e.id, ticker: l ? l.ticker : null, companyName: l ? l.companyName : null, side: buy ? 'BUY' : 'SELL',
          price: formatCents(e.priceCents), quantity: e.quantity.toString(), fee: formatCents(fee),
          total: formatCents(buy ? notional + fee : notional - fee), executedAt: e.executedAt.toISOString(),
        };
      }),
      page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  // ------------------------------------------------------------------ 가상 시장 참여자 준비
  async function bootstrap() {
    const st = resolveMarketSettings(await store.getSettings(MARKET_KEYS));
    if (!st.mm.enabled) return { enabled: false };
    let mm = await store.getMarketMaker();
    let created = false;
    if (!mm) {
      try {
        await store.transaction(async (tx) => {
          const user = await tx.createUser({
            username: MM_USERNAME, usernameKey: MM_USERNAME, email: 'vex-mm@system.vestra.invalid', passwordHash: 'disabled', accountStatus: 'SYSTEM',
          });
          let account = null;
          for (let i = 0; i < 10 && !account; i += 1) {
            const n = generateAccountNumber();
            if (!(await tx.findBankAccountByNumber(n))) account = await tx.createBankAccount({ userId: user.id, accountNumber: n });
          }
          const locked = (await tx.lockBankAccounts([account.id])).get(account.id);
          await creditFromTreasury(tx, { account: locked, amountCents: st.mm.capitalCents, type: 'MM_CAPITAL', description: '가상 시장 참여자 운영 자금' });
        });
        created = true;
      } catch (e) {
        if (!(e instanceof StoreConflictError)) throw e; // 다른 서버가 먼저 만든 경우
      }
      mm = await store.getMarketMaker();
    }
    let seeded = 0;
    for (const l0 of await store.listActiveListings()) {
      if (l0.status !== 'LISTED') continue;
      await store.transaction(async (tx) => {
        const listing = await tx.lockListing(l0.id);
        await tx.lockBankAccounts([mm.account.id]);
        let pos = await tx.getPosition(mm.user.id, listing.id);
        if (!pos) {
          const shares = st.mm.inventoryValueCents / listing.referencePriceCents;
          pos = { userId: mm.user.id, listingId: listing.id, quantity: shares, reservedQuantity: 0n, costBasisCents: shares * listing.referencePriceCents, realizedPnlCents: 0n };
          await tx.savePosition(pos);
          seeded += 1;
        }
        await refreshLiquidity(tx, { listing, mm, st });
      });
    }
    return { enabled: true, created, seeded };
  }

  return { placeOrder, cancelOrder, getOrder, listOrders, orderbook, executions, chart, portfolio, portfolioTransactions, bootstrap };
}

module.exports = { createTradingService };
