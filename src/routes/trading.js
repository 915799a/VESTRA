'use strict';

const express = require('express');
const { createTradingController } = require('../controllers/tradingController');

/** /market 하위의 주문·시세 경로 */
function attachTradingToMarket(router, { route, services }) {
  const c = createTradingController(services);
  router.get('/stocks/:ticker/orderbook', route(c.orderbook));
  router.get('/stocks/:ticker/executions', route(c.executions));
  router.get('/stocks/:ticker/chart', route(c.chart));
  router.post('/orders', route(c.placeOrder));
  router.get('/orders', route(c.listOrders));
  router.get('/orders/:id', route(c.getOrder));
  router.post('/orders/:id/cancel', route(c.cancelOrder));
  return router;
}

function createPortfolioRouter({ route, services }) {
  const c = createTradingController(services);
  const r = express.Router();
  r.get('/', route(c.portfolio));
  r.get('/transactions', route(c.portfolioTransactions));
  return r;
}

module.exports = { attachTradingToMarket, createPortfolioRouter };
