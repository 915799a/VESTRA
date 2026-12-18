'use strict';

const VALID_ENVS = ['development', 'test', 'production'];
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];

/**
 * 환경변수를 검증하고 불변 설정 객체를 반환한다.
 * 의존 패키지 없이 동작하며, 비밀값은 오류 메시지에 포함하지 않는다.
 */
function loadEnv(source = process.env) {
  const errors = [];

  const nodeEnv = source.NODE_ENV || 'development';
  if (!VALID_ENVS.includes(nodeEnv)) {
    errors.push(`NODE_ENV는 ${VALID_ENVS.join(', ')} 중 하나여야 합니다.`);
  }

  const port = Number(source.PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push('PORT는 1~65535 사이의 정수여야 합니다.');
  }

  const logLevel = source.LOG_LEVEL || (nodeEnv === 'production' ? 'info' : 'debug');
  if (!LOG_LEVELS.includes(logLevel)) {
    errors.push(`LOG_LEVEL은 ${LOG_LEVELS.join(', ')} 중 하나여야 합니다.`);
  }

  const databaseUrl = (source.DATABASE_URL || '').trim();
  if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) {
    errors.push('DATABASE_URL은 postgresql:// 형식이어야 합니다.');
  }
  if (nodeEnv === 'production' && !databaseUrl) {
    errors.push('운영(production) 환경에서는 DATABASE_URL이 필수입니다.');
  }

  const adminInitialPassword = source.ADMIN_INITIAL_PASSWORD || '';
  if (adminInitialPassword && adminInitialPassword.length < 10) {
    errors.push('ADMIN_INITIAL_PASSWORD는 10자 이상이어야 합니다. (값은 출력하지 않습니다)');
  }

  if (errors.length > 0) {
    const err = new Error(`환경변수 오류:\n- ${errors.join('\n- ')}`);
    err.name = 'EnvValidationError';
    err.details = errors;
    throw err;
  }

  return Object.freeze({
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
    port,
    host: source.HOST || '0.0.0.0',
    logLevel,
    databaseUrl: databaseUrl || null,
    adminInitialPassword: adminInitialPassword || null,
    adminResetPassword: source.ADMIN_RESET_PASSWORD === 'true',
  });
}

module.exports = { loadEnv, VALID_ENVS, LOG_LEVELS };
