import { el, vl, bigVl, changeInfo, pnlInfo, skeleton, toast, confirmDialog, newKey, FIN_STATUS, LISTING_STATUS } from '../components/ui.js';
import { get, post } from '../api.js';
import { refreshAccounts } from '../auth.js';
import { go } from '../router.js';

const toBig = (s) => BigInt(String(s).split('.')[0] || '0');

/** 종목 화면: 지금 값 → 내가 가진 주식 → 사기/팔기 → 간단한 회사 소개 */
export async function stockPage(root, ctx) {
  const holder = el('div', {}, skeleton(5));
  root.append(el('main', { class: 'page' },
    el('button', { class: 'btn ghost', type: 'button', style: 'width:auto;min-height:40px;padding:0', onclick: () => go('/market') }, '← 주식 목록'), holder));

  let s; let ob; let pf; let cash;
  const ticker = ctx.params.ticker;
  async function loadAll() {
    [s, ob, pf] = await Promise.all([
      get(`/market/stocks/${encodeURIComponent(ticker)}`), get(`/market/stocks/${encodeURIComponent(ticker)}/orderbook`), get('/portfolio'),
    ]);
    cash = pf.summary.cash;
  }
  try { await loadAll(); } catch (e) {
    holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', type: 'button', onclick: () => go('/market') }, '목록으로')));
    return;
  }
  if (!ctx.isCurrent()) return;

  let side = sessionStorage.getItem('tradeSide') === 'SELL' ? 'SELL' : 'BUY';
  sessionStorage.removeItem('tradeSide');
  let qty = 1;

  const head = el('section', { class: 'card price-hero' });
  const mine = el('section', { class: 'card' });
  const trade = el('section', { class: 'card' });
  const result = el('div', {});
  const chartCard = el('section', { class: 'card' });
  let range = '1h';

  const holding = () => pf.holdings.find((h) => h.ticker === s.ticker) || null;
  const askPrice = () => (ob.asks.length ? toBig(ob.asks[0].price) : null);
  const bidPrice = () => (ob.bids.length ? toBig(ob.bids[0].price) : null);

  function drawHead() {
    const c = changeInfo(s.change, s.changeRate);
    head.replaceChildren(
      el('div', { class: 'small muted' }, `${s.ticker} · ${s.industry.name}`),
      el('h2', { style: 'font-size:22px;margin:4px 0' }, s.companyName, s.status !== 'LISTED' ? el('span', { class: 'badge warn', style: 'margin-left:8px' }, LISTING_STATUS[s.status] || s.status) : null),
      el('div', { class: 'price' }, vl(s.price), el('span', { class: 'small muted' }, ' VL')),
      el('div', { class: `chg ${c.dir}` }, c.text));
  }

  function drawMine() {
    const h = holding();
    if (!h) { mine.replaceChildren(el('h2', {}, '내 주식'), el('div', { class: 'muted' }, '아직 이 주식이 없어요.'), el('div', { class: 'row mt8' }, el('span', {}, '내 돈'), el('span', {}, `${vl(cash)} VL`))); return; }
    const p = pnlInfo(h.unrealizedPnl, h.unrealizedPnlRate);
    mine.replaceChildren(el('h2', {}, '내 주식'),
      el('div', { class: 'row' }, el('span', {}, '가진 개수'), el('span', {}, `${vl(h.quantity)}주`)),
      el('div', { class: 'row' }, el('span', {}, '지금 값'), el('span', {}, `${bigVl(h.value)} VL`)),
      el('div', { class: 'row' }, el('span', {}, '얼마나 벌었나'), el('span', { class: p.dir }, p.text)),
      el('div', { class: 'row' }, el('span', {}, '내 돈'), el('span', {}, `${vl(cash)} VL`)));
  }

  function maxQty() {
    if (side === 'BUY') { const a = askPrice(); return a ? Number(toBig(cash) / a) : 0; }
    const h = holding(); return h ? Number(h.sellableQuantity) : 0;
  }
  const clampQty = (n) => Math.max(1, Math.min(Math.floor(Number(n) || 1), 1000000));

  let refreshSum = () => {};
  function drawTrade() {
    const isBuy = side === 'BUY';
    const priceNow = () => (isBuy ? askPrice() : bidPrice());
    const qtyInput = el('input', { class: 'input qty', inputmode: 'numeric', autocomplete: 'off', value: String(qty), 'aria-label': '몇 주' });
    const sum = el('div', { class: 'tradesum' });
    const hint = el('div', { class: 'hint' });
    const err = el('div', { class: 'err' });
    const go1 = el('button', { class: `btn big ${isBuy ? 'buy' : 'sell'}`, type: 'button' }, isBuy ? '사기' : '팔기');

    const refresh = () => {
      const price = priceNow();
      const max = maxQty();
      qtyInput.value = String(qty);
      hint.textContent = max >= 1 ? (isBuy ? `내 돈으로 최대 ${vl(max)}주까지 살 수 있어요.` : `팔 수 있는 주식: ${vl(max)}주`) : '';
      if (price === null) { sum.textContent = isBuy ? '지금은 팔고 있는 곳이 없어요.' : '지금은 사 주는 곳이 없어요.'; go1.disabled = true; return; }
      const total = price * BigInt(qty);
      sum.replaceChildren(
        el('div', { class: 'row' }, el('span', {}, isBuy ? '한 주 값' : '한 주 받는 돈'), el('span', {}, `${vl(String(price))} VL`)),
        el('div', { class: 'row' }, el('span', {}, isBuy ? '내야 하는 돈 (약)' : '받는 돈 (약)'), el('b', {}, `${vl(String(total))} VL`)));
      go1.disabled = false;
    };
    refreshSum = refresh; // 가격이 바뀌면 자동으로 다시 계산
    const set = (n) => { qty = clampQty(n); refresh(); };
    qtyInput.addEventListener('input', () => { qtyInput.value = qtyInput.value.replace(/\D/g, ''); qty = clampQty(qtyInput.value); err.textContent = ''; refresh(); });
    qtyInput.addEventListener('blur', () => { qtyInput.value = String(qty); });

    go1.addEventListener('click', () => {
      err.textContent = '';
      const price = priceNow();
      const max = maxQty();
      if (price === null) return;
      if (isBuy && max < 1) { err.textContent = '돈이 모자라요. 한 주도 살 수 없어요.'; return; }
      if (isBuy && qty > max) { err.textContent = `돈이 모자라요. 지금은 최대 ${vl(max)}주까지 살 수 있어요.`; return; }
      if (!isBuy && max < 1) { err.textContent = '팔 수 있는 주식이 없어요.'; return; }
      if (!isBuy && qty > max) { err.textContent = `팔 수 있는 건 최대 ${vl(max)}주예요.`; return; }
      const key = newKey();
      const total = price * BigInt(qty);
      confirmDialog({
        title: isBuy ? `${s.companyName} ${vl(qty)}주를 살까요?` : `${s.companyName} ${vl(qty)}주를 팔까요?`,
        confirmText: isBuy ? '살게요' : '팔게요',
        rows: [[isBuy ? '내야 하는 돈 (약)' : '받는 돈 (약)', `${vl(String(total))} VL`], ['지금 내 돈', `${vl(cash)} VL`]],
        onConfirm: async () => {
          const r = await post('/market/orders', { ticker: s.ticker, side, type: 'MARKET', quantity: String(qty) }, key);
          await Promise.all([loadAll(), refreshAccounts()]);
          drawHead(); drawMine(); qty = 1; drawTrade();
          showResult(r, isBuy);
        },
      });
    });

    trade.replaceChildren(
      el('div', { class: 'sidetabs' },
        el('button', { type: 'button', class: `buy ${isBuy ? 'on' : ''}`, onclick: () => { side = 'BUY'; qty = 1; result.replaceChildren(); drawTrade(); } }, '사기'),
        el('button', { type: 'button', class: `sell ${!isBuy ? 'on' : ''}`, onclick: () => { side = 'SELL'; qty = 1; result.replaceChildren(); drawTrade(); } }, '팔기')),
      el('div', { class: 'small muted', style: 'margin:14px 0 6px' }, isBuy ? '몇 주 살까요?' : '몇 주 팔까요?'),
      el('div', { class: 'stepper' },
        el('button', { type: 'button', class: 'step', 'aria-label': '하나 줄이기', onclick: () => set(qty - 1) }, '−'),
        qtyInput,
        el('button', { type: 'button', class: 'step', 'aria-label': '하나 늘리기', onclick: () => set(qty + 1) }, '+')),
      el('div', { class: 'chips', style: 'margin-top:10px' },
        [5, 10, 50].map((n) => el('button', { type: 'button', class: 'chip', onclick: () => set(qty + n) }, `+${n}`)),
        el('button', { type: 'button', class: 'chip', onclick: () => set(maxQty()) }, isBuy ? '살 수 있는 만큼' : '전부')),
      sum, err, go1, hint);
    refresh();
  }

  function showResult(r, isBuy) {
    const n = r.order.filledQuantity;
    const partial = r.order.status !== 'FILLED';
    result.replaceChildren(el('div', { class: 'card done' },
      el('div', { class: 'check' }, '✓'),
      el('h2', { style: 'margin:6px 0 10px' }, partial ? `${vl(n)}주만 ${isBuy ? '샀어요' : '팔았어요'}` : `${vl(n)}주를 ${isBuy ? '샀어요!' : '팔았어요!'}`),
      el('div', { style: 'text-align:left' },
        el('div', { class: 'row' }, el('span', {}, '한 주 평균'), el('span', {}, `${vl(r.order.averageFillPrice)} VL`)),
        el('div', { class: 'row' }, el('span', {}, '지금 내 돈'), el('span', {}, `${vl(r.balance.available)} VL`))),
      partial ? el('div', { class: 'hint' }, '나머지는 지금 거래할 수 있는 양이 모자라서 못 했어요.') : null));
    toast(isBuy ? '샀어요!' : '팔았어요!', 'ok');
  }


  async function drawChart() {
    let d;
    try { d = await get(`/market/stocks/${encodeURIComponent(ticker)}/chart`, { range }); } catch { return; }
    const pts = d.candles.map((c) => Number(c.close));
    const chips = el('div', { class: 'chips' }, [['1h', '1시간'], ['1d', '하루']].map(([k, label]) =>
      el('button', { type: 'button', class: `chip ${range === k ? 'on' : ''}`, onclick: () => { range = k; drawChart(); } }, label)));
    let body;
    if (pts.length < 2) {
      body = el('div', { class: 'empty' }, '곧 그래프가 그려져요. (몇 초마다 가격이 바뀌어요)');
    } else {
      const min = Math.min(...pts); const max = Math.max(...pts); const span = max - min || 1;
      const W = 300; const H = 90;
      const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * W).toFixed(1)},${(H - 6 - ((v - min) / span) * (H - 12)).toFixed(1)}`).join(' ');
      const up = pts[pts.length - 1] >= pts[0];
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'spark'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', '가격 그래프');
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      line.setAttribute('points', xy); line.setAttribute('fill', 'none'); line.setAttribute('stroke', up ? '#E34B4B' : '#2878D0'); line.setAttribute('stroke-width', '2.5'); line.setAttribute('stroke-linejoin', 'round'); line.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(line);
      body = el('div', {}, svg, el('div', { class: 'row small' }, el('span', {}, '가장 쌌을 때'), el('span', {}, `${vl(String(min))} VL`)), el('div', { class: 'row small' }, el('span', {}, '가장 비쌌을 때'), el('span', {}, `${vl(String(max))} VL`)));
    }
    chartCard.replaceChildren(el('h2', {}, '가격이 어떻게 움직였나요?'), chips, body);
  }

  // 가격은 몇 초마다 스스로 바뀐다 → 화면도 자동으로 새로 고친다 (이 화면을 벗어나면 멈춘다)
  const timer = setInterval(async () => {
    if (!ctx.isCurrent()) { clearInterval(timer); return; }
    if (document.hidden) return;
    try { await loadAll(); drawHead(); drawMine(); refreshSum(); drawChart(); } catch { /* 다음 번에 다시 */ }
  }, 5000);

  drawHead(); drawMine(); drawTrade(); drawChart();
  holder.replaceChildren(head, chartCard, mine, trade, result,
    el('section', { class: 'card' }, el('h2', {}, '이 회사는 어떤 곳이에요?'),
      el('p', { class: 'desc' }, s.company.description),
      el('div', { class: 'mt16' },
        el('div', { class: 'row' }, el('span', {}, '하는 일'), el('span', {}, s.industry.name)),
        el('div', { class: 'row' }, el('span', {}, '사장님'), el('span', {}, s.company.ceo ? s.company.ceo.name : '-')),
        el('div', { class: 'row' }, el('span', {}, '요즘 상태'), el('span', {}, FIN_STATUS[s.company.financialStatus] || s.company.financialStatus)))));
}
