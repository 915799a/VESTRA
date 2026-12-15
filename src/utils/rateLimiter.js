'use strict';

const { tooMany } = require('./errors');

/** 메모리 기반 슬라이딩 윈도 제한기 (단일 서버 인스턴스 기준) */
function createRateLimiter({ windowMs, max, now = () => Date.now() }) {
  const hits = new Map();
  const prune = (key) => {
    const t = now();
    const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
    if (arr.length) hits.set(key, arr); else hits.delete(key);
    return arr;
  };
  return {
    /** 제한 초과면 429 오류 */
    check(key) {
      if (prune(key).length >= max) throw tooMany();
    },
    hit(key) {
      const arr = prune(key);
      arr.push(now());
      hits.set(key, arr);
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

module.exports = { createRateLimiter };
