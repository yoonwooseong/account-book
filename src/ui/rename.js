// B-042 거래처 이름 바꾸기 화면 조각: 원래 이름 표시, 알림 문구, 설정 목록
import { h } from './dom.js';
import { foldPanel } from './fold.js';
import { findRename, listRenames } from '../import/rename.js';

export const short = (s) => { const c = [...s]; return c.length > 20 ? `${c.slice(0, 20).join('')}…` : s; };
export const arrow = (from, to) => `"${short(from)}" → "${short(to)}"`;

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

export function renamePanel(ctx) {
  const { store } = ctx;
  const list = listRenames(store.getSettings());
  const remove = (r) => {
    if (!window.confirm(`"${short(r.name)}" 이름 바꾸기를 지울까요?\n저장된 내역은 그대로예요.`)) return;
    if (!ctx.safely(() => store.deleteRename(r.from, { me: store.getDevice().me }))) return;
    ctx.toast('지웠어요');
    ctx.render();
  };
  const follow = h('input', {
    type: 'checkbox', id: 'follow-cat', class: 'switch', checked: store.getFollowCategory(),
    onchange: () => {
      if (!ctx.safely(() => store.setFollowCategory(follow.checked))) follow.checked = store.getFollowCategory();
    },
  });
  return foldPanel('renames', '거래처 이름·카테고리', { text: list.length ? `${list.length}개` : '없음' },
    h('div', { class: 'switch-row' },
      h('label', { for: 'follow-cat', class: 'switch-label' }, '카테고리도 이름이 같으면 함께 바꾸기'), follow),
    h('p', { class: 'muted small' }, '켜 두면 카테고리를 하나 고칠 때 이름이 같은 줄도 바뀌고, 다음에 불러올 때도 그 카테고리로 채워요. 끄면 고친 내역만 바뀌어요. 이 폰에만 적용돼요.'),
    h('p', { class: 'muted small' }, list.length
      ? '불러올 때 자동으로 바꾸는 이름이에요. 지워도 저장된 내역은 그대로예요.'
      : '이름을 바꿔 저장할 때 "다음부터도 적용"을 누르면 여기에 기억돼요.'),
    list.length ? h('ul', { class: 'rename-list' }, list.map((r) => h('li', null,
      h('span', { class: 'rename-names' }, h('span', { class: 'muted' }, r.name), ' → ', h('strong', null, r.to)),
      h('button', { type: 'button', class: 'btn btn-small', 'aria-label': `${r.name} 삭제`, onclick: () => remove(r) }, '삭제')))) : null,
  );
}
