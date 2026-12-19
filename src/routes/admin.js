'use strict';

const express = require('express');
const { createAdminController } = require('../controllers/adminController');

/** /api/v1/admin — 관리자 전용. 사용자 로그인과 별도의 쿠키(vestra_admin)와 세션을 쓴다. */
function createAdminRouter({ adminRoute, services }) {
  const c = createAdminController(services);
  const r = express.Router();
  r.post('/login', adminRoute(c.login, { auth: false }));
  r.post('/logout', adminRoute(c.logout, { auth: false }));
  r.get('/me', adminRoute(c.me));
  r.post('/change-password', adminRoute(c.changePassword));
  r.get('/dashboard', adminRoute(c.dashboard));
  r.post('/world/pause', adminRoute(c.pause));
  r.post('/world/resume', adminRoute(c.resume));
  r.post('/reset', adminRoute(c.reset));
  r.post('/reset-keep-accounts', adminRoute(c.resetKeepAccounts));
  r.get('/users', adminRoute(c.users));
  r.patch('/users/:id/status', adminRoute(c.userStatus));
  r.get('/market', adminRoute(c.market));
  r.patch('/market/settings', adminRoute(c.updateSettings));
  r.patch('/market/listings/:ticker', adminRoute(c.listingStatus));
  r.post('/market/refresh-liquidity', adminRoute(c.refreshLiquidity));
  r.post('/ledger/verify', adminRoute(c.verifyLedger));
  r.get('/audit-logs', adminRoute(c.auditLogs));
  return r;
}

module.exports = { createAdminRouter };
