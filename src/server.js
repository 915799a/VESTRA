'use strict';

const { loadEnv } = require('./config/env');
const { createLogger } = require('./utils/logger');

let config;
try {
  config = loadEnv();
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const { createApp } = require('./app');
const { disconnectDatabase, getPrisma } = require('./db/prisma');

let services = null;
if (config.databaseUrl) {
  const { PrismaStore } = require('./stores/prismaStore');
  const { PrismaMarketStore } = require('./stores/prismaMarketStore');
  const { createServices } = require('./services');
  services = createServices({ store: new PrismaStore(getPrisma()), marketStore: new PrismaMarketStore(getPrisma()), logger });
} else {
  logger.warn('database_not_configured', { note: '회원/은행 API가 비활성화됩니다. DATABASE_URL을 설정하세요.' });
}

const app = createApp({ config, logger, services });
if (services) {
  services.admin.bootstrap({ initialPassword: config.adminInitialPassword, reset: config.adminResetPassword })
    .then((r) => logger.info('admin_bootstrap', r))
    .catch((e) => logger.error('admin_bootstrap_failed', { message: e.message }));
  // 가상 시장 참여자(유동성 공급자)와 호가를 준비한다. 실패해도 서버는 계속 동작하며 다음 시작 때 다시 시도한다.
  services.trading.bootstrap()
    .then((r) => logger.info('market_bootstrap', r))
    .catch((e) => logger.error('market_bootstrap_failed', { message: e.message }))
    .finally(() => { services.ticker.start(); logger.info('price_ticker_started'); }); // 주문이 없어도 가격이 스스로 움직인다
}
const server = app.listen(config.port, config.host, () => {
  logger.info('server_started', { port: config.port, host: config.host, env: config.nodeEnv, database: config.databaseUrl ? 'configured' : 'not_configured' });
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutdown_start', { signal });
  if (services) services.ticker.stop();
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  server.close(async () => {
    try { await disconnectDatabase(); } catch (e) { logger.error('db_disconnect_failed', { message: e.message }); }
    logger.info('shutdown_complete');
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => logger.error('unhandled_rejection', { message: String(reason) }));
process.on('uncaughtException', (err) => { logger.error('uncaught_exception', { message: err.message, stack: err.stack }); shutdown('uncaughtException'); });
