'use strict';

const { fromDecimal } = require('../utils/money');

const INCLUDE = {
  industry: true,
  country: true,
  ceo: true,
  executives: { where: { position: 'CEO', endDate: null }, orderBy: { startDate: 'desc' }, take: 1 },
  listing: true,
};

/** DB 행 → 서비스가 쓰는 표준 모양 (금액은 BigInt 센트) */
function toCompany(r) {
  return {
    id: r.id,
    companyName: r.companyName,
    ticker: r.ticker,
    description: r.description,
    foundedAt: r.foundedAt,
    listingStatus: r.listingStatus,
    financialStatus: r.financialStatus,
    sharesOutstanding: BigInt(r.sharesOutstanding),
    creditRating: r.creditRating,
    reputation: r.reputation,
    industry: { id: r.industry.id, code: r.industry.code, name: r.industry.name },
    country: { id: r.country.id, code: r.country.code, name: r.country.name },
    ceo: r.ceo ? { name: r.ceo.name, since: r.executives[0] ? r.executives[0].startDate : null } : null,
    listing: r.listing
      ? {
        status: r.listing.status, listedAt: r.listing.listedAt, delistedAt: r.listing.delistedAt,
        lastPriceCents: fromDecimal(r.listing.lastPrice), previousCloseCents: fromDecimal(r.listing.previousClose),
        volume: BigInt(r.listing.volume), turnoverCents: fromDecimal(r.listing.turnover),
      }
      : null,
  };
}

/** 기업·종목 조회용 Prisma 저장소 (PHASE 2는 읽기 전용) */
class PrismaMarketStore {
  constructor(prisma) { this.c = prisma; }

  async listCompanies() {
    const rows = await this.c.company.findMany({ include: INCLUDE, orderBy: { ticker: 'asc' } });
    return rows.map(toCompany);
  }
  async getCompanyByTicker(ticker) {
    const r = await this.c.company.findUnique({ where: { ticker }, include: INCLUDE });
    return r ? toCompany(r) : null;
  }
  async getCompanyById(id) {
    const r = await this.c.company.findUnique({ where: { id }, include: INCLUDE });
    return r ? toCompany(r) : null;
  }
  async listIndustries() {
    const rows = await this.c.industry.findMany({ orderBy: { sortOrder: 'asc' } });
    return rows.map((i) => ({ id: i.id, code: i.code, name: i.name, targetCount: i.targetCount }));
  }
  async getFinancials(companyId) {
    const rows = await this.c.companyFinancial.findMany({ where: { companyId }, orderBy: { financialPeriod: 'desc' } });
    return rows.map((f) => ({
      period: f.financialPeriod, revenueCents: fromDecimal(f.revenue), operatingIncomeCents: fromDecimal(f.operatingIncome),
      netIncomeCents: fromDecimal(f.netIncome), totalAssetsCents: fromDecimal(f.totalAssets), totalDebtCents: fromDecimal(f.totalDebt),
    }));
  }
  async getExecutives(companyId) {
    const rows = await this.c.companyExecutive.findMany({ where: { companyId }, include: { person: true }, orderBy: [{ endDate: 'desc' }, { startDate: 'desc' }] });
    return rows.map((e) => ({ name: e.person.name, position: e.position, startDate: e.startDate, endDate: e.endDate }));
  }
}

module.exports = { PrismaMarketStore };
