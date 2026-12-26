// 새 폰: QR 로 연결 (B-043). 촬영 → (사용자·결혼기념일) → 연결.
// QR 에서 읽은 값은 session 에만 두고(저장·로그 없음) 닫으면 버린다. 연결이 확인돼야 기기에 저장된다.
import { h, clear } from './dom.js';
import { DEVICE_USERS } from '../model.js';
import { ImageError } from '../import/image.js';
import { isSupported, isValidDate } from '../vault.js';
import { parseLink } from '../qr/payload.js';
import { readPhoto } from '../qr/codec.js';

const READ_MSG = {
  none: 'QR 을 찾지 못했어요. QR 전체가 들어오게 가까이에서 다시 찍어 주세요',
  foreign: '가계부 연결 QR 이 아니에요. 연결된 폰의 대시보드 ⚙️ 설정 → 동기화 → 다른 폰 연결하기에 나오는 QR 을 찍어 주세요',
  version: '이 앱이 옛 버전이에요. 앱을 새로고침(업데이트)해 주세요',
  broken: 'QR 내용이 올바르지 않아요. 연결된 폰에서 QR 을 다시 띄워 찍어 주세요',
  photo: '사진을 열지 못했어요. 다시 찍어 주세요',
  load: '인터넷 연결을 확인하고 다시 찍어 주세요',
  crypto: '여기서는 이 가계부를 열 수 없어요. 홈 화면에 추가한 가계부 앱에서 연결해 주세요',
};

let input = null;
let request = null; // { ctx, onDone } — 카메라를 연 곳
let session = null; // { ctx, onDone, sheet, body, link, me, date, busy, message, error, retake }

/** 카메라 열기. 반드시 탭 핸들러 안에서 동기 호출(iOS). onDone: 연결이 끝난 뒤 할 일 */
export function openJoin(ctx, onDone = null) {
  request = { ctx, onDone };
  if (!input) {
    input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true', 'data-qr-input': '' });
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (file) onPhoto(file);
    });
    document.body.append(input);
  }
  input.click();
}

/** 홈 화면 앱이 아닌 아이폰 Safari 탭인지 (저장소가 앱과 따로다) */
const inSafariTab = () => navigator.standalone === false;
const SAFARI_NOTE = '지금은 사파리예요. 먼저 공유 → 홈 화면에 추가한 뒤, 홈 화면의 앱에서 연결하세요.';
export const safariNote = () => (inSafariTab() ? h('p', { class: 'muted small qr-hint' }, SAFARI_NOTE) : null);

/** 'QR 로 연결' 버튼과 짧은 안내 (대시보드·설정 공용) */
export function joinBlock(ctx) {
  return [
    h('button', { type: 'button', class: 'btn btn-primary btn-block', 'data-qr-join': '', onclick: () => openJoin(ctx) }, 'QR 로 연결'),
    safariNote() || h('p', { class: 'muted small qr-hint' }, '연결된 폰의 대시보드 ⚙️ 설정 → 동기화 → 다른 폰 연결하기를 띄우고 찍으세요.'),
  ];
}

/** 대시보드: 아직 연결하지 않은 폰에만 */
export function joinBanner(ctx) {
  if (ctx.store.getConnection()) return null;
  return h('section', { class: 'panel qr-join' }, h('h2', { class: 'panel-title' }, '다른 폰에서 이미 쓰고 있나요?'), ...joinBlock(ctx));
}

function openSheet({ ctx, onDone }) {
  const opener = document.activeElement;
  const body = h('div', { class: 'sheet-body' });
  const cancel = h('button', { type: 'button', class: 'sheet-cancel', onclick: () => close() }, '취소');
  const sheet = h('div', { class: 'sheet qr-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'qr-title' },
    h('div', { class: 'sheet-header' }, cancel, h('h2', { class: 'sheet-title', id: 'qr-title' }, 'QR 로 연결'), h('span')), body);
  session = { ctx, onDone, sheet, body, opener };
  document.addEventListener('keydown', onKey);
  document.body.append(sheet);
  document.body.classList.add('sheet-open');
  cancel.focus({ preventScroll: true });
}

const onKey = (e) => { if (e.key === 'Escape') close(); };

function close() {
  if (!session) return;
  const { sheet, body, opener } = session;
  session = null; // 토큰·코드·날짜를 함께 버린다. 진행 중이던 연결도 저장 직전에 멈춘다
  request = null;
  clear(body);
  sheet.remove();
  document.body.classList.remove('sheet-open');
  document.removeEventListener('keydown', onKey);
  if (opener && opener.isConnected) opener.focus({ preventScroll: true });
}

async function onPhoto(file) {
  if (!request || (session && session.busy)) return;
  if (!session) openSheet(request);
  const s = session;
  Object.assign(s, { link: null, busy: true, message: 'QR 을 읽는 중…', error: false, retake: false });
  paint(s);
  let problem = null;
  try {
    const text = await readPhoto(file, () => session === s);
    const r = text === null ? { error: 'none' } : parseLink(text);
    if (r.error) problem = r.error;
    else if (r.link.code && !isSupported()) problem = 'crypto';
    else s.link = r.link;
  } catch (e) {
    problem = e instanceof ImageError ? 'photo' : 'load';
  }
  if (session !== s) { s.link = null; return; }
  s.busy = false;
  s.message = problem ? READ_MSG[problem] : '';
  s.error = !!problem;
  s.retake = !!problem;
  if (s.link && !s.me) s.me = s.ctx.store.getDevice().me || s.link.me;
  paint(s);
}

function paint(s) {
  const { ctx } = s;
  clear(s.body);
  const message = h('p', { class: `sync-result${s.error ? ' sync-result-error' : ''}`, 'aria-live': 'polite', 'data-qr-msg': '' }, s.message);
  const retake = (primary) => h('button', {
    type: 'button', class: `btn btn-block${primary ? ' btn-primary' : ' vault-back'}`, 'data-qr-retake': '', onclick: () => openJoin(ctx, s.onDone),
  }, 'QR 다시 찍기');
  if (!s.link) {
    s.body.append(message, s.retake ? retake(true) : '');
    return;
  }
  const { conn, code } = s.link;
  const { members } = ctx.store.getSettings();
  const users = DEVICE_USERS.map((m) => {
    const on = s.me === m;
    return h('button', {
      type: 'button', role: 'radio', 'data-qr-me': m, class: `seg-btn${on ? ' active' : ''}`, 'aria-checked': on ? 'true' : 'false', disabled: s.busy,
      style: on ? { background: members[m].color, borderColor: members[m].color } : null,
      onclick: () => { s.me = m; paint(s); },
    }, members[m].name);
  });
  const date = h('input', { id: 'qr-date', class: 'input', type: 'date', value: s.date || '', disabled: s.busy });
  date.addEventListener('input', () => { s.date = date.value; });
  s.body.append(
    h('p', { class: 'vault-lead' }, 'QR 을 읽었어요'),
    h('p', { class: 'field-label' }, '이 폰을 쓰는 사람'),
    h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '이 폰을 쓰는 사람' }, users),
    code ? h('label', { for: 'qr-date', class: 'field-label' }, '결혼기념일') : '',
    code ? date : '',
    targetBox(ctx.store, s.link),
    message,
    h('button', { type: 'button', class: 'btn btn-primary btn-block qr-connect', disabled: s.busy, onclick: () => onConnect(s) }, s.busy ? '연결하는 중…' : '연결'),
    s.retake ? retake(false) : '',
  );
}

const repoLabel = (c) => `${c.owner}/${c.repo}${c.branch === 'main' ? '' : ` (${c.branch})`}`;

/** 이 QR 로 연결하면 무엇이 달라지는지. 누르는 순간의 상태로 다시 계산한다 */
function linkEffect(store, { conn, code }) {
  const cur = store.getConnection();
  const same = !!cur && cur.owner === conn.owner && cur.repo === conn.repo && cur.branch === conn.branch;
  const all = same ? 0 : store.getAllTransactions({ includeDeleted: true }).length; // 삭제 기록에도 가맹점·금액이 있어 함께 센다
  const deleted = all ? all - store.getAllTransactions().length : 0;
  const n = (x) => x.toLocaleString('ko-KR');
  return {
    from: cur && !same ? repoLabel(cur) : null, // 바꾸기 전의 다른 가계부
    plain: !code,
    merge: all ? `${n(all)}건${deleted ? `(삭제 기록 ${n(deleted)}건 포함)` : ''}` : '', // 새 가계부로 올라갈 이 폰의 내역
  };
}

/** 연결 버튼 바로 위: 어디로 연결되는지 항상 전부 보여 준다(말줄임 없음) */
function targetBox(store, link) {
  const { from, plain, merge } = linkEffect(store, link);
  return h('div', { class: `qr-target${plain ? ' qr-target-plain' : ''}`, 'data-qr-target': '' },
    h('p', null, '연결할 가계부: ', h('strong', null, repoLabel(link.conn))),
    from ? h('p', null, `지금 연결된 ${from} 에서 바뀌어요`) : null,
    merge ? h('p', null, `이 폰의 내역 ${merge}이 합쳐져요`) : null,
    plain ? h('p', { class: 'qr-plain', 'data-qr-plain': '' }, '암호화하지 않은 가계부예요. 이 가계부 주소에 들어갈 수 있는 사람은 내역을 모두 볼 수 있어요') : null);
}

/** 다른 가계부로 바꾸거나, 이 폰의 내역이 암호화 없이 올라갈 때만 묻는다. 필요 없으면 null */
function confirmText(store, link) {
  const { from, plain, merge } = linkEffect(store, link);
  const to = repoLabel(link.conn);
  if (!from && !(plain && merge)) return null;
  return [
    from ? `다른 가계부로 바꿀까요?\n${from} → ${to}` : `${to} 에 연결할까요?\n아는 가계부가 아니면 취소하세요.`,
    merge ? `이 폰의 내역 ${merge}이 ${plain ? '암호화 없이 ' : ''}합쳐져요.` : '',
    plain && from ? '암호화하지 않은 가계부예요.' : '',
    from && store.getVault() ? '지금 가계부의 암호화 코드는 이 폰에서 지워져요. 코드를 저장해 두지 않았고 다른 연결된 폰도 없으면 GitHub 의 내역을 다시 열 수 없어요.' : '',
  ].filter(Boolean).join('\n');
}

async function onConnect(s) {
  if (s.busy) return;
  const { ctx, link } = s;
  const fail = (text, retake = false) => {
    s.busy = false;
    s.message = text;
    s.error = true;
    s.retake = retake;
    paint(s);
  };
  if (!s.me) { fail('이 폰을 쓰는 사람을 골라 주세요'); return; }
  if (link.code && !isValidDate(s.date)) { fail('결혼기념일을 골라 주세요'); return; }
  const question = confirmText(ctx.store, link);
  if (question && s.confirmed !== question) {
    if (!window.confirm(question)) return;
    s.confirmed = question; // 날짜를 다시 고를 때 또 묻지 않는다
  }
  Object.assign(s, { busy: true, message: '연결을 확인하는 중…', error: false, retake: false });
  paint(s);
  let res;
  try {
    res = await ctx.sync.linkPhone({ ...link, me: s.me, date: s.date }, () => session === s);
  } catch (e) {
    res = { error: e instanceof ctx.store.StoreError ? e.message : '연결하지 못했어요. 다시 시도해 주세요' };
  }
  if (session !== s) return; // 취소함
  if (res.error) { fail(res.error, !!res.retake); return; }
  const { onDone } = s;
  close();
  if (onDone) onDone();
  ctx.setTab('dashboard');
  ctx.toast(res.readonly ? '연결했어요. 저장 권한이 없어서 이 폰에서는 보기만 할 수 있어요' : '연결했어요. 내역을 불러올게요', res.readonly ? { type: 'error', duration: 4500 } : {});
}
