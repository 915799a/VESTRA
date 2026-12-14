'use strict';

let client = null;

/** Prisma 클라이언트는 실제로 필요할 때 한 번만 생성한다. */
function getPrisma() {
  if (!client) {
    const { PrismaClient } = require('@prisma/client');
    client = new PrismaClient({ log: ['warn', 'error'] });
  }
  return client;
}

/** DB 연결 상태를 확인한다. 접속 정보는 결과에 포함하지 않는다. */
async function checkDatabase(config, timeoutMs = 2000) {
  if (!config.databaseUrl) return { status: 'not_configured' };
  const started = Date.now();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    });
    await Promise.race([getPrisma().$queryRaw`SELECT 1`, timeout]);
    return { status: 'up', latencyMs: Date.now() - started };
  } catch (e) {
    return { status: 'down', reason: e.message === 'timeout' ? 'timeout' : 'connection_failed' };
  } finally {
    clearTimeout(timer);
  }
}

async function disconnectDatabase() {
  if (client) {
    await client.$disconnect();
    client = null;
  }
}

module.exports = { getPrisma, checkDatabase, disconnectDatabase };
