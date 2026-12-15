'use strict';

const {
  StoreConflictError, StoreNegativeBalanceError,
  validation, notFound, forbidden, conflict, unprocessable,
} = require('../utils/errors');
const { parseAmount, formatCents, feeOf } = require('../utils/money');
const { sanitizeMemo, validateIdempotencyKey, str } = require('../utils/validate');
const { resolveBankSettings, KEYS } = require('./bankSettings');
const { creditFromTreasury } = require('./ledgerOps');
const {
  isAccountNumber, normalizeAccountNumber, formatAccountNumber, maskAccountNumber,
} = require('./accountNumber');

const TYPES = ['GRANT', 'DEPOSIT', 'WITHDRAWAL', 'TRANSFER'];
const MAX_STATEMENT_ROWS = 1000;

function createBankService({ store }) {
  const accountView = (a) => ({
    id: a.id,
    accountNumber: a.accountNumber,
    accountNumberFormatted: formatAccountNumber(a.accountNumber),
    type: a.accountType,
    currency: a.currency,
    status: a.status,
    availableBalance: formatCents(a.availableCents),
    reservedBalance: formatCents(a.reservedCents),
    totalBalance: formatCents(a.availableCents + a.reservedCents),
    createdAt: a.createdAt.toISOString(),
  });

  async function ownAccount(user, accountId) {
    const list = await store.listBankAccountsForUser(user.id);
    if (accountId !== undefined && accountId !== null && accountId !== '') {
      const found = list.find((a) => a.id === accountId);
      if (!found) throw notFound('계좌를 찾을 수 없습니다.');
      return found;
    }
    if (!list.length) throw notFound('계좌를 찾을 수 없습니다.');
    return list[0];
  }

  function assertActive(account) {
    if (account.status !== 'ACTIVE') throw forbidden('사용할 수 없는 계좌입니다.');
  }

  const receipt = (ltx, balanceAfterCents, extra = {}) => ({
    transactionId: ltx.id,
    type: ltx.type,
    amount: formatCents(ltx.amountCents),
    fee: formatCents(ltx.feeCents),
    total: formatCents(ltx.amountCents + ltx.feeCents),
    balanceAfter: balanceAfterCents === null || balanceAfterCents === undefined ? null : formatCents(balanceAfterCents),
    createdAt: ltx.createdAt.toISOString(),
    replayed: false,
    ...extra,
  });

  /** 같은 Idempotency-Key로 다시 온 요청은 이전 결과를 그대로 돌려준다. */
  function replay(existing, type) {
    if (existing.type !== type) throw conflict('IDEMPOTENCY_KEY_REUSED', '이미 다른 종류의 요청에 사용된 요청 키입니다.');
    return receipt(existing, existing.balanceAfterCents, { replayed: true });
  }

  async function runOp({ user, account, type, rawKey, work }) {
    const key = rawKey ? `${user.id}:${rawKey}` : null;
    if (key) {
      const ex = await store.findLedgerTransactionByIdempotencyKey(key, account.ledgerAccountId);
      if (ex) return replay(ex, type);
    }
    try {
      return await store.transaction(async (tx) => {
        const locked = await work.lock(tx);
        if (key) {
          const ex = await tx.findLedgerTransactionByIdempotencyKey(key, account.ledgerAccountId);
          if (ex) return replay(ex, type);
        }
        return work.run(tx, locked, key);
      });
    } catch (e) {
      if (e instanceof StoreConflictError && e.field === 'idempotency_key' && key) {
        const ex = await store.findLedgerTransactionByIdempotencyKey(key, account.ledgerAccountId);
        if (ex) return replay(ex, type);
      }
      if (e instanceof StoreNegativeBalanceError) throw unprocessable('INSUFFICIENT_FUNDS', '잔액이 부족합니다.');
      throw e;
    }
  }

  async function getAccounts(user) {
    return (await store.listBankAccountsForUser(user.id)).map(accountView);
  }

  async function getAccount(user, id) {
    return accountView(await ownAccount(user, id));
  }

  async function deposit(user, body, rawKey) {
    const amount = parseAmount(body.amount);
    if (amount === null) throw validation('입금 금액이 올바르지 않습니다. (0보다 큰 금액, 소수점 둘째 자리까지)');
    const memo = sanitizeMemo(body.memo);
    const key = validateIdempotencyKey(rawKey);
    const account = await ownAccount(user, body.accountId);
    return runOp({
      user, account, type: 'DEPOSIT', rawKey: key,
      work: {
        lock: async (tx) => (await tx.lockBankAccounts([account.id])).get(account.id),
        run: async (tx, locked, idemKey) => {
          assertActive(locked);
          const settings = resolveBankSettings(await tx.getSettings(KEYS));
          if (amount > settings.depositMaxCents) {
            throw unprocessable('DEPOSIT_LIMIT_EXCEEDED', `1회 입금 한도(${formatCents(settings.depositMaxCents)} VL)를 초과했습니다.`);
          }
          const r = await creditFromTreasury(tx, {
            account: locked, amountCents: amount, type: 'DEPOSIT', description: '입금', idempotencyKey: idemKey, memo,
          });
          return receipt({ ...r.ltx, type: 'DEPOSIT', amountCents: amount, feeCents: 0n }, r.balanceAfterCents);
        },
      },
    });
  }

  async function withdraw(user, body, rawKey) {
    const amount = parseAmount(body.amount);
    if (amount === null) throw validation('출금 금액이 올바르지 않습니다. (0보다 큰 금액, 소수점 둘째 자리까지)');
    const memo = sanitizeMemo(body.memo);
    const key = validateIdempotencyKey(rawKey);
    const account = await ownAccount(user, body.accountId);
    return runOp({
      user, account, type: 'WITHDRAWAL', rawKey: key,
      work: {
        lock: async (tx) => (await tx.lockBankAccounts([account.id])).get(account.id),
        run: async (tx, locked, idemKey) => {
          assertActive(locked);
          const settings = resolveBankSettings(await tx.getSettings(KEYS));
          const fee = feeOf(amount, settings.withdrawFeeRate);
          const total = amount + fee;
          if (locked.availableCents < total) throw unprocessable('INSUFFICIENT_FUNDS', '사용 가능 잔액이 부족합니다.');
          const treasury = await tx.getSystemLedgerAccount('TREASURY');
          const feeAcc = await tx.getSystemLedgerAccount('FEE_REVENUE');
          const bal = await tx.addBalance(locked.id, -total);
          const totalAfter = bal.availableCents + bal.reservedCents;
          const ltx = await tx.createLedgerTransaction({
            type: 'WITHDRAWAL', idempotencyKey: idemKey, description: '출금', amountCents: amount, feeCents: fee, memo,
          });
          const entries = [
            { ledgerAccountId: locked.ledgerAccountId, debitCents: total, creditCents: 0n, balanceAfterCents: totalAfter },
            { ledgerAccountId: treasury.id, debitCents: 0n, creditCents: amount, balanceAfterCents: null },
          ];
          if (fee > 0n) entries.push({ ledgerAccountId: feeAcc.id, debitCents: 0n, creditCents: fee, balanceAfterCents: null });
          await tx.addLedgerEntries(ltx.id, entries);
          return receipt({ ...ltx, type: 'WITHDRAWAL', amountCents: amount, feeCents: fee }, totalAfter);
        },
      },
    });
  }

  async function resolveReceiver(body) {
    const byNumber = str(body.toAccountNumber).trim();
    const byName = str(body.toUsername).trim();
    if (byNumber) {
      if (!isAccountNumber(byNumber)) throw validation('계좌번호 형식이 올바르지 않습니다. (숫자 12자리)');
      return store.findBankAccountByNumber(normalizeAccountNumber(byNumber));
    }
    if (byName) return store.findBankAccountByUsernameKey(byName.toLowerCase());
    throw validation('받는 사람의 계좌번호 또는 닉네임을 입력해 주세요.');
  }

  async function lookup(user, q) {
    const s = str(q).trim();
    if (!s) throw validation('검색어를 입력해 주세요.');
    const target = isAccountNumber(s)
      ? await store.findBankAccountByNumber(normalizeAccountNumber(s))
      : await store.findBankAccountByUsernameKey(s.toLowerCase());
    if (!target || target.owner.accountStatus !== 'ACTIVE' || target.status !== 'ACTIVE') throw notFound('받는 사람을 찾을 수 없습니다.');
    return {
      username: target.owner.username,
      accountNumberMasked: maskAccountNumber(target.accountNumber),
      isSelf: target.userId === user.id,
    };
  }

  async function transfer(user, body, rawKey) {
    const amount = parseAmount(body.amount);
    if (amount === null) throw validation('송금 금액이 올바르지 않습니다. (0보다 큰 금액, 소수점 둘째 자리까지)');
    const memo = sanitizeMemo(body.memo);
    const key = validateIdempotencyKey(rawKey);
    const sender = await ownAccount(user, body.accountId);
    const receiver = await resolveReceiver(body);
    if (!receiver) throw notFound('받는 사람을 찾을 수 없습니다.');
    if (receiver.id === sender.id) throw unprocessable('SELF_TRANSFER', '본인 계좌로는 송금할 수 없습니다.');

    return runOp({
      user, account: sender, type: 'TRANSFER', rawKey: key,
      work: {
        lock: async (tx) => tx.lockBankAccounts([sender.id, receiver.id]),
        run: async (tx, locked, idemKey) => {
          const s = locked.get(sender.id);
          const r = locked.get(receiver.id);
          assertActive(s);
          if (r.status !== 'ACTIVE' || r.owner.accountStatus !== 'ACTIVE') throw unprocessable('RECEIVER_UNAVAILABLE', '받는 사람의 계좌로 송금할 수 없습니다.');
          const settings = resolveBankSettings(await tx.getSettings(KEYS));
          const fee = feeOf(amount, settings.transferFeeRate);
          const total = amount + fee;
          if (s.availableCents < total) throw unprocessable('INSUFFICIENT_FUNDS', '사용 가능 잔액이 부족합니다.');
          const feeAcc = await tx.getSystemLedgerAccount('FEE_REVENUE');
          const sBal = await tx.addBalance(s.id, -total);
          const rBal = await tx.addBalance(r.id, amount);
          const sTotal = sBal.availableCents + sBal.reservedCents;
          const rTotal = rBal.availableCents + rBal.reservedCents;
          const ltx = await tx.createLedgerTransaction({
            type: 'TRANSFER', idempotencyKey: idemKey, description: `송금: ${s.owner.username} → ${r.owner.username}`,
            amountCents: amount, feeCents: fee, memo,
          });
          const entries = [
            { ledgerAccountId: s.ledgerAccountId, debitCents: total, creditCents: 0n, balanceAfterCents: sTotal },
            { ledgerAccountId: r.ledgerAccountId, debitCents: 0n, creditCents: amount, balanceAfterCents: rTotal },
          ];
          if (fee > 0n) entries.push({ ledgerAccountId: feeAcc.id, debitCents: 0n, creditCents: fee, balanceAfterCents: null });
          await tx.addLedgerEntries(ltx.id, entries);
          await tx.createTransfer({
            senderAccountId: s.id, receiverAccountId: r.id, amountCents: amount, feeCents: fee, memo, ledgerTransactionId: ltx.id,
          });
          return receipt({ ...ltx, type: 'TRANSFER', amountCents: amount, feeCents: fee }, sTotal, {
            receiver: { username: r.owner.username, accountNumberMasked: maskAccountNumber(r.accountNumber) },
          });
        },
      },
    });
  }

  // ---- 조회 ----
  function parseDate(v, endOfDay) {
    if (v === undefined || v === null || v === '') return null;
    const s = str(v).trim();
    if (!s) throw validation('날짜 형식이 올바르지 않습니다.');
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
    const d = new Date(dateOnly ? `${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : s);
    if (Number.isNaN(d.getTime())) throw validation('날짜 형식이 올바르지 않습니다.');
    return d;
  }

  function historyItem(row) {
    const out = row.debitCents > 0n;
    const fee = out ? row.tx.feeCents : 0n;
    return {
      id: row.entryId,
      transactionId: row.tx.id,
      type: row.tx.type,
      direction: out ? 'OUT' : 'IN',
      amount: formatCents(row.tx.amountCents),
      fee: formatCents(fee),
      delta: formatCents(out ? -row.debitCents : row.creditCents),
      balanceAfter: row.balanceAfterCents === null ? null : formatCents(row.balanceAfterCents),
      counterparty: row.counterpartyUsername,
      memo: row.tx.memo,
      description: row.tx.description,
      status: row.tx.status,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async function transactions(user, query) {
    const account = await ownAccount(user, query.accountId);
    const type = query.type ? str(query.type).toUpperCase() : null;
    if (type && !TYPES.includes(type)) throw validation(`거래 유형은 ${TYPES.join(', ')} 중 하나여야 합니다.`);
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(query.pageSize, 10) || 20));
    const from = parseDate(query.from, false);
    const to = parseDate(query.to, true);
    const { rows, total } = await store.listUserEntries({
      ledgerAccountId: account.ledgerAccountId, type, from, to, offset: (page - 1) * pageSize, limit: pageSize,
    });
    return { items: rows.map(historyItem), page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async function statement(user, query) {
    const account = await ownAccount(user, query.accountId);
    const from = parseDate(query.from, false);
    const to = parseDate(query.to, true);
    if (!from || !to) throw validation('조회 시작일(from)과 종료일(to)을 입력해 주세요.');
    if (from > to) throw validation('시작일이 종료일보다 늦습니다.');
    const { rows, total } = await store.listUserEntries({
      ledgerAccountId: account.ledgerAccountId, type: null, from, to, offset: 0, limit: MAX_STATEMENT_ROWS,
    });
    const asc = [...rows].reverse();
    const opening = (await store.getBalanceBefore(account.ledgerAccountId, from)) ?? 0n;
    let totalIn = 0n; let totalOut = 0n; let totalFees = 0n;
    for (const r of asc) {
      totalIn += r.creditCents;
      if (r.debitCents > 0n) { totalOut += r.debitCents; totalFees += r.tx.feeCents; }
    }
    const closing = asc.length ? asc[asc.length - 1].balanceAfterCents : opening;
    return {
      account: { accountNumber: formatAccountNumber(account.accountNumber), currency: account.currency },
      period: { from: from.toISOString(), to: to.toISOString() },
      openingBalance: formatCents(opening),
      closingBalance: formatCents(closing),
      totalIn: formatCents(totalIn),
      totalOut: formatCents(totalOut),
      totalFees: formatCents(totalFees),
      truncated: total > MAX_STATEMENT_ROWS,
      items: asc.map(historyItem),
    };
  }

  /** 화면 표시용 정책값 (수수료율은 1e6배 정수 → "0.001" 형태 문자열) */
  async function policy() {
    const st = resolveBankSettings(await store.getSettings(KEYS));
    const rate = (r) => {
      const whole = r / 1000000n;
      const frac = (r % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
      return frac ? `${whole}.${frac}` : `${whole}`;
    };
    return {
      currency: 'VL',
      depositMax: formatCents(st.depositMaxCents),
      withdrawFeeRate: rate(st.withdrawFeeRate),
      transferFeeRate: rate(st.transferFeeRate),
    };
  }

  /** 원장 검증: 거래별 차변=대변, 계좌 잔액 캐시=원장 합계 */
  async function verifyLedger() {
    return store.verifyLedgerIntegrity();
  }

  return { getAccounts, getAccount, deposit, withdraw, transfer, lookup, transactions, statement, policy, verifyLedger };
}

module.exports = { createBankService };
