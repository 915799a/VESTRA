'use strict';

const crypto = require('node:crypto');
const { validation, unauthorized, forbidden, notFound, unprocessable, StoreConflictError } = require('../utils/errors');
const { parseAmount, parseRate, formatCents } = require('../utils/money');
const { str } = require('../utils/validate');
const { createRateLimiter } = require('../utils/rateLimiter');
const { DEFAULTS: BANK_DEFAULTS, KEYS: BANK_KEYS, resolveBankSettings } = require('./bankSettings');
const { creditFromTreasury } = require('./ledgerOps');
const { MARKET_DEFAULTS } = require('./marketSettings');

const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

/** 관리자가 화면에서 바꿀 수 있는 설정 (이 목록에 없는 키는 바꿀 수 없다) */
const SETTING_DEFS = {
  'market.status': { label: '시장 상태', kind: 'enum', values: ['OPEN', 'HALTED', 'CLOSED'], hint: 'OPEN 거래 가능 · HALTED 일시 정지 · CLOSED 종료' },
  'market.feeRate': { label: '주식 거래 수수료율', kind: 'rate', hint: '0~1 (예: 0.01 = 1%), 사고팔 때 각각 부과' },
  'bank.transferFeeRate': { label: '송금 수수료율', kind: 'rate', hint: '0~1 (예: 0.01 = 1%)' },
  'bank.signupGrant': { label: '가입 지급금 (VL)', kind: 'amount', hint: '앞으로 가입하는 사용자부터 적용' },
  'market.maxOrderQuantity': { label: '1회 최대 주문 수량 (주)', kind: 'int', min: 1, max: 1000000000 },
  'market.maxOpenOrders': { label: '미체결 주문 최대 개수', kind: 'int', min: 1, max: 1000 },
  'sim.tickSeconds': { label: '가격이 바뀌는 간격 (초)', kind: 'int', min: 1, max: 3600, hint: '짧을수록 자주 움직여요. 서버가 일시정지면 멈춰요.' },
  'sim.dayTicks': { label: '하루로 치는 갱신 횟수', kind: 'int', min: 1, max: 100000, hint: '이 횟수마다 "어제 가격"이 오늘 가격으로 바뀌어요 (기본 144 = 24분)' },
  'sim.volatility': { label: '가격 출렁임 배율', kind: 'decimal', min: 0, max: 5, hint: '0이면 안 움직이고, 1이 기본, 클수록 크게 움직여요' },
  'market.mm.enabled': { label: '가상 시장 참여자 사용', kind: 'bool', hint: 'false면 새 호가를 올리지 않음 (재시작 후 적용)' },
};
const SETTING_KEYS = Object.keys(SETTING_DEFS);
const DEFAULT_VALUES = { ...BANK_DEFAULTS, ...MARKET_DEFAULTS };

function normalizeSetting(key, input) {
  const def = SETTING_DEFS[key];
  if (!def) throw validation(`바꿀 수 없는 설정입니다: ${key}`);
  const raw = typeof input === 'string' ? input.trim() : input;
  switch (def.kind) {
    case 'enum': {
      const v = String(raw).toUpperCase();
      if (!def.values.includes(v)) throw validation(`${def.label}은(는) ${def.values.join(', ')} 중 하나여야 합니다.`);
      return v;
    }
    case 'rate':
      if (parseRate(raw) === null) throw validation(`${def.label}은(는) 0 이상 1 이하의 숫자여야 합니다. (예: 0.01)`);
      return String(raw);
    case 'amount': {
      const c = parseAmount(raw, { allowZero: true });
      if (c === null) throw validation(`${def.label}이(가) 올바르지 않습니다.`);
      return formatCents(c);
    }
    case 'int': {
      if (!/^\d{1,10}$/.test(String(raw))) throw validation(`${def.label}은(는) 정수여야 합니다.`);
      const n = Number(raw);
      if (n < def.min || n > def.max) throw validation(`${def.label}은(는) ${def.min}~${def.max} 사이여야 합니다.`);
      return String(n);
    }
    case 'decimal': {
      if (!/^\d(\.\d{1,2})?$/.test(String(raw))) throw validation(`${def.label}은(는) 0~5 사이 숫자여야 합니다. (예: 1.5)`);
      const n = Number(raw);
      if (n < def.min || n > def.max) throw validation(`${def.label}은(는) ${def.min}~${def.max} 사이여야 합니다.`);
      return String(n);
    }
    case 'bool': {
      const v = String(raw).toLowerCase();
      if (!['true', 'false'].includes(v)) throw validation(`${def.label}은(는) true 또는 false여야 합니다.`);
      return v;
    }
    default: throw validation('알 수 없는 설정 종류입니다.');
  }
}

function createAdminService({ store, hasher, trading, world, now = () => new Date(), loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 }) }) {
  const publicAdmin = (a) => ({ id: a.id, username: a.username, mustChangePassword: !!a.mustChangePassword });

  async function audit(admin, action, { targetType, targetId, previousValue, newValue, result = 'SUCCESS', ip } = {}) {
    await store.insertAuditLog({
      adminId: admin && admin.id ? admin.id : null, adminUsername: admin ? admin.username : 'unknown', action, targetType, targetId, previousValue, newValue, result, ip,
    });
  }
  /** 첫 비밀번호를 바꾸기 전에는 다른 기능을 쓸 수 없다 */
  const guard = (admin) => {
    if (admin.mustChangePassword) {
      const e = forbidden('먼저 비밀번호를 변경해 주세요.');
      e.code = 'PASSWORD_CHANGE_REQUIRED';
      throw e;
    }
  };

  // ---------------------------------------------------------------- 인증
  /** 서버 시작 시: 관리자가 없고 환경변수 첫 비밀번호가 있으면 'admin' 계정을 만든다. reset이면 비밀번호를 환경변수 값으로 되돌린다. */
  async function bootstrap({ initialPassword, reset = false } = {}) {
    if (!initialPassword) return { created: false, reason: 'ADMIN_INITIAL_PASSWORD 없음' };
    const existing = await store.findAdminByUsername('admin');
    if (existing) {
      if (!reset) return { created: false, reason: '이미 있음' };
      await store.updateAdminPassword(existing.id, await hasher.hash(initialPassword), true);
      await store.deleteAdminSessionsForAdmin(existing.id, null);
      await audit({ id: existing.id, username: 'admin' }, 'ADMIN_PASSWORD_RESET_BY_ENV');
      return { created: false, reset: true };
    }
    try {
      const a = await store.createAdmin({ username: 'admin', passwordHash: await hasher.hash(initialPassword), mustChangePassword: true });
      await audit({ id: a.id, username: 'admin' }, 'ADMIN_CREATED');
      return { created: true };
    } catch (e) {
      if (e instanceof StoreConflictError) return { created: false, reason: '이미 있음' };
      throw e;
    }
  }

  async function login(input, { ip } = {}) {
    const name = str(input.username).trim().toLowerCase();
    const password = str(input.password);
    if (!name || !password) throw validation('아이디와 비밀번호를 입력해 주세요.');
    const key = `admin:${ip}|${name}`;
    loginLimiter.check(key);
    const a = await store.findAdminByUsername(name);
    const ok = a ? await hasher.verify(password, a.passwordHash) : await hasher.dummyVerify(password);
    if (!a || !ok || a.status !== 'ACTIVE') {
      loginLimiter.hit(key);
      await audit({ id: a ? a.id : null, username: name }, 'ADMIN_LOGIN_FAILED', { result: 'FAILED', ip });
      throw unauthorized('아이디 또는 비밀번호가 올바르지 않습니다.');
    }
    loginLimiter.reset(key);
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(now().getTime() + ADMIN_SESSION_TTL_MS);
    await store.deleteExpiredAdminSessions(a.id, now());
    await store.createAdminSession({ adminId: a.id, tokenHash: hashToken(token), expiresAt });
    await store.touchAdminLogin(a.id, now());
    await audit(a, 'ADMIN_LOGIN', { ip });
    return { admin: publicAdmin(a), session: { token, expiresAt } };
  }

  async function logout(token, admin, ip) {
    if (token) await store.deleteAdminSessionByTokenHash(hashToken(token));
    if (admin) await audit(admin, 'ADMIN_LOGOUT', { ip });
  }

  async function authenticate(token) {
    if (!token || typeof token !== 'string') return null;
    const h = hashToken(token);
    const s = await store.findAdminSessionByTokenHash(h);
    if (!s) return null;
    if (s.expiresAt.getTime() <= now().getTime()) { await store.deleteAdminSessionByTokenHash(h); return null; }
    if (!s.admin || s.admin.status !== 'ACTIVE') return null;
    return publicAdmin(s.admin);
  }

  async function changePassword(admin, input, currentToken, ip) {
    const record = await store.findAdminById(admin.id);
    const current = str(input.currentPassword);
    if (!record || !(await hasher.verify(current, record.passwordHash))) {
      await audit(admin, 'ADMIN_PASSWORD_CHANGE_FAILED', { result: 'FAILED', ip });
      throw unauthorized('현재 비밀번호가 올바르지 않습니다.');
    }
    const next = str(input.newPassword);
    if (next.length < 10 || next.length > 128) throw validation('새 비밀번호는 10~128자여야 합니다.');
    if (next === current) throw validation('새 비밀번호는 현재 비밀번호와 달라야 합니다.');
    if (next.toLowerCase().includes(record.username)) throw validation('새 비밀번호에 아이디를 포함할 수 없습니다.');
    await store.updateAdminPassword(admin.id, await hasher.hash(next), false);
    await store.deleteAdminSessionsForAdmin(admin.id, currentToken ? hashToken(currentToken) : null);
    await audit(admin, 'ADMIN_PASSWORD_CHANGED', { ip });
  }

  // ---------------------------------------------------------------- 조회
  async function dashboard(admin) {
    guard(admin);
    const [stats, raw, logs, paused] = await Promise.all([store.adminStats(), store.getSettings(['market.status']), store.listAuditLogs({ offset: 0, limit: 5 }), world.isPaused({ fresh: true })]);
    return {
      paused,
      sim: await (async () => { const v = (await store.getSettings(['sim.state']))['sim.state'] || {}; return { ticks: Number(v.ticks || 0), lastTickAt: v.lastTickAt || null }; })(),
      marketStatus: raw['market.status'] || MARKET_DEFAULTS['market.status'],
      users: stats.users, activeSessions: stats.activeSessions, openOrders: stats.openOrders,
      listedCount: stats.listedCount, haltedCount: stats.haltedCount,
      executions: { count: stats.executions.count, turnover: formatCents(stats.executions.turnoverCents) },
      userCash: formatCents(stats.userCashCents), marketMakerCash: formatCents(stats.marketMakerCashCents), feeRevenue: formatCents(stats.feeRevenueCents),
      recentLogs: logs.rows.map(logView),
    };
  }

  const logView = (l) => ({
    id: l.id, action: l.action, adminUsername: l.adminUsername, targetType: l.targetType || null, targetId: l.targetId || null,
    previousValue: l.previousValue === undefined ? null : l.previousValue, newValue: l.newValue === undefined ? null : l.newValue,
    result: l.result, ip: l.ip || null, createdAt: l.createdAt.toISOString(),
  });

  async function auditLogs(admin, query) {
    guard(admin);
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(query.pageSize, 10) || 20));
    const { rows, total } = await store.listAuditLogs({ offset: (page - 1) * pageSize, limit: pageSize });
    return { items: rows.map(logView), page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async function users(admin, query) {
    guard(admin);
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(query.pageSize, 10) || 20));
    const q = str(query.q).trim().slice(0, 40);
    const { rows, total } = await store.listUsers({ q, offset: (page - 1) * pageSize, limit: pageSize });
    const listings = new Map((await store.listActiveListings()).map((l) => [l.id, l]));
    const items = [];
    for (const u of rows) {
      const positions = (await store.listPositions(u.id)).filter((p) => p.quantity > 0n);
      const stock = positions.reduce((x, p) => x + p.quantity * (listings.get(p.listingId) ? listings.get(p.listingId).lastPriceCents : 0n), 0n);
      const cash = u.account ? u.account.availableCents + u.account.reservedCents : 0n;
      items.push({
        id: u.id, username: u.username, email: u.email, status: u.accountStatus, createdAt: u.createdAt.toISOString(),
        accountNumber: u.account ? u.account.accountNumber : null, cash: formatCents(cash), stockValue: formatCents(stock), totalAssets: formatCents(cash + stock),
      });
    }
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async function setUserStatus(admin, userId, body, ip) {
    guard(admin);
    if (!UUID_RE.test(str(userId))) throw notFound('사용자를 찾을 수 없습니다.');
    const status = str(body.status).toUpperCase();
    if (!['ACTIVE', 'SUSPENDED'].includes(status)) throw validation('상태는 ACTIVE(복구) 또는 SUSPENDED(정지)여야 합니다.');
    const user = await store.findUserById(userId);
    if (!user) throw notFound('사용자를 찾을 수 없습니다.');
    if (user.accountStatus === 'SYSTEM') throw unprocessable('SYSTEM_USER', '시스템 계정은 바꿀 수 없습니다.');
    if (user.accountStatus === status) return { id: user.id, username: user.username, status };
    await store.transaction(async (tx) => {
      await tx.setUserStatus(userId, status);
      if (status === 'SUSPENDED') await tx.deleteSessionsForUser(userId, null); // 정지하면 즉시 로그아웃
    });
    await audit(admin, 'USER_STATUS_CHANGED', { targetType: 'USER', targetId: userId, previousValue: { username: user.username, status: user.accountStatus }, newValue: { username: user.username, status, reason: str(body.reason).slice(0, 100) || undefined }, ip });
    return { id: user.id, username: user.username, status };
  }

  // ---------------------------------------------------------------- 시장 관리
  async function marketOverview(admin) {
    guard(admin);
    const raw = await store.getSettings(SETTING_KEYS);
    const settings = SETTING_KEYS.map((key) => {
      const d = SETTING_DEFS[key];
      return { key, label: d.label, kind: d.kind, hint: d.hint || null, values: d.values || null, value: String(raw[key] === undefined ? DEFAULT_VALUES[key] : raw[key]), isDefault: raw[key] === undefined };
    });
    const listings = (await store.listActiveListings()).sort((a, b) => a.ticker.localeCompare(b.ticker)).map((l) => ({
      ticker: l.ticker, companyName: l.companyName, status: l.status, price: formatCents(l.lastPriceCents), volume: l.volume.toString(),
    }));
    return { settings, listings };
  }

  async function updateSettings(admin, patch, ip) {
    guard(admin);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) throw validation('바꿀 설정을 입력해 주세요.');
    const raw = await store.getSettings(SETTING_KEYS);
    const changes = [];
    for (const [key, input] of Object.entries(patch)) {
      const value = normalizeSetting(key, input);
      const before = String(raw[key] === undefined ? DEFAULT_VALUES[key] : raw[key]);
      if (before !== value) changes.push({ key, before, value });
    }
    if (changes.length) await store.transaction(async (tx) => { for (const c of changes) await tx.setSetting(c.key, c.value, admin.username); });
    for (const c of changes) await audit(admin, 'SETTING_CHANGED', { targetType: 'SETTING', targetId: c.key, previousValue: { value: c.before }, newValue: { value: c.value }, ip });
    return marketOverview(admin);
  }

  async function setListingStatus(admin, tickerRaw, body, ip) {
    guard(admin);
    const ticker = str(tickerRaw).trim().toUpperCase();
    const status = str(body.status).toUpperCase();
    if (!['LISTED', 'HALTED'].includes(status)) throw validation('종목 상태는 LISTED(거래 재개) 또는 HALTED(거래 정지)여야 합니다.');
    const l0 = /^[A-Z]{2,6}$/.test(ticker) ? await store.getListingByTicker(ticker) : null;
    if (!l0 || l0.status === 'DELISTED') throw notFound('종목을 찾을 수 없습니다.');
    let before = l0.status;
    await store.transaction(async (tx) => {
      const l = await tx.lockListing(l0.id);
      before = l.status;
      if (l.status !== status) await tx.updateListing(l.id, { status });
    });
    if (before !== status) await audit(admin, 'LISTING_STATUS_CHANGED', { targetType: 'LISTING', targetId: ticker, previousValue: { status: before }, newValue: { status }, ip });
    return { ticker, status };
  }

  async function refreshLiquidity(admin, ip) {
    guard(admin);
    const r = await trading.bootstrap();
    await audit(admin, 'LIQUIDITY_REFRESHED', { newValue: r, ip });
    return r;
  }

  async function verifyLedger(admin, ip) {
    guard(admin);
    const r = await store.verifyLedgerIntegrity();
    await audit(admin, 'LEDGER_VERIFIED', { result: r.ok ? 'SUCCESS' : 'MISMATCH', newValue: { ok: r.ok, unbalanced: r.unbalancedTransactions.length, mismatches: r.balanceMismatches.length }, ip });
    return { ok: r.ok, unbalancedTransactions: r.unbalancedTransactions.length, balanceMismatches: r.balanceMismatches.length };
  }

  // ---------------------------------------------------------------- 서버 일시정지 / 전체 초기화
  /** 일시정지: 사용자의 모든 쓰기 요청(주문·송금·가입 등)이 막히고, 앞으로 만들 게임 시간도 멈춘다. */
  async function setPaused(admin, paused, ip) {
    guard(admin);
    const before = await world.isPaused({ fresh: true });
    if (before !== paused) {
      await store.transaction((tx) => tx.setSetting('world.paused', paused ? 'true' : 'false', admin.username));
      world.invalidate();
    }
    await audit(admin, paused ? 'WORLD_PAUSED' : 'WORLD_RESUMED', { targetType: 'WORLD', previousValue: { paused: before }, newValue: { paused }, ip });
    return { paused };
  }

  /** 모든 사용자 기록(계정·잔액·원장·주문·체결·보유)을 지우고 종목 가격을 처음으로 되돌린다. 기업/종목 데이터와 관리자 계정은 남는다. */
  async function resetAll(admin, body, ip) {
    guard(admin);
    if (str(body && body.confirm).trim() !== '초기화') throw validation('확인 문구로 "초기화"를 입력해 주세요.');
    if (!(await world.isPaused({ fresh: true }))) throw unprocessable('PAUSE_REQUIRED', '초기화하려면 먼저 서버를 일시정지해 주세요.');
    let counts;
    try {
      counts = await store.transaction((tx) => tx.resetAllData());
    } catch (e) {
      await audit(admin, 'WORLD_RESET', { targetType: 'WORLD', result: 'FAILED', newValue: { error: String(e.message).slice(0, 200) }, ip });
      throw e;
    }
    const mm = await trading.bootstrap();
    await audit(admin, 'WORLD_RESET', { targetType: 'WORLD', newValue: { ...counts, marketMaker: mm }, ip });
    return { reset: true, removed: counts, marketMaker: mm };
  }

  /**
   * 계정(닉네임·비밀번호·계좌)은 그대로 두고, 돈·주식·주문·거래·원장 기록만 처음으로 되돌린다.
   * 모든 사용자의 잔액은 0으로 만든 뒤 가입 지급금을 다시 넣고, 가격은 처음 값으로 돌아간다. 로그인 상태는 유지된다.
   */
  async function resetKeepAccounts(admin, body, ip) {
    guard(admin);
    if (str(body && body.confirm).trim() !== '초기화') throw validation('확인 문구로 "초기화"를 입력해 주세요.');
    if (!(await world.isPaused({ fresh: true }))) throw unprocessable('PAUSE_REQUIRED', '초기화하려면 먼저 서버를 일시정지해 주세요.');
    let counts;
    try {
      counts = await store.transaction(async (tx) => {
        const c = await tx.resetKeepAccounts();
        const grant = resolveBankSettings(await tx.getSettings(BANK_KEYS)).signupGrantCents;
        const accounts = await tx.listUserBankAccounts();
        let regranted = 0;
        if (grant > 0n) {
          for (const a of accounts) {
            const locked = (await tx.lockBankAccounts([a.id])).get(a.id);
            await creditFromTreasury(tx, { account: locked, amountCents: grant, type: 'GRANT', description: '가입 지급금 (초기화)' });
            regranted += 1;
          }
        }
        return { ...c, regranted };
      });
    } catch (e) {
      await audit(admin, 'WORLD_RESET_KEEP_ACCOUNTS', { targetType: 'WORLD', result: 'FAILED', newValue: { error: String(e.message).slice(0, 200) }, ip });
      throw e;
    }
    const mm = await trading.bootstrap();
    await audit(admin, 'WORLD_RESET_KEEP_ACCOUNTS', { targetType: 'WORLD', newValue: { ...counts, marketMaker: mm }, ip });
    return { reset: true, kept: counts.users, removed: counts, marketMaker: mm };
  }

  return { setPaused, resetAll, resetKeepAccounts, bootstrap, login, logout, authenticate, changePassword, dashboard, auditLogs, users, setUserStatus, marketOverview, updateSettings, setListingStatus, refreshLiquidity, verifyLedger, SETTING_DEFS };
}

module.exports = { createAdminService, SETTING_DEFS, ADMIN_SESSION_TTL_MS };
