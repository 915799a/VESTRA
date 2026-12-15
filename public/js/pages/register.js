import { el } from '../components/ui.js';
import { register } from '../auth.js';
import { go } from '../router.js';

export function registerPage(root) {
  const f = {
    username: el('input', { class: 'input', autocomplete: 'username', placeholder: '3~20자 (한글/영문/숫자/_)' }),
    email: el('input', { class: 'input', type: 'email', autocomplete: 'email', autocapitalize: 'none', placeholder: 'example@mail.com' }),
    password: el('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: '8자 이상' }),
    confirm: el('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: '비밀번호 다시 입력' }),
  };
  const err = el('div', { class: 'err' });
  const btn = el('button', { class: 'btn', type: 'submit' }, '가입하고 계좌 만들기');
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (f.password.value !== f.confirm.value) { err.textContent = '비밀번호가 서로 다릅니다.'; return; }
    btn.disabled = true; btn.textContent = '가입 중…';
    try {
      await register({ username: f.username.value.trim(), email: f.email.value.trim(), password: f.password.value });
      go('/');
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = '가입하고 계좌 만들기'; }
  } },
  el('label', { class: 'field' }, el('span', {}, '닉네임'), f.username),
  el('label', { class: 'field' }, el('span', {}, '이메일'), f.email),
  el('label', { class: 'field' }, el('span', {}, '비밀번호'), f.password),
  el('label', { class: 'field' }, el('span', {}, '비밀번호 확인'), f.confirm),
  err, btn);
  root.append(el('main', { class: 'page narrow' },
    el('div', { class: 'card' }, el('h2', {}, '회원가입'), el('p', { class: 'muted small' }, '가입하면 가상 은행 계좌가 자동으로 만들어지고 가입 지급금이 들어옵니다.'), el('div', { class: 'mt16' }, form)),
    el('button', { class: 'btn ghost', type: 'button', onclick: () => go('/login') }, '이미 계정이 있어요')));
}
