'use strict';

const express = require('express');
const { createAuthController } = require('../controllers/authController');

function createAuthRouter({ route, services }) {
  const c = createAuthController(services);
  const r = express.Router();
  r.post('/register', route(c.register, { auth: false }));
  r.post('/login', route(c.login, { auth: false }));
  r.post('/logout', route(c.logout, { auth: false }));
  r.get('/me', route(c.me));
  r.post('/change-password', route(c.changePassword));
  return r;
}

module.exports = { createAuthRouter };
