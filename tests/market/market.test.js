'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMarketService } = require('../../src/services/marketService');
const { createMemoryMarketStore } = require('../helpers/memoryMarketStore');

const make = () => { const store = createMemoryMarketStore(); return { store, market: createMarketService({ store }) }; };

test('시장 요약: 상장 55개 / 목표 55개, 업종별 개수 일치', async () => {
  const { market } = make();
  const s = await market.summary();
  assert.equal(s.listedCount, 55);
  assert.equal(s.targetCount, 55);
  assert.ok(s.industries.every((i) => i.listedCount === i.targetCount));
  assert.equal(s.industries.length, 12);
});

test('종목 목록: 기본은 시가총액 내림차순, 페이지네이션', async () => {
  const { market } = make();
  const p1 = await market.listStocks({ pageSize: '20' });
  assert.equal(p1.total, 55);
  assert.equal(p1.items.length, 20);
  assert.equal(p1.totalPages, 3);
  const caps = p1.items.map((i) => BigInt(i.marketCap.replace('.', '')));
  for (let i = 1; i < caps.length; i += 1) assert.ok(caps[i - 1] >= caps[i]);
  const p3 = await market.listStocks({ pageSize: '20', page: '3' });
  assert.equal(p3.items.length, 15);
  assert.ok(!('_cap' in p1.items[0]) && !('_price' in p1.items[0]));
});

test('종목 목록: 모든 사용자가 같은 가격을 본다 (시장 데이터에 사용자 정보 없음)', async () => {
  const { market } = make();
  const a = await market.listStocks({ pageSize: '60' });
  const b = await market.listStocks({ pageSize: '60' });
  assert.deepEqual(a, b);
  assert.equal(a.items.find((i) => i.ticker === 'LMNT').price, '25000.00');
});

test('검색(종목명/코드, 대소문자 무시)과 업종 필터, 정렬', async () => {
  const { market } = make();
  assert.equal((await market.listStocks({ q: '루미온' })).items[0].ticker, 'LMNT');
  assert.equal((await market.listStocks({ q: 'lmnt' })).total, 1);
  assert.equal((await market.listStocks({ q: 'zzzz' })).total, 0);
  const semi = await market.listStocks({ industry: 'semi', pageSize: '60' });
  assert.equal(semi.total, 5);
  assert.ok(semi.items.every((i) => i.industry.code === 'SEMI'));
  const byName = await market.listStocks({ sort: 'name', pageSize: '60' });
  const names = byName.items.map((i) => i.companyName);
  assert.deepEqual(names, [...names].sort((x, y) => x.localeCompare(y, 'ko')));
  const byPrice = await market.listStocks({ sort: 'price', order: 'asc', pageSize: '3' });
  assert.equal(byPrice.items[0].ticker, 'PRSM'); // 2,800 VL 최저가
});

test('잘못된 조회 조건은 거절', async () => {
  const { market } = make();
  await assert.rejects(() => market.listStocks({ industry: 'NOPE' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => market.listStocks({ sort: 'volume' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => market.listStocks({ order: 'sideways' }), { code: 'VALIDATION_ERROR' });
  await assert.rejects(() => market.listStocks({ q: 'x'.repeat(31) }), { code: 'VALIDATION_ERROR' });
});

test('종목 상세: 가격/시총/재무/지표/CEO', async () => {
  const { market } = make();
  const d = await market.getStock('lmnt');
  assert.equal(d.companyName, '루미온 테크');
  assert.equal(d.price, '25000.00');
  assert.equal(d.change, '0.00');
  assert.equal(d.changeRate, '0.00');
  assert.equal(d.company.ceo.name, '한도윤');
  assert.equal(d.financials.length, 2);
  assert.equal(d.financials[0].period, '2025');
  assert.ok(d.metrics.per && Number(d.metrics.per) > 0);
  assert.equal(d.company.financialStatus, 'GROWTH');
  const cap = BigInt(d.marketCap.replace('.', ''));
  assert.equal(cap, 2500000n * BigInt(d.sharesOutstanding));
  const neur = await market.getStock('NEUR');
  assert.equal(neur.metrics.per, null); // 적자 기업은 PER 없음
  assert.ok(neur.metrics.eps.startsWith('-'));
});

test('없는 종목/잘못된 코드/잘못된 ID는 404', async () => {
  const { market } = make();
  for (const t of ['ZZZZ', '', '12', "LM'NT", 'TOOLONGTICKER']) await assert.rejects(() => market.getStock(t), { statusCode: 404 });
  await assert.rejects(() => market.getCompany('not-a-uuid'), { statusCode: 404 });
  await assert.rejects(() => market.getCompany('00000000-0000-4000-8000-000000000000'), { statusCode: 404 });
});

test('기업 목록/상세/재무/임원', async () => {
  const { market, store } = make();
  const list = await market.listCompanies({ pageSize: '60' });
  assert.equal(list.total, 55);
  const id = list.items.find((c) => c.ticker === 'MOVR').id;
  const c = await market.getCompany(id);
  assert.equal(c.company.ceo.name, '백승현');
  const f = await market.getCompanyFinancials(id);
  assert.equal(f.financials.length, 2);
  const e = await market.getCompanyExecutives(id);
  assert.deepEqual([e.executives[0].name, e.executives[0].position, e.executives[0].endDate], ['백승현', 'CEO', null]);
  assert.equal((await market.listCompanies({ status: 'DELISTED' })).total, 0);
  await assert.rejects(() => market.listCompanies({ status: 'WRONG' }), { code: 'VALIDATION_ERROR' });
  void store;
});

test('상장폐지된 종목은 목록/상세에서 제외되지만 기업 기록은 보존', async () => {
  const { market, store } = make();
  const d = store._data;
  const c = d.companies.find((x) => x.ticker === 'MRCH');
  c.listingStatus = 'DELISTED';
  d.listings.find((l) => l.companyId === c.id).status = 'DELISTED';
  assert.equal((await market.listStocks({ pageSize: '60' })).total, 54);
  assert.equal((await market.summary()).listedCount, 54);
  assert.equal((await market.listCompanies({ status: 'DELISTED' })).items[0].ticker, 'MRCH');
  assert.equal((await market.getCompany(c.id)).company.listingStatus, 'DELISTED');
});

test('등락률 계산: 전일 대비 부호와 소수점', async () => {
  const { market, store } = make();
  const d = store._data;
  const l = d.listings.find((x) => x.companyId === d.companies.find((c) => c.ticker === 'LMNT').id);
  l.lastPriceCents = 2625000n; // +5%
  let s = await market.getStock('LMNT');
  assert.deepEqual([s.change, s.changeRate], ['1250.00', '5.00']);
  l.lastPriceCents = 2375000n; // -5%
  s = await market.getStock('LMNT');
  assert.deepEqual([s.change, s.changeRate], ['-1250.00', '-5.00']);
  const top = await market.listStocks({ sort: 'changeRate', order: 'asc', pageSize: '1' });
  assert.equal(top.items[0].ticker, 'LMNT');
});
