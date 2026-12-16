import { el, vl, bigVl, pnlInfo, skeleton, fmtDate, ORDER_STATUS, confirmDialog, toast, intStr } from '../components/ui.js';
import { get, post } from '../api.js';
import { go } from '../router.js';

const grid = (pairs) => el('div', { class: 'sumgrid' }, pairs.map(([k, v, cls]) => el('div', {}, el('div', { class: 'k' }, k), el('div', { class: `v ${cls || ''}` }, v))));

export function portfolioPage(root, ctx) {
  let tab = sessionStorage.getItem('pfTab') || 'holdings';
  const tabs = el('div', { class: 'tabs', role: 'tablist' });
  const body = el('div', {});
  const TABS = [['holdings', '보유'], ['orders', '주문'], ['trades', '체결']];
  const drawTabs = () => tabs.replaceChildren(...TABS.map(([k, l]) => el('button', { type: 'button', class: tab === k ? 'on' : '', onclick: () => { tab = k; sessionStorage.setItem('pfTab', k); drawTabs(); load(); } }, l)));

  async function holdings() {
    body.replaceChildren(skeleton(4));
    const d = await get('/portfolio');
    if (!ctx.isCurrent()) return;
    const sm = d.summary; const un = pnlInfo(sm.unrealizedPnl, sm.unrealizedPnlRate); const day = pnlInfo(sm.todayPnl, null);
    body.replaceChildren(
      el('section', { class: 'card hero' }, el('div', { class: 'label' }, '총 자산 (VL)'), el('div', { class: 'amount' }, vl(sm.totalAssets)),
        el('div', { class: 'acct' }, `현금 ${vl(sm.cash)} · 주식 ${bigVl(sm.stockValue)}`)),
      el('section', { class: 'card' }, grid([
        ['주식 평가금액', `${bigVl(sm.stockValue)} VL`], ['주문 예약금', `${vl(sm.reservedCash)} VL`],
        ['평가손익', un.text, un.dir], ['오늘 손익(전일 종가 대비)', day.text, day.dir],
        ['실현손익', pnlInfo(sm.realizedPnl, null).text, pnlInfo(sm.realizedPnl, null).dir], ['투자 원금', `${bigVl(sm.costBasis)} VL`]])),
      el('section', { class: 'card', style: 'padding:8px 16px' }, el('h2', { style: 'padding-top:12px' }, '보유 종목'),
        d.holdings.length
          ? el('ul', { class: 'stocklist' }, d.holdings.map((h) => {
            const p = pnlInfo(h.unrealizedPnl, h.unrealizedPnlRate);
            return el('li', { class: 'stockrow', role: 'link', tabindex: '0', onclick: () => go(`/stock/${h.ticker}`) },
              el('div', {}, el('div', { class: 'nm' }, h.companyName), el('div', { class: 'sub' }, `${h.ticker} · ${intStr(h.quantity)}주 · 평균 ${vl(h.averageCost)}`)),
              el('div', { class: 'px' }, el('b', {}, `${bigVl(h.value)}`), el('div', { class: `chg ${p.dir}` }, p.text), el('div', { class: 'sub' }, `현재가 ${vl(h.currentPrice)}`)));
          }))
          : el('div', { class: 'empty' }, '보유 중인 종목이 없어요.', el('div', { class: 'mt16' }, el('button', { class: 'btn', type: 'button', onclick: () => go('/market') }, '시장 둘러보기')))));
  }

  async function orders() {
    let filter = sessionStorage.getItem('orderFilter') || 'open'; let page = 1;
    const chips = el('div', { class: 'chips' }); const list = el('div', {}); const more = el('button', { class: 'btn secondary mt16', type: 'button', style: 'display:none' }, '더 보기');
    const FILTERS = [['open', '미체결'], ['closed', '종료'], ['all', '전체']];
    const drawChips = () => chips.replaceChildren(...FILTERS.map(([v, l]) => el('button', { class: `chip ${filter === v ? 'on' : ''}`, type: 'button', onclick: () => { filter = v; sessionStorage.setItem('orderFilter', v); drawChips(); fetchPage(true); } }, l)));
    const item = (o) => el('div', { class: 'openorder' },
      el('div', {}, el('div', { style: 'font-weight:600' }, `${o.companyName} · ${o.side === 'BUY' ? '매수' : '매도'}`),
        el('div', { class: 'small muted' }, `${o.type === 'MARKET' ? '시장가' : `지정가 ${vl(o.limitPrice)}`} · ${intStr(o.filledQuantity)}/${intStr(o.quantity)}주 · ${ORDER_STATUS[o.status]}`),
        el('div', { class: 'small muted' }, `${fmtDate(o.createdAt)}${o.averageFillPrice ? ` · 평균 체결가 ${vl(o.averageFillPrice)}` : ''}`)),
      o.cancelable ? el('button', { class: 'btn secondary mini', type: 'button', onclick: () => cancel(o) }, '취소') : null);
    function cancel(o) {
      confirmDialog({ title: '주문을 취소할까요?', confirmText: '주문 취소',
        rows: [['종목', `${o.companyName} (${o.ticker})`], ['구분', o.side === 'BUY' ? '매수' : '매도'], ['남은 수량', `${intStr(o.remainingQuantity)}주`], ['가격', o.limitPrice ? `${vl(o.limitPrice)} VL` : '시장가']],
        onConfirm: async () => { await post(`/market/orders/${o.id}/cancel`); toast('주문을 취소했어요', 'ok'); fetchPage(true); } });
    }
    async function fetchPage(reset) {
      if (reset) { page = 1; list.replaceChildren(skeleton(3)); more.style.display = 'none'; }
      try {
        const d = await get('/market/orders', { status: filter, page, pageSize: 15 });
        if (!ctx.isCurrent()) return;
        if (reset) list.replaceChildren();
        d.items.forEach((o) => list.append(item(o)));
        if (reset && !d.items.length) list.append(el('div', { class: 'empty' }, '주문이 없어요.'));
        more.style.display = page < d.totalPages ? 'block' : 'none';
      } catch (e) { list.replaceChildren(el('div', { class: 'err' }, e.message)); }
    }
    more.addEventListener('click', () => { page += 1; fetchPage(false); });
    body.replaceChildren(chips, el('div', { class: 'card' }, list), more);
    drawChips(); await fetchPage(true);
  }

  async function trades() {
    body.replaceChildren(skeleton(4));
    const d = await get('/portfolio/transactions', { pageSize: 30 });
    if (!ctx.isCurrent()) return;
    body.replaceChildren(el('div', { class: 'card' }, d.items.length
      ? el('ul', { class: 'txlist' }, d.items.map((t) => el('li', { class: 'txitem' },
        el('div', {}, el('div', { class: 't1' }, `${t.companyName} ${t.side === 'BUY' ? '매수' : '매도'}`), el('div', { class: 't2' }, `${fmtDate(t.executedAt)} · ${intStr(t.quantity)}주 @ ${vl(t.price)}${t.fee !== '0.00' ? ` · 수수료 ${vl(t.fee)}` : ''}`)),
        el('div', { class: `amt ${t.side === 'SELL' ? 'in' : ''}` }, `${t.side === 'SELL' ? '+' : '-'}${vl(t.total)}`))))
      : el('div', { class: 'empty' }, '체결 내역이 없어요.')));
  }

  async function load() {
    try { await (tab === 'orders' ? orders() : tab === 'trades' ? trades() : holdings()); }
    catch (e) { if (ctx.isCurrent()) body.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', type: 'button', onclick: () => go('/portfolio') }, '다시 시도'))); }
  }
  root.append(el('main', { class: 'page' }, el('h2', { style: 'margin-bottom:12px' }, '내 자산'), tabs, body));
  drawTabs(); load();
}
