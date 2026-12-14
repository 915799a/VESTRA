'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLogger, redact } = require('../src/utils/logger');
const { AppError, notFound } = require('../src/utils/errors');

test('로거: JSON 한 줄 출력 + 레벨 필터', () => {
  const lines = [];
  const log = createLogger('warn', (l) => lines.push(l));
  log.info('무시됨');
  log.warn('보임', { a: 1 });
  assert.equal(lines.length, 1);
  const o = JSON.parse(lines[0]);
  assert.equal(o.level, 'warn');
  assert.equal(o.a, 1);
});

test('로거: 민감 키 가림 (중첩 포함)', () => {
  const r = redact({ password: 'x', nested: { authorization: 'Bearer y', ok: 1 }, DATABASE_URL: 'z' });
  assert.equal(r.password, '[REDACTED]');
  assert.equal(r.nested.authorization, '[REDACTED]');
  assert.equal(r.nested.ok, 1);
  assert.equal(r.DATABASE_URL, '[REDACTED]');
});

test('AppError 구조', () => {
  const e = notFound();
  assert.ok(e instanceof AppError);
  assert.equal(e.statusCode, 404);
  assert.equal(e.code, 'NOT_FOUND');
});
