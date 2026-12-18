'use strict';

const path = require('node:path');
const express = require('express');
const { requestContext } = require('./middleware/requestContext');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { createApiRouter } = require('./routes');
const { checkDatabase } = require('./db/prisma');

function createApp({ config, logger, checkDb = checkDatabase, services = null }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProduction) app.set('trust proxy', 1);

  app.use(requestContext(logger));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1', createApiRouter({ config, logger, checkDb, services }));
  app.get(['/admin', '/admin/'], (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'admin.html')));
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: config.isProduction ? '1h' : 0 }));

  app.use(notFoundHandler);
  app.use(errorHandler(logger, config));
  return app;
}

module.exports = { createApp };
