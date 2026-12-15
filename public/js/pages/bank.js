import { el, vl, toast, skeleton, confirmDialog, newKey, toCents, centsToStr, feeCents } from '../components/ui.js';
import { get, post } from '../api.js';
import { refreshAccounts } from '../auth.js';
import { go } from '../router.js';

const toBig = (s) => toCents(s) ?? 0n;
const cents = (s) => { const [i, f = ''] = String(s).split('.'); return BigInt(i) * 100n + BigInt(f.padEnd(2, '0').slice(0, 2)); };

export async function bankPage(root, ctx) {
  const holder = el('div', {}, skeleton(4));
  root.append(el('main', { class: 'page' }, holder));
  let account; let policy;
  try {
    [account, policy] = await Promise.all([refreshAccounts().then((a) => a[0]), get('/bank/policy')]);
  } catch (e) {
    holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message), el('button', { class: 'btn', onclick: () => go('/bank') }, '다시 시도')));
    return;
  }
  if (!ctx.isCurrent()) return;

  let tab = sessionStorage.getItem('bankTab') || 'deposit';
  sessionStorage.removeItem('bankTab');

  const balance = el('div', { class: 'amount' });
  const acct = el('div', { class: 'acct' });
  const drawBalance = () => {
    balance.textContent = vl(account.availableBalance);
    acct.textContent = `계좌 ${account.accountNumberFormatted} · 사용 가능 잔액 (VL)`;
  };
  const reloadAccount = async () => { account = (await refreshAccounts())[0]; drawBalance(); };
  drawBalance();

  const body = el('div', {});
  const tabs = el('div', { class: 'tabs', role: 'tablist' });
  const TABS = [['deposit', '입금'], ['withdraw', '출금'], ['transfer', '송금']];
  const drawTabs = () => tabs.replaceChildren(...TABS.map(([k, l]) => el('button', { type: 'button', class: tab === k ? 'on' : '', onclick: () => { tab = k; drawTabs(); drawBody(); } }, l)));

  function done(title, rows) {
    body.replaceChildren(el('div', { class: 'card done' },
      el('div', { class: 'check' }, '✓'), el('h2', { style: 'margin:8px 0 16px' }, title),
      el('div', { style: 'text-align:left' }, rows.map(([k, v]) => el('div', { class: 'row' }, el('span', {}, k), el('span', {}, v)))),
      el('button', { class: 'btn mt16', type: 'button', onclick: () => drawBody() }, '확인'),
      el('button', { class: 'btn ghost', type: 'button', onclick: () => go('/transactions') }, '거래 내역 보기')));
  }

  const amountField = (label) => {
    const input = el('input', { class: 'input', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00' });
    return { input, node: el('label', { class: 'field' }, el('span', {}, label), input) };
  };
  const memoField = () => {
    const input = el('input', { class: 'input', maxlength: '100', placeholder: '선택 입력 (최대 100자)' });
    return { input, node: el('label', { class: 'field' }, el('span', {}, '메모'), input) };
  };
  const quick = (input, list) => el('div', { class: 'chips' }, list.map((n) => el('button', { type: 'button', class: 'chip', onclick: () => { input.value = String(n); } }, `+${vl(`${n}`)}`.replace('.00', ''))));

  // ---------- 입금 ----------
  function depositForm() {
    const a = amountField('입금 금액 (VL)'); const m = memoField(); const err = el('div', { class: 'err' });
    const submit = () => {
      err.textContent = '';
      const amt = toCents(a.input.value);
      if (amt === null) { err.textContent = '금액을 올바르게 입력해 주세요. (0보다 큰 금액, 소수점 둘째 자리까지)'; return; }
      if (amt > cents(policy.depositMax)) { err.textContent = `1회 입금 한도는 ${vl(policy.depositMax)} VL 입니다.`; return; }
      const key = newKey();
      const cur = cents(account.availableBalance);
      confirmDialog({
        title: '입금하시겠어요?', confirmText: '입금',
        rows: [['입금 계좌', account.accountNumberFormatted], ['입금 금액', `${vl(centsToStr(amt))} VL`], ['현재 잔액', `${vl(account.availableBalance)} VL`], ['입금 후 잔액', `${vl(centsToStr(cur + amt))} VL`]],
        onConfirm: async () => {
          const r = await post('/bank/deposit', { amount: centsToStr(amt), memo: m.input.value }, key);
          await reloadAccount();
          done('입금이 완료되었습니다', [['입금 금액', `${vl(r.amount)} VL`], ['잔액', `${vl(r.balanceAfter)} VL`]]);
        },
      });
    };
    return el('div', { class: 'card' }, el('h2', {}, '입금'), a.node, quick(a.input, [10000, 100000, 1000000]), m.node,
      el('div', { class: 'hint' }, `1회 최대 ${vl(policy.depositMax)} VL`), err, el('button', { class: 'btn mt8', type: 'button', onclick: submit }, '입금하기'));
  }

  // ---------- 출금 ----------
  function withdrawForm() {
    const a = amountField('출금 금액 (VL)'); const m = memoField(); const err = el('div', { class: 'err' });
    const feeHint = el('div', { class: 'hint' });
    const showFee = () => {
      const amt = toCents(a.input.value);
      feeHint.textContent = amt === null ? `수수료율 ${policy.withdrawFeeRate === '0' ? '없음' : `${policy.withdrawFeeRate}`}` : `수수료 ${vl(centsToStr(feeCents(amt, policy.withdrawFeeRate)))} VL`;
    };
    a.input.addEventListener('input', showFee); showFee();
    const submit = () => {
      err.textContent = '';
      const amt = toCents(a.input.value);
      if (amt === null) { err.textContent = '금액을 올바르게 입력해 주세요. (0보다 큰 금액, 소수점 둘째 자리까지)'; return; }
      const fee = feeCents(amt, policy.withdrawFeeRate); const total = amt + fee; const cur = cents(account.availableBalance);
      if (total > cur) { err.textContent = '사용 가능 잔액이 부족합니다.'; return; }
      const key = newKey();
      confirmDialog({
        title: '출금하시겠어요?', confirmText: '출금',
        rows: [['출금 계좌', account.accountNumberFormatted], ['출금 금액', `${vl(centsToStr(amt))} VL`], ['수수료', `${vl(centsToStr(fee))} VL`], ['최종 출금액', `${vl(centsToStr(total))} VL`], ['출금 후 잔액', `${vl(centsToStr(cur - total))} VL`]],
        onConfirm: async () => {
          const r = await post('/bank/withdraw', { amount: centsToStr(amt), memo: m.input.value }, key);
          await reloadAccount();
          done('출금이 완료되었습니다', [['출금 금액', `${vl(r.amount)} VL`], ['수수료', `${vl(r.fee)} VL`], ['잔액', `${vl(r.balanceAfter)} VL`]]);
        },
      });
    };
    return el('div', { class: 'card' }, el('h2', {}, '출금'), a.node, m.node, feeHint, err, el('button', { class: 'btn mt8', type: 'button', onclick: submit }, '출금하기'));
  }

  // ---------- 송금 ----------
  function transferForm() {
    let receiver = null;
    const to = el('input', { class: 'input', autocomplete: 'off', autocapitalize: 'none', placeholder: '계좌번호(12자리) 또는 닉네임' });
    const lookBtn = el('button', { class: 'btn secondary', type: 'button' }, '받는 사람 조회');
    const found = el('div', {});
    const a = amountField('송금 금액 (VL)'); const m = memoField(); const err = el('div', { class: 'err' });
    const feeHint = el('div', { class: 'hint' });
    const showFee = () => {
      const amt = toCents(a.input.value);
      feeHint.textContent = amt === null ? `수수료율 ${policy.transferFeeRate === '0' ? '없음' : policy.transferFeeRate}` : `수수료 ${vl(centsToStr(feeCents(amt, policy.transferFeeRate)))} VL`;
    };
    a.input.addEventListener('input', showFee); showFee();
    to.addEventListener('input', () => { receiver = null; found.replaceChildren(); });

    lookBtn.addEventListener('click', async () => {
      err.textContent = ''; found.replaceChildren();
      const q = to.value.trim();
      if (!q) { err.textContent = '받는 사람의 계좌번호 또는 닉네임을 입력해 주세요.'; return; }
      lookBtn.disabled = true;
      try {
        const r = await get('/bank/lookup', { q });
        receiver = { ...r, q };
        found.replaceChildren(el('div', { class: `receiver ${r.isSelf ? 'warn' : ''}` },
          el('div', { style: 'font-weight:700' }, r.username), el('div', { class: 'small muted' }, `계좌 ${r.accountNumberMasked}`),
          r.isSelf ? el('div', { class: 'small', style: 'margin-top:6px' }, '본인 계좌에는 송금할 수 없어요.') : null));
        if (r.isSelf) receiver = null;
      } catch (e) { err.textContent = e.message; } finally { lookBtn.disabled = false; }
    });

    const submit = () => {
      err.textContent = '';
      if (!receiver) { err.textContent = '먼저 받는 사람을 조회해 주세요.'; return; }
      const amt = toCents(a.input.value);
      if (amt === null) { err.textContent = '금액을 올바르게 입력해 주세요. (0보다 큰 금액, 소수점 둘째 자리까지)'; return; }
      const fee = feeCents(amt, policy.transferFeeRate); const total = amt + fee; const cur = cents(account.availableBalance);
      if (total > cur) { err.textContent = '사용 가능 잔액이 부족합니다.'; return; }
      const isNumber = String(receiver.q).replace(/[\s-]/g, '').match(/^\d{12}$/);
      const target = isNumber ? { toAccountNumber: receiver.q } : { toUsername: receiver.q };
      const memo = m.input.value;
      const key = newKey();
      const rows = [['받는 사람', receiver.username], ['받는 계좌', receiver.accountNumberMasked], ['송금 금액', `${vl(centsToStr(amt))} VL`], ['수수료', `${vl(centsToStr(fee))} VL`], ['총 출금액', `${vl(centsToStr(total))} VL`], ['송금 후 잔액', `${vl(centsToStr(cur - total))} VL`]];
      if (memo.trim()) rows.push(['메모', memo.trim()]);
      confirmDialog({
        title: '송금하시겠어요?', confirmText: '송금', rows,
        onConfirm: async () => {
          const r = await post('/bank/transfer', { ...target, amount: centsToStr(amt), memo }, key);
          await reloadAccount();
          done('송금이 완료되었습니다', [['받는 사람', r.receiver.username], ['송금 금액', `${vl(r.amount)} VL`], ['수수료', `${vl(r.fee)} VL`], ['잔액', `${vl(r.balanceAfter)} VL`]]);
        },
      });
    };
    return el('div', { class: 'card' }, el('h2', {}, '송금'),
      el('label', { class: 'field' }, el('span', {}, '받는 사람'), to), lookBtn, found,
      el('div', { class: 'mt16' }, a.node), m.node, feeHint, err,
      el('button', { class: 'btn mt8', type: 'button', onclick: submit }, '송금하기'));
  }

  function drawBody() {
    body.replaceChildren(tab === 'withdraw' ? withdrawForm() : tab === 'transfer' ? transferForm() : depositForm());
  }

  drawTabs(); drawBody();
  holder.replaceChildren(el('section', { class: 'card hero' }, el('div', { class: 'label' }, '내 계좌'), balance, acct), tabs, body);
  void toast; void toBig;
}
