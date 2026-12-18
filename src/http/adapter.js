'use strict';

const { unauthorized } = require('../utils/errors');

const COOKIE_NAME = 'vestra_sid';

function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

/**
 * 컨트롤러(순수 함수)를 Express 핸들러로 변환한다.
 * 컨트롤러는 ctx({body, query, params, ip, user, sessionToken, idempotencyKey})를 받아
 * {status, body, setSession, clearSession}을 돌려준다. → Express 없이도 테스트할 수 있다.
 */
function createRouteFactory({ authenticate, config, cookieName = COOKIE_NAME, sameSite = 'lax' }) {
  const cookieBase = { httpOnly: true, secure: config.isProduction, sameSite, path: '/' };
  return function route(handler, { auth = true } = {}) {
    return async (req, res, next) => {
      try {
        const sessionToken = readCookie(req.headers.cookie, cookieName);
        const user = sessionToken ? await authenticate(sessionToken) : null;
        if (auth && !user) {
          if (sessionToken) res.clearCookie(cookieName, cookieBase);
          throw unauthorized();
        }
        const result = await handler({
          body: req.body && typeof req.body === 'object' ? req.body : {},
          query: req.query || {},
          params: req.params || {},
          ip: req.ip,
          user,
          sessionToken,
          idempotencyKey: req.get('idempotency-key') || null,
        });
        if (result.setSession) res.cookie(cookieName, result.setSession.token, { ...cookieBase, expires: result.setSession.expiresAt });
        if (result.clearSession) res.clearCookie(cookieName, cookieBase);
        res.status(result.status || 200).json({ success: true, data: result.body === undefined ? null : result.body });
      } catch (err) {
        next(err);
      }
    };
  };
}

/** 상태를 바꾸는 요청의 Origin이 우리 사이트가 아니면 거절 (CSRF 보조 방어; 쿠키는 SameSite=Lax) */
function csrfGuard() {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
      let host = null;
      try { host = new URL(origin).host; } catch { /* 잘못된 Origin */ }
      if (host !== req.get('host')) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN_ORIGIN', message: '허용되지 않은 요청 출처입니다.' }, requestId: req.id });
      }
    }
    return next();
  };
}

const ADMIN_COOKIE_NAME = 'vestra_admin';

module.exports = { createRouteFactory, csrfGuard, readCookie, COOKIE_NAME, ADMIN_COOKIE_NAME };
