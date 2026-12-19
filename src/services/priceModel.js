'use strict';

const { tickCents } = require('./marketMath');

// 한 번 갱신(틱)마다의 변동폭 (0.01% 단위). 경영 상태가 불안할수록 크게 움직인다. (경제 엔진 PHASE 4 전까지 쓰는 간단한 모델)
const VOLATILITY_BP = { GROWTH: 35, STABLE: 15, STAGNANT: 20, CRISIS: 60, RESTRUCTURING: 45, BANKRUPTCY_RISK: 80 };
const REVERSION = 0.02; // 기준(anchor) 가격에서 멀어지면 틱마다 이만큼씩 되돌아온다
const MAX_STEP = 0.05; // 한 번에 최대 ±5%
const BAND_LOW = 0.5; // 기준 가격의 50% ~ 200% 안에서만 움직인다
const BAND_HIGH = 2.0;

/** 평균 0, 표준편차 1 근처의 난수 (균등난수 4개의 합) */
const normal = (rng) => (rng() + rng() + rng() + rng() - 2) * 1.7320508;

/**
 * 다음 기준가를 계산한다. 추세(방향)는 일부러 넣지 않는다 → 사용자가 가상 시장 참여자에게서 꾸준히 돈을 벌어가는 구조가 되지 않게.
 * 결과는 항상 호가 단위(1 VL 이상)의 정수 가격이다.
 */
function nextPrice({ refCents, anchorCents, status, volatility = 1, rng = Math.random }) {
  const ref = Number(refCents);
  const anchor = Number(anchorCents);
  const sigma = ((VOLATILITY_BP[status] ?? 20) / 10000) * volatility;
  let r = REVERSION * Math.log(anchor / ref) + sigma * normal(rng);
  r = Math.max(-MAX_STEP, Math.min(MAX_STEP, r));
  const tick = Number(tickCents(refCents));
  let next = Math.round((ref * Math.exp(r)) / tick) * tick;
  const lo = Math.ceil((anchor * BAND_LOW) / tick) * tick;
  const hi = Math.floor((anchor * BAND_HIGH) / tick) * tick;
  next = Math.max(lo, Math.min(hi, next));
  return BigInt(Math.max(tick, next));
}

module.exports = { nextPrice, VOLATILITY_BP };
