'use strict';

const crypto = require('node:crypto');
const { validateUsername, validateEmail, validatePassword, str } = require('../utils/validate');
const { StoreConflictError, validation, unauthorized, forbidden, conflict } = require('../utils/errors');
const { resolveBankSettings, KEYS } = require('./bankSettings');
const { generateAccountNumber } = require('./accountNumber');
const { creditFromTreasury } = require('./ledgerOps');
const { formatCents } = require('../utils/money');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

function createAuthService({ store, hasher, now = () => new Date(), registerLimiter, loginFailLimiter }) {
  const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email });

  async function startSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(now().getTime() + SESSION_TTL_MS);
    await store.deleteExpiredSessions(userId, now());
    await store.createSession({ userId, tokenHash: hashToken(token), expiresAt });
    return { token, expiresAt };
  }

  async function createAccountWithGrant(tx, userId) {
    let number;
    for (let i = 0; i < 10; i += 1) {
      number = generateAccountNumber();
      if (!(await tx.findBankAccountByNumber(number))) break;
      number = null;
    }
    if (!number) throw new Error('계좌번호 발급 실패');
    const account = await tx.createBankAccount({ userId, accountNumber: number });
    const settings = resolveBankSettings(await tx.getSettings(KEYS));
    let balance = 0n;
    if (settings.signupGrantCents > 0n) {
      const locked = (await tx.lockBankAccounts([account.id])).get(account.id);
      const r = await creditFromTreasury(tx, {
        account: locked, amountCents: settings.signupGrantCents, type: 'GRANT', description: '가입 지급금',
      });
      balance = r.balanceAfterCents;
    }
    return { account, balance };
  }

  async function register(input, { ip } = {}) {
    if (registerLimiter) registerLimiter.check(`reg:${ip}`);
    const username = validateUsername(input.username);
    const email = validateEmail(input.email);
    const password = validatePassword(input.password, username);
    const usernameKey = username.toLowerCase();

    if (await store.findUserByUsernameKey(usernameKey)) throw conflict('USERNAME_TAKEN', '이미 사용 중인 닉네임입니다.');
    if (await store.findUserByEmail(email)) throw conflict('EMAIL_TAKEN', '이미 가입된 이메일입니다.');
    if (registerLimiter) registerLimiter.hit(`reg:${ip}`);

    const passwordHash = await hasher.hash(password);
    let created;
    for (let attempt = 0; attempt < 3 && !created; attempt += 1) {
      try {
        created = await store.transaction(async (tx) => {
          const user = await tx.createUser({ username, usernameKey, email, passwordHash });
          const { account, balance } = await createAccountWithGrant(tx, user.id);
          return { user, account, balance };
        });
      } catch (e) {
        if (!(e instanceof StoreConflictError)) throw e;
        if (e.field === 'username') throw conflict('USERNAME_TAKEN', '이미 사용 중인 닉네임입니다.');
        if (e.field === 'email') throw conflict('EMAIL_TAKEN', '이미 가입된 이메일입니다.');
        if (e.field !== 'account_number') throw e; // 계좌번호 충돌이면 다시 시도
      }
    }
    if (!created) throw new Error('회원가입 처리 실패');
    const session = await startSession(created.user.id);
    return {
      user: publicUser(created.user),
      account: { accountNumber: created.account.accountNumber, balance: formatCents(created.balance) },
      session,
    };
  }

  async function login(input, { ip } = {}) {
    const identifier = str(input.identifier).trim().toLowerCase();
    const password = str(input.password);
    if (!identifier || !password) throw validation('닉네임(또는 이메일)과 비밀번호를 입력해 주세요.');
    const limitKey = `login:${ip}|${identifier}`;
    if (loginFailLimiter) loginFailLimiter.check(limitKey);

    const user = identifier.includes('@')
      ? await store.findUserByEmail(identifier)
      : await store.findUserByUsernameKey(identifier);
    const ok = user ? await hasher.verify(password, user.passwordHash) : await hasher.dummyVerify(password);
    if (!user || !ok) {
      if (loginFailLimiter) loginFailLimiter.hit(limitKey);
      throw unauthorized('닉네임(또는 이메일) 또는 비밀번호가 올바르지 않습니다.');
    }
    if (user.accountStatus !== 'ACTIVE') throw forbidden('정지된 계정입니다.');
    if (loginFailLimiter) loginFailLimiter.reset(limitKey);
    const session = await startSession(user.id);
    return { user: publicUser(user), session };
  }

  async function logout(token) {
    if (token) await store.deleteSessionByTokenHash(hashToken(token));
  }

  /** 쿠키 토큰 → 사용자. 만료/정지/없음이면 null */
  async function authenticate(token) {
    if (!token || typeof token !== 'string') return null;
    const tokenHash = hashToken(token);
    const s = await store.findSessionByTokenHash(tokenHash);
    if (!s) return null;
    if (s.expiresAt.getTime() <= now().getTime()) {
      await store.deleteSessionByTokenHash(tokenHash);
      return null;
    }
    if (!s.user || s.user.accountStatus !== 'ACTIVE') return null;
    return publicUser(s.user);
  }

  async function changePassword(user, input, currentToken) {
    const current = str(input.currentPassword);
    const record = await store.findUserById(user.id);
    if (!record || !(await hasher.verify(current, record.passwordHash))) throw unauthorized('현재 비밀번호가 올바르지 않습니다.');
    const next = validatePassword(input.newPassword, record.username);
    if (next === current) throw validation('새 비밀번호는 현재 비밀번호와 달라야 합니다.');
    await store.updatePasswordHash(user.id, await hasher.hash(next));
    await store.deleteSessionsForUser(user.id, currentToken ? hashToken(currentToken) : null);
  }

  return { register, login, logout, authenticate, changePassword, hashToken };
}

module.exports = { createAuthService, SESSION_TTL_MS };
