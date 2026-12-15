'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const KEYLEN = 64;

/**
 * Node 내장 scrypt 기반 비밀번호 해시 (메모리 하드 KDF).
 * 형식: scrypt$N$r$p$salt(base64)$hash(base64) — 파라미터가 해시에 포함되어 나중에 비용을 올려도 기존 해시 검증 가능.
 */
function createHasher({ N = 32768, r = 8, p = 1 } = {}) {
  const maxmem = 256 * N * r;
  async function hash(password) {
    const salt = crypto.randomBytes(16);
    const key = await scrypt(password, salt, KEYLEN, { N, r, p, maxmem });
    return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
  }
  async function verify(password, stored) {
    const parts = String(stored).split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, rr, pp, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, 'base64');
    const params = { N: Number(n), r: Number(rr), p: Number(pp) };
    params.maxmem = 256 * params.N * params.r;
    const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, params);
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  }
  let dummy;
  /** 존재하지 않는 계정에도 같은 시간을 쓰도록 하는 더미 검증 */
  async function dummyVerify(password) {
    if (!dummy) dummy = await hash('dummy-password-for-timing');
    await verify(password, dummy);
    return false;
  }
  return { hash, verify, dummyVerify };
}

module.exports = { createHasher };
