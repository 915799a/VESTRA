import { el } from '../components/ui.js';
import { login } from '../auth.js';
import { go } from '../router.js';

export function loginPage(root) {
  const id = el('input', { class: 'input', autocomplete: 'username', autocapitalize: 'none', placeholder: '닉네임 또는 이메일' });
  const pw = el('input', { class: 'input', type: 'password', autocomplete: 'current-password', placeholder: '비밀번호' });
  const err = el('div', { class: 'err' });
  const btn = el('button', { class: 'btn', type: 'submit' }, '로그인');
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ''; btn.disabled = true; btn.textContent = '로그인 중…';
    try { await login(id.value.trim(), pw.value); go('/'); }
    catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = '로그인'; }
  } },
  el('label', { class: 'field' }, el('span', {}, '닉네임 또는 이메일'), id),
  el('label', { class: 'field' }, el('span', {}, '비밀번호'), pw),
  err, btn);
  root.append(el('main', { class: 'page narrow' },
    el('div', { class: 'card' }, el('h2', {}, '로그인'), form),
    el('button', { class: 'btn ghost', type: 'button', onclick: () => go('/register') }, '처음이세요? 회원가입'),
    el('p', { class: 'center muted small mt16' }, el('a', { href: '#/status' }, '시스템 상태 보기'))));
}
