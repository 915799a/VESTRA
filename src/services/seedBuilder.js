'use strict';

const crypto = require('node:crypto');
const { COUNTRIES, INDUSTRIES, COMPANIES } = require('../data/initialMarket');

// ---- 업종/경영상태별 재무 특성 (모두 가상 설정; 같은 입력이면 항상 같은 결과) ----
const SCALE_REVENUE = { 1: 9e12, 2: 3e12, 3: 7e11 }; // 연 매출(VL)
const MARGIN = { SEMI: 0.18, IT: 0.15, AUTO: 0.07, ENERGY: 0.10, DEFENSE: 0.09, FIN: 0.22, BIO: 0.12, CONST: 0.06, MEDIA: 0.08, SPORTS: 0.07, GAME: 0.16, CONSUMER: 0.05 };
const HEALTH_MARGIN = { GROWTH: 1.2, STABLE: 1, STAGNANT: 0.55, CRISIS: -0.3, RESTRUCTURING: 0.25, BANKRUPTCY_RISK: -0.6 };
const HEALTH_PE = { GROWTH: 22, STABLE: 14, STAGNANT: 9, RESTRUCTURING: 8, CRISIS: 0, BANKRUPTCY_RISK: 0 };
const HEALTH_PRIOR = { GROWTH: 0.85, STABLE: 0.96, STAGNANT: 1.12, CRISIS: 0.4, RESTRUCTURING: 1.5, BANKRUPTCY_RISK: 0.3 };
const HEALTH_REV_GROWTH = { GROWTH: 0.12, STABLE: 0.04, STAGNANT: 0.0, CRISIS: -0.12, RESTRUCTURING: -0.06, BANKRUPTCY_RISK: -0.2 };
const ASSET_FACTOR = { FIN: 9, CONST: 2.4, ENERGY: 2.2, AUTO: 1.4, SEMI: 1.8, BIO: 1.5 };
const DEBT_RATIO = { FIN: 0.88, CONST: 0.62, ENERGY: 0.45, AUTO: 0.5 };
const HEALTH_DEBT_MULT = { GROWTH: 0.9, STABLE: 1, STAGNANT: 1.05, CRISIS: 1.35, RESTRUCTURING: 1.2, BANKRUPTCY_RISK: 1.5 };
const HEALTH_RATING = { GROWTH: 'AA', STABLE: 'A', STAGNANT: 'BBB', RESTRUCTURING: 'BB', CRISIS: 'B', BANKRUPTCY_RISK: 'CCC' };
const HEALTH_REPUTATION = { GROWTH: 78, STABLE: 66, STAGNANT: 52, RESTRUCTURING: 44, CRISIS: 36, BANKRUPTCY_RISK: 22 };
const PERIODS = ['2024', '2025'];

/** 종목코드 기반의 결정적 0~1 값 (난수 대신 사용: 시드를 몇 번 돌려도 같은 데이터) */
function jitter(key, salt = '') {
  const h = crypto.createHash('sha256').update(`${key}:${salt}`).digest();
  return h.readUInt32BE(0) / 0x100000000;
}
const vlToCents = (n) => BigInt(Math.round(n)) * 100n;

function deriveFinancials(row) {
  const [industry, , ticker, , , , price, scale, health] = row;
  const rev = SCALE_REVENUE[scale] * (0.8 + 0.45 * jitter(ticker, 'rev'));
  const margin = MARGIN[industry] * HEALTH_MARGIN[health] * (0.9 + 0.2 * jitter(ticker, 'margin'));
  const op = rev * margin;
  const net = op * 0.72;
  const assets = rev * (ASSET_FACTOR[industry] || 1.1) * (0.9 + 0.3 * jitter(ticker, 'asset'));
  const debtRatio = Math.min(0.95, (DEBT_RATIO[industry] || 0.35) * HEALTH_DEBT_MULT[health] * (0.9 + 0.2 * jitter(ticker, 'debt')));
  const debt = assets * debtRatio;

  // 시가총액 목표: 흑자는 순이익×PER, 적자는 매출×0.25
  const marketCap = net > 0 ? net * HEALTH_PE[health] : rev * 0.25;
  const shares = Math.max(1000000, Math.round(marketCap / price / 100000) * 100000);

  const g = HEALTH_REV_GROWTH[health];
  const prior = HEALTH_PRIOR[health];
  const periods = {
    2025: { revenue: rev, operatingIncome: op, netIncome: net, totalAssets: assets, totalDebt: debt },
    2024: {
      revenue: rev / (1 + g), operatingIncome: op * prior, netIncome: net * prior,
      totalAssets: assets / (1 + Math.max(g, 0) / 2), totalDebt: debt * (health === 'CRISIS' ? 0.85 : 0.97),
    },
  };
  return { periods, shares };
}

/**
 * 초기 시장 전체 레코드 생성 (DB 입력 직전의 순수 데이터).
 * ids는 새로 만들지만 모든 값은 결정적이다.
 */
function buildInitialMarket({ now = new Date() } = {}) {
  const id = () => crypto.randomUUID();
  const countries = COUNTRIES.map((c) => ({ id: id(), ...c }));
  const industries = INDUSTRIES.map((x, i) => ({ id: id(), sortOrder: i + 1, ...x }));
  const exchange = { id: id(), code: 'VEX', name: 'VEX MARKET' };
  const countryByCode = new Map(countries.map((c) => [c.code, c]));
  const industryByCode = new Map(industries.map((x) => [x.code, x]));

  const persons = []; const companies = []; const executives = []; const financials = []; const listings = [];
  COMPANIES.forEach((row, i) => {
    const [industryCode, companyName, ticker, countryCode, ceoName, foundedYear, price, , health, description] = row;
    const person = { id: id(), name: ceoName };
    const company = {
      id: id(), companyName, ticker, description, financialStatus: health, listingStatus: 'LISTED',
      industryId: industryByCode.get(industryCode).id, countryId: countryByCode.get(countryCode).id, ceoId: person.id,
      foundedAt: new Date(Date.UTC(foundedYear, Math.floor(jitter(ticker, 'fm') * 12), 1 + Math.floor(jitter(ticker, 'fd') * 27))),
      creditRating: HEALTH_RATING[health],
      reputation: Math.max(5, Math.min(95, HEALTH_REPUTATION[health] + Math.round((jitter(ticker, 'rep') - 0.5) * 12))),
    };
    const fin = deriveFinancials(row);
    company.sharesOutstanding = BigInt(fin.shares);
    persons.push(person);
    companies.push(company);
    executives.push({
      id: id(), personId: person.id, companyId: company.id, position: 'CEO',
      startDate: new Date(Date.UTC(2019 + (i % 6), (i * 5) % 12, 1)), endDate: null,
    });
    for (const period of PERIODS) {
      const p = fin.periods[period];
      financials.push({
        id: id(), companyId: company.id, financialPeriod: period,
        revenue: vlToCents(p.revenue), operatingIncome: vlToCents(p.operatingIncome), netIncome: vlToCents(p.netIncome),
        totalAssets: vlToCents(p.totalAssets), totalDebt: vlToCents(p.totalDebt),
      });
    }
    listings.push({
      id: id(), companyId: company.id, exchangeId: exchange.id, status: 'LISTED', listedAt: now,
      lastPriceCents: BigInt(price) * 100n, previousCloseCents: BigInt(price) * 100n, referencePriceCents: BigInt(price) * 100n, anchorPriceCents: BigInt(price) * 100n,
    });
  });
  return { countries, industries, exchange, persons, companies, executives, financials, listings };
}

module.exports = { buildInitialMarket, PERIODS };
