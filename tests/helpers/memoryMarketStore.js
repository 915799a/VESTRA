'use strict';
const { buildInitialMarket } = require('../../src/services/seedBuilder');

function createMemoryMarketStore(m = buildInitialMarket()) {
  const ind = new Map(m.industries.map((x) => [x.id, x]));
  const cty = new Map(m.countries.map((x) => [x.id, x]));
  const per = new Map(m.persons.map((x) => [x.id, x]));
  const shape = (c) => {
    const l = m.listings.find((x) => x.companyId === c.id);
    const ex = m.executives.find((e) => e.companyId === c.id && e.position === 'CEO' && e.endDate === null);
    return {
      id: c.id, companyName: c.companyName, ticker: c.ticker, description: c.description, foundedAt: c.foundedAt,
      listingStatus: c.listingStatus, financialStatus: c.financialStatus, sharesOutstanding: c.sharesOutstanding,
      creditRating: c.creditRating, reputation: c.reputation,
      industry: { id: c.industryId, code: ind.get(c.industryId).code, name: ind.get(c.industryId).name },
      country: { id: c.countryId, code: cty.get(c.countryId).code, name: cty.get(c.countryId).name },
      ceo: c.ceoId ? { name: per.get(c.ceoId).name, since: ex ? ex.startDate : null } : null,
      listing: l ? { status: l.status, listedAt: l.listedAt, delistedAt: null, lastPriceCents: l.lastPriceCents, previousCloseCents: l.previousCloseCents, volume: l.volume || 0n, turnoverCents: l.turnoverCents || 0n } : null,
    };
  };
  return {
    _data: m,
    listCompanies: async () => m.companies.map(shape).sort((a, b) => a.ticker.localeCompare(b.ticker)),
    getCompanyByTicker: async (t) => { const c = m.companies.find((x) => x.ticker === t); return c ? shape(c) : null; },
    getCompanyById: async (id) => { const c = m.companies.find((x) => x.id === id); return c ? shape(c) : null; },
    listIndustries: async () => m.industries.map((i) => ({ id: i.id, code: i.code, name: i.name, targetCount: i.targetCount })),
    getFinancials: async (companyId) => m.financials.filter((f) => f.companyId === companyId)
      .sort((a, b) => b.financialPeriod.localeCompare(a.financialPeriod))
      .map((f) => ({ period: f.financialPeriod, revenueCents: f.revenue, operatingIncomeCents: f.operatingIncome, netIncomeCents: f.netIncome, totalAssetsCents: f.totalAssets, totalDebtCents: f.totalDebt })),
    getExecutives: async (companyId) => m.executives.filter((e) => e.companyId === companyId)
      .map((e) => ({ name: per.get(e.personId).name, position: e.position, startDate: e.startDate, endDate: e.endDate })),
  };
}
module.exports = { createMemoryMarketStore };
