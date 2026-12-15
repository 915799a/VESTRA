import { el, vl, fmtDate, toast, skeleton } from '../components/ui.js';
import { get } from '../api.js';
import { refreshAccounts, primaryAccount } from '../auth.js';
import { go } from '../router.js';
import { txRow } from './transactions.js';

export async function homePage(root, ctx) {
  const holder = el('div', {}, skeleton(4));
  root.append(el('main', { class: 'page' }, holder));
  try {
    const [accounts, hist] = await Promise.all([refreshAccounts(), get('/bank/transactions', { pageSize: 5 })]);
    if (!ctx.isCurrent()) return;
    const a = accounts[0];
    const copy = el('button', { class: 'copy', type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(a.accountNumber); toast('계좌번호를 복사했어요', 'ok'); } catch { toast('복사하지 못했어요'); }
    } }, '복사');
    holder.replaceChildren(
      el('section', { class: 'card hero' },
        el('div', { class: 'label' }, '총 잔액 (VL)'),
        el('div', { class: 'amount' }, vl(a.totalBalance)),
        el('div', { class: 'acct' }, `계좌 ${a.accountNumberFormatted}`, copy)),
      el('section', { class: 'card' },
        el('h2', {}, '자산 요약'),
        el('div', { class: 'row' }, el('span', {}, '은행 현금 (사용 가능)'), el('span', {}, `${vl(a.availableBalance)} VL`)),
        el('div', { class: 'row' }, el('span', {}, '주문 예약금'), el('span', {}, `${vl(a.reservedBalance)} VL`)),
        el('div', { class: 'row' }, el('span', {}, '주식 평가금액'), el('span', { class: 'muted' }, '거래 기능 오픈 예정')),
        el('button', { class: 'btn secondary mt8', type: 'button', onclick: () => go('/market') }, '시장 둘러보기')),
      el('div', { class: 'actions' },
        ['입금', '출금', '송금'].map((t, i) => el('button', { class: 'btn secondary', type: 'button', onclick: () => { sessionStorage.setItem('bankTab', ['deposit', 'withdraw', 'transfer'][i]); go('/bank'); } }, t))),
      el('section', { class: 'card mt16' },
        el('h2', {}, '최근 거래'),
        hist.items.length ? el('ul', { class: 'txlist' }, hist.items.map(txRow)) : el('div', { class: 'empty' }, '거래 내역이 없습니다.'),
        el('button', { class: 'btn ghost', type: 'button', onclick: () => go('/transactions') }, '전체 보기')));
  } catch (e) {
    if (ctx.isCurrent()) holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', onclick: () => go('/') }, '다시 시도')));
  }
  void fmtDate; void primaryAccount;
}
