import { el, vl, bigVl, pnlInfo, fmtDate, toast, skeleton } from '../components/ui.js';
import { get } from '../api.js';
import { refreshAccounts, primaryAccount } from '../auth.js';
import { go } from '../router.js';
import { txRow } from './transactions.js';

export async function homePage(root, ctx) {
  const holder = el('div', {}, skeleton(4));
  root.append(el('main', { class: 'page' }, holder));
  try {
    const [accounts, hist, pf] = await Promise.all([refreshAccounts(), get('/bank/transactions', { pageSize: 5 }), get('/portfolio')]);
    if (!ctx.isCurrent()) return;
    const a = accounts[0];
    const copy = el('button', { class: 'copy', type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(a.accountNumber); toast('계좌번호를 복사했어요', 'ok'); } catch { toast('복사하지 못했어요'); }
    } }, '복사');
    holder.replaceChildren(
      el('section', { class: 'card hero' },
        el('div', { class: 'label' }, '내 전체 재산 (VL)'),
        el('div', { class: 'amount' }, vl(pf.summary.totalAssets)),
        el('div', { class: 'acct' }, `계좌 ${a.accountNumberFormatted}`, copy)),
      el('section', { class: 'card' },
        el('div', { class: 'row' }, el('span', {}, '내 돈'), el('b', {}, `${vl(a.availableBalance)} VL`)),
        el('div', { class: 'row' }, el('span', {}, '내 주식 값'), el('b', {}, `${bigVl(pf.summary.stockValue)} VL`)),
        el('div', { class: 'row' }, el('span', {}, '주식으로 번 돈 / 잃은 돈'), el('span', { class: pnlInfo(pf.summary.unrealizedPnl, pf.summary.unrealizedPnlRate).dir }, pnlInfo(pf.summary.unrealizedPnl, pf.summary.unrealizedPnlRate).text))),
      el('div', { class: 'two' },
        el('button', { class: 'btn', type: 'button', onclick: () => go('/market') }, '주식 사러 가기'),
        el('button', { class: 'btn secondary', type: 'button', onclick: () => go('/bank') }, '친구에게 송금')),
      el('section', { class: 'card mt16' },
        el('h2', {}, '최근 거래'),
        hist.items.length ? el('ul', { class: 'txlist' }, hist.items.map(txRow)) : el('div', { class: 'empty' }, '거래 내역이 없습니다.'),
        el('button', { class: 'btn ghost', type: 'button', onclick: () => go('/transactions') }, '전체 보기')));
  } catch (e) {
    if (ctx.isCurrent()) holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', onclick: () => go('/') }, '다시 시도')));
  }
  void fmtDate; void primaryAccount;
}
