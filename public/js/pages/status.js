import { el, skeleton } from '../components/ui.js';
import { get } from '../api.js';
import { go } from '../router.js';

const BADGE = { ok: ['정상', 'ok'], up: ['연결됨', 'ok'], degraded: ['주의', 'warn'], down: ['연결 실패', 'bad'], not_configured: ['미설정', 'warn'] };
const badge = (k) => { const b = BADGE[k] || [k, '']; return el('span', { class: `badge ${b[1]}` }, b[0]); };

export function statusPage(root, ctx) {
  const box = el('div', {}, skeleton(4));
  const load = async () => {
    box.replaceChildren(skeleton(4));
    try {
      const d = await get('/health');
      if (!ctx.isCurrent()) return;
      box.replaceChildren(
        el('div', { class: 'row' }, el('span', {}, '서버'), badge(d.status)),
        el('div', { class: 'row' }, el('span', {}, '데이터베이스'), badge(d.database.status)),
        el('div', { class: 'row' }, el('span', {}, '버전'), el('span', {}, d.version)),
        el('div', { class: 'row' }, el('span', {}, '환경'), el('span', {}, d.environment)),
        el('div', { class: 'row' }, el('span', {}, '가동 시간'), el('span', {}, `${d.uptimeSeconds}초`)));
    } catch (e) {
      box.replaceChildren(el('div', { class: 'row' }, el('span', {}, '서버'), badge('down')), el('div', { class: 'err' }, e.message));
    }
  };
  root.append(el('main', { class: 'page narrow' },
    el('div', { class: 'card' }, el('h2', {}, '시스템 상태'), box),
    el('button', { class: 'btn', type: 'button', onclick: load }, '다시 확인'),
    el('button', { class: 'btn ghost mt8', type: 'button', onclick: () => go('/') }, '돌아가기')));
  load();
}
