'use strict';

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
  async createUser({ username, usernameKey, email, passwordHash }) {
    try {
      return await this.c.user.create({ data: { username, usernameKey, email, passwordHash } });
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
