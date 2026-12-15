'use strict';
// 원장 검증: node scripts/verify-ledger.js  (DATABASE_URL 필요)
const { getPrisma, disconnectDatabase } = require('../src/db/prisma');
const { PrismaStore } = require('../src/stores/prismaStore');

(async () => {
  const result = await new PrismaStore(getPrisma()).verifyLedgerIntegrity();
  console.log(JSON.stringify(result, null, 2));
  await disconnectDatabase();
  process.exit(result.ok ? 0 : 1);
})().catch((e) => { console.error(e.message); process.exit(2); });
