import { el, vl, bigVl, changeInfo, skeleton, fmtDate, FIN_STATUS, LISTING_STATUS } from '../components/ui.js';
import { get } from '../api.js';
import { go } from '../router.js';

const row = (k, v) => el('div', { class: 'row' }, el('span', {}, k), el('span', {}, v));

export async function stockPage(root, ctx) {
  const holder = el('div', {}, skeleton(5));
  root.append(el('main', { class: 'page' },
    el('button', { class: 'btn ghost', type: 'button', style: 'width:auto;min-height:40px;padding:0', onclick: () => go('/market') }, '← 시장으로'), holder));
  try {
    const s = await get(`/market/stocks/${encodeURIComponent(ctx.params.ticker)}`);
    if (!ctx.isCurrent()) return;
    const c = changeInfo(s.change, s.changeRate);
    const fin = s.financials[0];
    const m = s.metrics;
    holder.replaceChildren(
      el('section', { class: 'card price-hero' },
        el('div', { class: 'small muted' }, `${s.ticker} · ${s.industry.name} · ${s.country.name}`),
        el('h2', { style: 'font-size:20px;margin:4px 0' }, s.companyName, ' ', el('span', { class: `badge ${s.status === 'LISTED' ? 'ok' : 'warn'}` }, LISTING_STATUS[s.status] || s.status)),
        el('div', { class: 'price' }, `${vl(s.price)} `, el('span', { class: 'small muted' }, 'VL')),
        el('div', { class: `chg ${c.dir}` }, c.text, el('span', { class: 'muted small' }, '  전일 대비')),
        el('div', { class: 'two mt16' },
          el('button', { class: 'btn buy', type: 'button', disabled: true }, '매수'),
          el('button', { class: 'btn sell', type: 'button', disabled: true }, '매도')),
        el('div', { class: 'hint' }, '주문 기능은 다음 단계(PHASE 3)에서 열립니다. 지금은 종목과 기업 정보를 볼 수 있어요.')),
      el('section', { class: 'card' }, el('h2', {}, '시장 정보'),
        row('시가총액', `${bigVl(s.marketCap)} VL`), row('발행 주식 수', `${vl(`${s.sharesOutstanding}`).replace(/\.00$/, '')} 주`),
        row('전일 종가', `${vl(s.previousClose)} VL`), row('상장일', fmtDate(s.listedAt).slice(0, 10))),
      el('section', { class: 'card' }, el('h2', {}, '기업 소개'),
        el('p', { class: 'desc' }, s.company.description),
        el('div', { class: 'mt16' }, row('CEO', s.company.ceo ? `${s.company.ceo.name}${s.company.ceo.since ? ` (${s.company.ceo.since.slice(0, 4)}년 취임)` : ''}` : '-'),
          row('설립일', s.company.foundedAt), row('경영 상태', FIN_STATUS[s.company.financialStatus] || s.company.financialStatus),
          row('신용등급', s.company.creditRating), row('평판', `${s.company.reputation} / 100`))),
      fin ? el('section', { class: 'card' }, el('h2', {}, `재무 정보 (${fin.period}년)`),
        row('매출', `${bigVl(fin.revenue)} VL`), row('영업이익', `${bigVl(fin.operatingIncome)} VL`), row('순이익', `${bigVl(fin.netIncome)} VL`),
        row('총자산', `${bigVl(fin.totalAssets)} VL`), row('총부채', `${bigVl(fin.totalDebt)} VL`)) : null,
      m ? el('section', { class: 'card' }, el('h2', {}, '투자 지표'),
        row('매출 성장률', m.revenueGrowth === null ? '-' : `${m.revenueGrowth}%`), row('영업이익률', `${m.operatingMargin}%`), row('부채비율', `${m.debtRatio}%`),
        row('주당순이익(EPS)', `${vl(m.eps)} VL`), row('주가수익비율(PER)', m.per === null ? '적자 (계산 불가)' : `${m.per}배`)) : null);
  } catch (e) {
    if (ctx.isCurrent()) holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', type: 'button', onclick: () => go('/market') }, '시장으로 돌아가기')));
  }
}
