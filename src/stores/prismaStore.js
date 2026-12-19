'use strict';

const crypto = require('node:crypto');
const { Prisma } = require('@prisma/client');
const { StoreConflictError, StoreNegativeBalanceError } = require('../utils/errors');
const { formatCents, fromDecimal } = require('../utils/money');

function mapUnique(e) {
  if (e && e.code === 'P2002') {
    const t = String((e.meta && e.meta.target) || '');
    if (t.includes('username_key') || t.includes('usernameKey')) return new StoreConflictError('username');
    if (t.includes('email')) return new StoreConflictError('email');
    if (t.includes('account_number') || t.includes('accountNumber')) return new StoreConflictError('account_number');
    if (t.includes('idempotency')) return new StoreConflictError('idempotency_key');
    return new StoreConflictError(t || 'unknown');
  }
  return e;
}

function toAccount(row) {
  return {
    id: row.id,
    userId: row.userId,
    accountNumber: row.accountNumber,
    accountType: row.accountType,
    currency: row.currency,
    status: row.status,
    availableCents: fromDecimal(row.availableBalance),
    reservedCents: fromDecimal(row.reservedBalance),
    ledgerAccountId: row.ledgerAccountId,
    createdAt: row.createdAt,
    owner: { id: row.user.id, username: row.user.username, accountStatus: row.user.accountStatus },
  };
}

const OPEN_STATUSES = ['OPEN', 'PARTIALLY_FILLED'];

function toListing(r) {
  return {
    id: r.id, companyId: r.companyId, ticker: r.company.ticker, companyName: r.company.companyName, status: r.status,
    financialStatus: r.company.financialStatus,
    lastPriceCents: fromDecimal(r.lastPrice), previousCloseCents: fromDecimal(r.previousClose), referencePriceCents: fromDecimal(r.referencePrice),
    anchorPriceCents: fromDecimal(r.anchorPrice),
    volume: BigInt(r.volume), turnoverCents: fromDecimal(r.turnover),
  };
}
function toOrder(r) {
  return {
    id: r.id, userId: r.userId, accountId: r.accountId, listingId: r.listingId, orderType: r.orderType, side: r.side,
    quantity: BigInt(r.quantity), remainingQuantity: BigInt(r.remainingQuantity), filledQuantity: BigInt(r.filledQuantity),
    filledNotionalCents: fromDecimal(r.filledNotional), limitPriceCents: r.limitPrice === null ? null : fromDecimal(r.limitPrice),
    reservedCashCents: fromDecimal(r.reservedCash), status: r.status, idempotencyKey: r.idempotencyKey, createdAt: r.createdAt,
  };
}
const toPosition = (r) => ({
  userId: r.userId, listingId: r.listingId, quantity: BigInt(r.quantity), reservedQuantity: BigInt(r.reservedQuantity),
  costBasisCents: fromDecimal(r.costBasis), realizedPnlCents: fromDecimal(r.realizedPnl),
});
const toExecution = (e) => ({
  id: e.id, listingId: e.listingId, buyOrderId: e.buyOrderId, sellOrderId: e.sellOrderId, buyerUserId: e.buyerUserId, sellerUserId: e.sellerUserId,
  priceCents: fromDecimal(e.price), quantity: BigInt(e.quantity), buyFeeCents: fromDecimal(e.buyFee), sellFeeCents: fromDecimal(e.sellFee), executedAt: e.executedAt,
});

/** Prisma(PostgreSQL) 저장소. client는 PrismaClient 또는 트랜잭션 클라이언트. */
class PrismaStore {
  constructor(client) {
    this.c = client;
    this.txCreatedAt = new Map();
  }

  /** 인터랙티브 트랜잭션: 오류가 나면 전체 롤백 */
  transaction(fn) {
    if (typeof this.c.$transaction !== 'function') return fn(this);
    return this.c.$transaction(async (t) => fn(new PrismaStore(t)), { timeout: 15000, maxWait: 10000 });
  }

  // ---- 회원/세션 ----
  findUserByUsernameKey(k) { return this.c.user.findUnique({ where: { usernameKey: k } }); }
  findUserByEmail(e) { return this.c.user.findUnique({ where: { email: e } }); }
  findUserById(id) { return this.c.user.findUnique({ where: { id } }); }
  async createUser({ username, usernameKey, email, passwordHash, accountStatus }) {
    try {
      return await this.c.user.create({ data: { username, usernameKey, email, passwordHash, ...(accountStatus ? { accountStatus } : {}) } });
    } catch (e) { throw mapUnique(e); }
  }
  async updatePasswordHash(id, passwordHash) { await this.c.user.update({ where: { id }, data: { passwordHash } }); }

  async createSession({ userId, tokenHash, expiresAt }) {
    await this.c.userSession.create({ data: { userId, sessionTokenHash: tokenHash, expiresAt } });
  }
  async findSessionByTokenHash(h) {
    const s = await this.c.userSession.findUnique({ where: { sessionTokenHash: h }, include: { user: true } });
    return s ? { id: s.id, userId: s.userId, tokenHash: h, expiresAt: s.expiresAt, user: s.user } : null;
  }
  async deleteSessionByTokenHash(h) { await this.c.userSession.deleteMany({ where: { sessionTokenHash: h } }); }
  async deleteSessionsForUser(userId, exceptHash) {
    await this.c.userSession.deleteMany({ where: { userId, ...(exceptHash ? { sessionTokenHash: { not: exceptHash } } : {}) } });
  }
  async deleteExpiredSessions(userId, at) { await this.c.userSession.deleteMany({ where: { userId, expiresAt: { lte: at } } }); }

  // ---- 설정 ----
  async getSettings(keys) {
    const rows = await this.c.systemSetting.findMany({ where: { key: { in: keys } } });
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  // ---- 계좌 ----
  async getSystemLedgerAccount(type) {
    const a = await this.c.ledgerAccount.findFirst({ where: { ownerType: 'SYSTEM', accountType: type } });
    if (!a) throw new Error(`시스템 원장 계정(${type})이 없습니다. 마이그레이션이 적용되었는지 확인하세요.`);
    return a;
  }
  async createBankAccount({ userId, accountNumber }) {
    try {
      const la = await this.c.ledgerAccount.create({ data: { ownerType: 'USER', ownerId: userId, accountType: 'USER_CASH' } });
      const row = await this.c.bankAccount.create({ data: { userId, accountNumber, ledgerAccountId: la.id }, include: { user: true } });
      return toAccount(row);
    } catch (e) { throw mapUnique(e); }
  }
  async findBankAccountByNumber(n) {
    const r = await this.c.bankAccount.findUnique({ where: { accountNumber: n }, include: { user: true } });
    return r ? toAccount(r) : null;
  }
  async findBankAccountByUsernameKey(k) {
    const r = await this.c.bankAccount.findFirst({ where: { user: { usernameKey: k } }, include: { user: true }, orderBy: { createdAt: 'asc' } });
    return r ? toAccount(r) : null;
  }
  async listBankAccountsForUser(userId) {
    const rows = await this.c.bankAccount.findMany({ where: { userId }, include: { user: true }, orderBy: { createdAt: 'asc' } });
    return rows.map(toAccount);
  }
  /** 행 잠금(SELECT ... FOR UPDATE). id 순서로 잠가 교착(deadlock)을 막는다. */
  async lockBankAccounts(ids) {
    const uniq = [...new Set(ids)];
    await this.c.$queryRaw(Prisma.sql`SELECT id FROM bank_accounts WHERE id = ANY(${uniq}::uuid[]) ORDER BY id FOR UPDATE`);
    const rows = await this.c.bankAccount.findMany({ where: { id: { in: uniq } }, include: { user: true } });
    return new Map(rows.map((r) => [r.id, toAccount(r)]));
  }
  /** 잔액을 DB에서 원자적으로 증감한다. (음수가 되면 CHECK 제약으로 거절) */
  async addBalance(id, deltaCents) {
    try {
      const rows = await this.c.$queryRaw(Prisma.sql`
        UPDATE bank_accounts SET available_balance = available_balance + ${formatCents(deltaCents)}::numeric
        WHERE id = ${id}::uuid RETURNING available_balance, reserved_balance`);
      return { availableCents: fromDecimal(rows[0].available_balance), reservedCents: fromDecimal(rows[0].reserved_balance) };
    } catch (e) {
      if ((e && e.meta && e.meta.code === '23514') || /bank_accounts_available_nonneg|23514/.test(String(e && e.message))) {
        throw new StoreNegativeBalanceError();
      }
      throw e;
    }
  }

  // ---- 원장 ----
  async createLedgerTransaction({ type, idempotencyKey, description, amountCents, feeCents, memo }) {
    const createdAt = new Date(); // 계좌 잠금 이후의 시각 → 같은 계좌의 거래 순서와 일치
    try {
      const t = await this.c.ledgerTransaction.create({
        data: {
          transactionType: type, idempotencyKey: idempotencyKey || null, description,
          amount: formatCents(amountCents), fee: formatCents(feeCents), memo, createdAt,
        },
        select: { id: true, createdAt: true },
      });
      this.txCreatedAt.set(t.id, t.createdAt);
      return t;
    } catch (e) { throw mapUnique(e); }
  }
  async addLedgerEntries(transactionId, list) {
    const createdAt = this.txCreatedAt.get(transactionId) || new Date();
    await this.c.ledgerEntry.createMany({
      data: list.map((e) => ({
        transactionId, ledgerAccountId: e.ledgerAccountId, createdAt,
        debitAmount: formatCents(e.debitCents), creditAmount: formatCents(e.creditCents),
        balanceAfter: e.balanceAfterCents === null ? null : formatCents(e.balanceAfterCents),
      })),
    });
  }
  async createTransfer({ senderAccountId, receiverAccountId, amountCents, feeCents, memo, ledgerTransactionId }) {
    await this.c.transfer.create({
      data: { senderAccountId, receiverAccountId, amount: formatCents(amountCents), fee: formatCents(feeCents), memo, ledgerTransactionId },
    });
  }
  async findLedgerTransactionByIdempotencyKey(key, ledgerAccountId) {
    const t = await this.c.ledgerTransaction.findUnique({
      where: { idempotencyKey: key }, include: { entries: { where: { ledgerAccountId } } },
    });
    if (!t) return null;
    const e = t.entries[0];
    return {
      id: t.id, type: t.transactionType, amountCents: fromDecimal(t.amount), feeCents: fromDecimal(t.fee), createdAt: t.createdAt,
      balanceAfterCents: e && e.balanceAfter !== null ? fromDecimal(e.balanceAfter) : null,
    };
  }

  // ---- 조회 ----
  async listUserEntries({ ledgerAccountId, type, from, to, offset, limit }) {
    const where = {
      ledgerAccountId,
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(type ? { transaction: { transactionType: type } } : {}),
    };
    const total = await this.c.ledgerEntry.count({ where });
    const rows = await this.c.ledgerEntry.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit,
      include: { transaction: { include: { transfer: { include: { senderAccount: { include: { user: true } }, receiverAccount: { include: { user: true } } } } } } },
    });
    return {
      total,
      rows: rows.map((e) => {
        const t = e.transaction;
        let counterpartyUsername = null;
        if (t.transfer) {
          const mine = t.transfer.senderAccount.ledgerAccountId === ledgerAccountId;
          counterpartyUsername = (mine ? t.transfer.receiverAccount : t.transfer.senderAccount).user.username;
        }
        return {
          entryId: e.id, createdAt: e.createdAt, debitCents: fromDecimal(e.debitAmount), creditCents: fromDecimal(e.creditAmount),
          balanceAfterCents: e.balanceAfter === null ? null : fromDecimal(e.balanceAfter), counterpartyUsername,
          tx: {
            id: t.id, type: t.transactionType, amountCents: fromDecimal(t.amount), feeCents: fromDecimal(t.fee),
            description: t.description, memo: t.memo, status: t.status,
          },
        };
      }),
    };
  }
  async getBalanceBefore(ledgerAccountId, date) {
    const e = await this.c.ledgerEntry.findFirst({
      where: { ledgerAccountId, createdAt: { lt: date } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return e && e.balanceAfter !== null ? fromDecimal(e.balanceAfter) : null;
  }


  // ================= PHASE 3: 거래 =================
  async getListingById(id) {
    const r = await this.c.stockListing.findUnique({ where: { id }, include: { company: true } });
    return r ? toListing(r) : null;
  }
  async getListingByTicker(ticker) {
    const r = await this.c.stockListing.findFirst({ where: { company: { ticker } }, include: { company: true } });
    return r ? toListing(r) : null;
  }
  async listActiveListings() {
    const rows = await this.c.stockListing.findMany({ where: { status: { not: 'DELISTED' } }, include: { company: true } });
    return rows.map(toListing);
  }
  /** 종목 행 잠금: 같은 종목의 주문 처리를 한 줄로 세운다 */
  async lockListing(id) {
    await this.c.$queryRaw(Prisma.sql`SELECT id FROM stock_listings WHERE id = ${id}::uuid FOR UPDATE`);
    return this.getListingById(id);
  }
  async updateListing(id, p) {
    const data = {};
    if (p.lastPriceCents !== undefined) data.lastPrice = formatCents(p.lastPriceCents);
    if (p.referencePriceCents !== undefined) data.referencePrice = formatCents(p.referencePriceCents);
    if (p.previousCloseCents !== undefined) data.previousClose = formatCents(p.previousCloseCents);
    if (p.status !== undefined) {
      data.status = p.status;
      const l = await this.c.stockListing.findUnique({ where: { id }, select: { companyId: true } });
      if (l) await this.c.company.update({ where: { id: l.companyId }, data: { listingStatus: p.status } });
    }
    if (Object.keys(data).length) await this.c.stockListing.update({ where: { id }, data });
    if (p.volumeDelta || p.turnoverDeltaCents) {
      await this.c.$executeRaw(Prisma.sql`UPDATE stock_listings SET volume = volume + ${(p.volumeDelta || 0n).toString()}::bigint,
        turnover = turnover + ${formatCents(p.turnoverDeltaCents || 0n)}::numeric WHERE id = ${id}::uuid`);
    }
  }
  /** 가용/예약 잔액을 DB에서 원자적으로 증감 (음수가 되면 CHECK 제약으로 거절) */
  async adjustBalances(id, { availableDelta = 0n, reservedDelta = 0n }) {
    try {
      const rows = await this.c.$queryRaw(Prisma.sql`
        UPDATE bank_accounts SET available_balance = available_balance + ${formatCents(availableDelta)}::numeric,
          reserved_balance = reserved_balance + ${formatCents(reservedDelta)}::numeric
        WHERE id = ${id}::uuid RETURNING available_balance, reserved_balance`);
      return { availableCents: fromDecimal(rows[0].available_balance), reservedCents: fromDecimal(rows[0].reserved_balance) };
    } catch (e) {
      if ((e && e.meta && e.meta.code === '23514') || /bank_accounts_(available|reserved)_nonneg|23514/.test(String(e && e.message))) throw new StoreNegativeBalanceError();
      throw e;
    }
  }
  async getMarketMaker() {
    const u = await this.c.user.findFirst({ where: { accountStatus: 'SYSTEM' }, orderBy: { createdAt: 'asc' } });
    if (!u) return null;
    const a = await this.c.bankAccount.findFirst({ where: { userId: u.id }, include: { user: true }, orderBy: { createdAt: 'asc' } });
    return a ? { user: { id: u.id, username: u.username }, account: toAccount(a) } : null;
  }

  async insertOrder(o) {
    try {
      const r = await this.c.stockOrder.create({
        data: {
          userId: o.userId, accountId: o.accountId, listingId: o.listingId, orderType: o.orderType, side: o.side,
          quantity: o.quantity, remainingQuantity: o.remainingQuantity, limitPrice: o.limitPriceCents === null || o.limitPriceCents === undefined ? null : formatCents(o.limitPriceCents),
          reservedCash: formatCents(o.reservedCashCents || 0n), status: o.status, idempotencyKey: o.idempotencyKey || null, createdAt: new Date(),
        },
      });
      return toOrder(r);
    } catch (e) { throw mapUnique(e); }
  }
  async updateOrder(id, p) {
    const data = {};
    if (p.remainingQuantity !== undefined) data.remainingQuantity = p.remainingQuantity;
    if (p.filledQuantity !== undefined) data.filledQuantity = p.filledQuantity;
    if (p.filledNotionalCents !== undefined) data.filledNotional = formatCents(p.filledNotionalCents);
    if (p.reservedCashCents !== undefined) data.reservedCash = formatCents(p.reservedCashCents);
    if (p.status !== undefined) data.status = p.status;
    await this.c.stockOrder.update({ where: { id }, data });
  }
  async getOrder(id) { const r = await this.c.stockOrder.findUnique({ where: { id } }); return r ? toOrder(r) : null; }
  async findOrderByIdempotencyKey(key) { const r = await this.c.stockOrder.findUnique({ where: { idempotencyKey: key } }); return r ? toOrder(r) : null; }
  countOpenOrders(userId) { return this.c.stockOrder.count({ where: { userId, status: { in: OPEN_STATUSES } } }); }
  async listOpenOrders({ listingId, side, limit }) {
    const dir = side === 'BUY' ? 'desc' : 'asc';
    const rows = await this.c.stockOrder.findMany({
      where: { listingId, side, orderType: 'LIMIT', status: { in: OPEN_STATUSES }, remainingQuantity: { gt: 0n } },
      orderBy: [{ limitPrice: dir }, { createdAt: 'asc' }, { id: 'asc' }], take: limit,
    });
    return rows.map(toOrder);
  }
  async listOpenOrdersForUser({ listingId, userId }) {
    return (await this.c.stockOrder.findMany({ where: { listingId, userId, status: { in: OPEN_STATUSES } } })).map(toOrder);
  }
  async listUserOrders({ userId, statuses, listingId, offset, limit }) {
    const where = { userId, ...(statuses ? { status: { in: statuses } } : {}), ...(listingId ? { listingId } : {}) };
    const [total, rows] = await Promise.all([
      this.c.stockOrder.count({ where }),
      this.c.stockOrder.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }),
    ]);
    return { total, rows: rows.map(toOrder) };
  }

  async getPosition(userId, listingId) {
    const r = await this.c.stockPosition.findUnique({ where: { userId_listingId: { userId, listingId } } });
    return r ? toPosition(r) : null;
  }
  async savePosition(p) {
    const data = { quantity: p.quantity, reservedQuantity: p.reservedQuantity, costBasis: formatCents(p.costBasisCents), realizedPnl: formatCents(p.realizedPnlCents) };
    await this.c.stockPosition.upsert({
      where: { userId_listingId: { userId: p.userId, listingId: p.listingId } },
      create: { userId: p.userId, listingId: p.listingId, ...data }, update: data,
    });
  }
  async listPositions(userId) { return (await this.c.stockPosition.findMany({ where: { userId } })).map(toPosition); }

  async insertExecution(e) {
    await this.c.stockExecution.create({
      data: {
        listingId: e.listingId, buyOrderId: e.buyOrderId, sellOrderId: e.sellOrderId, buyerUserId: e.buyerUserId, sellerUserId: e.sellerUserId,
        price: formatCents(e.priceCents), quantity: e.quantity, buyFee: formatCents(e.buyFeeCents), sellFee: formatCents(e.sellFeeCents),
        ledgerTransactionId: e.ledgerTransactionId, executedAt: e.executedAt,
      },
    });
  }
  async listExecutions({ listingId, limit }) {
    return (await this.c.stockExecution.findMany({ where: { listingId }, orderBy: [{ executedAt: 'desc' }, { id: 'desc' }], take: limit })).map(toExecution);
  }
  async listUserExecutions({ userId, offset, limit }) {
    const where = { OR: [{ buyerUserId: userId }, { sellerUserId: userId }] };
    const [total, rows] = await Promise.all([
      this.c.stockExecution.count({ where }),
      this.c.stockExecution.findMany({ where, orderBy: [{ executedAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }),
    ]);
    return { total, rows: rows.map(toExecution) };
  }
  /** 1분봉: 같은 분의 체결을 하나의 캔들로 합친다 (원자적 upsert) */
  async recordCandle(listingId, at, priceCents, qty, turnoverCents) {
    const bucket = new Date(Math.floor(at.getTime() / 60000) * 60000).toISOString();
    const p = formatCents(priceCents);
    await this.c.$executeRaw(Prisma.sql`
      INSERT INTO price_candles (id, listing_id, bucket_start, open, high, low, close, volume, turnover)
      VALUES (${crypto.randomUUID()}::uuid, ${listingId}::uuid, ${bucket}::timestamp, ${p}::numeric, ${p}::numeric, ${p}::numeric, ${p}::numeric,
              ${qty.toString()}::bigint, ${formatCents(turnoverCents)}::numeric)
      ON CONFLICT (listing_id, bucket_start) DO UPDATE SET
        high = GREATEST(price_candles.high, EXCLUDED.high), low = LEAST(price_candles.low, EXCLUDED.low), close = EXCLUDED.close,
        volume = price_candles.volume + EXCLUDED.volume, turnover = price_candles.turnover + EXCLUDED.turnover`);
  }
  async listCandles(listingId, from) {
    const rows = await this.c.priceCandle.findMany({ where: { listingId, bucketStart: { gte: from } }, orderBy: { bucketStart: 'asc' } });
    return rows.map((c) => ({
      listingId, bucketStart: c.bucketStart, openCents: fromDecimal(c.open), highCents: fromDecimal(c.high), lowCents: fromDecimal(c.low),
      closeCents: fromDecimal(c.close), volume: BigInt(c.volume), turnoverCents: fromDecimal(c.turnover),
    }));
  }


  // ================= PHASE 3.5: 관리자 =================
  findAdminByUsername(username) { return this.c.admin.findUnique({ where: { username } }); }
  findAdminById(id) { return this.c.admin.findUnique({ where: { id } }); }
  countAdmins() { return this.c.admin.count(); }
  async createAdmin({ username, passwordHash, mustChangePassword = true }) {
    try { return await this.c.admin.create({ data: { username, passwordHash, mustChangePassword } }); } catch (e) { throw mapUnique(e); }
  }
  async updateAdminPassword(id, passwordHash, mustChangePassword) {
    await this.c.admin.update({ where: { id }, data: { passwordHash, mustChangePassword } });
  }
  async touchAdminLogin(id, at) { await this.c.admin.update({ where: { id }, data: { lastLoginAt: at } }); }
  async createAdminSession({ adminId, tokenHash, expiresAt }) {
    await this.c.adminSession.create({ data: { adminId, sessionTokenHash: tokenHash, expiresAt } });
  }
  async findAdminSessionByTokenHash(h) {
    const s = await this.c.adminSession.findUnique({ where: { sessionTokenHash: h }, include: { admin: true } });
    return s ? { id: s.id, adminId: s.adminId, expiresAt: s.expiresAt, admin: s.admin } : null;
  }
  async deleteAdminSessionByTokenHash(h) { await this.c.adminSession.deleteMany({ where: { sessionTokenHash: h } }); }
  async deleteAdminSessionsForAdmin(adminId, exceptHash) {
    await this.c.adminSession.deleteMany({ where: { adminId, ...(exceptHash ? { sessionTokenHash: { not: exceptHash } } : {}) } });
  }
  async deleteExpiredAdminSessions(adminId, at) { await this.c.adminSession.deleteMany({ where: { adminId, expiresAt: { lte: at } } }); }

  async insertAuditLog(e) {
    await this.c.adminAuditLog.create({
      data: {
        adminId: e.adminId || null, adminUsername: e.adminUsername, action: e.action, targetType: e.targetType || null, targetId: e.targetId || null,
        previousValue: e.previousValue === undefined ? undefined : e.previousValue, newValue: e.newValue === undefined ? undefined : e.newValue,
        result: e.result, ip: e.ip || null,
      },
    });
  }
  async listAuditLogs({ offset, limit }) {
    const [total, rows] = await Promise.all([
      this.c.adminAuditLog.count(),
      this.c.adminAuditLog.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }),
    ]);
    return { total, rows };
  }

  async listUsers({ q, offset, limit }) {
    const key = (q || '').trim().toLowerCase();
    const where = { accountStatus: { not: 'SYSTEM' }, ...(key ? { OR: [{ usernameKey: { contains: key } }, { email: { contains: key } }] } : {}) };
    const [total, rows] = await Promise.all([
      this.c.user.count({ where }),
      this.c.user.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit, include: { bankAccounts: { orderBy: { createdAt: 'asc' }, take: 1 } } }),
    ]);
    return {
      total,
      rows: rows.map((u) => ({
        id: u.id, username: u.username, email: u.email, accountStatus: u.accountStatus, createdAt: u.createdAt,
        account: u.bankAccounts[0]
          ? { accountNumber: u.bankAccounts[0].accountNumber, availableCents: fromDecimal(u.bankAccounts[0].availableBalance), reservedCents: fromDecimal(u.bankAccounts[0].reservedBalance) }
          : null,
      })),
    };
  }
  async setUserStatus(id, accountStatus) { await this.c.user.update({ where: { id }, data: { accountStatus } }); }

  /** 사용자 기록 전체 삭제 (반드시 store.transaction 안에서 호출). 기업·종목·시스템 원장 계정·관리자 데이터는 유지한다. */
  async resetAllData() {
    const c = this.c;
    const counts = {
      users: await c.user.count({ where: { accountStatus: { not: 'SYSTEM' } } }),
      transfers: await c.transfer.count(),
      orders: await c.stockOrder.count(),
      executions: await c.stockExecution.count(),
    };
    await c.priceCandle.deleteMany();
    await c.stockExecution.deleteMany();
    await c.stockOrder.deleteMany();
    await c.stockPosition.deleteMany();
    await c.transfer.deleteMany();
    await c.ledgerEntry.deleteMany();
    await c.ledgerTransaction.deleteMany();
    await c.userSession.deleteMany();
    await c.bankAccount.deleteMany();
    await c.ledgerAccount.deleteMany({ where: { ownerType: 'USER' } });
    await c.user.deleteMany();
    await c.$executeRaw`UPDATE stock_listings SET last_price = anchor_price, previous_close = anchor_price, reference_price = anchor_price, volume = 0, turnover = 0`;
    await this.setSetting('sim.state', { ticks: 0, lastTickAt: null }, 'reset');
    return counts;
  }

  /** 계정은 남기고 돈·주식·주문·거래·원장을 지운다. 사용자 잔액은 0으로 돌리고(이후 가입 지급금을 다시 넣는다), 시장 참여자는 지운다. */
  async resetKeepAccounts() {
    const c = this.c;
    const counts = {
      users: await c.user.count({ where: { accountStatus: { not: 'SYSTEM' } } }),
      transfers: await c.transfer.count(), orders: await c.stockOrder.count(), executions: await c.stockExecution.count(),
    };
    await c.priceCandle.deleteMany();
    await c.stockExecution.deleteMany();
    await c.stockOrder.deleteMany();
    await c.stockPosition.deleteMany();
    await c.transfer.deleteMany();
    await c.ledgerEntry.deleteMany();
    await c.ledgerTransaction.deleteMany();
    const system = await c.user.findMany({ where: { accountStatus: 'SYSTEM' }, select: { id: true } });
    const ids = system.map((u) => u.id);
    if (ids.length) {
      await c.userSession.deleteMany({ where: { userId: { in: ids } } });
      await c.bankAccount.deleteMany({ where: { userId: { in: ids } } });
      await c.ledgerAccount.deleteMany({ where: { ownerType: 'USER', ownerId: { in: ids } } });
      await c.user.deleteMany({ where: { id: { in: ids } } });
    }
    await c.bankAccount.updateMany({ data: { availableBalance: '0.00', reservedBalance: '0.00' } });
    await c.$executeRaw`UPDATE stock_listings SET last_price = anchor_price, previous_close = anchor_price, reference_price = anchor_price, volume = 0, turnover = 0`;
    await this.setSetting('sim.state', { ticks: 0, lastTickAt: null }, 'reset');
    return counts;
  }

  /** 시뮬레이션(가격 갱신) 상태: 진행된 틱 수와 마지막 틱 시각. 행을 잠가 서버가 둘이어도 한 번만 처리한다. */
  async lockSimState() {
    await this.c.systemSetting.upsert({ where: { key: 'sim.state' }, create: { key: 'sim.state', value: { ticks: 0, lastTickAt: null } }, update: {} });
    await this.c.$queryRaw(Prisma.sql`SELECT id FROM system_settings WHERE setting_key = 'sim.state' FOR UPDATE`);
    const r = await this.c.systemSetting.findUnique({ where: { key: 'sim.state' } });
    const v = r.value || {};
    return { ticks: Number(v.ticks || 0), lastTickAt: v.lastTickAt ? new Date(v.lastTickAt) : null };
  }
  async saveSimState({ ticks, lastTickAt }) {
    await this.setSetting('sim.state', { ticks, lastTickAt: lastTickAt ? lastTickAt.toISOString() : null }, 'system');
  }
  async listUserBankAccounts() {
    const rows = await this.c.bankAccount.findMany({ where: { user: { accountStatus: { not: 'SYSTEM' } } }, include: { user: true }, orderBy: { createdAt: 'asc' } });
    return rows.map(toAccount);
  }

  async setSetting(key, value, updatedBy) {
    await this.c.systemSetting.upsert({ where: { key }, create: { key, value, updatedBy: updatedBy || null }, update: { value, updatedBy: updatedBy || null } });
  }

  /** 대시보드 집계 */
  async adminStats() {
    const sum = async (sql) => { const r = await this.c.$queryRaw(sql); return fromDecimal(r[0].s); };
    const [active, suspended, sessions, openOrders, listed, halted, executions, turnover] = await Promise.all([
      this.c.user.count({ where: { accountStatus: 'ACTIVE' } }),
      this.c.user.count({ where: { accountStatus: 'SUSPENDED' } }),
      this.c.userSession.count({ where: { expiresAt: { gt: new Date() } } }),
      this.c.stockOrder.count({ where: { status: { in: OPEN_STATUSES } } }),
      this.c.stockListing.count({ where: { status: 'LISTED' } }),
      this.c.stockListing.count({ where: { status: 'HALTED' } }),
      this.c.stockExecution.count(),
      this.c.stockListing.aggregate({ _sum: { turnover: true } }),
    ]);
    const userCash = await sum(Prisma.sql`SELECT COALESCE(SUM(b.available_balance + b.reserved_balance), 0)::text AS s FROM bank_accounts b JOIN users u ON u.id = b.user_id WHERE u.account_status <> 'SYSTEM'`);
    const mmCash = await sum(Prisma.sql`SELECT COALESCE(SUM(b.available_balance + b.reserved_balance), 0)::text AS s FROM bank_accounts b JOIN users u ON u.id = b.user_id WHERE u.account_status = 'SYSTEM'`);
    const fees = await sum(Prisma.sql`SELECT COALESCE(SUM(e.credit_amount - e.debit_amount), 0)::text AS s FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.ledger_account_id WHERE a.account_type = 'FEE_REVENUE'`);
    return {
      users: { active, suspended }, activeSessions: sessions, openOrders, listedCount: listed, haltedCount: halted,
      executions: { count: executions, turnoverCents: fromDecimal(turnover._sum.turnover === null ? '0' : String(turnover._sum.turnover)) },
      userCashCents: userCash, marketMakerCashCents: mmCash, feeRevenueCents: fees,
    };
  }

  /** 원장 검증: 거래별 차변=대변, 계좌 잔액 캐시=원장 합계 */
  async verifyLedgerIntegrity() {
    const unbalanced = await this.c.$queryRaw`
      SELECT transaction_id AS id, SUM(debit_amount)::text AS debit, SUM(credit_amount)::text AS credit
      FROM ledger_entries GROUP BY transaction_id HAVING SUM(debit_amount) <> SUM(credit_amount)`;
    const empty = await this.c.$queryRaw`
      SELECT t.id FROM ledger_transactions t LEFT JOIN ledger_entries e ON e.transaction_id = t.id WHERE e.id IS NULL`;
    const mismatches = await this.c.$queryRaw`
      SELECT b.id AS "accountId", (b.available_balance + b.reserved_balance)::text AS cache,
             COALESCE(SUM(e.credit_amount - e.debit_amount), 0)::text AS ledger
      FROM bank_accounts b LEFT JOIN ledger_entries e ON e.ledger_account_id = b.ledger_account_id
      GROUP BY b.id
      HAVING (b.available_balance + b.reserved_balance) <> COALESCE(SUM(e.credit_amount - e.debit_amount), 0)`;
    const unbalancedTransactions = [...unbalanced, ...empty.map((r) => ({ id: r.id, debit: '0', credit: '0', note: '항목 없음' }))];
    return { ok: !unbalancedTransactions.length && !mismatches.length, unbalancedTransactions, balanceMismatches: mismatches };
  }
}

module.exports = { PrismaStore };
