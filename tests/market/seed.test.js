'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { COMPANIES, INDUSTRIES } = require('../../src/data/initialMarket');
const { buildInitialMarket } = require('../../src/services/seedBuilder');

test('초기 상장 종목은 정확히 55개', () => {
  assert.equal(COMPANIES.length, 55);
  const m = buildInitialMarket();
  assert.equal(m.companies.length, 55);
  assert.equal(m.listings.length, 55);
  assert.ok(m.listings.every((l) => l.status === 'LISTED'));
});

test('업종별 종목 수가 기획서와 정확히 일치 (5/5/4/5/4/5/5/4/4/4/5/5)', () => {
  assert.equal(INDUSTRIES.reduce((s, i) => s + i.targetCount, 0), 55);
  const m = buildInitialMarket();
  for (const ind of m.industries) {
    const n = m.companies.filter((c) => c.industryId === ind.id).length;
    assert.equal(n, ind.targetCount, `${ind.name}: ${n}개`);
  }
  assert.deepEqual(m.industries.map((i) => i.targetCount), [5, 5, 4, 5, 4, 5, 5, 4, 4, 4, 5, 5]);
});

test('기업명/종목코드/CEO 이름은 모두 유일하고 형식이 올바르다', () => {
  const names = COMPANIES.map((c) => c[1]); const tickers = COMPANIES.map((c) => c[2]); const ceos = COMPANIES.map((c) => c[4]);
  for (const list of [names, tickers, ceos]) assert.equal(new Set(list).size, list.length);
  assert.ok(tickers.every((t) => /^[A-Z]{4}$/.test(t)));
  assert.ok(COMPANIES.every((c) => c[6] > 0 && Number.isInteger(c[6])));
});

test('예시 종목: 루미온 테크는 25,000 VL (기획서 예시)', () => {
  const m = buildInitialMarket();
  const c = m.companies.find((x) => x.ticker === 'LMNT');
  assert.equal(c.companyName, '루미온 테크');
  assert.equal(m.listings.find((l) => l.companyId === c.id).lastPriceCents, 2500000n);
});

test('모든 기업: CEO 1명, 재무 2개 기간, 참조 무결성', () => {
  const m = buildInitialMarket();
  const ids = { c: new Set(m.countries.map((x) => x.id)), i: new Set(m.industries.map((x) => x.id)), p: new Set(m.persons.map((x) => x.id)) };
  for (const c of m.companies) {
    assert.ok(ids.c.has(c.countryId) && ids.i.has(c.industryId) && ids.p.has(c.ceoId));
    assert.equal(m.executives.filter((e) => e.companyId === c.id && e.position === 'CEO' && e.endDate === null).length, 1);
    assert.equal(m.financials.filter((f) => f.companyId === c.id).length, 2);
    assert.ok(c.sharesOutstanding > 0n);
    assert.ok(c.reputation >= 0 && c.reputation <= 100);
  }
});

test('재무 정합성: 부채 < 자산, 흑자/적자가 경영상태와 맞는다', () => {
  const m = buildInitialMarket();
  for (const c of m.companies) {
    const f = m.financials.find((x) => x.companyId === c.id && x.financialPeriod === '2025');
    assert.ok(f.revenue > 0n && f.totalAssets > 0n);
    assert.ok(f.totalDebt < f.totalAssets, `${c.ticker} 부채가 자산보다 큼`);
    if (c.financialStatus === 'CRISIS') assert.ok(f.netIncome < 0n, `${c.ticker} 위기 기업은 적자`);
    if (c.financialStatus === 'GROWTH' || c.financialStatus === 'STABLE') assert.ok(f.netIncome > 0n, `${c.ticker} 흑자여야 함`);
  }
});

test('시가총액이 합리적 범위 (순이익 기준 PER 또는 매출 대비)', () => {
  const m = buildInitialMarket();
  for (const c of m.companies) {
    const l = m.listings.find((x) => x.companyId === c.id);
    const cap = (l.lastPriceCents * c.sharesOutstanding) / 100n;
    assert.ok(cap > 10n ** 10n && cap < 10n ** 15n, `${c.ticker} 시가총액 ${cap}`);
  }
});

test('같은 입력이면 같은 데이터 (ID 제외)', () => {
  const strip = (m) => m.companies.map((c) => [c.ticker, c.foundedAt.toISOString(), c.reputation, String(c.sharesOutstanding)]);
  const a = buildInitialMarket(); const b = buildInitialMarket();
  assert.deepEqual(strip(a), strip(b));
  const fa = a.financials.map((f) => String(f.revenue)); const fb = b.financials.map((f) => String(f.revenue));
  assert.deepEqual(fa, fb);
});
