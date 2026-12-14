'use strict';

const express = require('express');
const pkg = require('../../package.json');

/** GET /api/v1/health */
function createHealthRouter({ config, checkDb }) {
  const router = express.Router();

  router.get('/health', async (req, res, next) => {
    try {
      const database = await checkDb(config);
      const healthy = database.status !== 'down';
      res.status(healthy ? 200 : 503).json({
        success: true,
        data: {
          status: healthy ? 'ok' : 'degraded',
          service: 'vestra-universe',
          version: pkg.version,
          environment: config.nodeEnv,
          uptimeSeconds: Math.round(process.uptime()),
          time: new Date().toISOString(),
          database,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createHealthRouter };
