'use strict';

const { createHasher } = require('./passwordHasher');
const { createAuthService } = require('./authService');
const { createBankService } = require('./bankService');
const { createMarketService } = require('./marketService');
const { createTradingService } = require('./tradingService');
const { createAdminService } = require('./adminService');
const { createWorldService } = require('./worldService');
const { createTickerService } = require('./tickerService');
const { createRateLimiter } = require('../utils/rateLimiter');

/** 운영용 서비스 묶음 조립 */
function createServices({ store, marketStore, logger = null }) {
  const hasher = createHasher();
  const auth = createAuthService({
    store, hasher,
    registerLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 }),
    loginFailLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 }),
  });
  const bank = createBankService({ store });
  const market = createMarketService({ store: marketStore });
  const trading = createTradingService({ store });
  const world = createWorldService({ store });
  const admin = createAdminService({ store, hasher, trading, world });
  const ticker = createTickerService({ store, logger });
  return { auth, bank, market, trading, admin, world, ticker, store };
}

module.exports = { createServices };
