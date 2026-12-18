'use strict';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const EXEMPT = ['/auth/login', '/auth/logout', '/admin'];

/** 서버가 일시정지 상태면 읽기(GET)만 허용하고 모든 쓰기 요청을 막는다. 로그인/로그아웃과 관리자 기능은 예외. */
function pauseGuard(world) {
  return async (req, res, next) => {
    if (SAFE.has(req.method) || EXEMPT.some((p) => req.path === p || req.path.startsWith(`${p}/`))) return next();
    try {
      if (await world.isPaused()) {
        return res.status(503).json({
          success: false,
          error: { code: 'SERVER_PAUSED', message: '지금은 서버가 잠시 멈춰 있어요. 조금만 기다려 주세요.' },
          requestId: req.id,
        });
      }
    } catch (e) { return next(e); }
    return next();
  };
}

module.exports = { pauseGuard };
