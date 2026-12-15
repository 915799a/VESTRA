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
const validation = (message, details) => new AppError(400, 'VALIDATION_ERROR', message, details);
const unauthorized = (message = '로그인이 필요합니다.') => new AppError(401, 'UNAUTHORIZED', message);
const forbidden = (message = '권한이 없습니다.') => new AppError(403, 'FORBIDDEN', message);
const conflict = (code, message) => new AppError(409, code, message);
const unprocessable = (code, message) => new AppError(422, code, message);
const tooMany = (message = '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.') => new AppError(429, 'RATE_LIMITED', message);

/** 저장소 계층에서 발생하는 중복(Unique) 위반 */
class StoreConflictError extends Error {
  constructor(field) {
    super(`unique violation: ${field}`);
    this.name = 'StoreConflictError';
    this.field = field;
  }
}

/** DB 제약(잔액 음수 등) 위반 */
class StoreNegativeBalanceError extends Error {
  constructor() {
    super('negative balance');
    this.name = 'StoreNegativeBalanceError';
  }
}

module.exports = {
  AppError, StoreConflictError, StoreNegativeBalanceError,
  notFound, badRequest, validation, unauthorized, forbidden, conflict, unprocessable, tooMany,
};
