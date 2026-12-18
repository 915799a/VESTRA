'use strict';
const { createMemoryStore } = require('./memoryStore');
const { createHasher } = require('../../src/services/passwordHasher');
const { createAuthService } = require('../../src/services/authService');
const { createBankService } = require('../../src/services/bankService');
const { createRateLimiter } = require('../../src/utils/rateLimiter');
const { createTradingService } = require('../../src/services/tradingService');
const { buildInitialMarket } = require('../../src/services/seedBuilder');
const { createAdminService } = require('../../src/services/adminService');
const { createWorldService } = require('../../src/services/worldService');

function setup({ settings, now, withMarket = false } = {}) {
  const clock = { t: Date.now() };
  const nowFn = now || (() => new Date(clock.t));
  const market = withMarket ? buildInitialMarket() : null;
  const store = createMemoryStore({ now: nowFn, settings, market });
  const hasher = createHasher({ N: 1024 }); // 테스트용 낮은 비용
  const auth = createAuthService({
    store, hasher, now: nowFn,
    registerLimiter: createRateLimiter({ windowMs: 3600000, max: 100, now: () => clock.t }),
    loginFailLimiter: createRateLimiter({ windowMs: 900000, max: 5, now: () => clock.t }),
  });
  const bank = createBankService({ store });
  const trading = createTradingService({ store, now: nowFn });
  const world = createWorldService({ store, ttlMs: 0 });
  const admin = createAdminService({ store, hasher, trading, world, now: nowFn });
  const tick = (ms = 1000) => { clock.t += ms; };
  async function signup(name, extra = {}) {
    const r = await auth.register({ username: name, email: `${name.toLowerCase()}@test.com`, password: 'password123', ...extra }, { ip: '1.1.1.1' });
    return r;
  }
  return { store, hasher, auth, bank, trading, world, admin, market, clock, tick, signup };
}

module.exports = { setup };
