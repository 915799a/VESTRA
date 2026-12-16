'use strict';

function flat(q) {
  const out = {};
  for (const [k, v] of Object.entries(q || {})) if (typeof v === 'string') out[k] = v;
  return out;
}

function createTradingController({ trading }) {
  return {
    placeOrder: async ({ user, body, idempotencyKey }) => {
      const r = await trading.placeOrder(user, body, idempotencyKey);
      return { status: r.replayed ? 200 : 201, body: r };
    },
    cancelOrder: async ({ user, params }) => ({ body: await trading.cancelOrder(user, params.id) }),
    getOrder: async ({ user, params }) => ({ body: await trading.getOrder(user, params.id) }),
    listOrders: async ({ user, query }) => ({ body: await trading.listOrders(user, flat(query)) }),
    orderbook: async ({ params }) => ({ body: await trading.orderbook(params.ticker) }),
    executions: async ({ params, query }) => ({ body: await trading.executions(params.ticker, flat(query).limit) }),
    chart: async ({ params, query }) => ({ body: await trading.chart(params.ticker, flat(query).range) }),
    portfolio: async ({ user }) => ({ body: await trading.portfolio(user) }),
    portfolioTransactions: async ({ user, query }) => ({ body: await trading.portfolioTransactions(user, flat(query)) }),
  };
}

module.exports = { createTradingController };
