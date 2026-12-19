'use strict';

const { parseAmount, parseRate } = require('../utils/money');

/** 시장 운영 설정 기본값 (system_settings가 있으면 그 값이 우선). 기획서에서 미확정인 값은 임시값이다. */
const MARKET_DEFAULTS = {
  'world.paused': 'false', // 관리자가 서버를 일시정지하면 true (모든 쓰기 요청과 시간 흐름이 멈춘다)
  'market.status': 'OPEN', // OPEN / HALTED / CLOSED
  'market.feeRate': '0', // 체결 수수료율 (매수·매도 각각 체결대금 × 이 값, 기획서: 미확정)
  'market.allowLimit': 'false', // 지정가 주문 허용 (기본: 시장가만)
  'market.priceBand': '0.3', // 전일 종가 대비 지정가 허용 범위 ±30% (임시값)
  'market.maxOrderQuantity': '1000000', // 1회 주문 최대 수량 (임시값)
  'market.maxOpenOrders': '50', // 사용자당 미체결 주문 최대 개수 (임시값)
  'sim.tickSeconds': '10', // 가격이 갱신되는 간격(초)
  'sim.dayTicks': '144', // 하루로 치는 갱신 횟수 (전일 종가가 바뀌는 주기, 144회×10초 = 24분)
  'sim.volatility': '1', // 가격 출렁임 배율 (0 = 안 움직임, 1 = 기본, 최대 5)
  'market.mm.enabled': 'true', // 가상 시장 참여자(유동성 공급자) 사용
  'market.mm.capital': '2000000000.00', // 가상 시장 참여자 운영 자금 (임시값)
  'market.mm.levels': '5', // 호가 단계 수
  'market.mm.halfSpread': '0.002', // 기준가에서 1단계 호가까지 간격
  'market.mm.step': '0.002', // 호가 단계 간 간격
  'market.mm.levelValue': '5000000.00', // 단계별 호가 규모(VL)
  'market.mm.inventoryValue': '200000000.00', // 종목별 초기 보유 주식 가치(VL)
};
const MARKET_KEYS = Object.keys(MARKET_DEFAULTS);

const int = (v, def, min, max) => {
  const n = Number.parseInt(String(v), 10);
  return Number.isInteger(n) && n >= min && n <= max ? n : def;
};

function resolveMarketSettings(raw = {}) {
  const get = (k) => (raw[k] === undefined || raw[k] === null ? MARKET_DEFAULTS[k] : raw[k]);
  const dflt = (k) => MARKET_DEFAULTS[k];
  const status = String(get('market.status')).toUpperCase();
  const amount = (k) => parseAmount(get(k)) ?? parseAmount(dflt(k));
  const rate = (k) => parseRate(get(k)) ?? parseRate(dflt(k));
  return {
    paused: String(get('world.paused')).toLowerCase() === 'true',
    status: ['OPEN', 'HALTED', 'CLOSED'].includes(status) ? status : 'OPEN',
    allowLimit: String(get('market.allowLimit')).toLowerCase() === 'true',
    feeRate: rate('market.feeRate'),
    priceBand: rate('market.priceBand'),
    maxOrderQuantity: BigInt(int(get('market.maxOrderQuantity'), 1000000, 1, 1000000000)),
    maxOpenOrders: int(get('market.maxOpenOrders'), 50, 1, 1000),
    sim: {
      tickSeconds: int(get('sim.tickSeconds'), 10, 1, 3600),
      dayTicks: int(get('sim.dayTicks'), 144, 1, 100000),
      volatility: (() => { const n = Number(get('sim.volatility')); return Number.isFinite(n) && n >= 0 && n <= 5 ? n : 1; })(),
    },
    mm: {
      enabled: String(get('market.mm.enabled')).toLowerCase() !== 'false',
      capitalCents: amount('market.mm.capital'),
      levels: int(get('market.mm.levels'), 5, 1, 10),
      halfSpread: rate('market.mm.halfSpread'),
      step: rate('market.mm.step'),
      levelValueCents: amount('market.mm.levelValue'),
      inventoryValueCents: amount('market.mm.inventoryValue'),
    },
  };
}

module.exports = { MARKET_DEFAULTS, MARKET_KEYS, resolveMarketSettings };
