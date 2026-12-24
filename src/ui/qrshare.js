// 연결된 폰: 설정 > 동기화 > 다른 폰 연결하기 (B-043). QR 을 60초 동안만 화면에 그린다.
// 60초가 지나거나 앱이 뒤로 가면 QR 만 지우고 안내와 "QR 다시 보기" 를 남긴다.
// QR 에는 토큰과 암호화 코드가 들어 있다 → 저장·공유·복사 버튼을 두지 않고, 닫을 때 바로 지운다.
import { h } from './dom.js';
import { MSG } from '../github.js';
import { DEVICE_USERS } from '../model.js';
import { buildLink } from '../qr/payload.js';
import { loadDrawer, wipe } from '../qr/codec.js';

const APP_URL = 'https://yoonwooseong.github.io/account-book/';
const SHOW_MS = 60 * 1000;

let closeOpen = null;

/** 지금 QR 을 만들 수 없는 이유. 만들 수 있으면 null (연결된 상태에서만 부른다) */
export function shareBlocked(store) {
  const v = store.getVault();
  const st = store.getSyncState();
  if (st.vault === 'locked') return '가계부가 잠겨 있어요. 내역 암호화 칸에서 잠금을 풀면 다른 폰을 연결할 수 있어요.';
  if (v && (v.pending || st.vault !== 'on')) return '암호화를 마무리하는 중이에요. 끝나면 다른 폰을 연결할 수 있어요.';
  if (!v && st.holdPlain) return '아직 올리지 않은 리포예요. 내역 암호화 칸에서 먼저 골라 주시면 다른 폰을 연결할 수 있어요.';
  if (!st.vault) return '연결을 확인하는 중이에요. 동기화가 되면 다른 폰을 연결할 수 있어요.';
  if ([MSG.forbidden, MSG.notfound, MSG.readonly].includes(st.lastError)) return '이 폰의 동기화가 안 되고 있어요. 위의 마지막 오류를 해결하면 다른 폰을 연결할 수 있어요.';
  if (st.lastError === MSG.auth) return '토큰이 만료됐거나 올바르지 않아요. 새 토큰을 저장하면 다른 폰을 연결할 수 있어요.';
  if (!linkText(store)) return '저장된 토큰이나 리포 이름의 형식이 달라 QR 을 만들 수 없어요. 새 폰에서는 직접 입력해 주세요.';
  return null;
}

/** 새 폰은 상대방 것으로 추천한다 */
function linkText(store) {
  const v = store.getVault();
  const me = DEVICE_USERS.find((m) => m !== store.getDevice().me);
  return buildLink({ ...store.getConnection(), code: v ? v.code : '', me });
}

export function openShare(ctx) {
  const { store } = ctx;
  if (closeOpen) return;
  const blockedNow = () => (store.getConnection() ? shareBlocked(store) : '동기화 연결을 먼저 해 주세요.');
  const refuse = (reason) => {
    ctx.toast(reason, { type: 'error', duration: 4500 });
    ctx.render();
  };
  const blocked = blockedNow();
  if (blocked) { refuse(blocked); return; }

  const opener = document.activeElement;
  const canvas = h('canvas', { class: 'qr-canvas', role: 'img', 'aria-label': '연결 QR', hidden: true });
  const again = h('button', { type: 'button', class: 'btn btn-primary', 'data-qr-again': '', onclick: () => show() }, 'QR 다시 보기');
  const off = h('div', { class: 'qr-off', hidden: true }, again);
  const left = h('p', { class: 'qr-left', 'data-qr-left': '', 'aria-live': 'off' });
  const cancel = h('button', { type: 'button', class: 'sheet-cancel', onclick: () => close() }, '닫기');
  const sheet = h('div', { class: 'sheet qr-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'qr-title' },
    h('div', { class: 'sheet-header' }, cancel, h('h2', { class: 'sheet-title', id: 'qr-title' }, '다른 폰 연결하기'), h('span')),
    h('div', { class: 'sheet-body qr-share' },
      h('p', { class: 'qr-step' }, '1. 새 폰의 사파리에서 ', h('strong', null, APP_URL.replace(/^https:\/\/|\/$/g, '')), ' 을 열고 공유 → 홈 화면에 추가'),
      h('p', { class: 'qr-step' }, '2. 추가한 앱을 열어 아래 QR 을 찍고, ', store.getVault() ? '결혼기념일을 골라 연결' : '연결'),
      h('p', { class: 'qr-camera', 'data-qr-camera': '' }, '기본 카메라로 찍지 마세요. 새 폰 가계부 앱의 "QR 로 연결"로 찍으세요'),
      canvas,
      off,
      left,
      h('p', { class: 'vault-warn' }, '이 QR 은 비밀번호와 같으니 찍어 보내지 마세요'),
    ),
  );

  let timer = null;
  let shown = ''; // QR 을 그린 연결. 다른 탭에서 바뀌면 지우려고 비교한다
  let run = 0;
  const connKey = () => JSON.stringify(store.getConnection());

  function hide(message) {
    run += 1; // 받는 중이던 그리기도 취소
    clearInterval(timer);
    shown = '';
    wipe(canvas);
    off.style.height = canvas.style.height; // 자리를 유지해 글이 움직이지 않게
    canvas.hidden = true;
    off.hidden = false;
    left.textContent = message;
  }

  function show() {
    const reason = blockedNow();
    if (reason) { close(); refuse(reason); return; }
    run += 1;
    const mine = run;
    off.hidden = true;
    left.textContent = 'QR 을 만드는 중…';
    loadDrawer().then((draw) => {
      if (closeOpen !== close || mine !== run) return; // 받는 동안 닫힘
      canvas.hidden = false;
      // 낮은 화면(가로)에서는 QR 전체가 보이도록 높이에 맞춘다
      draw(canvas, linkText(store), Math.min(sheet.clientWidth - 32, 420, Math.max(240, window.innerHeight - 120)));
      const r = canvas.getBoundingClientRect();
      if (r.bottom > window.innerHeight) canvas.scrollIntoView({ block: 'end' });
      shown = connKey();
      const until = Date.now() + SHOW_MS;
      const tick = () => {
        const sec = Math.ceil((until - Date.now()) / 1000);
        if (sec <= 0) hide('60초가 지나 QR 을 지웠어요');
        else left.textContent = `${sec}초 뒤 QR 이 지워져요`;
      };
      timer = setInterval(tick, 250);
      tick();
    }).catch(() => {
      if (closeOpen === close && mine === run) hide('QR 을 만들지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요');
    });
  }

  function close() {
    if (closeOpen !== close) return;
    closeOpen = null;
    run += 1;
    clearInterval(timer);
    wipe(canvas);
    sheet.remove();
    document.body.classList.remove('sheet-open');
    document.removeEventListener('visibilitychange', onHidden);
    window.removeEventListener('pagehide', onAway);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('keydown', onKey);
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  }
  const onAway = () => { if (off.hidden) hide('앱을 벗어나 QR 을 지웠어요'); };
  const onHidden = () => { if (document.visibilityState === 'hidden') onAway(); };
  const onStorage = () => { if (shown && shown !== connKey()) hide('연결이 바뀌어 QR 을 지웠어요'); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  closeOpen = close;
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', onAway);
  window.addEventListener('storage', onStorage);
  document.addEventListener('keydown', onKey);
  sheet.addEventListener('contextmenu', (e) => e.preventDefault());
  document.body.append(sheet);
  document.body.classList.add('sheet-open');
  cancel.focus({ preventScroll: true });
  show();
}
