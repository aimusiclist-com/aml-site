/**
 * (WD-1, 11-19 형 결정) 닫힘 모드 — 주인이 aimusiclist.com 에서 탈퇴하면 aimusiclist 가 서명한 신호를 보내고, 이 사이트가 스스로 닫는다.
 * ------------------------------------------------------------
 * POST /api/aml/close {token}
 *   token = {payload base64url}.{HMAC-SHA256(site_secret, "close:" + payload) 16진수}  (관리 확인표 adminpass: 와 같은 방식, 다른 머리말)
 *   payload = {s: 이 사이트 site_id, a: "close" | "delete", e: 만료(유닉스 초), n: 무작위}
 *   site_secret 은 이 사이트와 aimusiclist 만 안다 → 다른 누구도 닫을 수 없다.
 * 닫히면 (meta/aml.json 의 closed = {at, mode})
 *   - 방문자 화면 → /closed.html (410), API·음원·그림·catalog → 410 err.site.closed. 관리 화면도 로그인할 수 없다.
 *   - 예약 작업(ping·자동 등록·통계 …)을 하지 않는다 → aimusiclist 에 다시 등록되지 않는다.
 * mode = delete ("사이트 파일도 지우기"에 동의): 사이트 파일(화면·설정·스킨·그림·가사·방명록)을 지운다.
 *   음악 파일(audio/…)은 지우지 않는다. 지우기 전에 audio/_list.json(곡 번호 → 제목·아티스트·앨범)을 남겨
 *   주인이 Cloudflare R2 에서 어떤 파일이 어떤 곡인지 알 수 있게 한다. meta/aml.json(닫힘 표시)도 남긴다.
 *   여러 사이트 Worker 에서는 이 사이트 폴더(s/{이름}/)만 — 주인 로그인 등 계정 공용 파일은 건드리지 않는다.
 */
import { KEY, fail, json, hmacHex, safeEqual, readJson, nowIso } from './common.js';
import { loadAml, updateAml, effective } from './aml.js';
import { loadDb } from './db.js';

const TTL_MAX = 3600;
const SHARED = new Set([KEY.admin, KEY.usage, 'meta/fields.json', 'meta/fields_check', 'meta/ai-tools.json']);   // 계정 공용(여러 사이트) — 지우지 않음
export const LIST_KEY = 'audio/_list.json';

export async function closedOf(env) {
  const { data } = await loadAml(env);
  return (data && data.closed) || null;
}

export async function amlClose(request, env, ctx) {
  const b = await readJson(request, 4096);
  const m = String(b.token || '').match(/^([A-Za-z0-9_-]{20,600})\.([a-f0-9]{64})$/);
  if (!m) fail(400, 'err.close.invalid');
  const { data: aml } = await loadAml(env, true);
  const eff = effective(env, aml);
  if (!eff.secret || !eff.site_id || !await safeEqual(await hmacHex(eff.secret, 'close:' + m[1]), m[2])) fail(401, 'err.close.invalid');
  let p = null;
  try { p = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { /* 아래에서 거절 */ }
  const now = Math.floor(Date.now() / 1000);
  if (!p || p.s !== eff.site_id || (p.a !== 'close' && p.a !== 'delete')) fail(401, 'err.close.invalid');
  if (!(+p.e > now && +p.e <= now + TTL_MAX)) fail(401, 'err.close.expired');
  if (!aml) fail(409, 'err.close.unsupported');   // 옛 설정(환경 변수)만 쓰는 사이트 — 닫힘 표시를 둘 곳이 없다
  const prev = aml.closed || null;
  const mode = p.a === 'delete' || (prev && prev.mode === 'delete') ? 'delete' : 'close';   // 한 번 지우기로 정하면 되돌리지 않는다
  await updateAml(env, { closed: { at: (prev && prev.at) || nowIso(), mode } });
  if (mode === 'delete') {
    const job = deleteSiteFiles(env).catch((e) => console.error(e));
    if (ctx) ctx.waitUntil(job); else await job;
  }
  return json({ ok: true, mode });
}

// 사이트 파일 지우기 — 음악 파일(audio/…)·닫힘 표시(meta/aml.json)·계정 공용 파일은 남긴다
export async function deleteSiteFiles(env) {
  try {
    const { db } = await loadDb(env);
    const albumOf = {};
    for (const a of Object.values(db.albums || {})) for (const id of (a.track_ids || [])) albumOf[id] = a.title || '';
    const list = Object.entries(db.tracks || {}).map(([id, t]) => ({ id, file: KEY.audio(id), title: (t && t.title) || '', artist: (t && t.artist) || '', album: albumOf[id] || '' }));
    await env.BUCKET.put(LIST_KEY, JSON.stringify({ note: 'AIMusicList: site closed. Music files (audio/…) were kept.', at: nowIso(), tracks: list }, null, 1),
      { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
  } catch (e) { console.error(e); }
  let cursor, n = 0;
  for (let page = 0; page < 50; page++) {
    const r = await env.BUCKET.list({ cursor, limit: 1000 });
    const keys = (r.objects || []).map((o) => o.key).filter((k) => !k.startsWith('audio/') && k !== KEY.aml && !SHARED.has(k) && !k.startsWith('meta/login_fail/'));
    if (keys.length) { await env.BUCKET.delete(keys); n += keys.length; }
    if (!r.truncated) break;
    cursor = r.cursor;
  }
  return n;
}

// 닫힌 사이트의 응답
export async function closedResponse(request, env, path) {
  const html = (request.method === 'GET' || request.method === 'HEAD') && !path.startsWith('/api/') && !path.startsWith('/.well-known/')
    && /text\/html/.test(request.headers.get('accept') || '');
  if (html && env.ASSETS) {
    const a = await env.ASSETS.fetch(new Request(new URL('/closed.html', request.url), { headers: request.headers })).catch(() => null);
    if (a && a.ok) {
      const h = new Headers(a.headers);
      h.set('cache-control', 'no-store'); h.set('x-robots-tag', 'noindex');
      return new Response(request.method === 'HEAD' ? null : a.body, { status: 410, headers: h });
    }
  }
  return json({ ok: false, error: { code: 'err.site.closed', params: {} } }, 410, { 'cache-control': 'no-store' });
}
