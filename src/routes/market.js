'use strict';

const express = require('express');
const { createMarketController } = require('../controllers/marketController');
const { attachTradingToMarket } = require('./trading');

function createMarketRouter({ route, services }) {
  const c = createMarketController(services);
  const r = express.Router();
  r.get('/summary', route(c.summary));
  r.get('/industries', route(c.industries));
  r.get('/stocks', route(c.stocks));
  r.get('/stocks/:ticker', route(c.stock));
  attachTradingToMarket(r, { route, services });
  return r;
}

function createCompaniesRouter({ route, services }) {
  const c = createMarketController(services);
  const r = express.Router();
  r.get('/', route(c.companies));
  r.get('/:id', route(c.company));
  r.get('/:id/financials', route(c.financials));
  r.get('/:id/executives', route(c.executives));
  return r;
}

module.exports = { createMarketRouter, createCompaniesRouter };
