'use strict';

const crypto = require('node:crypto');

/** 12자리 숫자 계좌번호 (첫 자리 7 고정). 중복 여부는 호출하는 쪽에서 확인한다. */
function generateAccountNumber() {
  let s = '7';
  for (let i = 0; i < 11; i += 1) s += crypto.randomInt(0, 10);
  return s;
}

const normalizeAccountNumber = (v) => String(v ?? '').replace(/[\s-]/g, '');
const isAccountNumber = (v) => /^\d{12}$/.test(normalizeAccountNumber(v));
const formatAccountNumber = (n) => `${n.slice(0, 4)}-${n.slice(4, 8)}-${n.slice(8, 12)}`;
const maskAccountNumber = (n) => `${n.slice(0, 4)}-****-${n.slice(8, 12)}`;

module.exports = { generateAccountNumber, normalizeAccountNumber, isAccountNumber, formatAccountNumber, maskAccountNumber };
