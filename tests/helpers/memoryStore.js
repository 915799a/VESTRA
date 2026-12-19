'use strict';
// 테스트용 메모리 저장소. prismaStore와 같은 인터페이스/의미(잠금, 롤백, Unique 제약)를 흉내 낸다.
const crypto = require('node:crypto');
const { StoreConflictError, StoreNegativeBalanceError } = require('../../src/utils/errors');

function createMemoryStore({ now = () => new Date(), settings = {}, market = null } = {}) {
  let state;
  const fresh = () => ({
    users: [], sessions: [], bankAccounts: [], ledgerAccounts: [], ledgerTx: [], entries: [], transfers: [], settings: { ...settings }, seq: 0,
    listings: [], orders: [], positions: [], executions: [], candles: [], admins: [], adminSessions: [], auditLogs: [],
  });
  state = fresh();
  if (market) {
    state.listings = market.listings.map((l) => {
      const c = market.companies.find((x) => x.id === l.companyId);
      return {
        id: l.id, companyId: l.companyId, ticker: c.ticker, companyName: c.companyName, status: l.status, financialStatus: c.financialStatus,
        lastPriceCents: l.lastPriceCents, previousCloseCents: l.previousCloseCents, referencePriceCents: l.referencePriceCents, anchorPriceCents: l.anchorPriceCents,
        volume: 0n, turnoverCents: 0n,
      };
    });
  }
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
    listings: s.listings.map((x) => ({ ...x })), orders: s.orders.map((x) => ({ ...x })), positions: s.positions.map((x) => ({ ...x })),
    executions: s.executions.map((x) => ({ ...x })), candles: s.candles.map((x) => ({ ...x })),
    admins: s.admins.map((x) => ({ ...x })), adminSessions: s.adminSessions.map((x) => ({ ...x })), auditLogs: s.auditLogs.map((x) => ({ ...x })),
  });

  const view = {
    findUserByUsernameKey: async (k) => state.users.find((u) => u.usernameKey === k) || null,
    findUserByEmail: async (e) => state.users.find((u) => u.email === e) || null,
    findUserById: async (id) => state.users.find((u) => u.id === id) || null,
    createUser: async ({ username, usernameKey, email, passwordHash, accountStatus = 'ACTIVE' }) => {
      if (state.users.some((u) => u.usernameKey === usernameKey)) throw new StoreConflictError('username');
      if (state.users.some((u) => u.email === email)) throw new StoreConflictError('email');
      const u = { id: crypto.randomUUID(), username, usernameKey, email, passwordHash, accountStatus, createdAt: now() };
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


    // ---------------- PHASE 3: 거래 ----------------
    getListingById: async (id) => { const l = state.listings.find((x) => x.id === id); return l ? { ...l } : null; },
    getListingByTicker: async (t) => { const l = state.listings.find((x) => x.ticker === t); return l ? { ...l } : null; },
    listActiveListings: async () => state.listings.filter((l) => l.status !== 'DELISTED').map((l) => ({ ...l })),
    lockListing: async (id) => ({ ...state.listings.find((x) => x.id === id) }),
    updateListing: async (id, p) => {
      const l = state.listings.find((x) => x.id === id);
      if (p.lastPriceCents !== undefined) l.lastPriceCents = p.lastPriceCents;
      if (p.referencePriceCents !== undefined) l.referencePriceCents = p.referencePriceCents;
      if (p.previousCloseCents !== undefined) l.previousCloseCents = p.previousCloseCents;
      if (p.status !== undefined) l.status = p.status;
      if (p.volumeDelta) l.volume += p.volumeDelta;
      if (p.turnoverDeltaCents) l.turnoverCents += p.turnoverDeltaCents;
    },
    adjustBalances: async (id, { availableDelta = 0n, reservedDelta = 0n }) => {
      const a = state.bankAccounts.find((x) => x.id === id);
      if (a.availableCents + availableDelta < 0n || a.reservedCents + reservedDelta < 0n) throw new StoreNegativeBalanceError();
      a.availableCents += availableDelta; a.reservedCents += reservedDelta;
      return { availableCents: a.availableCents, reservedCents: a.reservedCents };
    },
    getMarketMaker: async () => {
      const u = state.users.find((x) => x.accountStatus === 'SYSTEM');
      if (!u) return null;
      const a = state.bankAccounts.find((x) => x.userId === u.id);
      return { user: { id: u.id, username: u.username }, account: withOwner(a) };
    },

    insertOrder: async (o) => {
      if (o.idempotencyKey && state.orders.some((x) => x.idempotencyKey === o.idempotencyKey)) throw new StoreConflictError('idempotency_key');
      state.seq += 1;
      const row = { filledQuantity: 0n, filledNotionalCents: 0n, reservedCashCents: 0n, idempotencyKey: null, limitPriceCents: null, ...o, id: crypto.randomUUID(), seq: state.seq, createdAt: now() };
      state.orders.push(row);
      return { ...row };
    },
    updateOrder: async (id, patch) => { Object.assign(state.orders.find((x) => x.id === id), patch); },
    getOrder: async (id) => { const o = state.orders.find((x) => x.id === id); return o ? { ...o } : null; },
    findOrderByIdempotencyKey: async (k) => { const o = state.orders.find((x) => x.idempotencyKey === k); return o ? { ...o } : null; },
    countOpenOrders: async (userId) => state.orders.filter((o) => o.userId === userId && ['OPEN', 'PARTIALLY_FILLED'].includes(o.status)).length,
    listOpenOrders: async ({ listingId, side, limit }) => {
      const rows = state.orders.filter((o) => o.listingId === listingId && o.side === side && o.orderType === 'LIMIT'
        && ['OPEN', 'PARTIALLY_FILLED'].includes(o.status) && o.remainingQuantity > 0n);
      const dir = side === 'BUY' ? -1 : 1;
      rows.sort((a, b) => {
        if (a.limitPriceCents !== b.limitPriceCents) return a.limitPriceCents < b.limitPriceCents ? -dir : dir;
        return a.seq - b.seq;
      });
      return rows.slice(0, limit).map((o) => ({ ...o }));
    },
    listOpenOrdersForUser: async ({ listingId, userId }) => state.orders.filter((o) => o.listingId === listingId && o.userId === userId
      && ['OPEN', 'PARTIALLY_FILLED'].includes(o.status)).map((o) => ({ ...o })),
    listUserOrders: async ({ userId, statuses, listingId, offset, limit }) => {
      let rows = state.orders.filter((o) => o.userId === userId && (!statuses || statuses.includes(o.status)) && (!listingId || o.listingId === listingId));
      rows.sort((a, b) => b.seq - a.seq);
      return { total: rows.length, rows: rows.slice(offset, offset + limit).map((o) => ({ ...o })) };
    },

    getPosition: async (userId, listingId) => {
      const p = state.positions.find((x) => x.userId === userId && x.listingId === listingId);
      return p ? { ...p } : null;
    },
    savePosition: async (p) => {
      const i = state.positions.findIndex((x) => x.userId === p.userId && x.listingId === p.listingId);
      if (p.quantity < 0n || p.reservedQuantity < 0n || p.reservedQuantity > p.quantity) throw new Error('position constraint');
      if (i >= 0) state.positions[i] = { ...p }; else state.positions.push({ ...p });
    },
    listPositions: async (userId) => state.positions.filter((p) => p.userId === userId).map((p) => ({ ...p })),

    insertExecution: async (e) => { state.seq += 1; state.executions.push({ ...e, id: crypto.randomUUID(), seq: state.seq }); },
    listExecutions: async ({ listingId, limit }) => state.executions.filter((e) => e.listingId === listingId)
      .sort((a, b) => b.seq - a.seq).slice(0, limit).map((e) => ({ ...e })),
    listUserExecutions: async ({ userId, offset, limit }) => {
      const rows = state.executions.filter((e) => e.buyerUserId === userId || e.sellerUserId === userId).sort((a, b) => b.seq - a.seq);
      return { total: rows.length, rows: rows.slice(offset, offset + limit).map((e) => ({ ...e })) };
    },
    recordCandle: async (listingId, at, priceCents, qty, turnoverCents) => {
      const bucket = new Date(Math.floor(at.getTime() / 60000) * 60000);
      const c = state.candles.find((x) => x.listingId === listingId && x.bucketStart.getTime() === bucket.getTime());
      if (!c) {
        state.candles.push({ listingId, bucketStart: bucket, openCents: priceCents, highCents: priceCents, lowCents: priceCents, closeCents: priceCents, volume: qty, turnoverCents });
      } else {
        if (priceCents > c.highCents) c.highCents = priceCents;
        if (priceCents < c.lowCents) c.lowCents = priceCents;
        c.closeCents = priceCents; c.volume += qty; c.turnoverCents += turnoverCents;
      }
    },
    listCandles: async (listingId, from) => state.candles.filter((c) => c.listingId === listingId && c.bucketStart >= from)
      .sort((a, b) => a.bucketStart - b.bucketStart).map((c) => ({ ...c })),


    // ---------------- PHASE 3.5: 관리자 ----------------
    findAdminByUsername: async (u) => { const a = state.admins.find((x) => x.username === u); return a ? { ...a } : null; },
    findAdminById: async (id) => { const a = state.admins.find((x) => x.id === id); return a ? { ...a } : null; },
    countAdmins: async () => state.admins.length,
    createAdmin: async ({ username, passwordHash, mustChangePassword = true }) => {
      if (state.admins.some((a) => a.username === username)) throw new StoreConflictError('admin_username');
      const a = { id: crypto.randomUUID(), username, passwordHash, mustChangePassword, status: 'ACTIVE', lastLoginAt: null, createdAt: now() };
      state.admins.push(a);
      return { ...a };
    },
    updateAdminPassword: async (id, h, must) => { const a = state.admins.find((x) => x.id === id); a.passwordHash = h; a.mustChangePassword = must; },
    touchAdminLogin: async (id, at) => { state.admins.find((x) => x.id === id).lastLoginAt = at; },
    createAdminSession: async ({ adminId, tokenHash, expiresAt }) => { state.adminSessions.push({ id: crypto.randomUUID(), adminId, tokenHash, expiresAt }); },
    findAdminSessionByTokenHash: async (h) => {
      const s = state.adminSessions.find((x) => x.tokenHash === h);
      return s ? { ...s, admin: { ...state.admins.find((a) => a.id === s.adminId) } } : null;
    },
    deleteAdminSessionByTokenHash: async (h) => { state.adminSessions = state.adminSessions.filter((s) => s.tokenHash !== h); },
    deleteAdminSessionsForAdmin: async (adminId, except) => { state.adminSessions = state.adminSessions.filter((s) => s.adminId !== adminId || s.tokenHash === except); },
    deleteExpiredAdminSessions: async (adminId, at) => { state.adminSessions = state.adminSessions.filter((s) => s.adminId !== adminId || s.expiresAt > at); },
    insertAuditLog: async (e) => { state.seq += 1; state.auditLogs.push({ id: crypto.randomUUID(), seq: state.seq, createdAt: now(), ...e }); },
    listAuditLogs: async ({ offset, limit }) => {
      const rows = [...state.auditLogs].sort((a, b) => b.seq - a.seq);
      return { total: rows.length, rows: rows.slice(offset, offset + limit).map((r) => ({ ...r })) };
    },
    listUsers: async ({ q, offset, limit }) => {
      const key = (q || '').trim().toLowerCase();
      const rows = state.users.filter((u) => u.accountStatus !== 'SYSTEM' && (!key || u.usernameKey.includes(key) || u.email.includes(key)))
        .sort((a, b) => b.createdAt - a.createdAt);
      return {
        total: rows.length,
        rows: rows.slice(offset, offset + limit).map((u) => {
          const a = state.bankAccounts.find((x) => x.userId === u.id);
          return { id: u.id, username: u.username, email: u.email, accountStatus: u.accountStatus, createdAt: u.createdAt,
            account: a ? { accountNumber: a.accountNumber, availableCents: a.availableCents, reservedCents: a.reservedCents } : null };
        }),
      };
    },
    setSetting: async (key, value) => { state.settings[key] = value; },
    lockSimState: async () => { const v = state.settings['sim.state'] || { ticks: 0, lastTickAt: null }; return { ticks: v.ticks, lastTickAt: v.lastTickAt ? new Date(v.lastTickAt) : null }; },
    saveSimState: async ({ ticks, lastTickAt }) => { state.settings['sim.state'] = { ticks, lastTickAt: lastTickAt ? lastTickAt.toISOString() : null }; },
    listUserBankAccounts: async () => state.bankAccounts.filter((a) => state.users.find((u) => u.id === a.userId).accountStatus !== 'SYSTEM').map(withOwner),
    resetKeepAccounts: async () => {
      const counts = { users: state.users.filter((u) => u.accountStatus !== 'SYSTEM').length, transfers: state.transfers.length, orders: state.orders.length, executions: state.executions.length };
      const sys = new Set(state.users.filter((u) => u.accountStatus === 'SYSTEM').map((u) => u.id));
      state.orders = []; state.positions = []; state.executions = []; state.candles = []; state.transfers = []; state.ledgerTx = []; state.entries = [];
      state.sessions = state.sessions.filter((s) => !sys.has(s.userId));
      state.bankAccounts = state.bankAccounts.filter((a) => !sys.has(a.userId));
      state.ledgerAccounts = state.ledgerAccounts.filter((a) => a.ownerType === 'SYSTEM' || !sys.has(a.ownerId));
      state.users = state.users.filter((u) => !sys.has(u.id));
      for (const a of state.bankAccounts) { a.availableCents = 0n; a.reservedCents = 0n; }
      for (const l of state.listings) { l.lastPriceCents = l.anchorPriceCents; l.previousCloseCents = l.anchorPriceCents; l.referencePriceCents = l.anchorPriceCents; l.volume = 0n; l.turnoverCents = 0n; }
      state.settings['sim.state'] = { ticks: 0, lastTickAt: null };
      return counts;
    },
    resetAllData: async () => {
      const counts = { users: state.users.filter((u) => u.accountStatus !== 'SYSTEM').length, transfers: state.transfers.length, orders: state.orders.length, executions: state.executions.length };
      state.users = []; state.sessions = []; state.bankAccounts = []; state.ledgerTx = []; state.entries = []; state.transfers = [];
      state.orders = []; state.positions = []; state.executions = []; state.candles = [];
      state.ledgerAccounts = state.ledgerAccounts.filter((a) => a.ownerType === 'SYSTEM');
      for (const l of state.listings) { l.lastPriceCents = l.anchorPriceCents; l.previousCloseCents = l.anchorPriceCents; l.referencePriceCents = l.anchorPriceCents; l.volume = 0n; l.turnoverCents = 0n; }
      state.settings['sim.state'] = { ticks: 0, lastTickAt: null };
      return counts;
    },
    adminStats: async () => {
      const sys = new Set(state.users.filter((u) => u.accountStatus === 'SYSTEM').map((u) => u.id));
      const sumCash = (pred) => state.bankAccounts.filter((a) => pred(sys.has(a.userId))).reduce((x, a) => x + a.availableCents + a.reservedCents, 0n);
      const feeAcc = state.ledgerAccounts.find((a) => a.accountType === 'FEE_REVENUE');
      return {
        users: { active: state.users.filter((u) => u.accountStatus === 'ACTIVE').length, suspended: state.users.filter((u) => u.accountStatus === 'SUSPENDED').length },
        activeSessions: state.sessions.filter((x) => x.expiresAt > now()).length,
        openOrders: state.orders.filter((o) => ['OPEN', 'PARTIALLY_FILLED'].includes(o.status)).length,
        listedCount: state.listings.filter((l) => l.status === 'LISTED').length,
        haltedCount: state.listings.filter((l) => l.status === 'HALTED').length,
        executions: { count: state.executions.length, turnoverCents: state.listings.reduce((x, l) => x + l.turnoverCents, 0n) },
        userCashCents: sumCash((isSys) => !isSys), marketMakerCashCents: sumCash((isSys) => isSys),
        feeRevenueCents: state.entries.filter((e) => e.ledgerAccountId === feeAcc.id).reduce((x, e) => x + e.creditCents - e.debitCents, 0n),
      };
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
