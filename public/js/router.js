const routes = [];
let current = 0;

/** 경로 패턴 등록. '/stock/:ticker' 처럼 :이름 으로 값을 받을 수 있다. */
export function define(pattern, config) {
  routes.push({ pattern, config, parts: pattern.split('/').filter(Boolean) });
}

export function go(path) {
  if (location.hash === `#${path}`) window.dispatchEvent(new Event('hashchange'));
  else location.hash = path;
}

function match(path) {
  const segs = path.split('/').filter(Boolean);
  for (const r of routes) {
    if (r.parts.length !== segs.length) continue;
    const params = {};
    const ok = r.parts.every((p, i) => {
      if (p.startsWith(':')) { try { params[p.slice(1)] = decodeURIComponent(segs[i]); } catch { return false; } return true; }
      return p === segs[i];
    });
    if (ok) return { route: r, params };
  }
  return null;
}

export function start(render) {
  const run = () => {
    const path = location.hash.replace(/^#/, '') || '/';
    const m = match(path) || match('/');
    current += 1;
    render(m.route.pattern, m.route.config, current, m.params);
  };
  window.addEventListener('hashchange', run);
  run();
}
export const isCurrent = (token) => token === current;
