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
  const m = /^(-?)(\d+)(?:\.\d+)?$/.exec(String(s));
  if (!m) return String(s);
  const int = m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${m[1] && /[1-9]/.test(m[2]) ? '-' : ''}${int}`; // 소수점 아래는 보여주지 않는다
}

/** 퍼센트도 소수점 없이: "5.40" → "5", "-0.20" → "0" */
export function pct(rate) {
  if (rate === null || rate === undefined) return '';
  const n = Number(rate);
  if (!Number.isFinite(n)) return String(rate);
  const r = Math.round(Math.abs(n));
  return `${n < 0 && r > 0 ? '-' : ''}${r}`;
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
  return (((cents * scaled) / 1000000n) / 100n) * 100n; // 서버와 같게 1 VL 단위로 내림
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

/** 큰 금액을 읽기 쉽게: 7233671203908.00 → "7.23조", 1234500000.00 → "12.3억" (문자열/BigInt로만 계산) */
export function bigVl(s) {
  const m = /^(-?)(\d+)(?:\.\d+)?$/.exec(String(s ?? ''));
  if (!m) return '-';
  const n = BigInt(m[2]);
  const sign = m[1];
  const fmt = (v, unit) => `${sign}${(v / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(v % 100n).toString().padStart(2, '0')}${unit}`;
  if (n >= 10n ** 12n) return fmt(n / 10n ** 10n, '조');
  if (n >= 10n ** 8n) return fmt(n / 10n ** 6n, '억');
  return `${sign}${vl(m[2])}`;
}

/** 등락 표시: ▲ 1,250.00 (+5.00%) / ▼ ... / - (색상만으로 구분하지 않음) */
export function changeInfo(change, rate) {
  const n = Number(change);
  const dir = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
  const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '–';
  const p = pct(rate);
  const sign = dir === 'up' && p !== '0' ? '+' : '';
  const abs = String(change).replace('-', '');
  return { dir, text: `${arrow} ${vl(abs)} (${sign}${p}%)`, short: `${arrow} ${sign}${p}%` };
}

export const FIN_STATUS = { GROWTH: '성장', STABLE: '안정', STAGNANT: '정체', CRISIS: '위기', RESTRUCTURING: '구조조정', BANKRUPTCY_RISK: '파산 위험' };
export const LISTING_STATUS = { LISTED: '거래 중', HALTED: '거래 정지', DELISTED: '상장 폐지', PENDING: '상장 대기' };

/** 손익 표시: ▲ +1,250.00 (+5.00%) / ▼ -1,250.00 (-5.00%) / – 0.00 */
export function pnlInfo(value, rate) {
  const n = Number(value);
  const dir = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
  const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '–';
  const p = rate === null || rate === undefined ? null : pct(rate);
  const r = p === null ? '' : ` (${dir === 'up' && p !== '0' ? '+' : ''}${p}%)`;
  return { dir, text: `${arrow} ${dir === 'up' ? '+' : ''}${vl(value)}${r}` };
}
export const ORDER_STATUS = { PENDING: '접수 대기', OPEN: '미체결', PARTIALLY_FILLED: '일부 체결', FILLED: '체결 완료', CANCELLED: '취소', REJECTED: '거절', EXPIRED: '만료' };
export const intStr = (s) => String(s).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
