import { el, vl, bigVl, pnlInfo, skeleton, fmtDate } from '../components/ui.js';
import { get } from '../api.js';
import { go } from '../router.js';

/** 내 주식: 합계 + 가진 주식(눌러서 팔기) + 내 거래 */
export async function portfolioPage(root, ctx) {
  const holder = el('div', {}, skeleton(4));
  root.append(el('main', { class: 'page' }, el('h2', { style: 'margin-bottom:12px' }, '내 자산'), holder));
  try {
    const [pf, tx] = await Promise.all([get('/portfolio'), get('/portfolio/transactions', { pageSize: 10 })]);
    if (!ctx.isCurrent()) return;
    const sm = pf.summary;
    const p = pnlInfo(sm.unrealizedPnl, sm.unrealizedPnlRate);
    holder.replaceChildren(
      el('section', { class: 'card hero' },
        el('div', { class: 'label' }, '내 전체 재산 (VL)'),
        el('div', { class: 'amount' }, vl(sm.totalAssets)),
        el('div', { class: 'acct' }, `내 돈 ${vl(sm.cash)} · 주식 ${bigVl(sm.stockValue)}`)),
      el('section', { class: 'card' },
        el('div', { class: 'row' }, el('span', {}, '주식으로 번 돈 / 잃은 돈'), el('span', { class: p.dir }, p.text))),
      el('section', { class: 'card' }, el('h2', {}, '내가 가진 주식'),
        pf.holdings.length
          ? el('ul', { class: 'stocklist' }, pf.holdings.map((h) => {
            const hp = pnlInfo(h.unrealizedPnl, h.unrealizedPnlRate);
            return el('li', { class: 'stockrow', onclick: () => go(`/stock/${h.ticker}`) },
              el('div', {}, el('div', { class: 'nm' }, h.companyName), el('div', { class: 'sub' }, `${vl(h.quantity)}주 · ${h.ticker}`)),
              el('div', { class: 'px' }, el('b', {}, `${bigVl(h.value)} VL`), el('div', { class: `chg ${hp.dir}` }, hp.text),
                el('button', { class: 'chip', type: 'button', style: 'margin-top:6px', onclick: (e) => { e.stopPropagation(); sessionStorage.setItem('tradeSide', 'SELL'); go(`/stock/${h.ticker}`); } }, '팔기')));
          }))
          : el('div', { class: 'empty' }, '아직 가진 주식이 없어요.'),
        el('button', { class: 'btn mt16', type: 'button', onclick: () => go('/market') }, '주식 사러 가기')),
      el('section', { class: 'card' }, el('h2', {}, '내 거래'),
        tx.items.length
          ? el('ul', { class: 'txlist' }, tx.items.map((t) => el('li', { class: 'txitem' },
            el('div', {}, el('div', { class: 't1' }, `${t.companyName} ${vl(t.quantity)}주 ${t.side === 'BUY' ? '샀어요' : '팔았어요'}`), el('div', { class: 't2' }, `${fmtDate(t.executedAt)} · 한 주 ${vl(t.price)} VL`)),
            el('div', { class: 'amt' }, `${t.side === 'BUY' ? '-' : '+'}${vl(t.total)}`))))
          : el('div', { class: 'empty' }, '아직 거래가 없어요.')));
  } catch (e) {
    if (ctx.isCurrent()) holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', type: 'button', onclick: () => go('/portfolio') }, '다시 시도')));
  }
}
