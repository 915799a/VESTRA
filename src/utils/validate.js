'use strict';

const { validation } = require('./errors');

const USERNAME_RE = /^[A-Za-z0-9가-힣_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function str(v) {
  return typeof v === 'string' ? v : '';
}

const RESERVED = ['vex_mm', 'vestra', 'admin', 'system', 'root', 'treasury'];

function validateUsername(v) {
  const s = str(v).trim();
  if (RESERVED.includes(s.toLowerCase())) throw validation('사용할 수 없는 닉네임입니다.');
  if (!USERNAME_RE.test(s)) throw validation('닉네임은 3~20자의 한글, 영문, 숫자, 밑줄(_)만 사용할 수 있습니다.');
  return s;
}

function validateEmail(v) {
  const s = str(v).trim().toLowerCase();
  if (s.length > 254 || !EMAIL_RE.test(s)) throw validation('이메일 형식이 올바르지 않습니다.');
  return s;
}

function validatePassword(v, username) {
  const s = str(v);
  if (s.length < 8 || s.length > 128) throw validation('비밀번호는 8~128자여야 합니다.');
  if (username && s.toLowerCase() === String(username).toLowerCase()) throw validation('비밀번호는 닉네임과 달라야 합니다.');
  return s;
}

/** 메모: 제어문자 제거, 최대 100자 */
function sanitizeMemo(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') throw validation('메모는 문자열이어야 합니다.');
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (s.length > 100) throw validation('메모는 100자 이하여야 합니다.');
  return s || null;
}

function validateIdempotencyKey(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(v)) throw validation('Idempotency-Key 형식이 올바르지 않습니다.');
  return v;
}

module.exports = { validateUsername, validateEmail, validatePassword, sanitizeMemo, validateIdempotencyKey, str };
