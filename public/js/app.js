import { el } from './components/ui.js';
import { get } from './api.js';
import { define, start, go, isCurrent } from './router.js';
import { session, loadSession, logout } from './auth.js';
import { loginPage } from './pages/login.js';
import { registerPage } from './pages/register.js';
import { homePage } from './pages/home.js';
import { bankPage } from './pages/bank.js';
import { transactionsPage } from './pages/transactions.js';
import { statusPage } from './pages/status.js';
import { marketPage } from './pages/market.js';
import { stockPage } from './pages/stock.js';
import { portfolioPage } from './pages/portfolio.js';

define('/login', { auth: false, render: loginPage });
define('/register', { auth: false, render: registerPage });
define('/status', { auth: false, render: statusPage });
define('/', { auth: true, render: homePage, nav: 'home' });
define('/bank', { auth: true, render: bankPage, nav: 'bank' });
define('/market', { auth: true, render: marketPage, nav: 'market' });
define('/stock/:ticker', { auth: true, render: stockPage, nav: 'market' });
define('/portfolio', { auth: true, render: portfolioPage, nav: 'pf' });
define('/transactions', { auth: true, render: transactionsPage, nav: 'tx' });

const NAV = [
  ['home', '/', '🏠', '홈'],
  ['bank', '/bank', '💸', '송금'],
  ['market', '/market', '📈', '주식'],
  ['pf', '/portfolio', '💼', '내 자산'],
  ['tx', '/transactions', '🧾', '내역'],
];

const app = document.getElementById('app');
let booted = false;

async function render(path, cfg, token, params) {
  if (!booted) { await loadSession(); booted = true; }
  if (!isCurrent(token)) return;
  if (cfg.auth && !session.user) { go('/login'); return; }
  if (!cfg.auth && session.user && (path === '/login' || path === '/register')) { go('/'); return; }

  const body = el('div', {});
  const children = [];
  if (session.user) {
    children.push(el('header', { class: 'topbar' },
      el('h1', {}, 'VESTRA'),
      el('div', { class: 'who' }, `${session.user.username} · `, el('a', { href: '#', style: 'color:#fff', onclick: async (e) => { e.preventDefault(); await logout(); go('/login'); } }, '로그아웃'))));
  } else {
    children.push(el('header', { class: 'topbar' }, el('h1', {}, 'VESTRA UNIVERSE')));
  }
  children.push(body);
  if (cfg.auth) {
    children.push(el('nav', { class: 'bottomnav' }, NAV.map(([key, to, ico, label]) =>
      el('a', { href: `#${to}`, class: cfg.nav === key ? 'active' : '' }, el('span', { class: 'ico' }, ico), label))));
  }
  app.replaceChildren(...children);
  window.scrollTo(0, 0);
  // 관리자가 서버를 멈춰 두었으면 알려준다 (읽기는 되고 사고팔기·송금은 막힌다)
  get('/world').then((w) => {
    if (w.paused && isCurrent(token)) app.prepend(el('div', { class: 'pausebar' }, '⏸ 서버가 잠시 멈춰 있어요. 지금은 볼 수만 있고 사고팔기·송금은 안 돼요.'));
  }).catch(() => {});
  cfg.render(body, { token, params, isCurrent: () => isCurrent(token) });
}

window.addEventListener('vestra:unauthorized', () => { session.user = null; go('/login'); });
start(render);
