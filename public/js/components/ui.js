// 화면 공통 도구. 사용자 입력은 항상 textContent로 넣어 XSS를 막는다 (innerHTML 미사용).
export function el(tag, attrs, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') n[k] = v;
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  children.forEach(add);
  return n;
}

/** "1234567.5" → "1,234,567.50" (문자열로만 처리, 부동소수점 사용 안 함) */
export function vl(s) {
  if (s === null || s === undefined) return '-';
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(s));
  if (!m) return String(s);
  const frac = (m[3] || '').padEnd(2, '0').slice(0, 2);
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}

export function fmtDate(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 사용자 입력 금액 → BigInt 센트 (잘못되면 null) */
export function toCents(s) {
  const t = String(s ?? '').trim().replace(/,/g, '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  const [i, f = ''] = t.split('.');
  const c = BigInt(i) * 100n + BigInt(f.padEnd(2, '0'));
  return c > 0n ? c : null;
}
export function centsToStr(c) {
  const neg = c < 0n; const a = neg ? -c : c;
  const s = a.toString().padStart(3, '0');
  return `${neg ? '-' : ''}${s.slice(0, -2)}.${s.slice(-2)}`;
}
/** 수수료 미리보기 (서버와 같은 계산: 내림) */
export function feeCents(cents, rateStr) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(rateStr || '0'));
  if (!m) return 0n;
  const scaled = BigInt(m[1]) * 1000000n + BigInt((m[2] || '').padEnd(6, '0').slice(0, 6));
  return (cents * scaled) / 1000000n;
}

export function toast(msg, type) {
  const box = document.getElementById('toasts');
  const t = el('div', { class: `toast ${type || ''}` }, msg);
  box.append(t);
  setTimeout(() => t.remove(), 3200);
}

export function newKey() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return `k${Date.now()}${Math.random().toString(16).slice(2)}`;
}

/**
 * 확인 창. rows: [[라벨, 값]], onConfirm: async () => 결과 (오류 시 창 안에 메시지 표시)
 * 닫기/취소가 항상 가능하다.
 */
export function confirmDialog({ title, rows, confirmText = '확인', onConfirm }) {
  const overlay = document.getElementById('overlay');
  const errBox = el('div', { class: 'err' });
  const ok = el('button', { class: 'btn', type: 'button' }, confirmText);
  const cancel = el('button', { class: 'btn secondary', type: 'button' }, '취소');
  const close = () => { overlay.replaceChildren(); };
  const bg = el('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg && !ok.disabled) close(); } },
    el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      el('h2', {}, title),
      rows.map(([k, v]) => el('div', { class: 'row' }, el('span', {}, k), el('span', {}, v))),
      errBox,
      el('div', { class: 'btns' }, cancel, ok)));
  cancel.addEventListener('click', close);
  ok.addEventListener('click', async () => {
    ok.disabled = true; cancel.disabled = true; ok.textContent = '처리 중…'; errBox.textContent = '';
    try {
      const result = await onConfirm();
      close();
      return result;
    } catch (e) {
      errBox.textContent = e.message || '처리하지 못했습니다.';
      ok.disabled = false; cancel.disabled = false; ok.textContent = confirmText;
      return undefined;
    }
  });
  overlay.replaceChildren(bg);
}

export function skeleton(n = 3) {
  return el('div', {}, Array.from({ length: n }, () => el('div', { class: 'skeleton' })));
}
