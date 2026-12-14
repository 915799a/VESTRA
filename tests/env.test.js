'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadEnv } = require('../src/config/env');

test('기본값: 개발 환경, 포트 3000', () => {
  const c = loadEnv({});
  assert.equal(c.nodeEnv, 'development');
  assert.equal(c.port, 3000);
  assert.equal(c.databaseUrl, null);
  assert.equal(c.logLevel, 'debug');
});

test('운영 환경에서 DATABASE_URL 없으면 실패', () => {
  assert.throws(() => loadEnv({ NODE_ENV: 'production' }), /DATABASE_URL/);
});

test('운영 환경 정상 설정', () => {
  const c = loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@h:5432/d' });
  assert.equal(c.isProduction, true);
  assert.equal(c.logLevel, 'info');
});

test('잘못된 PORT, NODE_ENV, LOG_LEVEL, DATABASE_URL을 모두 보고', () => {
  try {
    loadEnv({ NODE_ENV: 'x', PORT: 'abc', LOG_LEVEL: 'loud', DATABASE_URL: 'mysql://a' });
    assert.fail('예외가 발생해야 함');
  } catch (e) {
    assert.equal(e.name, 'EnvValidationError');
    assert.equal(e.details.length, 4);
  }
});

test('오류 메시지에 DB 주소(비밀값)가 노출되지 않음', () => {
  try {
    loadEnv({ DATABASE_URL: 'mysql://user:SECRETPW@host/db' });
  } catch (e) {
    assert.ok(!e.message.includes('SECRETPW'));
  }
});

test('설정 객체는 변경 불가', () => {
  const c = loadEnv({});
  assert.throws(() => { 'use strict'; c.port = 1; }, TypeError);
});
