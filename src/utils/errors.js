'use strict';

/** 예상 가능한 오류. statusCode와 안정적인 code를 가진다. */
class AppError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const notFound = (message = '요청한 리소스를 찾을 수 없습니다.') => new AppError(404, 'NOT_FOUND', message);
const badRequest = (message = '잘못된 요청입니다.', details) => new AppError(400, 'BAD_REQUEST', message, details);

module.exports = { AppError, notFound, badRequest };
