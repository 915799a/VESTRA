'use strict';

const express = require('express');
const { createHealthRouter } = require('./health');
const { createAuthRouter } = require('./auth');
const { createBankRouter } = require('./bank');
const { createMarketRouter, createCompaniesRouter } = require('./market');
const { createPortfolioRouter } = require('./trading');
const { createAdminRouter } = require('./admin');
const { createRouteFactory, csrfGuard, ADMIN_COOKIE_NAME } = require('../http/adapter');
const { pauseGuard } = require('../http/pauseGuard');
const { AppError } = require('../utils/errors');

/** /api/v1 하위 라우터. 이후 PHASE에서 market, news 등을 여기에 추가한다. */
function createApiRouter({ config, logger, checkDb, services }) {
  const router = express.Router();
  router.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.use(csrfGuard());
  router.use(createHealthRouter({ config, logger, checkDb }));

  if (!services) {
    // DB가 설정되지 않은 환경: 회원/은행 API는 사용할 수 없음을 명확히 알린다.
    router.use(['/auth', '/bank', '/market', '/companies', '/portfolio', '/admin', '/world'], (req, res, next) => next(new AppError(503, 'SERVICE_UNAVAILABLE', '데이터베이스가 설정되지 않아 사용할 수 없습니다.')));
    return router;
  }
  router.use(pauseGuard(services.world)); // 서버 일시정지 중에는 읽기만 가능 (로그인/관리자 예외)
  router.get('/world', async (req, res, next) => {
    try { res.json({ success: true, data: { paused: await services.world.isPaused() } }); } catch (e) { next(e); }
  });
  const route = createRouteFactory({ authenticate: services.auth.authenticate, config });
  const adminRoute = createRouteFactory({ authenticate: services.admin.authenticate, config, cookieName: ADMIN_COOKIE_NAME, sameSite: 'strict' });
  router.use('/admin', createAdminRouter({ adminRoute, services }));
  router.use('/auth', createAuthRouter({ route, services }));
  router.use('/bank', createBankRouter({ route, services }));
  router.use('/market', createMarketRouter({ route, services }));
  router.use('/companies', createCompaniesRouter({ route, services }));
  router.use('/portfolio', createPortfolioRouter({ route, services }));
  return router;
}

module.exports = { createApiRouter };
