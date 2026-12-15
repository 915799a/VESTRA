'use strict';

const { parseAmount, parseRate } = require('../utils/money');

/** 운영 설정 기본값 (system_settings 테이블 값이 있으면 그 값이 우선). 모두 기획서의 "초기 추천값/임시값"이다. */
const DEFAULTS = {
  'bank.signupGrant': '1000000.00', // 신규 사용자 지급금 (기획서 추천값)
  'bank.depositMax': '1000000.00', // 1회 입금 한도 (임시값 - 입금은 가상 화폐를 새로 만드는 기능이라 한도를 둠)
  'bank.withdrawFeeRate': '0', // 출금 수수료율 (기획서: 미확정)
  'bank.transferFeeRate': '0', // 송금 수수료율 (기획서: 미확정)
};
const KEYS = Object.keys(DEFAULTS);

/** 원시 설정값 → 검증된 계산용 값. 잘못된 값은 기본값으로 대체한다. */
function resolveBankSettings(raw = {}) {
  const amount = (key, allowZero) => parseAmount(raw[key] ?? DEFAULTS[key], { allowZero }) ?? parseAmount(DEFAULTS[key], { allowZero });
  const rate = (key) => parseRate(raw[key] ?? DEFAULTS[key]) ?? parseRate(DEFAULTS[key]);
  return {
    signupGrantCents: amount('bank.signupGrant', true),
    depositMaxCents: amount('bank.depositMax', false),
    withdrawFeeRate: rate('bank.withdrawFeeRate'),
    transferFeeRate: rate('bank.transferFeeRate'),
  };
}

module.exports = { DEFAULTS, KEYS, resolveBankSettings };
