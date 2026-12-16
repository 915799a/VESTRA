'use strict';

const { validation, notFound } = require('../utils/errors');
const { formatCents } = require('../utils/money');
const { str } = require('../utils/validate');

const SORTS = ['marketCap', 'name', 'price', 'changeRate', 'volume', 'turnover'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ratio = (num, den) => (den === 0n ? null : (num * 10000n) / den); // 1/100 % 단위(bp)
const pct = (bp) => (bp === null ? null : formatCents(bp));
const dateOnly = (d) => (d ? d.toISOString().slice(0, 10) : null);

function createMarketService({ store }) {
  function stockView(c) {
    const l = c.listing;
    const price = l.lastPriceCents; const prev = l.previousCloseCents;
    const change = price - prev;
    return {
      companyId: c.id,
      ticker: c.ticker,
      companyName: c.companyName,
      industry: { code: c.industry.code, name: c.industry.name },
      country: { code: c.country.code, name: c.country.name },
      status: l.status,
      price: formatCents(price),
      previousClose: formatCents(prev),
      change: formatCents(change),
      changeRate: pct(ratio(change, prev)),
      volume: l.volume === undefined ? '0' : l.volume.toString(),
      turnover: formatCents(l.turnoverCents || 0n),
      sharesOutstanding: c.sharesOutstanding.toString(),
      marketCap: formatCents(price * c.sharesOutstanding),
      listedAt: l.listedAt.toISOString(),
      _price: price, _changeBp: ratio(change, prev) ?? 0n, _cap: price * c.sharesOutstanding, _volume: l.volume || 0n, _turnover: l.turnoverCents || 0n,
    };
  }
  const publicStock = (v) => { const { _price, _changeBp, _cap, _volume, _turnover, ...rest } = v; return rest; };

  function financialView(f) {
    return {
      period: f.period, revenue: formatCents(f.revenueCents), operatingIncome: formatCents(f.operatingIncomeCents),
      netIncome: formatCents(f.netIncomeCents), totalAssets: formatCents(f.totalAssetsCents), totalDebt: formatCents(f.totalDebtCents),
    };
  }

  function metrics(c, fins) {
    const [cur, prior] = fins;
    if (!cur) return null;
    const cap = c.listing ? c.listing.lastPriceCents * c.sharesOutstanding : null;
    return {
      period: cur.period,
      revenueGrowth: prior ? pct(ratio(cur.revenueCents - prior.revenueCents, prior.revenueCents < 0n ? -prior.revenueCents : prior.revenueCents)) : null,
      operatingMargin: pct(ratio(cur.operatingIncomeCents, cur.revenueCents)),
      debtRatio: pct(ratio(cur.totalDebtCents, cur.totalAssetsCents)),
      eps: formatCents(cur.netIncomeCents / c.sharesOutstanding),
      per: cap !== null && cur.netIncomeCents > 0n ? formatCents((cap * 100n) / cur.netIncomeCents) : null,
    };
  }

  async function detail(c) {
    const fins = await store.getFinancials(c.id);
    const base = c.listing ? publicStock(stockView(c)) : {
      companyId: c.id, ticker: c.ticker, companyName: c.companyName, status: c.listingStatus,
      industry: { code: c.industry.code, name: c.industry.name }, country: { code: c.country.code, name: c.country.name },
    };
    return {
      ...base,
      company: {
        id: c.id, description: c.description, foundedAt: dateOnly(c.foundedAt), listingStatus: c.listingStatus,
        financialStatus: c.financialStatus, creditRating: c.creditRating, reputation: c.reputation,
        ceo: c.ceo ? { name: c.ceo.name, since: dateOnly(c.ceo.since) } : null,
      },
      financials: fins.map(financialView),
      metrics: metrics(c, fins),
    };
  }

  async function industries() {
    const [inds, companies] = await Promise.all([store.listIndustries(), store.listCompanies()]);
    return inds.map((i) => ({
      code: i.code, name: i.name, targetCount: i.targetCount,
      listedCount: companies.filter((c) => c.industry.code === i.code && c.listing && c.listing.status !== 'DELISTED').length,
    }));
  }

  async function summary() {
    const list = await industries();
    return {
      listedCount: list.reduce((s, i) => s + i.listedCount, 0),
      targetCount: list.reduce((s, i) => s + i.targetCount, 0),
      industries: list,
    };
  }

  async function listStocks(query) {
    const q = str(query.q).trim().toLowerCase();
    if (q.length > 30) throw validation('검색어는 30자 이하여야 합니다.');
    const industry = str(query.industry).trim().toUpperCase();
    if (industry) {
      const known = (await store.listIndustries()).some((i) => i.code === industry);
      if (!known) throw validation('알 수 없는 업종입니다.');
    }
    const sort = query.sort ? str(query.sort) : 'marketCap';
    if (!SORTS.includes(sort)) throw validation(`정렬 기준은 ${SORTS.join(', ')} 중 하나여야 합니다.`);
    const order = query.order ? str(query.order).toLowerCase() : (sort === 'name' ? 'asc' : 'desc');
    if (!['asc', 'desc'].includes(order)) throw validation('정렬 방향은 asc 또는 desc 여야 합니다.');
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(60, Math.max(1, parseInt(query.pageSize, 10) || 20));

    let rows = (await store.listCompanies())
      .filter((c) => c.listing && c.listing.status !== 'DELISTED')
      .map(stockView)
      .filter((v) => (!industry || v.industry.code === industry)
        && (!q || v.companyName.toLowerCase().includes(q) || v.ticker.toLowerCase().includes(q)));

    const key = { marketCap: (v) => v._cap, name: (v) => v.companyName, price: (v) => v._price, changeRate: (v) => v._changeBp, volume: (v) => v._volume, turnover: (v) => v._turnover }[sort];
    const dir = order === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      const x = key(a); const y = key(b);
      const cmp = typeof x === 'string' ? x.localeCompare(y, 'ko') : (x < y ? -1 : x > y ? 1 : 0);
      return cmp * dir || a.ticker.localeCompare(b.ticker);
    });
    const total = rows.length;
    rows = rows.slice((page - 1) * pageSize, page * pageSize);
    return { items: rows.map(publicStock), page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async function getStock(tickerRaw) {
    const ticker = str(tickerRaw).trim().toUpperCase();
    if (!/^[A-Z]{2,6}$/.test(ticker)) throw notFound('종목을 찾을 수 없습니다.');
    const c = await store.getCompanyByTicker(ticker);
    if (!c || !c.listing) throw notFound('종목을 찾을 수 없습니다.');
    return detail(c);
  }

  async function listCompanies(query) {
    const industry = str(query.industry).trim().toUpperCase();
    const status = str(query.status).trim().toUpperCase();
    if (status && !['LISTED', 'HALTED', 'DELISTED', 'PENDING'].includes(status)) throw validation('알 수 없는 상장 상태입니다.');
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(60, Math.max(1, parseInt(query.pageSize, 10) || 20));
    const all = (await store.listCompanies()).filter((c) => (!industry || c.industry.code === industry) && (!status || c.listingStatus === status));
    const items = all.slice((page - 1) * pageSize, page * pageSize).map((c) => ({
      id: c.id, companyName: c.companyName, ticker: c.ticker, industry: c.industry.name, country: c.country.name,
      listingStatus: c.listingStatus, financialStatus: c.financialStatus,
    }));
    return { items, page, pageSize, total: all.length, totalPages: Math.max(1, Math.ceil(all.length / pageSize)) };
  }

  async function companyOrThrow(id) {
    if (!UUID_RE.test(str(id))) throw notFound('기업을 찾을 수 없습니다.');
    const c = await store.getCompanyById(id);
    if (!c) throw notFound('기업을 찾을 수 없습니다.');
    return c;
  }
  const getCompany = async (id) => detail(await companyOrThrow(id));
  const getCompanyFinancials = async (id) => ({ financials: (await store.getFinancials((await companyOrThrow(id)).id)).map(financialView) });
  const getCompanyExecutives = async (id) => ({
    executives: (await store.getExecutives((await companyOrThrow(id)).id)).map((e) => ({
      name: e.name, position: e.position, startDate: dateOnly(e.startDate), endDate: dateOnly(e.endDate),
    })),
  });

  return { summary, industries, listStocks, getStock, listCompanies, getCompany, getCompanyFinancials, getCompanyExecutives };
}

module.exports = { createMarketService };
