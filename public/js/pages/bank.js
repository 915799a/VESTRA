import { el, vl, skeleton, confirmDialog, newKey, toCents, centsToStr, feeCents } from '../components/ui.js';
import { get, post } from '../api.js';
import { refreshAccounts } from '../auth.js';
import { go } from '../router.js';

const cents = (s) => { const [i, f = ''] = String(s).split('.'); return BigInt(i) * 100n + BigInt(f.padEnd(2, '0').slice(0, 2)); };

/** 은행: 내 계좌 + 송금. (입금/출금은 제공하지 않음 — 돈은 가입 지급금과 사용자 간 송금으로만 움직인다) */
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

  const balance = el('div', { class: 'amount' });
  const acct = el('div', { class: 'acct' });
  const drawBalance = () => {
    balance.textContent = vl(account.availableBalance);
    acct.textContent = `계좌 ${account.accountNumberFormatted} · 사용 가능 잔액 (VL)`;
  };
  const reloadAccount = async () => { account = (await refreshAccounts())[0]; drawBalance(); };
  drawBalance();

  const body = el('div', {});

  function done(rows) {
    body.replaceChildren(el('div', { class: 'card done' },
      el('div', { class: 'check' }, '✓'), el('h2', { style: 'margin:8px 0 16px' }, '송금이 완료되었습니다'),
      el('div', { style: 'text-align:left' }, rows.map(([k, v]) => el('div', { class: 'row' }, el('span', {}, k), el('span', {}, v)))),
      el('button', { class: 'btn mt16', type: 'button', onclick: () => drawForm() }, '확인'),
      el('button', { class: 'btn ghost', type: 'button', onclick: () => go('/transactions') }, '거래 내역 보기')));
  }

  function drawForm() {
    let receiver = null;
    const to = el('input', { class: 'input', autocomplete: 'off', autocapitalize: 'none', placeholder: '계좌번호(12자리) 또는 닉네임' });
    const lookBtn = el('button', { class: 'btn secondary', type: 'button' }, '받는 사람 조회');
    const found = el('div', {});
    const amount = el('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', placeholder: '보낼 금액 (VL)' });
    amount.addEventListener('input', () => { amount.value = amount.value.replace(/[^\d]/g, ''); });
    const memo = el('input', { class: 'input', maxlength: '100', placeholder: '선택 입력 (최대 100자)' });
    const err = el('div', { class: 'err' });
    const feeHint = el('div', { class: 'hint' });
    const showFee = () => {
      const amt = toCents(amount.value);
      feeHint.textContent = amt === null
        ? `수수료율 ${policy.transferFeeRate === '0' ? '없음' : policy.transferFeeRate}`
        : `수수료 ${vl(centsToStr(feeCents(amt, policy.transferFeeRate)))} VL`;
    };
    amount.addEventListener('input', showFee); showFee();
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
      const amt = toCents(amount.value);
      if (amt === null) { err.textContent = '보낼 금액을 숫자로 입력해 주세요. (소수점 없이)'; return; }
      const fee = feeCents(amt, policy.transferFeeRate); const total = amt + fee; const cur = cents(account.availableBalance);
      if (total > cur) { err.textContent = '사용 가능 잔액이 부족합니다.'; return; }
      const isNumber = String(receiver.q).replace(/[\s-]/g, '').match(/^\d{12}$/);
      const target = isNumber ? { toAccountNumber: receiver.q } : { toUsername: receiver.q };
      const memoText = memo.value;
      const key = newKey(); // 같은 확인창에서 다시 눌러도 한 번만 송금되도록 키를 미리 만든다
      const rows = [['받는 사람', receiver.username], ['받는 계좌', receiver.accountNumberMasked], ['송금 금액', `${vl(centsToStr(amt))} VL`], ['수수료', `${vl(centsToStr(fee))} VL`], ['총 출금액', `${vl(centsToStr(total))} VL`], ['송금 후 잔액', `${vl(centsToStr(cur - total))} VL`]];
      if (memoText.trim()) rows.push(['메모', memoText.trim()]);
      confirmDialog({
        title: '송금하시겠어요?', confirmText: '송금', rows,
        onConfirm: async () => {
          const r = await post('/bank/transfer', { ...target, amount: centsToStr(amt), memo: memoText }, key);
          await reloadAccount();
          done([['받는 사람', r.receiver.username], ['송금 금액', `${vl(r.amount)} VL`], ['수수료', `${vl(r.fee)} VL`], ['잔액', `${vl(r.balanceAfter)} VL`]]);
        },
      });
    };

    body.replaceChildren(el('div', { class: 'card' }, el('h2', {}, '송금'),
      el('label', { class: 'field' }, el('span', {}, '받는 사람'), to), lookBtn, found,
      el('label', { class: 'field mt16' }, el('span', {}, '송금 금액 (VL)'), amount),
      el('label', { class: 'field' }, el('span', {}, '메모'), memo),
      feeHint, err, el('button', { class: 'btn mt8', type: 'button', onclick: submit }, '송금하기')));
  }

  drawForm();
  holder.replaceChildren(el('section', { class: 'card hero' }, el('div', { class: 'label' }, '내 계좌'), balance, acct), body);
}
