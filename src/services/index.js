'use strict';

const { createHasher } = require('./passwordHasher');
const { createAuthService } = require('./authService');
const { createBankService } = require('./bankService');
const { createRateLimiter } = require('../utils/rateLimiter');

/** 운영용 서비스 묶음 조립 */
function createServices({ store }) {
  const hasher = createHasher();
  const auth = createAuthService({
    store, hasher,
    registerLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 }),
    loginFailLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 }),
  });
  const bank = createBankService({ store });
  return { auth, bank, store };
}

module.exports = { createServices };
