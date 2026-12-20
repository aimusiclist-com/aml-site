// src/gbpass.js — (GB-PASS, 형 11-28) aimusiclist 방명록 「회원증」 확인 (3.63.0)
// -----------------------------------------------------------------------------
// 약속: aimusiclist docs/spec/GB-PASS.md (피씨판 1.47 과 같이 씀)
//   gb_pass = base64url(JSON payload) + "." + base64url(Ed25519 서명)
//   payload = {v:1, k:열쇠 번호, m:회원 id, n:이름, a:프로필 그림 주소|"", c:개인채널 주소|"", iat, exp}
// 이 채널은 aimusiclist 서버에 묻지 않는다(그쪽 요청 0). 읽는 것은 공개 R2(snap.aimusiclist.com)의 파일 두 개뿐, Cloudflare 캐시로:
//   gb/keys-v1.json    {v:1, keys:{번호: 공개 열쇠 base64url}}          — 6시간
//   gb/blocked-v1.json {v:1, at, m:[회원 id…], before:{id: 이 시각 전 발급 무효}} — 1시간
//   (GB-MODE 3.66.0) gb/closed-v1.json {v:1, at, s:[채널 site_id…]} — 1시간. 우리사이트 관리 화면 「방명록 한 번에 닫기」(운영자 채널)
//     목록에 이 채널 site_id 가 있으면 방명록을 비공개처럼(읽기·쓰기 404 err.gb.off). 파일을 못 읽거나 없으면 = 닫힌 채널 없음.
// (GB-ARTIST 3.66.0) payload 에 t:"a"(아티스트 이름으로 쓴 회원증) · ar:아티스트채널 site_id 가 더해질 수 있다(옛 채널은 무시 — 「회원」으로 보임).
// 파일을 못 읽으면: 열쇠 없음 → 회원 글 받지 않음(401 err.gb.pass), 막힌 목록 없음 → 빈 목록으로(쓰기는 됨 — 30일 만료가 안전판).
// -----------------------------------------------------------------------------
import { fail } from './common.js';

export const GB_BASE_DEFAULT = 'https://snap.aimusiclist.com/gb';
const base = (env) => String((env && env.AML_GB_BASE) || GB_BASE_DEFAULT).replace(/\/+$/, '');
const PASS_RE = /^([A-Za-z0-9_-]{10,2000})\.([A-Za-z0-9_-]{80,90})$/;
const cache = { keys: null, keysAt: 0, blk: null, blkAt: 0, cls: null, clsAt: 0 };   // isolate 안 기억 (cf 캐시와 같은 시간)
const KEYS_TTL = 6 * 3600 * 1000;
const BLK_TTL = 3600 * 1000;

export function b64uBytes(s) {
  const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function getJson(env, name, ttlSec) {
  const r = await fetch(`${base(env)}/${name}`, { cf: { cacheTtl: ttlSec, cacheEverything: true } });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}

async function keys(env) {
  if (cache.keys && Date.now() - cache.keysAt < KEYS_TTL) return cache.keys;
  try {
    const j = await getJson(env, 'keys-v1.json', KEYS_TTL / 1000);
    const k = j && j.v === 1 && j.keys && typeof j.keys === 'object' ? j.keys : {};
    cache.keys = {};
    for (const [n, pk] of Object.entries(k)) if (/^[a-z0-9]{1,8}$/.test(n) && /^[A-Za-z0-9_-]{43}$/.test(String(pk))) cache.keys[n] = String(pk);
    cache.keysAt = Date.now();
  } catch (e) {
    if (!cache.keys) { cache.keys = {}; cache.keysAt = Date.now() - KEYS_TTL + 60 * 1000; }   // 못 읽으면 1분 뒤 다시
  }
  return cache.keys;
}

async function blocked(env) {
  if (cache.blk && Date.now() - cache.blkAt < BLK_TTL) return cache.blk;
  try {
    const j = await getJson(env, 'blocked-v1.json', BLK_TTL / 1000);
    cache.blk = { m: new Set((Array.isArray(j && j.m) ? j.m : []).map(Number)), before: (j && j.before && typeof j.before === 'object') ? j.before : {} };
    cache.blkAt = Date.now();
  } catch (e) {
    if (!cache.blk) { cache.blk = { m: new Set(), before: {} }; cache.blkAt = Date.now() - BLK_TTL + 60 * 1000; }
  }
  return cache.blk;
}

// (GB-MODE) 운영자가 한 번에 닫은 채널 목록 — Set(site_id). 못 읽으면 빈 목록(1분 뒤 다시)
export async function closedSites(env) {
  const ttl = Number(env && env.AML_GB_CLOSED_SEC) > 0 ? Number(env.AML_GB_CLOSED_SEC) * 1000 : BLK_TTL;   // 시험만 짧게
  if (cache.cls && Date.now() - cache.clsAt < ttl) return cache.cls;
  try {
    const j = await getJson(env, 'closed-v1.json', Math.max(1, Math.round(ttl / 1000)));
    cache.cls = new Set((Array.isArray(j && j.s) ? j.s : []).map(String).filter((x) => x && x.length <= 64));
    cache.clsAt = Date.now();
  } catch (e) {
    if (!cache.cls) { cache.cls = new Set(); cache.clsAt = Date.now() - ttl + Math.min(ttl, 60 * 1000); }
    else cache.clsAt = Date.now() - ttl + Math.min(ttl, 60 * 1000);   // 못 읽으면 직전 목록 그대로, 1분 뒤 다시
  }
  return cache.cls;
}

/** 시험용: 기억 지우기 */
export function gbPassReset() { cache.keys = null; cache.keysAt = 0; cache.blk = null; cache.blkAt = 0; cache.cls = null; cache.clsAt = 0; }

/**
 * 회원증 확인 → payload {m, n, a, c, iat, exp}. 틀리면 fail(401 err.gb.pass | 401 err.gb.pass_exp | 403 err.gb.blocked).
 * $soft = true 면 던지지 않고 null (목록 보기 X-AML-Pass — 틀려도 목록은 그대로).
 */
export async function checkPass(env, pass, soft = false) {
  const bad = (st, code) => { if (soft) return null; fail(st, code); };
  const m = PASS_RE.exec(String(pass || ''));
  if (!m) return bad(401, 'err.gb.pass');
  let p;
  try { p = JSON.parse(new TextDecoder().decode(b64uBytes(m[1]))); } catch { return bad(401, 'err.gb.pass'); }
  if (!p || p.v !== 1 || typeof p.k !== 'string' || !Number.isInteger(p.m) || p.m < 0 || typeof p.n !== 'string') return bad(401, 'err.gb.pass');
  const pk = (await keys(env))[p.k];
  if (!pk) return bad(401, 'err.gb.pass');
  let ok = false;
  try {
    const key = await crypto.subtle.importKey('raw', b64uBytes(pk), { name: 'Ed25519' }, false, ['verify']);
    ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, b64uBytes(m[2]), new TextEncoder().encode(m[1]));
  } catch { ok = false; }
  if (!ok) return bad(401, 'err.gb.pass');
  if (!Number.isInteger(p.exp) || p.exp * 1000 <= Date.now()) return bad(401, 'err.gb.pass_exp');
  const b = await blocked(env);
  if (b.m.has(p.m) || (Number(b.before[String(p.m)]) || 0) > (Number(p.iat) || 0)) return bad(403, 'err.gb.blocked');
  const url = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]{1,400}$/.test(u) ? u : '');
  const out = { m: p.m, n: p.n.replace(/\s+/g, ' ').trim().slice(0, 40) || 'Member', a: url(p.a), c: url(p.c), iat: p.iat, exp: p.exp };
  if (p.t === 'a' && typeof p.ar === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(p.ar)) { out.t = 'a'; out.ar = p.ar; }   // (GB-ARTIST) 아티스트 이름으로
  return out;
}
