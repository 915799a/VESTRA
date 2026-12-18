'use strict';

/**
 * 세계 전체 일시정지 상태. 관리자가 정지하면 모든 쓰기 요청이 막히고,
 * 이후 만들 게임 시간·스케줄러(PHASE 4)도 이 상태를 확인해 시간을 멈춘다.
 */
function createWorldService({ store, ttlMs = 1000, clock = () => Date.now() }) {
  let cache = { paused: false, at: -Infinity };

  async function read() {
    const raw = await store.getSettings(['world.paused']);
    cache = { paused: String(raw['world.paused'] === undefined ? 'false' : raw['world.paused']).toLowerCase() === 'true', at: clock() };
    return cache.paused;
  }
  async function isPaused({ fresh = false } = {}) {
    if (!fresh && clock() - cache.at < ttlMs) return cache.paused;
    return read();
  }
  const invalidate = () => { cache = { paused: cache.paused, at: -Infinity }; };
  return { isPaused, invalidate };
}

module.exports = { createWorldService };
