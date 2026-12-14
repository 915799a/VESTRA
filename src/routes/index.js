'use strict';

const express = require('express');
const { createHealthRouter } = require('./health');

/** /api/v1 하위 라우터. 이후 PHASE에서 auth, bank, market 등을 여기에 추가한다. */
function createApiRouter(deps) {
  const router = express.Router();
  router.use(createHealthRouter(deps));
  return router;
}

module.exports = { createApiRouter };
