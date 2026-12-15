const routes = new Map();
let current = 0;

export function define(path, config) { routes.set(path, config); }
export function go(path) { if (location.hash === `#${path}`) window.dispatchEvent(new Event('hashchange')); else location.hash = path; }

export function start(render) {
  const run = () => {
    const path = location.hash.replace(/^#/, '') || '/';
    const cfg = routes.get(path) || routes.get('/');
    current += 1;
    render(path in Object.fromEntries(routes) ? path : '/', cfg, current);
  };
  window.addEventListener('hashchange', run);
  run();
}
export const isCurrent = (token) => token === current;
