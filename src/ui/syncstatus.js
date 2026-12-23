// 동기화 상태 표시 (B-010). 대시보드·내역 상단에 1개. 탭하면 설정 > 동기화로 이동.
import { h } from './dom.js';

/** '방금' / '3분 전' / '2시간 전' / '5일 전' */
export function relativeTime(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const sec = Math.max(0, Math.floor((now - t) / 1000));
  if (sec < 60) return '방금';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분 전`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  return `${Math.floor(hr / 24)}일 전`;
}

/** sync.getStatus() → { text, tone } (tone: muted | busy | ok | warn | error) */
export function statusLabel(st, now = Date.now()) {
  switch (st.state) {
    case 'local': return { text: '이 기기에만 저장', tone: 'muted' };
    case 'syncing': return { text: '동기화 중…', tone: 'busy' };
    case 'error': return { text: '동기화 실패 · 탭하여 확인', tone: 'error' };
    case 'locked': return { text: st.pending ? `잠겨 있음 · 대기 ${st.pending}건 · 탭하여 풀기` : '잠겨 있음 · 탭하여 풀기', tone: 'warn' };
    case 'hold': return { text: '아직 올리지 않음 · 탭하여 암호화 선택', tone: 'warn' };
    case 'offline': return { text: st.pending ? `대기 ${st.pending}건 · 오프라인` : '오프라인', tone: 'warn' };
    default:
      if (st.pending) return { text: `대기 ${st.pending}건`, tone: 'warn' };
      if (!st.lastSyncAt) return { text: '동기화 대기', tone: 'muted' };
      return { text: `동기화됨 · ${relativeTime(st.lastSyncAt, now)}`, tone: 'ok' };
  }
}

/** 설정 > 동기화 제목 줄 상태 */
export function syncSummary(st, now = Date.now()) {
  const wait = st.pending ? `대기 ${st.pending.toLocaleString('ko-KR')}건` : '';
  switch (st.state) {
    case 'local': return { text: '연결 안 됨' };
    case 'syncing': return { text: '동기화 중…' };
    case 'error': return { text: '동기화 실패', warn: true };
    case 'locked': return { text: '잠겨서 멈춤', warn: true };
    case 'hold': return { text: '올리기 멈춤', warn: true };
    case 'offline': return { text: wait ? `오프라인 · ${wait}` : '오프라인' };
    default:
      if (wait) return { text: wait };
      return { text: st.lastSyncAt ? `동기화됨 · ${relativeTime(st.lastSyncAt, now)}` : '동기화 대기' };
  }
}

function paint(el, st) {
  const { text, tone } = statusLabel(st);
  el.className = `sync-badge sync-${tone}`;
  el.lastChild.textContent = text;
  el.setAttribute('aria-label', `동기화 상태: ${text}. 탭하면 동기화 설정으로 이동`);
}

export function syncBadge(ctx) {
  const el = h('button', {
    type: 'button',
    'data-sync-badge': '',
    onclick: () => {
      const st = ctx.sync.getStatus();
      if (st.vault === 'locked' || st.state === 'hold') ctx.openVault();
      else ctx.openSyncSettings();
    },
  }, h('span', { class: 'sync-dot', 'aria-hidden': 'true' }), h('span', { class: 'sync-text' }));
  paint(el, ctx.sync.getStatus());
  return h('div', { class: 'sync-row' }, el);
}

/** 화면 전체를 다시 그리지 않고 상태 표시만 갱신 */
export function refreshSyncBadges(ctx) {
  const st = ctx.sync.getStatus();
  for (const el of document.querySelectorAll('[data-sync-badge]')) paint(el, st);
}
