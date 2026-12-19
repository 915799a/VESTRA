import { el, vl, toast, skeleton, fmtDate } from '../components/ui.js';
import { api, get, post } from '../api.js';

const app = document.getElementById('app');
const overlay = document.getElementById('overlay');
let admin = null;
let tab = 'dash';

const ACTION = {
  ADMIN_LOGIN: '로그인', ADMIN_LOGIN_FAILED: '로그인 실패', ADMIN_LOGOUT: '로그아웃', ADMIN_PASSWORD_CHANGED: '비밀번호 변경',
  WORLD_PAUSED: '서버 일시정지', WORLD_RESUMED: '서버 다시 시작', WORLD_RESET: '전체 초기화', WORLD_RESET_KEEP_ACCOUNTS: '돈·주식만 초기화 (계정 유지)', USER_STATUS_CHANGED: '사용자 상태 변경',
  SETTING_CHANGED: '설정 변경', LISTING_STATUS_CHANGED: '종목 거래 상태 변경', LIQUIDITY_REFRESHED: '호가 다시 채움', LEDGER_VERIFIED: '원장 검사',
};

async function patch(path, body) { return api('PATCH', path, { body }); }
const errBox = () => el('div', { class: 'err' });

/** 글자를 직접 입력해야 눌리는 위험 작업 확인창 */
function typedConfirm({ title, text, word, confirmText, onConfirm }) {
  const input = el('input', { class: 'input', placeholder: `"${word}" 입력`, autocomplete: 'off' });
  const err = errBox();
  const ok = el('button', { class: 'btn danger', type: 'button', disabled: true }, confirmText);
  const cancel = el('button', { class: 'btn secondary', type: 'button', onclick: () => overlay.replaceChildren() }, '취소');
  input.addEventListener('input', () => { ok.disabled = input.value.trim() !== word; });
  ok.addEventListener('click', async () => {
    ok.disabled = true; cancel.disabled = true; ok.textContent = '처리 중…'; err.textContent = '';
    try { await onConfirm(); overlay.replaceChildren(); } catch (e) { err.textContent = e.message; ok.disabled = false; cancel.disabled = false; ok.textContent = confirmText; }
  });
  overlay.replaceChildren(el('div', { class: 'modal-bg' }, el('div', { class: 'modal' },
    el('h2', {}, title), el('p', { class: 'desc', style: 'margin-bottom:14px' }, text), input, err, el('div', { class: 'btns' }, cancel, ok))));
}

// ------------------------------------------------------------------ 로그인 / 비밀번호 변경
function loginView() {
  const user = el('input', { class: 'input', value: 'admin', autocapitalize: 'none', autocomplete: 'username' });
  const pw = el('input', { class: 'input', type: 'password', autocomplete: 'current-password', placeholder: '관리자 비밀번호' });
  const err = errBox();
  const btn = el('button', { class: 'btn', type: 'submit' }, '로그인');
  app.replaceChildren(topbar(false), el('main', { class: 'page narrow' }, el('div', { class: 'card' }, el('h2', {}, '관리자 로그인'),
    el('form', { onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = '확인 중…';
      try { const d = await post('/admin/login', { username: user.value, password: pw.value }); admin = d.admin; await boot(); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = '로그인'; }
    } },
    el('label', { class: 'field' }, el('span', {}, '아이디'), user), el('label', { class: 'field' }, el('span', {}, '비밀번호'), pw), err, btn))));
}

function changePasswordView() {
  const cur = el('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const nw = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: '10자 이상' });
  const nw2 = el('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const err = errBox();
  const btn = el('button', { class: 'btn', type: 'submit' }, '비밀번호 바꾸기');
  app.replaceChildren(topbar(true), el('main', { class: 'page narrow' }, el('div', { class: 'card' }, el('h2', {}, '처음 로그인: 비밀번호를 바꿔 주세요'),
    el('p', { class: 'muted small', style: 'margin-bottom:12px' }, '환경변수로 정한 첫 비밀번호는 한 번만 쓰고 바로 바꿔야 해요.'),
    el('form', { onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (nw.value !== nw2.value) { err.textContent = '새 비밀번호가 서로 달라요.'; return; }
      btn.disabled = true;
      try { await post('/admin/change-password', { currentPassword: cur.value, newPassword: nw.value }); toast('비밀번호를 바꿨어요', 'ok'); await boot(); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    } },
    el('label', { class: 'field' }, el('span', {}, '현재(첫) 비밀번호'), cur), el('label', { class: 'field' }, el('span', {}, '새 비밀번호'), nw),
    el('label', { class: 'field' }, el('span', {}, '새 비밀번호 확인'), nw2), err, btn))));
}

function topbar(showLogout) {
  return el('header', { class: 'topbar adm' }, el('h1', {}, 'VESTRA 관리자'),
    showLogout ? el('a', { href: '#', style: 'color:#fff;font-size:13px', onclick: async (e) => { e.preventDefault(); try { await post('/admin/logout'); } catch { /* 이미 로그아웃 */ } admin = null; loginView(); } }, '로그아웃') : null);
}

// ------------------------------------------------------------------ 메인
function shell(content) {
  const TABS = [['dash', '현황'], ['users', '사용자'], ['market', '시장·설정'], ['logs', '기록']];
  app.replaceChildren(topbar(true), el('main', { class: 'page' },
    el('div', { class: 'tabs' }, TABS.map(([k, l]) => el('button', { type: 'button', class: tab === k ? 'on' : '', onclick: () => { tab = k; render(); } }, l))), content));
}

async function render() {
  const holder = el('div', {}, skeleton(4));
  shell(holder);
  try {
    const view = { dash: dashView, users: usersView, market: marketView, logs: logsView }[tab];
    holder.replaceChildren(await view());
  } catch (e) { holder.replaceChildren(el('div', { class: 'card' }, el('div', { class: 'err' }, e.message))); }
}

async function dashView() {
  const d = await get('/admin/dashboard');
  const stat = (k, v) => el('div', { class: 'stat' }, el('div', { class: 'k' }, k), el('div', { class: 'v' }, v));
  const toggle = el('button', { class: `btn ${d.paused ? '' : 'warn'}`, type: 'button', onclick: async () => {
    toggle.disabled = true;
    try { await post(d.paused ? '/admin/world/resume' : '/admin/world/pause'); toast(d.paused ? '서버를 다시 시작했어요' : '서버를 멈췄어요', 'ok'); } catch (e) { toast(e.message, 'bad'); }
    render();
  } }, d.paused ? '▶ 다시 시작하기' : '⏸ 서버 일시정지');
  const reset = el('button', { class: 'btn danger', type: 'button', disabled: !d.paused, onclick: () => typedConfirm({
    title: '전체 초기화', word: '초기화', confirmText: '모두 지우기',
    text: '모든 사용자 계정·돈·주식·주문·거래 기록이 지워지고, 주가는 처음 값으로 돌아가요. 되돌릴 수 없어요. (기업 정보와 관리자 계정은 남아요)',
    onConfirm: async () => { const r = await post('/admin/reset', { confirm: '초기화' }); toast(`초기화 완료 (사용자 ${r.removed.users}명 삭제)`, 'ok'); render(); },
  }) }, '전체 초기화 (계정까지 삭제)');
  const keep = el('button', { class: 'btn warn', type: 'button', disabled: !d.paused, onclick: () => typedConfirm({
    title: '돈·주식만 초기화', word: '초기화', confirmText: '돈·주식 되돌리기',
    text: '닉네임·비밀번호·계좌번호와 로그인 상태는 그대로 두고, 모든 사용자의 돈은 가입 지급금으로, 주식·주문·거래 기록은 모두 지워요. 주가도 처음 값으로 돌아가요. 되돌릴 수 없어요.',
    onConfirm: async () => { const r = await post('/admin/reset-keep-accounts', { confirm: '초기화' }); toast(`완료: 사용자 ${r.kept}명의 돈과 주식을 처음으로 되돌렸어요`, 'ok'); render(); },
  }) }, '돈·주식만 초기화 (계정 유지)');
  return el('div', {},
    el('div', { class: `statusbox ${d.paused ? 'stop' : 'run'}` }, el('div', { class: 'big' }, d.paused ? '⏸ 일시정지 중' : '🟢 정상 운영 중'),
      el('div', { class: 'small', style: 'margin-top:4px' }, d.paused ? '모든 쓰기(가입·송금·주문)가 막혀 있고, 시간도 흐르지 않아요.' : '사용자가 사고팔고 송금할 수 있어요.')),
    toggle,
    el('div', { class: 'stats mt16' },
      stat('사용자', `${d.users.active}명${d.users.suspended ? ` (정지 ${d.users.suspended})` : ''}`), stat('로그인 중', `${d.activeSessions}명`),
      stat('사용자 돈 합계', `${vl(d.userCash)} VL`), stat('시장 참여자 돈', `${vl(d.marketMakerCash)} VL`),
      stat('체결 횟수', `${vl(String(d.executions.count))}회`), stat('거래대금', `${vl(d.executions.turnover)} VL`),
      stat('상장 종목', `${d.listedCount}개${d.haltedCount ? ` (정지 ${d.haltedCount})` : ''}`), stat('시장 상태', d.marketStatus),
      stat('가격이 바뀐 횟수', `${vl(String(d.sim.ticks))}번`), stat('마지막 변동', d.sim.lastTickAt ? fmtDate(d.sim.lastTickAt) : '-')),
    el('div', { class: 'danger-zone' }, el('h2', {}, '위험 구역'),
      el('p', { class: 'small muted', style: 'margin-bottom:10px' }, d.paused ? '초기화하면 되돌릴 수 없어요. 계정을 남기고 싶으면 위의 노란 버튼을 쓰세요.' : '초기화하려면 먼저 위에서 서버를 일시정지해 주세요.'), keep, el('div', { style: 'height:10px' }), reset));
}

async function usersView() {
  const q = el('input', { class: 'input', type: 'search', placeholder: '닉네임 검색' });
  const list = el('div', {}, skeleton(3));
  const load = async () => {
    try {
      const d = await get('/admin/users', { q: q.value.trim(), pageSize: 50 });
      list.replaceChildren(d.items.length ? d.items.map((u) => {
        const sus = u.status !== 'ACTIVE';
        return el('div', { class: 'user-row' },
          el('div', { class: 'top' }, el('b', {}, u.username), el('span', { class: `badge ${sus ? 'bad' : 'ok'}` }, sus ? '정지' : '정상')),
          el('div', { class: 'small muted' }, `${u.email} · 가입 ${fmtDate(u.createdAt).slice(0, 10)}`),
          el('div', { class: 'small' }, `재산 ${vl(u.totalAssets)} VL (돈 ${vl(u.cash)} · 주식 ${vl(u.stockValue)})`),
          el('button', { class: `btn ${sus ? '' : 'warn'} mt8`, type: 'button', style: 'min-height:40px', onclick: async () => {
            try { await patch(`/admin/users/${u.id}/status`, { status: sus ? 'ACTIVE' : 'SUSPENDED' }); toast(sus ? '복구했어요' : '정지했어요', 'ok'); load(); } catch (e) { toast(e.message, 'bad'); }
          } }, sus ? '복구하기' : '정지하기'));
      }) : el('div', { class: 'empty' }, '사용자가 없어요.'));
    } catch (e) { list.replaceChildren(el('div', { class: 'err' }, e.message)); }
  };
  let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 300); });
  load();
  return el('div', {}, el('div', { class: 'searchbar' }, q), el('div', { class: 'card' }, list));
}

async function marketView() {
  const d = await get('/admin/market');
  const inputs = new Map();
  const rows = d.settings.map((s) => {
    const input = s.kind === 'enum' || s.kind === 'bool'
      ? el('select', { class: 'input' }, (s.kind === 'bool' ? ['true', 'false'] : s.values).map((v) => el('option', { value: v, selected: String(s.value).toLowerCase() === v.toLowerCase() }, v)))
      : el('input', { class: 'input', value: s.value, inputmode: 'decimal', autocomplete: 'off' });
    inputs.set(s.key, { input, original: s.value });
    return el('div', { class: 'setting' }, el('label', {}, s.label), input, s.hint ? el('div', { class: 'hint' }, s.hint) : null, s.isDefault ? el('div', { class: 'hint' }, '(기본값 사용 중)') : null);
  });
  const err = errBox();
  const save = el('button', { class: 'btn', type: 'button', onclick: async () => {
    err.textContent = '';
    const patchBody = {};
    for (const [k, v] of inputs) if (v.input.value.trim() !== String(v.original)) patchBody[k] = v.input.value.trim();
    if (!Object.keys(patchBody).length) { toast('바뀐 설정이 없어요'); return; }
    save.disabled = true;
    try { await patch('/admin/market/settings', patchBody); toast('설정을 저장했어요', 'ok'); render(); } catch (e) { err.textContent = e.message; save.disabled = false; }
  } }, '설정 저장');
  const tools = el('div', { class: 'two mt16' },
    el('button', { class: 'btn secondary', type: 'button', onclick: async (e) => { e.target.disabled = true; try { await post('/admin/market/refresh-liquidity'); toast('호가를 다시 채웠어요', 'ok'); } catch (x) { toast(x.message, 'bad'); } e.target.disabled = false; } }, '호가 다시 채우기'),
    el('button', { class: 'btn secondary', type: 'button', onclick: async (e) => { e.target.disabled = true; try { const r = await post('/admin/ledger/verify'); toast(r.ok ? '원장이 모두 맞아요 ✓' : `불일치 발견: 거래 ${r.unbalancedTransactions}건, 계좌 ${r.balanceMismatches}개`, r.ok ? 'ok' : 'bad'); } catch (x) { toast(x.message, 'bad'); } e.target.disabled = false; } }, '원장 검사'));
  const listings = el('div', { class: 'card' }, el('h2', {}, '종목 거래 상태'), el('ul', { class: 'stocklist' }, d.listings.map((l) =>
    el('li', { class: 'stockrow', style: 'cursor:default' }, el('div', {}, el('div', { class: 'nm' }, l.companyName), el('div', { class: 'sub' }, `${l.ticker} · ${vl(l.price)} VL`)),
      el('button', { class: `chip ${l.status === 'HALTED' ? 'on' : ''}`, type: 'button', onclick: async () => {
        try { await patch(`/admin/market/listings/${l.ticker}`, { status: l.status === 'LISTED' ? 'HALTED' : 'LISTED' }); toast('바꿨어요', 'ok'); render(); } catch (e) { toast(e.message, 'bad'); }
      } }, l.status === 'LISTED' ? '거래 중 (눌러서 정지)' : '정지됨 (눌러서 재개)')))));
  return el('div', {}, el('div', { class: 'card' }, el('h2', {}, '운영 설정'), rows, err, save), tools, el('div', { class: 'mt16' }, listings));
}

async function logsView() {
  const d = await get('/admin/audit-logs', { pageSize: 50 });
  return el('div', { class: 'card' }, el('h2', {}, '관리자 활동 기록'), d.items.length ? d.items.map((l) => el('div', { class: 'log-row' },
    el('div', {}, el('b', {}, ACTION[l.action] || l.action), l.result !== 'SUCCESS' ? el('span', { class: 'badge bad', style: 'margin-left:6px' }, l.result) : null),
    el('div', { class: 'muted' }, `${fmtDate(l.createdAt)} · ${l.adminUsername}${l.ip ? ` · ${l.ip}` : ''}`),
    l.targetId ? el('div', { class: 'muted' }, `대상: ${l.targetId}`) : null)) : el('div', { class: 'empty' }, '기록이 없어요.'));
}

// ------------------------------------------------------------------ 시작
async function boot() {
  try {
    const me = await get('/admin/me');
    admin = me.admin;
  } catch { admin = null; }
  if (!admin) { loginView(); return; }
  if (admin.mustChangePassword) { changePasswordView(); return; }
  render();
}
window.addEventListener('vestra:unauthorized', () => { admin = null; loginView(); });
boot();
