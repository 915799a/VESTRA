'use strict';

const { AppError } = require('../utils/errors');

function notFoundHandler(req, res) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: '존재하지 않는 API 경로입니다.' },
      requestId: req.id,
    });
  }
  return res.status(404).type('text/plain').send('Not Found');
}

// eslint-disable-next-line no-unused-vars
function errorHandler(logger, config) {
  return (err, req, res, next) => {
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = '서버 내부 오류가 발생했습니다.';
    let details;

    if (err instanceof AppError) {
      status = err.statusCode;
      code = err.code;
      message = err.message;
      details = err.details;
    } else if (err && err.type === 'entity.parse.failed') {
      status = 400;
      code = 'INVALID_JSON';
      message = '요청 본문이 올바른 JSON이 아닙니다.';
    }

    if (status >= 500) {
      logger.error('unhandled_error', { requestId: req.id, name: err && err.name, message: err && err.message, stack: err && err.stack });
    } else {
      logger.warn('request_error', { requestId: req.id, code, status });
    }

    const body = { success: false, error: { code, message }, requestId: req.id };
    if (details !== undefined) body.error.details = details;
    if (status >= 500 && !config.isProduction && err) body.error.debug = err.message;
    res.status(status).json(body);
  };
}

module.exports = { notFoundHandler, errorHandler };
