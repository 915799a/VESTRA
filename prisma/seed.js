'use strict';
// 초기 시장 시드. companies 테이블이 비어 있을 때만 실행된다 (이후 상장폐지·신규 상장 기록을 덮어쓰지 않기 위해).
const { PrismaClient } = require('@prisma/client');
const { buildInitialMarket } = require('../src/services/seedBuilder');
const { formatCents } = require('../src/utils/money');

async function main() {
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.company.count();
    if (existing > 0) {
      console.log(`[seed] 기업 ${existing}개가 이미 있어 초기 시드를 건너뜁니다.`);
      return;
    }
    const m = buildInitialMarket();
    const dec = (c) => formatCents(c);
    await prisma.$transaction(async (tx) => {
      await tx.country.createMany({ data: m.countries });
      await tx.industry.createMany({ data: m.industries });
      await tx.exchange.create({ data: m.exchange });
      await tx.person.createMany({ data: m.persons });
      await tx.company.createMany({ data: m.companies });
      await tx.companyExecutive.createMany({ data: m.executives });
      await tx.companyFinancial.createMany({
        data: m.financials.map((f) => ({
          ...f, revenue: dec(f.revenue), operatingIncome: dec(f.operatingIncome), netIncome: dec(f.netIncome),
          totalAssets: dec(f.totalAssets), totalDebt: dec(f.totalDebt),
        })),
      });
      await tx.stockListing.createMany({
        data: m.listings.map((l) => ({
          id: l.id, companyId: l.companyId, exchangeId: l.exchangeId, status: l.status, listedAt: l.listedAt,
          lastPrice: dec(l.lastPriceCents), previousClose: dec(l.previousCloseCents), referencePrice: dec(l.referencePriceCents), anchorPrice: dec(l.anchorPriceCents),
        })),
      });
      const listed = await tx.stockListing.count({ where: { status: 'LISTED' } });
      if (listed !== 55) throw new Error(`상장 종목 수가 55개가 아닙니다: ${listed}`);
    }, { timeout: 60000, maxWait: 20000 });
    console.log('[seed] 초기 시장(55개 종목)을 생성했습니다.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error('[seed] 실패:', e.message); process.exit(1); });
