'use strict';

function flat(q) {
  const out = {};
  for (const [k, v] of Object.entries(q || {})) if (typeof v === 'string') out[k] = v;
  return out;
}

function createMarketController({ market }) {
  return {
    summary: async () => ({ body: await market.summary() }),
    industries: async () => ({ body: { industries: await market.industries() } }),
    stocks: async ({ query }) => ({ body: await market.listStocks(flat(query)) }),
    stock: async ({ params }) => ({ body: await market.getStock(params.ticker) }),
    companies: async ({ query }) => ({ body: await market.listCompanies(flat(query)) }),
    company: async ({ params }) => ({ body: await market.getCompany(params.id) }),
    financials: async ({ params }) => ({ body: await market.getCompanyFinancials(params.id) }),
    executives: async ({ params }) => ({ body: await market.getCompanyExecutives(params.id) }),
  };
}

module.exports = { createMarketController };
