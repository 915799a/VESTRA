import { el, vl, bigVl, changeInfo, skeleton } from '../components/ui.js';
import { get } from '../api.js';
import { go } from '../router.js';

const SORTS = [
  ['marketCap|desc', '시가총액순'], ['changeRate|desc', '상승률순'], ['changeRate|asc', '하락률순'],
  ['price|desc', '가격 높은순'], ['price|asc', '가격 낮은순'], ['name|asc', '이름순'],
];

export function stockRow(s) {
  const c = changeInfo(s.change, s.changeRate);
  return el('li', { class: 'stockrow', role: 'link', tabindex: '0', onclick: () => go(`/stock/${s.ticker}`), onkeydown: (e) => { if (e.key === 'Enter') go(`/stock/${s.ticker}`); } },
    el('div', {}, el('div', { class: 'nm' }, s.companyName), el('div', { class: 'sub' }, `${s.ticker} · ${s.industry.name}${s.status === 'HALTED' ? ' · 거래 정지' : ''}`)),
    el('div', { class: 'px' }, el('b', {}, vl(s.price)), el('div', { class: `chg ${c.dir}` }, c.short), el('div', { class: 'sub' }, `시총 ${bigVl(s.marketCap)}`)));
}

export function marketPage(root, ctx) {
  const saved = JSON.parse(sessionStorage.getItem('marketFilters') || '{}');
  const f = { q: saved.q || '', industry: saved.industry || '', sort: saved.sort || 'marketCap|desc' };
  let page = 1;

  const search = el('input', { class: 'input', type: 'search', placeholder: '종목명 또는 코드 검색', value: f.q, autocomplete: 'off' });
  const sortSel = el('select', { class: 'input', 'aria-label': '정렬' }, SORTS.map(([v, l]) => el('option', { value: v, selected: v === f.sort }, l)));
  const chips = el('div', { class: 'chips scroll' });
  const list = el('ul', { class: 'stocklist' });
  const status = el('div', {}, skeleton(5));
  const info = el('div', { class: 'small muted', style: 'margin-bottom:8px' });
  const more = el('button', { class: 'btn secondary mt16', type: 'button', style: 'display:none' }, '더 보기');

  const save = () => sessionStorage.setItem('marketFilters', JSON.stringify(f));
  let industries = [];
  const drawChips = () => chips.replaceChildren(...[{ code: '', name: '전체' }, ...industries].map((i) =>
    el('button', { class: `chip ${f.industry === i.code ? 'on' : ''}`, type: 'button', onclick: () => { f.industry = i.code; save(); drawChips(); load(true); } }, i.name)));

  let seq = 0;
  async function load(reset) {
    const mine = ++seq;
    if (reset) { page = 1; list.replaceChildren(); status.replaceChildren(skeleton(4)); more.style.display = 'none'; }
    const [sort, order] = f.sort.split('|');
    try {
      const d = await get('/market/stocks', { q: f.q, industry: f.industry, sort, order, page, pageSize: 20 });
      if (!ctx.isCurrent() || mine !== seq) return;
      status.replaceChildren();
      d.items.forEach((s) => list.append(stockRow(s)));
      info.textContent = `${d.total}개 종목`;
      if (!d.total) status.replaceChildren(el('div', { class: 'empty' }, '조건에 맞는 종목이 없습니다.'));
      more.style.display = page < d.totalPages ? 'block' : 'none';
    } catch (e) {
      if (mine === seq) status.replaceChildren(el('div', { class: 'err' }, e.message));
    }
  }

  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { f.q = search.value.trim(); save(); load(true); }, 300); });
  sortSel.addEventListener('change', () => { f.sort = sortSel.value; save(); load(true); });
  more.addEventListener('click', () => { page += 1; load(false); });

  root.append(el('main', { class: 'page' },
    el('h2', { style: 'margin-bottom:12px' }, 'VEX 시장'),
    el('div', { class: 'searchbar' }, search, sortSel), chips,
    info, el('div', { class: 'card', style: 'padding:8px 16px' }, list, status), more));

  get('/market/industries').then((d) => { industries = d.industries; if (ctx.isCurrent()) drawChips(); }).catch(() => {});
  drawChips();
  load(true);

  // 가격이 스스로 움직이므로 목록도 몇 초마다 조용히 새로 고친다 (검색창을 누르고 있을 땐 쉬고, 화면을 벗어나면 멈춘다)
  const refreshTimer = setInterval(async () => {
    if (!ctx.isCurrent()) { clearInterval(refreshTimer); return; }
    if (document.hidden || document.activeElement === search) return;
    const [sort, order] = f.sort.split('|');
    try {
      const d = await get('/market/stocks', { q: f.q, industry: f.industry, sort, order, page: 1, pageSize: Math.min(60, page * 20) });
      if (!ctx.isCurrent()) return;
      list.replaceChildren(...d.items.map((x) => stockRow(x)));
    } catch { /* 다음 번에 다시 */ }
  }, 6000);
}
