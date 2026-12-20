// src/auth.js — 관리자 만들기·로그인·세션 (결정사항 A, 채팅 3-5)
// -----------------------------------------------------------------------------
// R2 meta/admin.json (이 파일 1개를 지우면 다시 "관리자 만들기" 화면이 나온다)
//   { v, email, pw:{alg,iter,salt,hash}, session_key, cf:{token,account_id,account_name}, created_at, updated_at }
// - 비밀번호: WebCrypto PBKDF2-SHA256. 반복 횟수는 무료 플랜 CPU 10ms 안에 들도록 정했다(PBKDF2_ITER).
// - 세션: 쿠키 aml_s = "{만료초}.{HMAC(session_key, 'sess:'+만료초)}"  HttpOnly·Secure·SameSite=Strict·30일.
//   서버에 세션 목록을 두지 않는다. 비밀번호를 바꾸면 session_key가 바뀌어 모든 기기가 로그아웃된다.
// - 잠금: 같은 IP에서 5번 틀리면 15분 잠금 (R2 meta/login_fail/{IP해시}.json)
// - 호환: 환경변수 AML_ADMIN_TOKEN(32자 이상)이 있으면 Authorization: Bearer 로도 관리 API를 쓸 수 있다.
//   그리고 그런 사이트는 관리자 만들기 때 그 값을 한 번 입력해야 한다(이미 설치한 사이트를 남이 가로채지 못하게).
// -----------------------------------------------------------------------------
import { KEY, fail, getJson, hmacHex, json, nowIso, randomHex, readJson, safeEqual, sha256Hex } from './common.js';
import { checkToken, clearUsageMemo } from './usage.js';
import { loadAml, effective } from './aml.js';

export const PBKDF2_ITER = 20000;       // 로컬 workerd 측정: 약 3.6ms (2026-10-28). 10ms 한도 안에 여유를 둔다.
const SESSION_DAYS = 30;
const SHORT_HOURS = 12;     // (CH-2a) "다시 묻지 않기" 를 고르지 않은 로그인
const PASS_MAX_S = 600;     // (CH-2a) aimusiclist 확인표 유효 시간 상한(초) — aimusiclist 는 120초로 준다
const COOKIE = 'aml_s';
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[A-Za-z]{2,}$/;
const MEMO_MS = 30 * 1000;

let memo = null; // { at, data, etag }
export async function loadAdmin(env, fresh) {
  if (!fresh && memo && Date.now() - memo.at < MEMO_MS) return memo;
  const { data, etag } = await getJson(env, KEY.admin);
  memo = { at: Date.now(), data: data && data.email && data.pw ? data : null, etag };
  return memo;
}
async function saveAdmin(env, data, etag) {
  data.updated_at = nowIso();
  const opts = { httpMetadata: { contentType: 'application/json' } };
  opts.onlyIf = etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' }; // 새로 만들 때는 "없을 때만"
  const res = await env.BUCKET.put(KEY.admin, JSON.stringify(data), opts);
  if (!res) fail(409, 'err.setup.done');
  memo = { at: Date.now(), data, etag: res.etag };
}
export const legacyToken = (env) => (String(env.AML_ADMIN_TOKEN || '').length >= 32 ? String(env.AML_ADMIN_TOKEN) : '');

// ── 비밀번호 해시 ──────────────────────────────────────────────────────────────
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
async function pbkdf2(password, saltHex, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: iter }, key, 256));
}
export async function hashPassword(password) {
  const salt = randomHex(16);
  return { alg: 'pbkdf2-sha256', iter: PBKDF2_ITER, salt, hash: await pbkdf2(password, salt, PBKDF2_ITER) };
}
async function checkPassword(pw, password) {
  if (!pw || pw.alg !== 'pbkdf2-sha256') return false;
  return safeEqual(await pbkdf2(password, pw.salt, pw.iter), pw.hash);
}

// ── 세션 쿠키 ──────────────────────────────────────────────────────────────────
function cookieOf(request, name) {
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : '';
}
// (CH-2a) keep = "이 PC 에서 다시 묻지 않기" → 30일 쿠키. 고르지 않으면 브라우저를 닫으면 끝나는 쿠키(최대 12시간) — 다음에 다시 묻는다
async function makeCookie(admin, keep = true) {
  const exp = Math.floor(Date.now() / 1000) + (keep ? SESSION_DAYS * 86400 : SHORT_HOURS * 3600);
  const sig = await hmacHex(admin.session_key, 'sess:' + exp);
  return `${COOKIE}=${exp}.${sig}; Path=/; HttpOnly; Secure; SameSite=Strict` + (keep ? `; Max-Age=${SESSION_DAYS * 86400}` : '');
}
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
// (11-20 형) 방문자 화면 위쪽 「로그인 · 내 프로필 메뉴」 표시: 세션 쿠키는 HttpOnly 라 JS 가 못 보므로, 「로그인했을 수 있음」 표시만 따로 둔다(값 없음 — 비밀 아님).
//   이 표시가 있을 때만 visitor.js 가 /api/auth/status 를 1번 묻는다 → 다른 방문자는 요청 0(하루 10만 요청 한도 그대로).
const HINT = 'aml_li';
const hintCookie = (keep) => `${HINT}=1; Path=/; Secure; SameSite=Lax` + (keep ? `; Max-Age=${SESSION_DAYS * 86400}` : '');
const clearHint = () => `${HINT}=; Path=/; Secure; SameSite=Lax; Max-Age=0`;
function withHint(res, keep) { res.headers.append('set-cookie', hintCookie(keep)); return res; }

async function sessionValid(request, admin) {
  // (P2, 11-18) 피씨판: 쿠키 대신 머리글 X-Aml-Session 으로 같은 서명 값을 보낸다 (브라우저가 아니라 다른 사이트가 대신 보낼 수 없음)
  const v = cookieOf(request, COOKIE) || String(request.headers.get('x-aml-session') || '');
  const m = v.match(/^(\d{9,12})\.([a-f0-9]{64})$/);
  if (!m || !admin) return false;
  if (+m[1] < Date.now() / 1000) return false;
  return safeEqual(await hmacHex(admin.session_key, 'sess:' + m[1]), m[2]);
}

// 관리 API 인증: 쿠키 세션 → (호환) Bearer AML_ADMIN_TOKEN. 실패하면 401.
// 바꾸는 요청(GET 이외)은 다른 사이트에서 온 것이 아닌지 Origin도 확인한다.
export async function requireAdmin(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) fail(403, 'err.auth.origin');
  }
  const { data } = await loadAdmin(env);
  if (data && await sessionValid(request, data)) return data;
  const legacy = legacyToken(env);
  const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (legacy && bearer && await safeEqual(bearer, legacy)) return data || {};
  fail(401, data ? 'err.auth.required' : 'err.auth.no_admin');
}

// ── 로그인 실패 잠금 (IP별) ─────────────────────────────────────────────────────
async function ipKey(request) {
  return KEY.loginFail((await sha256Hex('ip:' + (request.headers.get('cf-connecting-ip') || 'local'))).slice(0, 24));
}
async function checkLock(env, key) {
  const { data } = await getJson(env, key);
  if (data && data.until && Date.parse(data.until) > Date.now()) {
    fail(429, 'err.auth.locked', { minutes: Math.ceil((Date.parse(data.until) - Date.now()) / 60000) });
  }
  return data && !(data.until && Date.parse(data.until) <= Date.now()) ? data : { fails: 0 };
}
async function addFail(env, key, state) {
  const fails = (state.fails || 0) + 1;
  const rec = fails >= MAX_FAILS ? { fails: 0, until: new Date(Date.now() + LOCK_MS).toISOString() } : { fails };
  await env.BUCKET.put(key, JSON.stringify(rec));
  return rec;
}

// ── 주소별 처리 (/api/auth/*, /api/setup*) ──────────────────────────────────────
// 반환: Response 또는 null(이 파일이 맡지 않는 주소)
export async function authFetch(request, env, ctx, url, hooks) {
  const p = url.pathname, M = request.method;
  if (p === '/api/auth/status' && M === 'GET') return status(request, env);
  if (p === '/api/setup/token-check' && M === 'POST') return setupTokenCheck(request, env);
  if (p === '/api/setup' && M === 'POST') return setup(request, env, ctx, url, hooks);
  if (p === '/api/auth/login' && M === 'POST') return login(request, env);
  if (p === '/api/auth/pass' && M === 'POST') return passLogin(request, env);   // (CH-2a)
  if (p === '/api/auth/logout' && M === 'POST') { const r = json({ ok: true }, 200, { 'set-cookie': clearCookie() }); r.headers.append('set-cookie', clearHint()); return r; }
  if (p === '/api/admin/account' && M === 'POST') return updateAccount(request, env);
  return null;
}

async function status(request, env) {
  const { data } = await loadAdmin(env, true);
  const logged = !!(data && await sessionValid(request, data));
  return json({
    ok: true, admin_exists: !!data, logged_in: logged,
    legacy_token_required: !data && !!legacyToken(env),
    email: logged ? data.email : undefined,
    multi: logged && env.AML_MULTI === '1' ? true : undefined,   // (11-20) 방문자 화면 프로필 메뉴의 「내 사이트들」
  });
}

// 설치 전(관리자가 없을 때) 또는 로그인한 관리자만 토큰을 검사할 수 있다
async function setupTokenCheck(request, env) {
  const { data } = await loadAdmin(env);
  if (data && !(await sessionValid(request, data))) fail(401, 'err.auth.required');
  const b = await readJson(request, 4096);
  const r = await checkToken(env, b.token, typeof b.account_id === 'string' ? b.account_id : '');
  if (r.need_choice) return json({ ok: true, need_choice: true, accounts: r.accounts });
  return json({ ok: true, account: r.account, accounts: r.accounts });
}

function vEmail(v) {
  v = typeof v === 'string' ? v.trim() : '';
  if (v.length > 254 || !EMAIL_RE.test(v)) fail(400, 'err.setup.email_invalid');
  return v;
}
function vPassword(v) {
  if (typeof v !== 'string' || [...v].length < 6) fail(400, 'err.setup.password_short', { min: 6 });
  if (v.length > 200) fail(400, 'err.request.invalid', { field: 'password' });
  return v;
}

// POST /api/setup  {email, password, password2, cf_token, account_id?, legacy_token?}
async function setup(request, env, ctx, url, hooks) {
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) fail(403, 'err.auth.origin');
  const cur = await loadAdmin(env, true);
  if (cur.data) fail(409, 'err.setup.done');
  const b = await readJson(request, 8192);
  const legacy = legacyToken(env);
  if (legacy && !(typeof b.legacy_token === 'string' && await safeEqual(b.legacy_token.trim(), legacy))) fail(401, 'err.setup.legacy_token');
  const email = vEmail(b.email);
  const password = vPassword(b.password);
  if (b.password2 !== undefined && b.password2 !== password) fail(400, 'err.setup.password_mismatch');
  const tk = await checkToken(env, b.cf_token, typeof b.account_id === 'string' ? b.account_id : '');
  if (tk.need_choice) fail(400, 'err.cf.choose_account');

  const admin = {
    v: 1, email, pw: await hashPassword(password), session_key: randomHex(32),
    cf: { token: tk.token, account_id: tk.account.id, account_name: tk.account.name },
    created_at: nowIso(),
  };
  await saveAdmin(env, admin, cur.etag); // 이미 있으면(동시에 다른 사람이 먼저) 409
  clearUsageMemo();
  // site_secret 만들기 + aimusiclist 자동 등록 (응답을 늦추지 않게 뒤에서)
  if (hooks && hooks.afterSetup) ctx.waitUntil(hooks.afterSetup(env, ctx, url, admin).catch((e) => console.error(e)));
  return withHint(json({ ok: true, email }, 201, { 'set-cookie': await makeCookie(admin) }), true);
}

// POST /api/auth/login {email, password}
async function login(request, env) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) fail(403, 'err.auth.origin');
  const key = await ipKey(request);
  const state = await checkLock(env, key);
  const b = await readJson(request, 4096);
  const { data } = await loadAdmin(env, true);
  if (!data) fail(409, 'err.auth.no_admin');
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const okEmail = email === String(data.email).toLowerCase();
  const okPw = typeof b.password === 'string' && b.password.length <= 200 && await checkPassword(data.pw, b.password); // 이메일이 틀려도 같은 시간이 걸리게
  if (!okEmail || !okPw) {
    const rec = await addFail(env, key, state);
    if (rec.until) fail(429, 'err.auth.locked', { minutes: Math.ceil(LOCK_MS / 60000) });
    fail(401, 'err.auth.wrong_login', { left: MAX_FAILS - rec.fails });
  }
  if (state.fails) await env.BUCKET.delete(key);
  const ck = await makeCookie(data, b.keep === undefined ? true : !!b.keep);   // (CH-2a) 옛 화면·피씨판(keep 없음)은 예전처럼 30일
  // (P2) 피씨판(X-Aml-Client: pc)에는 같은 세션 값을 본문으로도 준다 → 피씨판이 PC 에 암호화해 두고 X-Aml-Session 으로 보냄. 비밀번호를 바꾸면 함께 무효
  const pc = String(request.headers.get('x-aml-client') || '') === 'pc';
  return withHint(json({ ok: true, email: data.email, ...(pc ? { session: ck.split(';')[0].split('=')[1] } : {}) }, 200, { 'set-cookie': ck }), b.keep === undefined ? true : !!b.keep);
}

// (CH-2a, 형 결정 11-18) POST /api/auth/pass {token} — 비밀번호 대신 aimusiclist 의 짧은 확인표로 관리 세션 열기
//   피씨판 [내 채널] → [관리] 에서 "이 PC 에서 다시 묻지 않기" 를 고른 사람만. 확인표 = {payload b64url}.{HMAC(site_secret, "adminpass:"+payload)}
//   payload {s: 이 사이트 site_id, m: 회원, e: 만료(초), n: 1번만 쓰는 값, k: 1 = 다시 묻지 않기}. site_secret 은 이 사이트와 aimusiclist 만 안다.
//   1번만: meta/pass/{n} 을 "없을 때만" 써서 같은 확인표를 두 번 쓰지 못하게 한다.
async function passLogin(request, env) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) fail(403, 'err.auth.origin');
  const b = await readJson(request, 4096);
  const m = String(b.token || '').match(/^([A-Za-z0-9_-]{20,800})\.([a-f0-9]{64})$/);
  if (!m) fail(400, 'err.auth.pass_invalid');
  const { data: admin } = await loadAdmin(env, true);
  if (!admin) fail(409, 'err.auth.no_admin');
  const eff = effective(env, (await loadAml(env)).data);
  if (!eff.secret || !eff.site_id || !await safeEqual(await hmacHex(eff.secret, 'adminpass:' + m[1]), m[2])) fail(401, 'err.auth.pass_invalid');
  let p = null;
  try { p = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { /* 아래에서 거절 */ }
  const now = Math.floor(Date.now() / 1000);
  if (!p || p.s !== eff.site_id || !/^[a-f0-9]{16,64}$/.test(String(p.n || ''))) fail(401, 'err.auth.pass_invalid');
  if (!(+p.e > now && +p.e <= now + PASS_MAX_S)) fail(401, 'err.auth.pass_expired');
  const once = await env.BUCKET.put('meta/pass/' + p.n, '1', { onlyIf: { etagDoesNotMatch: '*' }, customMetadata: { e: String(p.e) } }).catch(() => null);
  if (!once) fail(401, 'err.auth.pass_used');
  const ck = await makeCookie(admin, !!p.k);
  // (CH-2c) 피씨판(X-Aml-Client: pc)이 [내 채널]에서 관리할 때: 같은 세션 값을 본문으로도 준다(로그인과 같음) → X-Aml-Session 으로 관리 API
  const pc = String(request.headers.get('x-aml-client') || '') === 'pc';
  return withHint(json({ ok: true, email: admin.email, keep: !!p.k, ...(pc ? { session: ck.split(';')[0].split('=')[1] } : {}) }, 200, { 'set-cookie': ck }), !!p.k);
}

// POST /api/admin/account {current_password, email?, new_password?, cf_token?, account_id?}
// 이메일·비밀번호·사용량 토큰 바꾸기. 현재 비밀번호가 맞아야 한다.
async function updateAccount(request, env) {
  await requireAdmin(request, env);
  const { data, etag } = await loadAdmin(env, true);
  if (!data) fail(409, 'err.auth.no_admin');
  const key = await ipKey(request);
  const state = await checkLock(env, key);
  const b = await readJson(request, 8192);
  // M-5: 사용량 키만 넣을 때는 현재 비밀번호가 필요 없다 (읽기 전용 키, 이미 로그인한 관리자). 이메일·비밀번호를 바꿀 때만 확인
  const onlyToken = !!b.cf_token && !b.new_password && !(typeof b.email === 'string' && b.email !== '');
  if (!onlyToken && !(typeof b.current_password === 'string' && await checkPassword(data.pw, b.current_password))) {
    const rec = await addFail(env, key, state);
    if (rec.until) fail(429, 'err.auth.locked', { minutes: Math.ceil(LOCK_MS / 60000) });
    fail(401, 'err.auth.wrong_password', { left: MAX_FAILS - rec.fails });
  }
  const next = { ...data };
  if (b.email !== undefined && b.email !== '') next.email = vEmail(b.email);
  let relog = false;
  if (b.new_password && b.new_password2 !== undefined && b.new_password2 !== b.new_password) fail(400, 'err.setup.password_mismatch');   // M-7 다시 입력
  if (b.new_password) { next.pw = await hashPassword(vPassword(b.new_password)); next.session_key = randomHex(32); relog = true; }
  if (b.cf_token) {
    const tk = await checkToken(env, b.cf_token, typeof b.account_id === 'string' ? b.account_id : '');
    if (tk.need_choice) fail(400, 'err.cf.choose_account');
    next.cf = { token: tk.token, account_id: tk.account.id, account_name: tk.account.name };
    clearUsageMemo();
  }
  await saveAdmin(env, next, etag);
  // 비밀번호를 바꾸면 다른 기기는 로그아웃, 이 기기는 새 쿠키로 계속
  return json({ ok: true, email: next.email }, 200, relog ? { 'set-cookie': await makeCookie(next) } : {});
}

// 관리 화면에 보여 줄 계정 정보 (토큰 값은 보내지 않는다)
export function accountInfo(admin) {
  if (!admin || !admin.email) return null;
  const tok = admin.cf && typeof admin.cf.token === 'string' ? admin.cf.token : '';
  return { email: admin.email, cf_account: admin.cf ? admin.cf.account_name || admin.cf.account_id : null, cf_set: !!(admin.cf && admin.cf.token),
    cf_hint: tokenHint(tok), r2_account: null };   // M-5 (Workers판은 R2 가 바인딩이라 계정 번호를 모른다)
}
// M-5: 넣어 둔 키를 가려서 보여 준다 (앞 머리 cfut_ 같은 것 + 끝 6자). 값 자체는 보내지 않는다
export function tokenHint(tok) {
  if (typeof tok !== 'string' || tok.length < 16) return null;
  const m = tok.match(/^[A-Za-z]{2,6}_/);
  return (m ? m[0] : '') + '••••••••' + tok.slice(-6);
}

// ── (CH-SWITCH 3.66.0, 형 11-28) 아티스트 바꾸기: 같은 여러 채널 Worker 의 다른 채널로 로그인 그대로 건너가기 ──────────
//   로그인 쿠키는 주소(호스트)마다 따로라서 wind.aimusiclist.com 에서 rain.aimusiclist.com 으로 가면 쿠키가 없다.
//   지금 세션이 맞을 때 60초짜리 표(hop)를 만들어 → 그 주소의 /_hop?t= 가 같은 세션 쿠키(같은 만료)를 다시 놓는다. 1번만 쓰임.
//   표 = {payload b64url}.{HMAC(session_key, "hop:"+payload)} · payload {s: 채널 이름, x: 지금 세션 만료(초), e: 표 만료(초), n: 1번만 값}
const HOP_S = 60;
const b64u = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export async function hopToken(request, env, site) {
  const admin = await requireAdmin(request, env);
  if (!admin || !admin.session_key) fail(401, 'err.auth.required');
  const v = cookieOf(request, COOKIE) || String(request.headers.get('x-aml-session') || '');
  const m = v.match(/^(\d{9,12})\./);
  const now = Math.floor(Date.now() / 1000);
  const x = m ? +m[1] : now + SHORT_HOURS * 3600;
  const body = b64u(JSON.stringify({ s: site, x, e: now + HOP_S, n: randomHex(12) }));
  return body + '.' + await hmacHex(admin.session_key, 'hop:' + body);
}
// 표 확인 → [세션 쿠키, 힌트 쿠키] 또는 fail(401)
export async function hopCookies(env, site, token) {
  const mm = String(token || '').match(/^([A-Za-z0-9_-]{20,400})\.([a-f0-9]{64})$/);
  if (!mm) fail(401, 'err.auth.pass_invalid');
  const { data: admin } = await loadAdmin(env, true);
  if (!admin || !admin.session_key || !await safeEqual(await hmacHex(admin.session_key, 'hop:' + mm[1]), mm[2])) fail(401, 'err.auth.pass_invalid');
  let p = null;
  try { p = JSON.parse(atob(mm[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { /* 아래에서 거절 */ }
  const now = Math.floor(Date.now() / 1000);
  if (!p || p.s !== site || !/^[a-f0-9]{24}$/.test(String(p.n || ''))) fail(401, 'err.auth.pass_invalid');
  if (!(+p.e >= now && +p.e <= now + HOP_S) || !(+p.x > now)) fail(401, 'err.auth.pass_expired');
  const once = await env.BUCKET.put('meta/pass/h' + p.n, '1', { onlyIf: { etagDoesNotMatch: '*' }, customMetadata: { e: String(p.e) } }).catch(() => null);
  if (!once) fail(401, 'err.auth.pass_used');
  const keep = +p.x - now > SHORT_HOURS * 3600;
  const sess = `${COOKIE}=${p.x}.${await hmacHex(admin.session_key, 'sess:' + p.x)}; Path=/; HttpOnly; Secure; SameSite=Strict` + (keep ? `; Max-Age=${+p.x - now}` : '');
  return [sess, hintCookie(keep)];
}
