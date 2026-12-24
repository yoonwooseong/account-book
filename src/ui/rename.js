// B-042 거래처 이름 바꾸기 화면 조각: 원래 이름 표시, 알림 문구, 과거 내역 질문, 설정 목록
import { h } from './dom.js';
import { foldPanel } from './fold.js';
import { findRename, listRenames } from '../import/rename.js';

const short = (s) => { const c = [...s]; return c.length > 20 ? `${c.slice(0, 20).join('')}…` : s; };
const arrow = (from, to) => `"${short(from)}" → "${short(to)}"`;
const LINES_MAX = 5;

/** 이름 칸 아래 작은 줄. 지금 값이 원래 이름과 다를 때만 보인다 */
export function originalNote(input, original) {
  const el = h('p', { class: 'original-name' },
    h('span', null, `원래 이름: ${original}`),
    h('button', {
      type: 'button', class: 'link-btn',
      onclick: () => {
        input.value = original;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      },
    }, '되돌리기'));
  const paint = () => { el.hidden = !original || input.value.trim() === original; };
  input.addEventListener('input', paint);
  paint();
  return el;
}

/** 저장 토스트에 붙일 문구. 저장 전후 settings 를 비교해 실제로 바뀐 규칙만 알린다 */
export function renameNotice(before, after, renames) {
  const now = (r) => findRename(after, r.original);
  const changed = renames.filter((r) => now(r) === r.name && findRename(before, r.original) !== r.name);
  const made = changed.filter((r) => r.name);
  if (made.length) return `다음부터 ${arrow(made[0].original, made[0].name)}${made.length > 1 ? ` 외 ${made.length - 1}개` : ''}`;
  const undone = changed[0];
  return undone ? `"${short(undone.original)}" 이름 바꾸기를 지웠어요` : '';
}

/** 이미 저장한 뒤, 같은 이름의 과거 내역도 바꿀지 1회 묻는다. skip = 방금 저장한 거래 id. 반환: 바꾼 건수. 바꾸다 실패하면 null(오류 토스트가 떠 있음) */
export function askRenamePast(ctx, renames, me, skip = []) {
  const groups = ctx.store.previewRenamePast(renames, skip);
  const n = groups.reduce((s, g) => s + g.count, 0);
  if (!n) return 0;
  const lines = groups.slice(0, LINES_MAX).map((g) => `${arrow(g.from, g.to)}${groups.length > 1 ? ` ${g.count}건` : ''}`);
  if (groups.length > LINES_MAX) lines.push(`외 ${groups.length - LINES_MAX}가지`);
  if (!window.confirm(`저장했어요. 지난 ${n.toLocaleString('ko-KR')}건도 바꿀까요?\n\n${lines.join('\n')}`)) return 0;
  let done = null;
  ctx.safely(() => { done = ctx.store.renamePast(renames, { me, skip }); });
  return done;
}

export function renamePanel(ctx) {
  const { store } = ctx;
  const list = listRenames(store.getSettings());
  const remove = (r) => {
    if (!window.confirm(`"${short(r.name)}" 이름 바꾸기를 지울까요?\n저장된 내역은 그대로예요.`)) return;
    if (!ctx.safely(() => store.deleteRename(r.from, { me: store.getDevice().me }))) return;
    ctx.toast('지웠어요');
    ctx.render();
  };
  return foldPanel('renames', '거래처 이름', { text: list.length ? `${list.length}개` : '없음' },
    h('p', { class: 'muted small' }, list.length
      ? '불러올 때 자동으로 바꾸는 이름이에요. 지워도 저장된 내역은 그대로예요.'
      : '불러온 내역의 이름을 바꿔 저장하면 여기에 기억돼요.'),
    list.length ? h('ul', { class: 'rename-list' }, list.map((r) => h('li', null,
      h('span', { class: 'rename-names' }, h('span', { class: 'muted' }, r.name), ' → ', h('strong', null, r.to)),
      h('button', { type: 'button', class: 'btn btn-small', 'aria-label': `${r.name} 삭제`, onclick: () => remove(r) }, '삭제')))) : null,
  );
}
