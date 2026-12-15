'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAmount, formatCents, fromDecimal, parseRate, feeOf } = require('../src/utils/money');

test('parseAmount: 정상 값', () => {
  assert.equal(parseAmount('100'), 10000n);
  assert.equal(parseAmount('0.01'), 1n);
  assert.equal(parseAmount('12.5'), 1250n);
  assert.equal(parseAmount(12.5), 1250n);
  assert.equal(parseAmount(' 7.25 '), 725n);
});

test('parseAmount: 잘못된 값 거절', () => {
  for (const bad of ['0', '0.00', '-1', '1.234', 'abc', '', '1e5', null, undefined, {}, [], '1,000', 0.1 + 0.2, 1e21, '9999999999999']) {
    assert.equal(parseAmount(bad), null, `거절되어야 함: ${String(bad)}`);
  }
  assert.equal(parseAmount('0', { allowZero: true }), 0n);
});

test('formatCents / fromDecimal 왕복', () => {
  assert.equal(formatCents(123456n), '1234.56');
  assert.equal(formatCents(5n), '0.05');
  assert.equal(formatCents(-250n), '-2.50');
  assert.equal(fromDecimal('1000000'), 100000000n);
  assert.equal(fromDecimal('12.3'), 1230n);
  assert.equal(fromDecimal('-0.50'), -50n);
  assert.equal(formatCents(fromDecimal('999999999999.99')), '999999999999.99');
});

test('수수료 계산: 내림, 정수 연산', () => {
  assert.equal(parseRate('0'), 0n);
  assert.equal(parseRate('0.001'), 1000n);
  assert.equal(parseRate('2'), null);
  assert.equal(parseRate('abc'), null);
  assert.equal(feeOf(100000n, parseRate('0.001')), 100n);
  assert.equal(feeOf(999n, parseRate('0.001')), 0n);
  assert.equal(feeOf(12345n, parseRate('0')), 0n);
});
