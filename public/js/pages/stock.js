import { el, vl, bigVl, changeInfo, skeleton, fmtDate, FIN_STATUS, LISTING_STATUS, ORDER_STATUS, confirmDialog, newKey, toast, toCents, centsToStr, feeCents, intStr } from '../components/ui.js';
import { get, post } from '../api.js';
import { go } from '../router.js';
import { refreshAccounts } from '../auth.js';

const row = (k, v) => el('div', { class: 'row' }, el('span', {}, k), el('span', {}, v));
const cents = (s) => { const [i, f = ''] = String(s).split('.'); return BigInt(i) * 100n + BigInt(f.padEnd(2, '0').slice(0, 2)); };
const RANGES = [['1h', '1시간'], ['1d', '1일'], ['1w', '1주'], ['1m', '1개월'], ['3m', '3개월'], ['6m', '6개월'], ['1y', '1년'], ['all', '전체']];

/** 종가 기반 선 차트 (SVG). 캔들이 2개 미만이면 안내 문구 */
function drawChart(box, d) {
  box.replaceChildren();
  const pts = d.candles.map((c) => ({ t: new Date(c.time), p: Number(c.close), v: Number(c.volume) }));
  if (pts.length < 2) { box.append(el('div', { class: 'empty' }, '체결 데이터가 아직 부족해요. 거래가 쌓이면 차트가 그려집니다.')); return; }
  const W = 320; const H = 130; const padX = 4; const padY = 14;
  const ps = pts.map((x) => x.p);
  const lo = Math.min(...ps); const hi = Math.max(...ps); const span = hi - lo || 1;
  const x = (i) => padX + (i * (W - padX * 2)) / (pts.length - 1);
  const y = (p) => padY + (1 - (p - lo) / span) * (H - padY * 2);
  const line = pts.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q.p).toFixed(1)}`).join(' ');
  const up = pts[pts.length - 1].p >= pts[0].p;
  const color = up ? 'var(--up)' : 'var(--down)';
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '가격 차트');
  const mk = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text) n.textContent = text; return n; };
  svg.append(mk('path', { d: `${line} L${x(pts.length - 1)},${H - padY} L${x(0)},${H - padY} Z`, fill: color, opacity: '0.08' }));
  svg.append(mk('path', { d: line, fill: 'none', stroke: color, 'stroke-width': '2', 'stroke-linejoin': 'round' }));
  svg.append(mk('text', { x: padX, y: 10, 'font-size': '9', fill: '#8790A0' }, `최고 ${hi.toLocaleString('ko-KR')}`));
  svg.append(mk('text', { x: padX, y: H - 2, 'font-size': '9', fill: '#8790A0' }, `최저 ${lo.toLocaleString('ko-KR')}`));
  box.append(svg, el('div', { class: 'small muted', style: 'display:flex;justify-content:space-between' }, el('span', {}, fmtDate(pts[0].t)), el('span', {}, fmtDate(pts[pts.length - 1].t))));
}

export async function stockPage(root, ctx) {
  const ticker = ctx.params.ticker.toUpperCase();
  const holder = el('div', {}, skeleton(5));
  root.append(el('main', { class: 'page' },
    el('button', { class: 'btn ghost', type: 'button', style: 'width:auto;min-height:40px;padding:0', onclick: () => go('/market') }, '← 시장으로'), holder));

  let s; let book; let cash = '0.00'; let sellable = 0n;
  const priceBox = el('div', {});
  const chartBox = el('div', { class: 'chartbox' }, skeleton(3));
  const bookBox = el('div', {});
  const exBox = el('div', {});
  const myBox = el('div', {});
  const orderBox = el('div', {});
  let range = '1d';

  async function loadBasics() {
    const [stock, accounts, pf] = await Promise.all([get(`/market/stocks/${encodeURIComponent(ticker)}`), refreshAccounts(), get('/portfolio')]);
    s = stock; cash = accounts[0].availableBalance;
    const h = pf.holdings.find((x) => x.ticker === ticker);
    sellable = h ? BigInt(h.sellableQuantity) : 0n;
  }

  function drawPrice() {
    const c = changeInfo(s.change, s.changeRate);
    priceBox.replaceChildren(
      el('div', { class: 'small muted' }, `${s.ticker} · ${s.industry.name} · ${s.country.name}`),
      el('h2', { style: 'font-size:20px;margin:4px 0' }, s.companyName, ' ', el('span', { class: `badge ${s.status === 'LISTED' ? 'ok' : 'warn'}` }, LISTING_STATUS[s.status] || s.status)),
      el('div', { class: 'price' }, `${vl(s.price)} `, el('span', { class: 'small muted' }, 'VL')),
      el('div', { class: `chg ${c.dir}` }, c.text, el('span', { class: 'muted small' }, '  전일 대비')),
      el('div', { class: 'small muted mt8' }, `거래량 ${intStr(s.volume)}주 · 거래대금 ${bigVl(s.turnover)} VL`));
  }

  async function loadBook() {
    book = await get(`/market/stocks/${encodeURIComponent(ticker)}/orderbook`);
    const maxQ = Math.max(1, ...book.asks.map((a) => Number(a.quantity)), ...book.bids.map((b) => Number(b.quantity)));
    const line = (cls) => (lv) => el('tr', { class: cls }, el('td', { class: 'p' }, vl(lv.price)),
      el('td', { class: 'q' }, el('span', { class: 'bar', style: `width:${Math.max(6, (Number(lv.quantity) / maxQ) * 100)}%` }), intStr(lv.quantity)));
    const asks = [...book.asks].reverse().map(line('ask'));
    const bids = book.bids.map(line('bid'));
    bookBox.replaceChildren(el('table', { class: 'book' }, el('tbody', {},
      asks.length ? asks : el('tr', {}, el('td', { colspan: '2', class: 'muted center' }, '매도 호가 없음')),
      el('tr', { class: 'mid' }, el('td', { colspan: '2' }, `현재가 ${vl(book.lastPrice)}`)),
      bids.length ? bids : el('tr', {}, el('td', { colspan: '2', class: 'muted center' }, '매수 호가 없음')))),
    el('div', { class: 'hint' }, `호가 단위 ${vl(book.rules.tick)} VL · 수량은 주 단위`));
  }

  async function loadExecutions() {
    const d = await get(`/market/stocks/${encodeURIComponent(ticker)}/executions`, { limit: 10 });
    exBox.replaceChildren(d.items.length
      ? el('ul', { class: 'txlist' }, d.items.map((e) => el('li', { class: 'txitem' }, el('div', {}, el('div', { class: 't1' }, `${vl(e.price)} VL`), el('div', { class: 't2' }, fmtDate(e.executedAt))), el('div', { class: 'amt' }, `${intStr(e.quantity)}주`))))
      : el('div', { class: 'empty' }, '아직 체결 내역이 없어요.'));
  }

  async function loadChart() {
    const d = await get(`/market/stocks/${encodeURIComponent(ticker)}/chart`, { range });
    drawChart(chartBox, d);
  }

  async function loadMyOrders() {
    const d = await get('/market/orders', { status: 'open', ticker, pageSize: 20 });
    myBox.replaceChildren(d.items.length
      ? el('div', {}, d.items.map((o) => el('div', { class: 'openorder' },
        el('div', {}, el('div', { class: 't1', style: 'font-weight:600' }, `${o.side === 'BUY' ? '매수' : '매도'} ${intStr(o.remainingQuantity)}주 @ ${vl(o.limitPrice)}`),
          el('div', { class: 'small muted' }, `${ORDER_STATUS[o.status]} · ${intStr(o.filledQuantity)}/${intStr(o.quantity)}주 체결`)),
        el('button', { class: 'btn secondary mini', type: 'button', onclick: () => cancel(o) }, '취소'))))
      : el('div', { class: 'empty' }, '이 종목의 미체결 주문이 없어요.'));
  }

  function cancel(o) {
    confirmDialog({
      title: '주문을 취소할까요?', confirmText: '주문 취소',
      rows: [['구분', o.side === 'BUY' ? '매수' : '매도'], ['수량', `${intStr(o.remainingQuantity)}주`], ['가격', `${vl(o.limitPrice)} VL`]],
      onConfirm: async () => { await post(`/market/orders/${o.id}/cancel`); toast('주문을 취소했어요', 'ok'); await refreshAll(); },
    });
  }

  function drawOrderForm() {
    let side = 'BUY'; let type = 'MARKET';
    const qty = el('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', placeholder: '수량 (주)' });
    const px = el('input', { class: 'input', inputmode: 'decimal', autocomplete: 'off', placeholder: '가격 (VL)', value: vl(s.price).replace(/,/g, '') });
    const pxField = el('label', { class: 'field' }, el('span', {}, '주문 가격 (VL)'), px);
    const info = el('div', { class: 'hint' }); const err = el('div', { class: 'err' });
    const sideSeg = el('div', { class: 'seg side' }); const typeSeg = el('div', { class: 'seg' });
    const submit = el('button', { class: 'btn buy', type: 'button' }, '매수하기');

    const bestOpposite = () => { const lv = side === 'BUY' ? book.asks[0] : book.bids[0]; return lv ? cents(lv.price) : null; };
    const calc = () => {
      const q = /^\d{1,10}$/.test(qty.value.trim()) ? BigInt(qty.value.trim()) : null;
      const rate = book.rules.feeRate;
      let p = type === 'LIMIT' ? toCents(px.value) : bestOpposite();
      if (!q || !p) { info.textContent = side === 'BUY' ? `주문 가능 현금 ${vl(cash)} VL` : `매도 가능 ${intStr(String(sellable))}주`; return null; }
      const amt = q * p; const fee = feeCents(amt, rate);
      info.textContent = `${type === 'MARKET' ? '예상 ' : ''}주문금액 ${vl(centsToStr(amt))} VL · 수수료 ${vl(centsToStr(fee))} VL · ${side === 'BUY' ? `주문 가능 현금 ${vl(cash)}` : `매도 가능 ${intStr(String(sellable))}주`}`;
      return { q, p, amt, fee };
    };
    const draw = () => {
      sideSeg.replaceChildren(el('button', { type: 'button', class: side === 'BUY' ? 'on buy' : '', onclick: () => { side = 'BUY'; draw(); } }, '매수'),
        el('button', { type: 'button', class: side === 'SELL' ? 'on sell' : '', onclick: () => { side = 'SELL'; draw(); } }, '매도'));
      typeSeg.replaceChildren(el('button', { type: 'button', class: type === 'MARKET' ? 'on' : '', onclick: () => { type = 'MARKET'; draw(); } }, '시장가'),
        el('button', { type: 'button', class: type === 'LIMIT' ? 'on' : '', onclick: () => { type = 'LIMIT'; draw(); } }, '지정가'));
      pxField.style.display = type === 'LIMIT' ? 'block' : 'none';
      submit.className = `btn ${side === 'BUY' ? 'buy' : 'sell'}`; submit.textContent = side === 'BUY' ? '매수하기' : '매도하기';
      err.textContent = ''; calc();
    };
    [qty, px].forEach((i) => i.addEventListener('input', calc));

    submit.addEventListener('click', () => {
      err.textContent = '';
      if (book.rules.marketStatus !== 'OPEN') { err.textContent = '지금은 거래할 수 없는 시간입니다. (시장 정지)'; return; }
      if (book.rules.listingStatus !== 'LISTED') { err.textContent = '거래가 정지된 종목입니다.'; return; }
      const q = /^\d{1,10}$/.test(qty.value.trim()) ? BigInt(qty.value.trim()) : null;
      if (!q || q < 1n) { err.textContent = '수량을 1 이상의 정수로 입력해 주세요.'; return; }
      let limitPrice;
      if (type === 'LIMIT') {
        const p = toCents(px.value);
        if (p === null) { err.textContent = '가격을 올바르게 입력해 주세요.'; return; }
        limitPrice = centsToStr(p);
        if (p < cents(book.rules.priceLow) || p > cents(book.rules.priceHigh)) { err.textContent = `가격은 ${vl(book.rules.priceLow)} ~ ${vl(book.rules.priceHigh)} VL 범위여야 합니다.`; return; }
        if (p % cents(book.rules.tick) !== 0n) { err.textContent = `호가 단위(${vl(book.rules.tick)} VL)에 맞는 가격을 입력해 주세요.`; return; }
      }
      if (side === 'SELL' && q > sellable) { err.textContent = `매도 가능 수량(${intStr(String(sellable))}주)을 넘을 수 없어요.`; return; }
      const c = calc();
      const rows = [['종목', `${s.companyName} (${s.ticker})`], ['구분', `${side === 'BUY' ? '매수' : '매도'} · ${type === 'MARKET' ? '시장가' : '지정가'}`], ['수량', `${intStr(String(q))}주`]];
      if (type === 'LIMIT') rows.push(['주문 가격', `${vl(limitPrice)} VL`]);
      else if (c) rows.push(['예상 체결가', `${vl(centsToStr(c.p))} VL (최우선 호가 기준)`]);
      if (c) rows.push([type === 'MARKET' ? '예상 금액' : '주문 금액', `${vl(centsToStr(c.amt))} VL`], ['예상 수수료', `${vl(centsToStr(c.fee))} VL`]);
      const key = newKey();
      confirmDialog({
        title: `${side === 'BUY' ? '매수' : '매도'} 주문을 접수할까요?`, confirmText: side === 'BUY' ? '매수' : '매도', rows,
        onConfirm: async () => {
          const body = { ticker, side, type, quantity: String(q), ...(type === 'LIMIT' ? { limitPrice } : {}) };
          const r = await post('/market/orders', body, key);
          const o = r.order;
          const filled = Number(o.filledQuantity);
          toast(o.status === 'FILLED' ? `${intStr(o.filledQuantity)}주 체결 (평균 ${vl(o.averageFillPrice)} VL)`
            : filled > 0 ? `${intStr(o.filledQuantity)}주 체결, ${o.status === 'CANCELLED' ? '나머지는 취소됐어요' : '나머지는 대기 중이에요'}`
              : '주문이 접수되어 호가에 올라갔어요', 'ok');
          qty.value = '';
          await refreshAll();
        },
      });
    });

    orderBox.replaceChildren(el('h2', {}, '주문'), sideSeg, typeSeg,
      el('label', { class: 'field' }, el('span', {}, '수량 (주)'), qty), pxField, info, err, el('div', { class: 'mt8' }, submit));
    draw();
    orderBox._redraw = calc;
  }

  async function refreshAll() {
    await loadBasics();
    drawPrice();
    await Promise.all([loadBook(), loadExecutions(), loadChart(), loadMyOrders()]);
    if (orderBox._redraw) orderBox._redraw();
  }

  try {
    await loadBasics();
    if (!ctx.isCurrent()) return;
    await loadBook();
    drawPrice();
    const fin = s.financials[0]; const m = s.metrics;
    const rangeChips = el('div', { class: 'chips scroll' });
    const drawRanges = () => rangeChips.replaceChildren(...RANGES.map(([v, l]) => el('button', { class: `chip ${range === v ? 'on' : ''}`, type: 'button', onclick: () => { range = v; drawRanges(); loadChart().catch(() => {}); } }, l)));
    drawRanges();
    holder.replaceChildren(
      el('section', { class: 'card price-hero' }, priceBox),
      el('section', { class: 'card' }, el('h2', {}, '차트'), rangeChips, chartBox),
      el('section', { class: 'card' }, orderBox),
      el('section', { class: 'card' }, el('h2', {}, '호가'), bookBox),
      el('section', { class: 'card' }, el('h2', {}, '내 미체결 주문'), myBox),
      el('section', { class: 'card' }, el('h2', {}, '최근 체결'), exBox),
      el('section', { class: 'card' }, el('h2', {}, '시장 정보'),
        row('시가총액', `${bigVl(s.marketCap)} VL`), row('발행 주식 수', `${intStr(s.sharesOutstanding)} 주`),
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
    drawOrderForm();
    await Promise.all([loadExecutions(), loadChart(), loadMyOrders()]);

    // 5초마다 호가·시세 갱신 (페이지를 벗어나면 중단)
    const timer = setInterval(async () => {
      if (!ctx.isCurrent() || document.hidden) { if (!ctx.isCurrent()) clearInterval(timer); return; }
      try { await loadBasics(); drawPrice(); await Promise.all([loadBook(), loadExecutions()]); if (orderBox._redraw) orderBox._redraw(); } catch { /* 다음 주기에 재시도 */ }
    }, 5000);
  } catch (e) {
    if (ctx.isCurrent()) holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', type: 'button', onclick: () => go('/market') }, '시장으로 돌아가기')));
  }
  void ORDER_STATUS;
}
