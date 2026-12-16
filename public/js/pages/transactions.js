import { el, vl, fmtDate, skeleton } from '../components/ui.js';
import { get } from '../api.js';

const TYPE_LABEL = { GRANT: '가입 지급금', DEPOSIT: '입금', WITHDRAWAL: '출금', TRANSFER: '송금' };

export function txRow(it) {
  const title = it.type === 'TRADE'
    ? `주식 ${it.direction === 'OUT' ? '매수' : '매도'}`
    : it.type === 'TRANSFER'
    ? (it.direction === 'OUT' ? `${it.counterparty}님에게 송금` : `${it.counterparty}님이 송금`)
    : TYPE_LABEL[it.type] || it.type;
  const detail = it.type === 'TRADE' ? it.description.replace(/^체결 /, '') : it.memo;
  const sub = [fmtDate(it.createdAt), detail].filter(Boolean).join(' · ');
  const fee = it.direction === 'OUT' && it.fee !== '0.00' ? ` (수수료 ${vl(it.fee)})` : '';
  return el('li', { class: 'txitem' },
    el('div', {}, el('div', { class: 't1' }, title), el('div', { class: 't2' }, sub + fee)),
    el('div', {}, el('div', { class: `amt ${it.direction === 'IN' ? 'in' : ''}` }, `${it.direction === 'IN' ? '+' : ''}${vl(it.delta)}`),
      it.balanceAfter !== null ? el('div', { class: 'bal' }, `잔액 ${vl(it.balanceAfter)}`) : null));
}

export function transactionsPage(root, ctx) {
  const FILTERS = [['', '전체'], ['TRANSFER', '송금'], ['TRADE', '주식'], ['GRANT', '지급']];
  let type = '';
  let page = 1;
  const list = el('ul', { class: 'txlist' });
  const status = el('div', {}, skeleton(5));
  const more = el('button', { class: 'btn secondary mt16', type: 'button', style: 'display:none' }, '더 보기');
  const chips = el('div', { class: 'chips' });

  const drawChips = () => chips.replaceChildren(...FILTERS.map(([v, label]) =>
    el('button', { class: `chip ${type === v ? 'on' : ''}`, type: 'button', onclick: () => { type = v; load(true); drawChips(); } }, label)));

  async function load(reset) {
    if (reset) { page = 1; list.replaceChildren(); status.replaceChildren(skeleton(3)); more.style.display = 'none'; }
    try {
      const d = await get('/bank/transactions', { type, page, pageSize: 20 });
      if (!ctx.isCurrent()) return;
      status.replaceChildren();
      d.items.forEach((it) => list.append(txRow(it)));
      if (reset && !d.items.length) status.replaceChildren(el('div', { class: 'empty' }, '거래 내역이 없습니다.'));
      more.style.display = page < d.totalPages ? 'block' : 'none';
    } catch (e) {
      status.replaceChildren(el('div', { class: 'err' }, e.message));
    }
  }
  more.addEventListener('click', () => { page += 1; load(false); });
  drawChips();
  root.append(el('main', { class: 'page' }, el('h2', { style: 'margin-bottom:12px' }, '거래 내역'), chips, el('div', { class: 'card' }, list, status), more));
  load(true);
}
