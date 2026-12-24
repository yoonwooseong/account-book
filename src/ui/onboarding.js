// B-006 최초 실행: "이 기기는 누가 쓰나요?"
import { h } from './dom.js';
import { DEVICE_USERS } from '../model.js';
import { openJoin, safariNote } from './qrjoin.js';

export function showOnboarding(ctx, onDone) {
  const settings = ctx.store.getSettings();
  const overlay = h('div', { class: 'onboarding', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ob-title' },
    h('div', { class: 'onboarding-card' },
      h('img', { src: 'icons/icon-192.png', alt: '', width: '72', height: '72', class: 'onboarding-logo' }),
      h('h1', { id: 'ob-title', class: 'onboarding-title' }, '이 기기는 누가 쓰나요?'),
      h('p', { class: 'muted' }, '새 거래의 기본 사용자로 쓰여요. 설정에서 언제든 바꿀 수 있어요.'),
      h('div', { class: 'onboarding-choices' },
        DEVICE_USERS.map((m) => h('button', {
          type: 'button',
          class: 'btn btn-big',
          style: { background: settings.members[m].color, borderColor: settings.members[m].color, color: '#fff' },
          onclick: () => {
            if (ctx.safely(() => ctx.store.setMe(m))) {
              overlay.remove();
              onDone();
            }
          },
        }, settings.members[m].name)),
      ),
      h('button', {
        type: 'button', class: 'btn btn-block', 'data-qr-join': '',
        onclick: () => openJoin(ctx, () => { overlay.remove(); onDone(); }),
      }, '이미 쓰는 폰이 있어요 · QR 로 연결'),
      safariNote(),
    ),
  );
  document.body.append(overlay);
}
