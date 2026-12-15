'use strict';

const express = require('express');
const { createBankController } = require('../controllers/bankController');

function createBankRouter({ route, services }) {
  const c = createBankController(services);
  const r = express.Router();
  r.get('/accounts', route(c.accounts));
  r.get('/accounts/:id', route(c.account));
  r.post('/deposit', route(c.deposit));
  r.post('/withdraw', route(c.withdraw));
  r.post('/transfer', route(c.transfer));
  r.get('/policy', route(c.policy));
  r.get('/lookup', route(c.lookup));
  r.get('/transactions', route(c.transactions));
  r.get('/statement', route(c.statement));
  return r;
}

module.exports = { createBankRouter };
