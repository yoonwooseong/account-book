// QR 연결 내용 (B-043). 순수 로직: DOM·저장소·네트워크를 모른다.
// 'abook-link:<형식 버전>:<owner>:<repo>:<branch>:<토큰>:<암호화 코드>:<h|w>'
// 토큰과 코드가 들어 있어 비밀번호와 같다 → 출력하거나 오류 문구에 넣지 않는다. 결혼기념일·파생 키는 넣지 않는다.
import { parseRepo, isValidBranch } from '../github.js';
import { normalizeCode } from '../vault.js';

const APP_ID = 'abook-link';
const FORMAT = 1;
const MAX_LEN = 500;
const HINTS = { h: 'husband', w: 'wife' };
const TOKEN_RE = /^(?:github_pat_[A-Za-z0-9_]{20,230}|gh[pousr]_[A-Za-z0-9]{20,230}|[0-9a-f]{40})$/;

/** QR 문자열. 하나라도 규칙에 맞지 않으면 null. code 가 '' 이면 암호화하지 않은 리포, me 는 새 폰 사용자 추천 */
export function buildLink({ owner, repo, branch, token, code = '', me = null }) {
  const hint = Object.keys(HINTS).find((k) => HINTS[k] === me) || '';
  const text = [APP_ID, FORMAT, owner, repo, branch, token, code, hint].join(':');
  return parseLink(text).link ? text : null;
}

/**
 * 찍은 QR 의 내용(신뢰하지 않는 입력) 검증.
 * 반환 { link: { conn, code, me } } | { error: 'foreign'(다른 QR) | 'version'(더 새 앱) | 'broken' }
 */
export function parseLink(text) {
  if (typeof text !== 'string' || !text.startsWith(`${APP_ID}:`)) return { error: 'foreign' };
  if (text.length > MAX_LEN) return { error: 'broken' };
  const [, version, ...rest] = text.split(':');
  if (!/^[1-9]\d{0,2}$/.test(version)) return { error: 'broken' };
  if (Number(version) > FORMAT) return { error: 'version' };
  if (rest.length !== 6) return { error: 'broken' };
  const [owner, repo, branch, token, code, hint] = rest;
  const r = parseRepo(`${owner}/${repo}`);
  if (!r || r.owner !== owner || r.repo !== repo || !isValidBranch(branch)) return { error: 'broken' };
  if (!TOKEN_RE.test(token) || (code !== '' && normalizeCode(code) !== code)) return { error: 'broken' };
  if (hint !== '' && !Object.hasOwn(HINTS, hint)) return { error: 'broken' };
  return { link: { conn: { owner, repo, branch, token }, code, me: HINTS[hint] || null } };
}
