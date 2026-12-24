// GitHub REST API (Contents API) 클라이언트.
// - 토큰은 이 모듈 안에서 Authorization 헤더로만 쓰고, 오류 메시지·로그·URL 에 절대 넣지 않는다.
// - Authorization 헤더는 https://api.github.com 으로 가는 요청에만 붙는다.
// - 모든 요청은 cache:'no-store' (GET 응답이 max-age=60 이라 옛 sha 를 받는 것을 막음, decisions.md 실측).

export const API_BASE = 'https://api.github.com';

/** 사용자에게 보여 줄 한국어 문구 (sprint-2 B-007) */
export const MSG = {
  ok: '연결됨 ✓',
  public: '⚠️ 이 리포는 공개 상태예요. 가계부 데이터가 누구에게나 보입니다. GitHub에서 비공개로 바꾼 뒤 다시 시도하세요',
  auth: '토큰이 올바르지 않거나 만료됐어요',
  forbidden: '이 토큰에 리포 권한이 없어요(Contents 읽기/쓰기 필요)',
  readonly: '읽기 전용 토큰이에요(쓰기 권한 필요)',
  notfound: '리포를 찾을 수 없어요. 이름을 확인하거나, 토큰의 리포 선택에 이 리포가 포함됐는지 확인하세요',
  network: '인터넷 연결을 확인하세요',
  timeout: 'GitHub 응답이 너무 늦어요. 잠시 뒤 다시 시도할게요',
  ratelimit: 'GitHub 요청 한도를 넘었어요. 잠시 뒤 다시 시도할게요',
  server: 'GitHub 서버 오류예요. 잠시 뒤 다시 시도할게요',
  conflict: '다른 기기와 동시에 저장해 충돌했어요. 다시 시도할게요',
  other: 'GitHub 요청이 실패했어요',
};

/**
 * kind: auth(401) | forbidden(403) | notfound(404) | conflict(409, 422-sha) | ratelimit | server(5xx)
 *       | network | other
 * 요청 헤더·토큰·응답 원문은 담지 않는다 (status·kind·한국어 message 만).
 */
export class GitHubError extends Error {
  constructor(kind, status, message) {
    super(message || MSG[kind] || MSG.other);
    this.name = 'GitHubError';
    this.kind = kind;
    this.status = status;
  }
}

// ---------- 입력 검증 ----------

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;

/** 'owner/repo' 파싱. 실패 시 null */
export function parseRepo(text) {
  const m = /^\s*([^/\s]+)\/([^/\s]+?)(?:\.git)?\s*$/.exec(String(text || ''));
  if (!m || !OWNER_RE.test(m[1]) || !REPO_RE.test(m[2]) || m[2] === '.' || m[2] === '..') return null;
  return { owner: m[1], repo: m[2] };
}

export function isValidBranch(b) {
  return typeof b === 'string' && BRANCH_RE.test(b) && !b.includes('..') && !b.startsWith('/') && !b.endsWith('/');
}

/** 화면 표시용: 'github_pat_…abcd' (접두어 + 끝 4자리). 원문은 다시 보여 주지 않는다 */
export function maskToken(token) {
  const t = String(token || '');
  if (!t) return '';
  const m = /^(github_pat_|gh[pousr]_)/.exec(t);
  return `${m ? m[1] : ''}…${t.slice(-4)}`;
}

// ---------- UTF-8 ↔ Base64 (btoa 는 한글을 직접 못 받음. TextEncoder 없는 환경도 지원) ----------

function utf8Encode(str) {
  if (typeof TextEncoder === 'function') return new TextEncoder().encode(str);
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i += 1;
      } else c = 0xfffd;
    } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

function utf8Decode(bytes) {
  if (typeof TextDecoder === 'function') return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let s = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    let c;
    let n;
    if (b < 0x80) { c = b; n = 0; } else if ((b & 0xe0) === 0xc0) { c = b & 31; n = 1; } else if ((b & 0xf0) === 0xe0) { c = b & 15; n = 2; } else if ((b & 0xf8) === 0xf0) { c = b & 7; n = 3; } else throw new Error('utf8');
    if (i + n >= bytes.length + (n ? 0 : 1)) throw new Error('utf8');
    for (let k = 1; k <= n; k += 1) {
      const x = bytes[i + k];
      if ((x & 0xc0) !== 0x80) throw new Error('utf8');
      c = (c << 6) | (x & 63);
    }
    i += n + 1;
    if (c >= 0x10000) {
      c -= 0x10000;
      s += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 1023));
    } else s += String.fromCharCode(c);
  }
  return s;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function utf8ToBase64(str) {
  const b = utf8Encode(String(str));
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
      + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=')
      + (i + 2 < b.length ? B64[n & 63] : '=');
  }
  return out;
}

export function base64ToUtf8(b64) {
  const clean = String(b64).replace(/[\s\r\n]/g, '').replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let j = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const v = B64.indexOf(clean[i]);
    if (v < 0) throw new Error('base64');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[j] = (acc >> bits) & 0xff;
      j += 1;
    }
  }
  return utf8Decode(bytes.subarray(0, j));
}

// ---------- 클라이언트 ----------

const encPath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

/**
 * conn = { owner, repo, branch, token }, opts.fetch = 테스트용 대체 fetch
 */
export function createClient(conn, { fetch: fetchImpl, timeoutMs = 30000 } = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const { owner, repo, branch, token } = conn;
  const repoBase = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  async function request(method, url, body) {
    if (!url.startsWith(`${API_BASE}/`)) throw new GitHubError('other', 0); // Authorization 은 GitHub API 로만
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    // 시간 제한: 본문까지 받는 시간. 넘으면 네트워크 오류와 같게 다룬다(PUT 이 서버에 반영됐을 수 있어 응답 유실과 같은 규칙으로 복구)
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ac ? setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs) : null;
    let res;
    let data = null;
    try {
      res = await doFetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        credentials: 'omit',
        signal: ac ? ac.signal : undefined,
      });
      try { data = await res.json(); } catch (_) { data = null; }
      if (timedOut) throw new Error('timeout');
    } catch (_) {
      // 원래 오류 객체(요청 정보 포함 가능)는 버리고 종류만 남긴다
      throw new GitHubError('network', 0, timedOut ? MSG.timeout : MSG.network);
    } finally {
      if (ac) clearTimeout(timer);
    }
    if (res.ok) return { status: res.status, data };
    const ghMsg = data && typeof data.message === 'string' ? data.message : '';
    const s = res.status;
    if (s === 401) throw new GitHubError('auth', s);
    if ((s === 403 || s === 429) && /rate limit/i.test(ghMsg)) throw new GitHubError('ratelimit', s);
    if (s === 429) throw new GitHubError('ratelimit', s);
    if (s === 403) throw new GitHubError('forbidden', s);
    if (s === 404) throw new GitHubError('notfound', s);
    if (s === 409) throw new GitHubError('conflict', s);
    if (s === 422 && /sha/i.test(ghMsg)) throw new GitHubError('conflict', s);
    if (s >= 500) throw new GitHubError('server', s);
    throw new GitHubError('other', s, `${MSG.other} (HTTP ${s})`);
  }

  const contentsUrl = (path) => `${repoBase}/contents/${encPath(path)}?ref=${encodeURIComponent(branch)}`;

  return {
    /** GET /repos/{owner}/{repo} → { private, permissions?, defaultBranch } */
    async getRepo() {
      const { data } = await request('GET', repoBase);
      return {
        private: !!(data && data.private),
        permissions: data && data.permissions && typeof data.permissions === 'object' ? data.permissions : null,
        defaultBranch: data && data.default_branch,
      };
    },

    /** 디렉터리 목록 [{ name, path, sha, type }]. 없으면(404) null */
    async listDir(path) {
      const url = path ? contentsUrl(path) : `${repoBase}/contents/?ref=${encodeURIComponent(branch)}`;
      try {
        const { data } = await request('GET', url);
        if (!Array.isArray(data)) return [];
        return data.map((x) => ({ name: String(x.name), path: String(x.path), sha: String(x.sha), type: String(x.type) }));
      } catch (e) {
        if (e instanceof GitHubError && e.kind === 'notfound') return null;
        throw e;
      }
    },

    /** 파일 내용 { sha, text }. 없으면(404) null. 디코딩 실패면 text=null */
    async getFile(path) {
      try {
        const { data } = await request('GET', contentsUrl(path));
        if (!data || Array.isArray(data) || typeof data.sha !== 'string') return { sha: '', text: null };
        let text = null;
        try { text = data.encoding === 'base64' ? base64ToUtf8(data.content || '') : null; } catch (_) { text = null; }
        return { sha: data.sha, text };
      } catch (e) {
        if (e instanceof GitHubError && e.kind === 'notfound') return null;
        throw e;
      }
    },

    /** 파일 생성/수정. sha 없으면 새 파일. 반환: 새 blob sha */
    async putFile(path, text, sha, message) {
      const body = { message, content: utf8ToBase64(text), branch };
      if (sha) body.sha = sha;
      const { data } = await request('PUT', `${repoBase}/contents/${encPath(path)}`, body);
      const newSha = data && data.content && data.content.sha;
      if (typeof newSha !== 'string') throw new GitHubError('other', 0);
      return newSha;
    },
  };
}

/**
 * 연결 테스트 (B-007). 반환 { ok, canSave, message, warning, kind? } — kind: 저장할 수 없는 이유('public' 또는 GitHubError.kind)
 * - ok: 200 + 비공개. canSave: 저장(동기화 시작) 허용 여부
 */
export async function testConnection(conn, opts) {
  try {
    const info = await createClient(conn, opts).getRepo();
    if (!info.private) return { ok: false, canSave: false, message: MSG.public, warning: null, kind: 'public' };
    const warning = info.permissions && info.permissions.push === false ? MSG.readonly : null;
    return { ok: true, canSave: true, message: MSG.ok, warning };
  } catch (e) {
    const message = e instanceof GitHubError ? e.message : MSG.other;
    return { ok: false, canSave: false, message, warning: null, kind: e instanceof GitHubError ? e.kind : 'other' };
  }
}
