'use strict';

// 금액은 항상 "센트 단위 BigInt"(소수 둘째 자리까지)로 계산한다. 부동소수점을 쓰지 않는다.
const AMOUNT_RE = /^\d{1,12}(\.\d{1,2})?$/;
const RATE_SCALE = 1000000n;

/** 사용자 입력(문자열/숫자) → BigInt 센트. 형식이 잘못되었거나 0 이하면 null. */
function parseAmount(input, { allowZero = false } = {}) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const s = String(input).trim();
  if (!AMOUNT_RE.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const cents = BigInt(i) * 100n + BigInt(f.padEnd(2, '0'));
  if (cents === 0n && !allowZero) return null;
  return cents;
}

/** BigInt 센트 → "1234.56" */
function formatCents(cents) {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const s = abs.toString().padStart(3, '0');
  return `${neg ? '-' : ''}${s.slice(0, -2)}.${s.slice(-2)}`;
}

/** DB의 Decimal(문자열/숫자/Decimal 객체) → BigInt 센트 */
function fromDecimal(value) {
  const s = String(value);
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`잘못된 Decimal 값: ${s}`);
  const frac = (m[3] || '').slice(0, 2).padEnd(2, '0');
  const cents = BigInt(m[2]) * 100n + BigInt(frac);
  return m[1] === '-' ? -cents : cents;
}

/** 수수료율 문자열("0.001") → 1e6 배 정수. 0~1 범위만 허용, 아니면 null. */
function parseRate(input) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const s = String(input).trim();
  if (!/^(0(\.\d{1,6})?|1(\.0{1,6})?)$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  return BigInt(i) * RATE_SCALE + BigInt(f.padEnd(6, '0'));
}

/** 수수료 = floor(금액 × 수수료율) */
function feeOf(cents, rateScaled) {
  return (cents * rateScaled) / RATE_SCALE;
}

/** 수수료도 1 VL 단위로 내림 (화면에 소수점이 생기지 않도록) */
function feeWhole(cents, rateScaled) {
  return (feeOf(cents, rateScaled) / 100n) * 100n;
}

module.exports = { parseAmount, formatCents, fromDecimal, parseRate, feeOf, feeWhole };
