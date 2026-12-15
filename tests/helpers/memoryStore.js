'use strict';
// 테스트용 메모리 저장소. prismaStore와 같은 인터페이스/의미(잠금, 롤백, Unique 제약)를 흉내 낸다.
const crypto = require('node:crypto');
const { StoreConflictError, StoreNegativeBalanceError } = require('../../src/utils/errors');

function createMemoryStore({ now = () => new Date(), settings = {} } = {}) {
  let state;
  const fresh = () => ({
    users: [], sessions: [], bankAccounts: [], ledgerAccounts: [], ledgerTx: [], entries: [], transfers: [], settings: { ...settings }, seq: 0,
  });
  state = fresh();
  for (const t of ['TREASURY', 'FEE_REVENUE']) {
    state.ledgerAccounts.push({ id: crypto.randomUUID(), ownerType: 'SYSTEM', ownerId: null, accountType: t, status: 'ACTIVE' });
  }

  let queue = Promise.resolve();
  const clone = (s) => ({
    ...s,
    users: s.users.map((x) => ({ ...x })), sessions: s.sessions.map((x) => ({ ...x })),
    bankAccounts: s.bankAccounts.map((x) => ({ ...x })), ledgerAccounts: s.ledgerAccounts.map((x) => ({ ...x })),
    ledgerTx: s.ledgerTx.map((x) => ({ ...x })), entries: s.entries.map((x) => ({ ...x })),
    transfers: s.transfers.map((x) => ({ ...x })), settings: { ...s.settings },
  });

  const view = {
    findUserByUsernameKey: async (k) => state.users.find((u) => u.usernameKey === k) || null,
    findUserByEmail: async (e) => state.users.find((u) => u.email === e) || null,
    findUserById: async (id) => state.users.find((u) => u.id === id) || null,
    createUser: async ({ username, usernameKey, email, passwordHash }) => {
      if (state.users.some((u) => u.usernameKey === usernameKey)) throw new StoreConflictError('username');
      if (state.users.some((u) => u.email === email)) throw new StoreConflictError('email');
      const u = { id: crypto.randomUUID(), username, usernameKey, email, passwordHash, accountStatus: 'ACTIVE', createdAt: now() };
      state.users.push(u);
      return { ...u };
    },
    updatePasswordHash: async (id, h) => { state.users.find((u) => u.id === id).passwordHash = h; },
    setUserStatus: async (id, s) => { state.users.find((u) => u.id === id).accountStatus = s; },

    createSession: async ({ userId, tokenHash, expiresAt }) => {
      state.sessions.push({ id: crypto.randomUUID(), userId, tokenHash, expiresAt });
    },
    findSessionByTokenHash: async (h) => {
      const s = state.sessions.find((x) => x.tokenHash === h);
      if (!s) return null;
      return { ...s, user: state.users.find((u) => u.id === s.userId) || null };
    },
    deleteSessionByTokenHash: async (h) => { state.sessions = state.sessions.filter((s) => s.tokenHash !== h); },
    deleteSessionsForUser: async (userId, exceptHash) => {
      state.sessions = state.sessions.filter((s) => s.userId !== userId || s.tokenHash === exceptHash);
    },
    deleteExpiredSessions: async (userId, at) => {
      state.sessions = state.sessions.filter((s) => s.userId !== userId || s.expiresAt > at);
    },

    getSettings: async (keys) => Object.fromEntries(keys.filter((k) => k in state.settings).map((k) => [k, state.settings[k]])),
    getSystemLedgerAccount: async (type) => ({ ...state.ledgerAccounts.find((a) => a.ownerType === 'SYSTEM' && a.accountType === type) }),

    createBankAccount: async ({ userId, accountNumber }) => {
      if (state.bankAccounts.some((a) => a.accountNumber === accountNumber)) throw new StoreConflictError('account_number');
      const la = { id: crypto.randomUUID(), ownerType: 'USER', ownerId: userId, accountType: 'USER_CASH', status: 'ACTIVE' };
      state.ledgerAccounts.push(la);
      const a = {
        id: crypto.randomUUID(), userId, accountNumber, accountType: 'CHECKING', currency: 'VL', status: 'ACTIVE',
        availableCents: 0n, reservedCents: 0n, ledgerAccountId: la.id, createdAt: now(),
      };
      state.bankAccounts.push(a);
      return withOwner(a);
    },
    findBankAccountByNumber: async (n) => {
      const a = state.bankAccounts.find((x) => x.accountNumber === n);
      return a ? withOwner(a) : null;
    },
    findBankAccountByUsernameKey: async (k) => {
      const u = state.users.find((x) => x.usernameKey === k);
      const a = u && state.bankAccounts.find((x) => x.userId === u.id);
      return a ? withOwner(a) : null;
    },
    listBankAccountsForUser: async (userId) => state.bankAccounts.filter((a) => a.userId === userId).map(withOwner),
    lockBankAccounts: async (ids) => new Map([...new Set(ids)].map((id) => [id, withOwner(state.bankAccounts.find((a) => a.id === id))])),
    addBalance: async (id, delta) => {
      const a = state.bankAccounts.find((x) => x.id === id);
      if (a.availableCents + delta < 0n) throw new StoreNegativeBalanceError();
      a.availableCents += delta;
      return { availableCents: a.availableCents, reservedCents: a.reservedCents };
    },

    createLedgerTransaction: async ({ type, idempotencyKey, description, amountCents, feeCents, memo }) => {
      if (idempotencyKey && state.ledgerTx.some((t) => t.idempotencyKey === idempotencyKey)) throw new StoreConflictError('idempotency_key');
      const t = { id: crypto.randomUUID(), type, idempotencyKey: idempotencyKey || null, description, amountCents, feeCents, memo, status: 'COMPLETED', createdAt: now() };
      state.ledgerTx.push(t);
      return { id: t.id, createdAt: t.createdAt };
    },
    addLedgerEntries: async (transactionId, list) => {
      const t = state.ledgerTx.find((x) => x.id === transactionId);
      for (const e of list) {
        state.seq += 1;
        state.entries.push({ id: crypto.randomUUID(), seq: state.seq, transactionId, createdAt: t.createdAt, ...e });
      }
    },
    createTransfer: async (t) => { state.transfers.push({ id: crypto.randomUUID(), ...t }); },
    findLedgerTransactionByIdempotencyKey: async (key, ledgerAccountId) => {
      const t = state.ledgerTx.find((x) => x.idempotencyKey === key);
      if (!t) return null;
      const e = state.entries.find((x) => x.transactionId === t.id && x.ledgerAccountId === ledgerAccountId);
      return { id: t.id, type: t.type, amountCents: t.amountCents, feeCents: t.feeCents, createdAt: t.createdAt, balanceAfterCents: e ? e.balanceAfterCents : null };
    },

    listUserEntries: async ({ ledgerAccountId, type, from, to, offset, limit }) => {
      let rows = state.entries.filter((e) => e.ledgerAccountId === ledgerAccountId);
      rows = rows.filter((e) => {
        const t = state.ledgerTx.find((x) => x.id === e.transactionId);
        return (!type || t.type === type) && (!from || e.createdAt >= from) && (!to || e.createdAt <= to);
      });
      rows.sort((a, b) => (b.createdAt - a.createdAt) || (b.seq - a.seq));
      const total = rows.length;
      return {
        total,
        rows: rows.slice(offset, offset + limit).map((e) => {
          const t = state.ledgerTx.find((x) => x.id === e.transactionId);
          const tr = state.transfers.find((x) => x.ledgerTransactionId === t.id);
          let counterpartyUsername = null;
          if (tr) {
            const s = state.bankAccounts.find((a) => a.id === tr.senderAccountId);
            const r = state.bankAccounts.find((a) => a.id === tr.receiverAccountId);
            const other = s.ledgerAccountId === ledgerAccountId ? r : s;
            counterpartyUsername = state.users.find((u) => u.id === other.userId).username;
          }
          return {
            entryId: e.id, createdAt: e.createdAt, debitCents: e.debitCents, creditCents: e.creditCents,
            balanceAfterCents: e.balanceAfterCents, counterpartyUsername,
            tx: { id: t.id, type: t.type, amountCents: t.amountCents, feeCents: t.feeCents, description: t.description, memo: t.memo, status: t.status },
          };
        }),
      };
    },
    getBalanceBefore: async (ledgerAccountId, date) => {
      const rows = state.entries.filter((e) => e.ledgerAccountId === ledgerAccountId && e.createdAt < date);
      rows.sort((a, b) => (b.createdAt - a.createdAt) || (b.seq - a.seq));
      return rows.length ? rows[0].balanceAfterCents : null;
    },

    verifyLedgerIntegrity: async () => {
      const unbalancedTransactions = [];
      for (const t of state.ledgerTx) {
        const es = state.entries.filter((e) => e.transactionId === t.id);
        const d = es.reduce((s, e) => s + e.debitCents, 0n);
        const c = es.reduce((s, e) => s + e.creditCents, 0n);
        if (d !== c) unbalancedTransactions.push({ id: t.id, debit: d.toString(), credit: c.toString() });
      }
      const balanceMismatches = [];
      for (const a of state.bankAccounts) {
        const es = state.entries.filter((e) => e.ledgerAccountId === a.ledgerAccountId);
        const sum = es.reduce((s, e) => s + e.creditCents - e.debitCents, 0n);
        const cache = a.availableCents + a.reservedCents;
        if (sum !== cache) balanceMismatches.push({ accountId: a.id, ledger: sum.toString(), cache: cache.toString() });
      }
      return { ok: !unbalancedTransactions.length && !balanceMismatches.length, unbalancedTransactions, balanceMismatches };
    },
  };

  function withOwner(a) {
    const u = state.users.find((x) => x.id === a.userId);
    return { ...a, owner: { id: u.id, username: u.username, accountStatus: u.accountStatus } };
  }

  return {
    ...view,
    /** 트랜잭션: 순차 실행(잠금 흉내) + 오류 시 전체 롤백 */
    transaction(fn) {
      const run = async () => {
        const snapshot = clone(state);
        try {
          return await fn(view);
        } catch (e) {
          state = snapshot;
          throw e;
        }
      };
      const p = queue.then(run, run);
      queue = p.catch(() => {});
      return p;
    },
    _state: () => state,
  };
}

module.exports = { createMemoryStore };
