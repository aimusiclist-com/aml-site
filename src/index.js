/**
 * aimusiclist 개인사이트 Worker  (연동규약 v1.3 기준, 채팅 3-5 · 3-6 · 3-7 · 3-8)
 * ------------------------------------------------------------
 *   1) 공개 주소 : catalog.json / verify?c= / 음원 /a/{id} / 커버 /c/{id}
 *                  3-6: 곡 이미지 /i/{id} / 가사 /l/{id} / 프로필 /p / 배너 /b / /ads.txt / 방명록 /api/gb
 *   2) 설치·로그인 : /api/setup, /api/auth/*  (src/auth.js)
 *   3) 관리 API   : /api/admin/...  (로그인 쿠키, 호환: Bearer AML_ADMIN_TOKEN)
 *   4) 자동 등록·ping : src/aml.js   5) 사용량 : src/usage.js   6) 화면 : src/ui.js
 *   7) cron(1분)  : ping 재시도 · 자동 등록 재시도(10분 간격, 하루 20회) · 빠진 반영 처리
 *   8) 3-12 통계  : src/stats.js — 재생·방문을 Analytics Engine 에 1줄(요청 +0), 하루 1번 집계·인기 순위
 *
 * 공개는 두 단계 (연동규약 0-7)
 *   - 올린 곡은 내 사이트에 항상 보인다.
 *   - 곡마다 aml(= "aimusiclist에도 공개", 업로드 기본값 true)이 켜진 곡만 catalog에 들어간다.
 *   - 모든 변경은 바로 저장되고 catalog 갱신 + ping (변경 저장 버튼 없음).
 *     여러 곡 업로드는 ?defer=1 로 올린 뒤 POST /api/admin/commit 1번.
 *
 * R2 (버킷 비공개)
 *   meta/db.json  meta/catalog.json  meta/admin.json  meta/aml.json  meta/usage.json  meta/ui.json  meta/page.html
 *   meta/ping_pending  meta/todo_register  meta/todo_commit  meta/login_fail/*  audio/{id}  covers/{id}  skins/*
 *   3-6: images/{id}  lyrics/{id}  site/banner  site/profile  gb/meta.json  gb/{년월}.json
 *
 * 3-7 (catalog 1.2): 곡 언어 tracks[].langs (db 곡 langs), SNS site.socials (db site.socials = [{key,url}], catalog에는 키만)
 *   목록 원본: public/_app/song-langs.json · public/_app/socials.json (src/lists.js 가 묶어 들인다)
 * 3-8 (catalog 1.3): 확장 항목 tracks[].ext · site.ext (db 곡·사이트 ext, 모르는 key도 보관), 사이트 자체 칸 local(catalog로 안 보냄)
 *   항목 목록은 우리사이트 fields.json (src/fields.js — cron 하루 1번, 사이트마다 다른 분) · 새 버전 안내 versions.json
 */
import { uiFetch, writeSitemap, readUi, updateUi, checkSkin } from './ui.js';
import { cmpVer } from './gallery.js';
import GALLERY from './gallery-bundle.json';   // (SKIN-BULK 3.77.0) 엔진 안 템플릿 묶음 표 — tools/sync-gallery.mjs
import { seoRoute, cleanGsv } from './seo.js';   // 3-27
import {
  KEY, ALLOWED_ORIGINS, ApiError, fail, json, errorResponse, nowIso, charLen, sha256Hex,
  readJson, apiBase, IMAGE_RULES, readWebp, siteBox, mp4Info, hmacHex, safeEqual,   // (MOVE-AML) hmacHex·safeEqual
} from './common.js';
import { authFetch, requireAdmin, loadAdmin, accountInfo, hopToken, hopCookies } from './auth.js';
import {
  loadAml, ensureAml, effective, statusOf, serveVerify, register, needsRegister, registerDue,
  schedulePing, retryPendingPing, originOf, updateAml, domainOf,
  publicOrigin, saveSub, refreshSub, subStale, subOrigin,   // (SEO-1)
  ownerVerify, requireOwnerVerified,   // (UPLOAD-VERIFY)
} from './aml.js';
import { listPosts, addPost, deletePost, replyPost, editPost, deleteMine } from './guestbook.js';
import { checkPass, closedSites } from './gbpass.js';
import { lyricsIndex } from './lyidx.js';   // (SEARCH-1) 가사 모음 파일   // (GB-PASS) 방명록 회원증
import { normalizeDomain, reachCheck, requestUrlChange, visitorRedirect } from './domain.js';
import { getUsage, cronUsage, readUsageFlag } from './usage.js';
import { loadDb, saveDb, artistOf, pubCount, pubShort, checkMinPublic, albumLive, albumPending, trackHeld, VIS, normVis, visOf, visRank, applyVis } from './db.js';
import { vLangs, vAlbumLang, albumLangOk, langsForCatalog, vSocials, cleanSocials, defaultSongLang, COUNTRY_SET } from './lists.js';
import { vAiTool, aiToolForCatalog } from './aitools.js';
import { famous } from './reserved.js';   // M-7 유명 음악가 이름 사칭 막기
import { vPromos, vAppPromos, legacyApp, vGeo, appAds, promoFiles, AD_FILE_RE, AD_RULES, adKey, adName, PROMO_MAX, PROMO_APP_MAX, appList } from './promos.js';   // (ADS-2) 제휴 광고
import { amlClose, closedOf, closedResponse } from './close.js';   // (WD-1) 탈퇴 → 닫힘 모드
import { loadFields, mergeExt, extForCatalog, fieldOf, vLocal, refreshFields, cronFields, inMyHour, fieldsState, gamesUrl, versionResponse } from './fields.js';
import { statsPlay, statsGuestbook, cronStats, adminPlays, likePost, statsSlotOf } from './stats.js';
import { feedSlot } from './insights.js';   // (STUDIO-WEB 3.68.0) 분석 탭을 지워 aimusiclist 소식·분석 받기(cronFeed)도 멈춤 — 하루 시각(feedSlot)만 다른 일에 씀
import { isMulti, resolve as multiResolve, siteEnv, loadReg, saveReg, addSite, todoSites, s3get, NAME_RE as SITE_NAME_RE, TODO_KEYS, siteBucket, s3list } from './multi.js';   // MS-1
import { deleteChannel, cronGone, goneNames } from './chdel.js';   // (CH-DEL) 채널 삭제

// ===== 1. 설정값 (연동규약 3장·5장) =====================================
const LIMITS = {
  audioMaxBytes: 15 * 1024 * 1024,
  lyricsMaxBytes: 100 * 1024, // 3-6 가사 .srt
  promptMax: 3000,             // (PROMPT-1, 형 11-24) 곡 프롬프트(Suno 스타일 글) 글자 수 — 스타일 1000자 + 빼는 스타일 + 설명이 넉넉히
  promptBatch: 200,            // (PROMPT-1) POST /api/admin/prompts 한 번에
  footerMax: 200,             // 3-6 하단 문구
  durationMin: 30, durationMax: 900,
  albumMin: 1, albumMax: 35, albumPubMin: 1,   // (형 12-14) 공개 앨범 10곡 이상 규칙 없앰 → 1곡부터 공개 (예전 STUDIO-WEB 3.68.0 의 10곡)     // (ALBUM35, 형 11-24) 1~35곡 — 디스트로키드 앨범 한도 (11-17 VIS3 「제한 없음 1~1000」 → 35, 그 전 6~35)
  albumDescMax: 200,           // 3-24 앨범 소개글 (줄바꿈 허용, 글자만)
  albumPubAheadDays: 366,      // 3-24 예약 공개는 1년 안
  maxPublicTracks: 1000, maxPublicAlbums: 1000,   // VIS3: 1곡 앨범도 앨범
  catalogMaxBytes: 512 * 1024,
  jsonBodyMaxBytes: 64 * 1024,
  maxArtists: 20,          // 가상 아티스트
  uploadBatch: 20,         // 한 번에 올리는 곡 수 (화면에서 지킨다)
};
const AUDIO_TYPES = {
  'audio/mpeg': 'audio/mpeg', 'audio/mp3': 'audio/mpeg',
  'audio/mp4': 'audio/mp4', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4',
};
const AML_CACHE_MS = 30 * 1000;           // CORS 판단용 aimusiclist 공개 목록 메모리 보관
const ID_RE = /^[a-z0-9_-]{1,64}$/;
const GENRE_RE = /^[a-z0-9_-]{1,32}$/;
const LANG_RE = /^[a-z]{2}(-[A-Za-z]{2,4})?$/;
const DEFAULT_IMAGE_FALLBACK = 9963;  // default-images.json 을 못 읽으면 이 개수 안에서 고른다
const ADS_CLIENT_RE = /^ca-pub-\d{16}$/;   // 애드센스 게시자 ID
const ADS_SLOT_RE = /^\d{6,20}$/;          // 광고 단위 ID (data-ad-slot)

// ===== 2. 진입점 =========================================================
// 한 사이트 Worker (MS-1: 여러 사이트 모드면 아래 multiFetch 가 사이트를 고른 뒤 이것을 부른다)
const SITE = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const isApi = path.startsWith('/api/');
    try {
      // (WD-1) 주인이 aimusiclist 에서 탈퇴하면 aimusiclist 가 서명한 신호로 닫는다. 닫힌 사이트는 이 신호 말고는 모두 410.
      if (path === '/api/version' && (request.method === 'GET' || request.method === 'HEAD')) return versionResponse(env);   // (SITE-UPD) 공개 판 번호
      if (path === '/api/aml/close' && request.method === 'POST') return await amlClose(request, env, ctx);
      if (await closedOf(env)) return await closedResponse(request, env, path);
      if (path === '/api/aml/tdel' && request.method === 'POST') return await amlTrackDelete(request, env, ctx, url);   // (TDEL-AML) aimusiclist 관리 화면의 곡 삭제
      if (path === '/api/aml/langs' && request.method === 'POST') return await amlTrackLangs(request, env, ctx, url);   // (TDEL-AML) 곡 언어 바꾸기
      if (path === '/api/aml/prompts' && request.method === 'POST') return await amlPrompts(request, env);   // (PROMPT-1) aimusiclist 만 — 공개 프롬프트
      if (isApi) {
        const a = await authFetch(request, env, ctx, url, { afterSetup });
        if (a) return a;
      }
      // 3-6: 내 도메인을 연결했으면 workers.dev 의 방문자 화면(/)만 새 주소로 301
      //   3-27: 곡·앨범 등 진짜 주소와 robots.txt·sitemap.xml 도 같은 주소로 (경로 그대로)
      if ((request.method === 'GET' || request.method === 'HEAD') && (seoRoute(path) || path === '/robots.txt' || path === '/sitemap.xml')) {
        const r = await visitorRedirect(env, url, request); if (r) return r;
      }
      const ui = await uiFetch(request, env, ctx); if (ui) return ui; // 방문자 페이지·스킨·메뉴
      if (path.startsWith('/api/admin/')) return await handleAdmin(request, env, ctx, url);
      if (path === '/api/gb') return await guestbookPublic(request, env, url, ctx);
      if (path.startsWith('/api/gb/')) return await guestbookMine(request, env, path.slice(8));
      if (path === '/api/lyrics' && (request.method === 'GET' || request.method === 'HEAD')) return await lyricsIndex(request, env);   // (SEARCH-1) 검색 「가사도 찾기」 가사 모음   // (GB-EDIT) 내 회원 글 고치기·지우기
      if (path === '/api/like') return await likePost(request, env, ctx, url);   // 3-18 좋아요 ♥ (AE 1줄, 204)
      if (isApi) fail(404, 'err.not_found');

      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: await corsFor(request, env, path) });
      if (request.method !== 'GET' && request.method !== 'HEAD') fail(405, 'err.method_not_allowed');

      if (path === '/.well-known/aimusiclist/catalog.json') return await serveCatalog(request, env, url);
      if (path === '/.well-known/aimusiclist/verify') return await serveVerify(env, url);
      let m;
      if ((m = path.match(/^\/a\/([a-z0-9_-]{1,64})$/))) return await serveFile(request, env, 'track', m[1], url, ctx);
      if ((m = path.match(/^\/c\/([a-z0-9_-]{1,64})$/))) return await serveFile(request, env, 'album', m[1], url);   // IMG-800 ?s=l = 큰 표지 (없으면 404)
      if ((m = path.match(/^\/i\/([a-z0-9_-]{1,64})$/))) return await serveSmall(request, env, url, (url.searchParams.get('s') === 'l' ? KEY.trackImgL : KEY.trackImg)(m[1]), 'image');   // 3-16 ?s=l = 큰 그림 (없으면 404)
      if ((m = path.match(/^\/l\/([a-z0-9_-]{1,64})$/))) return await serveSmall(request, env, url, KEY.lyrics(m[1]), 'lyrics');
      if (path === '/p') return await serveSmall(request, env, url, KEY.profile, 'image');
      if (path === '/b') return await serveSmall(request, env, url, KEY.banner, 'image');
      if ((m = path.match(/^\/x\/([a-z0-9]{6,12}-[ivp]-[0-9a-f]{8})$/))) return await serveAdFile(request, env, m[1]);   // (ADS-3) 내 광고 그림·영상·대표 그림
      if (path === '/ads.txt') return await serveAdsTxt(env);
      fail(404, 'err.not_found');
    } catch (e) {
      const headers = isApi ? {} : await corsFor(request, env, path).catch(() => ({}));
      if (e instanceof ApiError) return errorResponse(e, headers);
      console.error(e);
      return errorResponse(new ApiError(500, 'err.server'), headers);
    }
  },

  // cron(1분마다): ping 재시도 · 자동 등록 재시도 · 업로드 뒤 빠진 반영
  async scheduled(event, env, ctx) {
    if (await closedOf(env).catch(() => null)) return;   // (WD-1) 닫힌 사이트는 예약 작업을 하지 않는다 (다시 등록·ping 안 함)
    ctx.waitUntil(Promise.all([
      retryPendingPing(env).catch((e) => console.error(e)),
      cronRegister(env, ctx).catch((e) => console.error(e)),
      cronCommit(env, ctx).catch((e) => console.error(e)),
      cronAlbumPub(env, ctx, event.scheduledTime).catch((e) => console.error(e)),   // 3-24 예약 공개 앨범 (시각이 되면 공개 + ping)
      cronFields(env, event.scheduledTime).catch((e) => console.error(e)),   // 3-8 fields.json·versions.json (하루 1번, 내 분)
      cronStats(env, ctx, event.scheduledTime).catch((e) => console.error(e)),   // 3-12 통계·인기 순위 (하루 1번, UTC 00:05~00:59 내 분)
      cronSub(env).catch((e) => console.error(e)),   // (SEO-1) {아이디}.aimusiclist.com 주소 확인 (하루 1번)
      cronUsage(env, event.scheduledTime, inMyHour, loadAdmin).catch((e) => console.error(e)),   // (USAGE-WARN 3.76.0) 1시간에 1번 오늘 Workers 요청 80%·100% 표시 (단계가 바뀔 때만 쓰기)
      cronLoose(env, ctx).catch((e) => console.error(e)),   // (RSV) 앨범 없는 예전 곡 묶기 (한 번만 — 6시간마다 db 의 표시만 확인)
    ]));
  },
};

// ===== 3. CORS (연동규약 5장) =============================================
// aimusiclist 공개(aml)인 곡·앨범에만 aimusiclist.com CORS 헤더를 붙인다.
function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, If-None-Match',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
    'Vary': 'Origin',
  };
}
async function corsFor(request, env, path) {
  const origin = request.headers.get('Origin');
  if (!ALLOWED_ORIGINS.includes(origin)) return {};
  let m;
  if ((m = path.match(/^\/[ail]\/([a-z0-9_-]{1,64})$/))) {      // 곡 음원·이미지·가사
    return (await amlSets(env)).tracks.has(m[1]) ? corsHeaders(origin) : { Vary: 'Origin' };
  }
  if ((m = path.match(/^\/c\/([a-z0-9_-]{1,64})$/))) {          // 앨범 커버
    return (await amlSets(env)).albums.has(m[1]) ? corsHeaders(origin) : { Vary: 'Origin' };
  }
  return corsHeaders(origin);                                     // catalog·verify·/p
}

// catalog.json의 aml 곡·앨범 ID를 Worker 메모리에 30초 보관 → aml을 끄면 최대 30초 안에 CORS가 빠진다
const AB = (env) => siteBox(env, 'amlsets', () => ({ v: { at: 0, tracks: new Set(), albums: new Set() } }));   // MS-1 사이트마다
async function amlSets(env) {
  if (Date.now() - AB(env).v.at < AML_CACHE_MS) return AB(env).v;
  const obj = await env.BUCKET.get(KEY.catalog);
  let cat = { tracks: [], albums: [] };
  if (obj) { try { cat = await obj.json(); } catch {} }
  AB(env).v = { at: Date.now(), tracks: new Set((cat.tracks || []).map((t) => t.id)), albums: new Set((cat.albums || []).map((a) => a.id)) };
  return AB(env).v;
}

// ===== 4. 공개 주소 ======================================================
async function serveCatalog(request, env, url) {
  const cors = await corsFor(request, env, url.pathname);
  const obj = await env.BUCKET.get(KEY.catalog, { onlyIf: request.headers });
  if (!obj) {
    // 아직 한 번도 반영하지 않음 → 즉석에서 만든다 (저장 안 함)
    const { db } = await loadDb(env);
    const eff = effective(env, (await loadAml(env)).data);
    return json(buildCatalog(db, env, eff, await originOf(env, url), nowIso(), await loadFields(env)), 200, { 'cache-control': 'no-cache', ...cors });
  }
  const headers = { 'content-type': 'application/json; charset=utf-8', etag: obj.httpEtag, 'cache-control': 'no-cache', ...cors };
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : obj.body, { headers });
}

// (IMG-HOME 3.75.0) 그림 캐시 — 주소에 v= 가 있으면 1년(바꾸면 주소가 바뀜), 없으면 1시간. 같은 방문자가 다시 받지 않게(Worker 요청 수 아끼기)
const IMG_LONG = 'public, max-age=31536000, immutable';
const IMG_SHORT = 'public, max-age=3600';

// GET /a/{track_id}, /c/{album_id} — 내 사이트에 있는 것은 모두 재생(Range). CORS는 aml인 것만.
async function serveFile(request, env, kind, id, url, ctx) {
  const isTrack = kind === 'track';
  const key = isTrack ? KEY.audio(id) : (url && url.searchParams.get('s') === 'l' ? KEY.coverL : KEY.cover)(id);   // IMG-800 /c/{id}?s=l = 큰 표지
  const notFound = isTrack ? 'err.track.unavailable' : 'err.not_found';
  const headers = new Headers(await corsFor(request, env, (isTrack ? '/a/' : '/c/') + id));
  headers.set('accept-ranges', 'bytes');
  // 커버: 내 사이트 화면은 /c/{id}?v=해시 로 부르므로 오래 보관해도 바꾸면 새 주소가 된다
  // (IMG-HOME 3.75.0) v 없는 그림 주소는 짧게(1시간) — 그림을 바꿔도 오래 남지 않게. 다시 물을 때는 ETag 로 304(본문 없음)
  headers.set('cache-control', isTrack ? 'no-cache' : (url && url.searchParams.has('v') ? IMG_LONG : IMG_SHORT));

  if (request.method === 'HEAD') {
    const head = await env.BUCKET.head(key);
    if (!head) fail(404, notFound);
    head.writeHttpMetadata(headers);
    headers.set('etag', head.httpEtag);
    headers.set('content-length', String(head.size));
    return new Response(null, { headers });
  }
  const hasRange = request.headers.has('range');
  let obj;
  // (IMG-HOME 3.75.0) 표지는 If-None-Match → 304 (음원은 Range 그대로)
  try { obj = await env.BUCKET.get(key, hasRange ? { range: request.headers } : (isTrack ? {} : { onlyIf: request.headers })); } catch { fail(416, 'err.range_invalid'); }
  if (!obj) fail(404, notFound);
  if (!isTrack && !('body' in obj)) { headers.set('etag', obj.httpEtag); headers.delete('accept-ranges'); return new Response(null, { status: 304, headers }); }
  if (isTrack) statsPlay(request, env, ctx, id);   // 3-12: 처음부터 받는 재생만 AE 에 1줄 (기다리지 않음, 요청·R2 쓰기 +0)
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  if (hasRange && obj.range) {
    const r = obj.range;
    const length = r.suffix != null ? Math.min(r.suffix, obj.size) : (r.length ?? obj.size - (r.offset || 0));
    const offset = r.suffix != null ? obj.size - length : (r.offset || 0);
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    return new Response(obj.body, { status: 206, headers });
  }
  return new Response(obj.body, { headers });
}

// 3-6: 곡 이미지 /i/{id} · 가사 /l/{id} · 프로필 /p · 배너 /b — 작은 파일. ETag(304) 지원.
// ?v=해시 가 붙은 주소(내 사이트 화면·catalog 프로필)는 1년 보관, 없으면 이미지 하루·가사 매번 확인.
// CORS: /i/·/l/ 은 aimusiclist 공개 곡만, /p 는 항상 (corsFor)
async function serveSmall(request, env, url, key, kind) {
  const headers = new Headers(await corsFor(request, env, url.pathname));
  const obj = await env.BUCKET.get(key, { onlyIf: request.headers });
  if (!obj) fail(404, kind === 'lyrics' ? 'err.lyrics.none' : 'err.not_found');
  obj.writeHttpMetadata(headers);
  headers.set('content-type', kind === 'lyrics' ? 'text/plain; charset=utf-8' : 'image/webp');
  headers.set('cache-control', url.searchParams.has('v') ? IMG_LONG
    : (kind === 'lyrics' ? 'no-cache' : IMG_SHORT));   // (IMG-HOME 3.75.0) v 없는 그림 = 1시간(전 하루)
  headers.set('etag', obj.httpEtag);
  headers.set('x-content-type-options', 'nosniff');
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  headers.set('content-length', String(obj.size));
  return new Response(request.method === 'HEAD' ? null : obj.body, { headers });
}

// 3-6: /ads.txt — 애드센스 게시자 ID를 넣으면 자동으로 생긴다 (구글이 확인하는 파일)
async function serveAdsTxt(env) {
  const { db } = await loadDb(env);
  const ads = db.site.ads || {};
  if (!ADS_CLIENT_RE.test(ads.client || '')) return new Response('', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const pub = ads.client.replace(/^ca-/, '');
  return new Response(`google.com, ${pub}, DIRECT, f08c47fec0942fa0\n`, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}

// 3-6: 방명록 (방문자). 꺼져 있으면 404.
// (GB-MODE 3.66.0) 상태: 비공개(site.guestbook false) · 운영자가 한 번에 닫음(공개 R2 gb/closed-v1.json 에 이 채널 site_id) → 404 err.gb.off
//   열려 있으면 mode 'open'(누구나) | 'members'(회원증 글만)
const GB = (env) => siteBox(env, 'gbflag', () => ({ v: { at: 0, on: true, mode: 'open', sid: null } }));   // MS-1 사이트마다
async function guestbookState(env) {
  if (Date.now() - GB(env).v.at > 30 * 1000) {
    const { db } = await loadDb(env);
    let sid = null;
    try { const { data } = await loadAml(env); sid = effective(env, data).site_id || null; } catch { sid = null; }
    GB(env).v = { at: Date.now(), on: db.site.guestbook !== false, mode: db.site.gb_mode === 'members' ? 'members' : 'open', sid };
  }
  const v = GB(env).v;
  const remote = !!(v.sid && (await closedSites(env)).has(String(v.sid)));
  return { on: v.on && !remote, mode: v.mode, remote };
}
async function guestbookOn(env) { return (await guestbookState(env)).on; }
async function guestbookPublic(request, env, url, ctx) {
  const st = await guestbookState(env);
  if (!st.on) fail(404, 'err.gb.off');
  if (request.method === 'GET') {
    // (GB-PASS) X-AML-Pass 가 맞으면 그 회원 비밀글은 내용까지 (틀려도 목록은 그대로) — 사람마다 다르므로 캐시 안 함
    const hp = request.headers.get('x-aml-pass');
    const viewer = hp ? await checkPass(env, hp, true) : null;
    return json(await listPosts(env, Number(url.searchParams.get('page') || 1), viewer, st.mode), 200, { 'cache-control': 'no-store' });
  }
  if (request.method === 'POST') {
    const r = await addPost(request, env, url, st.mode);
    if (r.status === 201) statsGuestbook(request, env, ctx);   // 3-12: 방명록 글 수 (AE 1줄)
    return r;
  }
  fail(405, 'err.method_not_allowed');
}

// (GB-EDIT 3.64.0) 회원증으로 내 글 고치기(PATCH, 15분·답글 없을 때)·지우기(DELETE, 언제든). 꺼져 있으면 404
async function guestbookMine(request, env, id) {
  if (!(await guestbookOn(env))) fail(404, 'err.gb.off');
  id = decodeURIComponent(id);
  if (request.method === 'PATCH') return editPost(request, env, id);
  if (request.method === 'DELETE') return deleteMine(request, env, id);
  fail(405, 'err.method_not_allowed');
}

// ===== 5. 데이터(db.json): src/db.js =====================================

// ===== 6. catalog 1.3 만들기 (3-7: 1.1 + tracks[].langs + site.socials / 3-8: + tracks[].ext · site.ext) =====
// 3-24: 공개 앨범 = aml 켜짐 + 예약 시각이 지났음(또는 예약 없음). 예약 중인 앨범은 catalog·방문자 화면에 없다
//   (RSV) 음원이 있는 곡이 하나도 없는 앨범은 빼고, 앨범의 곡도 음원이 있는 곡만 (앨범 먼저 만들고 올리는 중 · 올리다 실패한 곡이 catalog 를 막지 않게)
function amlAlbumsOf(db, now) { now = now || nowIso(); return Object.values(db.albums).filter((a) => albumLive(a, now) && albumAudioIds(db, a).length); }
const albumAudioIds = (db, a) => a.track_ids.filter((id) => db.tracks[id] && db.tracks[id].has_audio);
// aml 켜진 앨범 전부(예약 중 포함) — 곡 수·음원 검사, "공개 앨범의 곡은 비공개로 못 바꿈" 잠금에 쓴다(예약이 오면 그대로 공개되도록)
function amlAlbumsAll(db) { return Object.values(db.albums).filter((a) => a.aml); }
// 시각이 지난 예약은 지운다 → 그 앨범은 이제 보통 공개 앨범 (finish 가 부른다, 바뀐 것이 있으면 true)
function albumDue(db, now) {
  let n = 0;
  for (const a of Object.values(db.albums)) if (typeof a.pub_at === 'string' && !albumPending(a, now)) { delete a.pub_at; n++; }
  for (const t of Object.values(db.tracks)) if (typeof t.pub_at === 'string' && !trackHeld(t, now)) { delete t.pub_at; n++; }   // (RSV) 예약 곡도 함께
  return n > 0;
}
// (RSV) 예약 앨범의 곡 붙잡기: 아직 한 번도 aimusiclist·방문자에게 나간 적 없는 곡(published_at 없음)만, 공개된 다른 앨범에 든 곡은 빼고
function holdTracks(db, a, now) {
  if (!albumPending(a, now)) return;
  for (const id of a.track_ids) {
    const t = db.tracks[id];
    if (!t || t.published_at) continue;
    if (Object.values(db.albums).some((b) => b !== a && albumLive(b, now) && b.track_ids.includes(id))) continue;
    t.pub_at = a.pub_at;
  }
}
// (RSV) 앨범 예약이 바뀌거나 앨범이 없어질 때: 그 예약 시각으로 붙잡혀 있던 곡을 놓아 준다 (다른 예약 앨범에도 들어 있으면 그 시각으로)
function releaseTracks(db, a, oldAt, now, ids) {
  if (typeof oldAt !== 'string') return;
  for (const id of ids || a.track_ids) {
    const t = db.tracks[id];
    if (!t || t.pub_at !== oldAt) continue;
    const other = Object.values(db.albums).find((b) => b !== a && db.albums[b.id] && albumPending(b, now) && b.track_ids.includes(id));
    if (other) t.pub_at = other.pub_at; else delete t.pub_at;
  }
}
// (RSV) 곡이 하나도 남지 않은 앨범은 지운다 (형 11-19) — 지운 앨범 id 목록 (표지 파일은 부른 쪽이 지운다)
function dropEmptyAlbums(db, before) {
  const out = [];
  for (const a of Object.values(db.albums)) if (before.has(a.id) && !a.track_ids.length) { delete db.albums[a.id]; out.push(a.id); }
  return out;
}
const albumsWithTracks = (db) => new Set(Object.values(db.albums).filter((a) => a.track_ids.length).map((a) => a.id));
// 가장 이른 예약 시각 (없으면 '')
function albumNextPub(db, now) {
  let at = '';
  for (const a of Object.values(db.albums)) if (albumPending(a, now) && (!at || a.pub_at < at)) at = a.pub_at;
  for (const t of Object.values(db.tracks)) if (trackHeld(t, now) && (!at || t.pub_at < at)) at = t.pub_at;   // (RSV)
  return at;
}
// catalog에 들어갈 곡 = (aml 켜짐 + 음원 있음) + aml 앨범의 곡 (연동규약 0-4)
function liveTrackIds(db) {
  const ids = new Set(), now = nowIso();
  for (const t of Object.values(db.tracks)) if (t.aml && !t.hide && t.has_audio && !trackHeld(t, now)) ids.add(t.id);   // (RSV) 예약 곡은 그 시각까지 없음
  for (const a of amlAlbumsOf(db)) albumAudioIds(db, a).forEach((id) => ids.add(id));
  return ids;
}
// 3-24 공개 조건을 채웠나 (만들 때 바로 공개할지)
function albumReady(db, a) {
  const n = a.track_ids.length;
  return n >= LIMITS.albumMin && n <= LIMITS.albumMax && a.track_ids.every((id) => db.tracks[id] && db.tracks[id].has_audio);
}
// (RSV) 곡 수 위 한도만 검사 — 음원이 아직 없는 곡은 catalog 에서 빼고(albumAudioIds), 막지 않는다
function checkAlbumReady(db, a) {
  const n = a.track_ids.length;
  if (n > LIMITS.albumMax) fail(422, 'err.album.track_count', { album_id: a.id, count: n, min: LIMITS.albumMin, max: LIMITS.albumMax });
}
const pad5 = (n) => String(n).padStart(5, '0');
const imgOrigin = (env) => { try { return new URL(apiBase(env)).origin; } catch { return 'https://aimusiclist.com'; } };

// fdoc: 확장 항목 정상본(meta/fields.json, 없으면 null) — ext 는 이 목록에 있는 맞는 값만 보낸다
function buildCatalog(db, env, eff, origin, now, fdoc) {
  for (const a of amlAlbumsAll(db)) checkAlbumReady(db, a);   // 3-24 예약 중인 앨범도 지금 검사 (시각이 됐을 때 막히지 않게)
  const albums = amlAlbumsOf(db, now);
  const ids = liveTrackIds(db);
  if (ids.size > LIMITS.maxPublicTracks) fail(413, 'err.catalog.too_large', { max_tracks: LIMITS.maxPublicTracks });
  if (albums.length > LIMITS.maxPublicAlbums) fail(413, 'err.catalog.too_large', { max_albums: LIMITS.maxPublicAlbums });

  // aimusiclist 공개 시각: 새로 들어가면 지금, 빠지면 지움
  for (const t of Object.values(db.tracks)) { if (ids.has(t.id)) t.published_at ||= now; else delete t.published_at; }
  for (const a of Object.values(db.albums)) { if (albumLive(a, now)) a.published_at ||= now; else delete a.published_at; }   // 3-24 예약 공개 = 그 시각이 첫 공개

  const s = db.site;
  const site = { site_id: eff.site_id || '', url: origin, name: s.name, artist_name: s.artist_name || s.name, default_lang: s.default_lang || 'en' };
  if (s.description) site.description = s.description;
  if (typeof s.country === 'string' && COUNTRY_SET.has(s.country)) site.country = s.country;   // 3-24 활동하는 나라 (ISO 2글자 대문자, 선택 — aimusiclist Artists 나라별 순위)
  if (s.profile_v) site.profile_url = `${origin}/p?v=${s.profile_v}`;   // 3-6 (catalog 1.1)
  site.socials = cleanSocials(s.socials).map((x) => x.key);              // 3-7 (catalog 1.2): 키만. 주소는 넣지 않는다. 없으면 []
  { const sl = cleanSocials(s.socials); if (sl.length) site.social_links = sl; }
  { const pv = promptsVer(db, ids); if (pv) site.prompts_v = pv; }   // (PROMPT-1) 공개 프롬프트 묶음 버전만 (글은 절대 넣지 않음 — aimusiclist 가 서명 요청으로 받음)   // (SNS 바로 가기, 형 11-17) 허용 주소만 — aimusiclist·피씨판에서 누르면 바로 그 SNS 로
  const sext = extForCatalog(s.ext, fdoc, 'site');                       // 3-8 (catalog 1.3): 값 있는 것만, 2KB. local 은 보내지 않는다
  if (sext) site.ext = sext;
  if (s.bgm_ok === true) site.bgm_ok = true;   // (BGM-SEARCH 3.78.0) 영상 배경음악 사용 허락 — 켰을 때만 (선택 필드, 모르는 곳은 무시)
  { const aa = appAds(s, origin); if (aa.length) site.app_ads = aa; }   // (ADS-3·4, catalog 1.3 추가 칸) 「📱 앱 광고」 — 모르는 칸이라 옛 우리사이트는 무시
  const img = imgOrigin(env) + '/img/default/';

  const catalog = {
    schema: '1.3',
    generated_at: now,
    site,
    albums: albums.map((a) => {
      const o = {
        id: a.id, title: a.title, artist: artistOf(a, s),
        cover_url: a.has_cover ? `${origin}/c/${a.id}` : null,
        ...(a.has_cover && a.cover_v ? { cover_v: a.cover_v } : {}),   // (IMG-HOME 3.75.0) 표지 버전 8자리 — cover_url + '?v=' + cover_v 로 부르면 1년 캐시 (선택 필드 — 모르는 곳은 무시)
        ...(a.has_cover && a.cover_v && a.cover_lg_v ? { cover_lg_url: `${origin}/c/${a.id}?s=l&v=${a.cover_lg_v}` } : {}),   // IMG-800 큰 표지 (선택 필드 — 모르는 곳은 무시)
        track_ids: albumAudioIds(db, a), published_at: a.published_at,
      };
      if (typeof a.desc === 'string' && a.desc) o.desc = a.desc;   // 3-24 앨범 소개글 (200자, 줄바꿈 허용·HTML 없음, 있을 때만)
      if (albumLangOk(a.lang)) o.lang = a.lang;                     // (ALBUM-LANG) 앨범 언어 (선택 필드, 있을 때만 — 모르는 곳은 무시)
      return o;
    }),
    tracks: [...ids].map((id) => db.tracks[id])
      .sort((x, y) => (y.published_at.localeCompare(x.published_at)) || x.id.localeCompare(y.id))
      .map((t) => {
        const o = {
          id: t.id, title: t.title, artist: artistOf(t, s), genres: t.genres, duration: t.duration,
          audio_url: `${origin}/a/${t.id}`, published_at: t.published_at,
        };
        if (t.img_v) { o.thumb_url = `${origin}/i/${t.id}`; o.thumb_v = t.img_v; }   // 3-6: 직접 올린 곡 이미지(100×100 작은 판). (IMG-HOME 3.75.0) thumb_v = 그림 버전 8자리 — 받는 쪽이 thumb_url + '?v=' + thumb_v 로 부르면 1년 캐시(바꾸면 주소가 바뀜). thumb_url 모양은 그대로(우리사이트가 정확히 검사)
        else if (Number.isInteger(t.img) && t.img > 0) o.thumb_url = img + pad5(t.img) + '.webp';
        if (t.img_v && t.img_lg_v) o.thumb_lg_url = `${origin}/i/${t.id}?s=l&v=${t.img_lg_v}`;   // 3-16: 큰 그림(200~800px, 선택 필드 — 모르는 곳은 무시). IMG-800: &v= (바뀌면 주소가 바뀜 → 앱이 바로 새 그림)
        if (t.lyrics_v) o.lyrics_url = `${origin}/l/${t.id}`;                        // 3-6: 가사
        const langs = langsForCatalog(t.langs);                                       // 3-7: 곡 언어 (없으면 넣지 않음 → 우리사이트가 사이트 기본 언어로 봄)
        if (langs) o.langs = langs;
        const ext = extForCatalog(t.ext, fdoc, 'track');                              // 3-8: 확장 항목 (값 있는 것만, 1KB)
        if (ext) o.ext = ext;
        const ai = aiToolForCatalog(t.ai_tool);                                       // 3-20: 만든 AI 툴 (값 있을 때만, 선택 필드)
        if (ai) o.ai_tool = ai;
        if (s.bgm_ok === true && t.bgm_off === true) o.bgm_ok = false;             // (BGM-SEARCH) 채널은 허락했는데 이 곡만 뺀 경우만
        if (typeof t.vocal === 'string' && VOCALS.has(t.vocal)) o.vocal = t.vocal;  // (BGM-SEARCH) 보컬 (모름이면 넣지 않음)
        return o;
      }),
  };
  if (new TextEncoder().encode(JSON.stringify(catalog)).length > LIMITS.catalogMaxBytes) fail(413, 'err.catalog.too_large', { max_bytes: LIMITS.catalogMaxBytes });
  return catalog;
}

// 변경 마무리: db 저장 + catalog 갱신 + ping (즉시 반영). defer면 db만 저장하고 나중에 commit 1번.
// 규칙 위반이면 아무것도 저장하지 않고 오류.
// 3-21: 공개 곡이 10곡(곡이 그보다 적으면 전부)보다 적어지는 변경은 거부. 곡 지우기만 예외(allowFewer).
async function finish(env, ctx, db, etag, origin, defer, allowFewer) {
  albumDue(db, nowIso());   // 3-24 시각이 지난 예약 공개 앨범 → 공개 (cron 이 commitNow 로 이 길을 지난다)
  if (!allowFewer) checkMinPublic(db);
  if (defer) {
    await saveDb(env, db, etag);
    await env.BUCKET.put(KEY.todoCommit, nowIso()); // 화면이 commit을 못 보내고 닫혀도 cron이 2분 뒤 반영
    return { deferred: true };
  }
  let aml = (await loadAml(env)).data;
  if (!aml || !aml.origin) aml = await ensureAml(env, origin); // cron이 쓸 주소를 기억 (site_secret도 이때 생김)
  const eff = effective(env, aml);
  const catalog = buildCatalog(db, env, eff, origin, nowIso(), await loadFields(env));
  await saveDb(env, db, etag);
  const result = await writeCatalog(env, ctx, catalog);
  await syncAlbumPub(env, db);   // 3-24 예약 표시 (cron 이 볼 가장 이른 시각)
  // 3-27 sitemap.xml: 곡·앨범이 바뀔 때만 다시 만든다(내용이 같으면 쓰지 않음, 응답을 늦추지 않게 뒤에서)
  ctx.waitUntil(writeSitemap(env, db, publicOrigin(env, aml, origin)).catch((e) => console.error(e)));   // (SEO-1) {아이디}.aimusiclist.com 이 있으면 그 주소로
  // 첫 aimusiclist 공개곡이 생기면 자동 등록 (연동규약 2-1)
  if (catalog.tracks.length && needsRegister(env, aml)) ctx.waitUntil(registerAndCommit(env, ctx, origin).catch((e) => console.error(e)));
  return result;
}

// 내용(생성 시각 제외)이 같으면 쓰기·ping 생략
async function writeCatalog(env, ctx, catalog) {
  const { generated_at, ...content } = catalog;
  const hash = await sha256Hex(JSON.stringify(content));
  const head = await env.BUCKET.head(KEY.catalog);
  let changed = false, ping = 'unchanged';
  if (head?.customMetadata?.hash !== hash) {
    await env.BUCKET.put(KEY.catalog, JSON.stringify(catalog), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      customMetadata: { hash },
    });
    AB(env).v.at = 0;
    changed = true;
    ping = await schedulePing(env, ctx);
  }
  return { changed, ping, public_tracks: catalog.tracks.length, public_albums: catalog.albums.length };
}

// 지금 db로 다시 반영 (POST /api/admin/commit, cron, 등록 직후)
async function commitNow(env, ctx, origin) {
  await env.BUCKET.delete(KEY.todoCommit);
  const { db, etag } = await loadDb(env);
  return finish(env, ctx, db, etag, origin || await storedOrigin(env), false);
}
async function storedOrigin(env) {
  const { data } = await loadAml(env);
  return String(env.SITE_URL || (data && data.origin) || '').replace(/\/+$/, '');
}

// ===== 7. 자동 등록 연결 ===================================================
async function registerInfo(env, origin) {
  const { db } = await loadDb(env);
  const { data: admin } = await loadAdmin(env);
  return {
    origin, name: db.site.name, artist_name: db.site.artist_name || db.site.name,
    contact_email: admin ? admin.email : '', default_lang: db.site.default_lang || 'en',
  };
}
// 등록 → 성공하면 site_id를 넣어 catalog 다시 만들기 + ping
async function registerAndCommit(env, ctx, origin, force) {
  origin = origin || await storedOrigin(env);
  if (!origin) return { ok: false, error: { code: 'err.aml.no_origin' } };
  const r = await register(env, await registerInfo(env, origin), force);
  if (r.ok && !r.skipped) await commitNow(env, ctx, origin);
  // (11-18 형) 등록되면 {아이디}.aimusiclist.com 주소를 바로 받아 둔다 — 새 사이트의 [사이트 보기]·검색 주소가 하루를 기다리지 않게
  if (r.ok && ctx) ctx.waitUntil(refreshSub(env).then((x) => afterSub(env, x)).catch((e) => console.error(e)));
  return r;
}
// 관리자 만들기 직후 (auth.js가 부른다)
async function afterSetup(env, ctx, url) {
  const origin = await originOf(env, url);
  ctx.waitUntil(refreshFields(env, {}).catch((e) => console.error(e)));   // 3-8: 처음 설치 때 확장 항목 바로 받기 (실패해도 기본 업로드는 그대로)
  await ensureAml(env, origin);
  if (effective(env, (await loadAml(env, true)).data).source === 'env') return commitNow(env, ctx, origin); // 1단계 설치 사이트
  return registerAndCommit(env, ctx, origin);
}
async function cronRegister(env, ctx) {
  if (!(await registerDue(env))) return;
  const { data } = await loadAml(env, true);
  if (!needsRegister(env, data)) { if (!data || data.status === 'ok' || data.status === 'stopped') await env.BUCKET.delete(KEY.todoRegister); return; }
  await registerAndCommit(env, ctx, null);
}
// 3-24 예약 공개: 표시(meta/todo_albumpub)의 시각이 지났으면 지금 db 로 다시 반영 → 앨범이 catalog·방문자 화면에 나오고 ping.
// 예약이 없으면 표시도 없다(HEAD 1번 = 404). 방문자 화면은 db 가 바뀌어 다음 방문 때 다시 만들어진다(30초 안).
async function syncAlbumPub(env, db) {
  const at = albumNextPub(db, nowIso());
  if (!at) { await env.BUCKET.delete(KEY.todoAlbumPub); return; }
  const h = await env.BUCKET.head(KEY.todoAlbumPub);
  if (h && h.customMetadata && h.customMetadata.at === at) return;
  await env.BUCKET.put(KEY.todoAlbumPub, at, { customMetadata: { at } });
}
async function cronAlbumPub(env, ctx, now) {
  const h = await env.BUCKET.head(KEY.todoAlbumPub);
  const at = h && h.customMetadata && h.customMetadata.at;
  if (!h) return;
  if (at && at > new Date(now || Date.now()).toISOString().replace(/\.\d{3}Z$/, 'Z')) return;
  const origin = await storedOrigin(env);
  if (!origin) return;
  await commitNow(env, ctx, origin);
}
async function cronCommit(env, ctx) {
  const h = await env.BUCKET.head(KEY.todoCommit);
  if (!h || Date.now() - h.uploaded.getTime() < 2 * 60 * 1000) return;
  const origin = await storedOrigin(env);
  if (!origin) { await env.BUCKET.delete(KEY.todoCommit); return; }
  await commitNow(env, ctx, origin);
}

// ===== 8. 기본 곡 이미지 번호 (우리사이트 default-images.json) ================
let imgMemo = { at: 0, count: 0 };
async function defaultImageCount(env) {
  if (imgMemo.count && Date.now() - imgMemo.at < (imgMemo.ok ? 3600e3 : 600e3)) return imgMemo.count;
  let count = 0;
  try {
    const r = await fetch(apiBase(env) + '/default-images.json', { signal: AbortSignal.timeout(3000) });
    if (r.ok) { const d = await r.json(); if (Number.isInteger(d.count) && d.count > 0 && d.count < 100000) count = d.count; }
  } catch {}
  imgMemo = { at: Date.now(), count: count || DEFAULT_IMAGE_FALLBACK, ok: !!count };
  return imgMemo.count;
}
async function randomImage(env) {
  const n = await defaultImageCount(env);
  return 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % n);
}

// ===== 9. 관리 API ========================================================
function vStr(v, field, min, max) {
  if (typeof v !== 'string') fail(400, 'err.request.invalid', { field });
  v = v.trim();
  if (charLen(v) < min || charLen(v) > max) fail(400, 'err.request.invalid', { field, min, max });
  return v;
}
function vGenres(v) {
  if (!Array.isArray(v) || v.length < 1 || v.length > 3 || new Set(v).size !== v.length ||
      !v.every((g) => typeof g === 'string' && GENRE_RE.test(g))) fail(422, 'err.track.genre_invalid', { min: 1, max: 3 });
  return v;
}
function vDuration(v) {
  if (!Number.isInteger(v) || v < LIMITS.durationMin || v > LIMITS.durationMax) fail(422, 'err.track.duration_invalid', { min: LIMITS.durationMin, max: LIMITS.durationMax });
  return v;
}
// 아티스트: null/'' = 사이트 이름 사용, 문자열 = 그 이름 (가상 아티스트)
function vArtist(v, site) {
  if (v == null || v === '') return null;
  const s = vStr(v, 'artist', 1, 60);
  return s === site.name ? null : s;
}
// 3-9 색: "#rrggbb" (소문자로 저장). null·"" 은 지우기. lenient=true 면 틀린 값은 오류 대신 무시(null).
function vColor(v, lenient) {
  if (v == null || v === '') return null;
  const c = String(v).trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (lenient) return null;
  fail(400, 'err.request.invalid', { field: 'profile_color' });
}
function vBool(v, field) { if (typeof v !== 'boolean') fail(400, 'err.request.invalid', { field }); return v; }
// 3-6 애드센스: 코드 붙여넣기는 받지 않고 ID만 받는다. 켜려면 게시자 ID 필수.
function vAds(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'err.request.invalid', { field: 'ads' });
  const s = (x) => (x == null ? '' : String(x).trim());
  const out = { client: s(v.client), top: s(v.top), left: s(v.left), on: v.on === true };
  if (out.client && !ADS_CLIENT_RE.test(out.client)) fail(400, 'err.ads.client', { field: 'client' });
  if (out.top && !ADS_SLOT_RE.test(out.top)) fail(400, 'err.ads.slot', { field: 'top' });
  if (out.left && !ADS_SLOT_RE.test(out.left)) fail(400, 'err.ads.slot', { field: 'left' });
  if (out.on && !out.client) fail(400, 'err.ads.client', { field: 'client' });
  const geo = vGeo(v.geo); if (geo) out.geo = geo;   // (ADS-3) 애드센스도 보여 줄 나라 (웹만 — 애드센스는 앱에 못 나감)
  return out;
}
function vTrackIds(v, db) {
  if (!Array.isArray(v) || new Set(v).size !== v.length) fail(400, 'err.request.invalid', { field: 'track_ids' });
  if (v.length > LIMITS.albumMax) fail(422, 'err.album.track_count', { count: v.length, min: LIMITS.albumMin, max: LIMITS.albumMax });
  for (const id of v) if (!db.tracks[id]) fail(404, 'err.not_found', { track_id: id });
  return v;
}
// (PC-10) 순서만 바꾸기 — 지금 앨범에 있는 곡만 앞으로, 나머지는 원래 순서대로 뒤에 (곡 수는 그대로)
function vOrder(v, cur) {
  if (!Array.isArray(v) || v.length > 2000) fail(400, 'err.request.invalid', { field: 'order' });
  const set = new Set(cur), seen = new Set(), head = [];
  for (const id of v) if (typeof id === 'string' && set.has(id) && !seen.has(id)) { seen.add(id); head.push(id); }
  return head.concat(cur.filter((id) => !seen.has(id)));
}
// 3-24 앨범 소개글: 글자만(HTML 은 화면에서 항상 글자로), 줄바꿈 허용(\r\n → \n, 빈 줄은 2개까지), 그 밖 제어 문자 빼기, 200자(코드 포인트)
function vDesc(v) {
  if (v == null) return '';
  if (typeof v !== 'string') fail(400, 'err.request.invalid', { field: 'desc' });
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (charLen(s) > LIMITS.albumDescMax) fail(422, 'err.album.desc_long', { max: LIMITS.albumDescMax });
  return s;
}
// 3-24 예약 공개 시각: null·'' = 지금 공개(예약 없음). "YYYY-MM-DDTHH:MM[:SS[.mmm]]Z" (UTC) → 분 단위 "…:00Z".
// 지난 시각이면 예약 없음(지금 공개). 1년보다 먼 시각은 거부.
function vPubAt(v, now) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(v) || isNaN(Date.parse(v))) fail(400, 'err.request.invalid', { field: 'pub_at' });
  const at = v.slice(0, 16) + ':00Z';
  if (isNaN(Date.parse(at)) || new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z') !== at) fail(400, 'err.request.invalid', { field: 'pub_at' });   // 2월 30일 같은 날짜
  if (at <= now) return null;
  if (Date.parse(at) - Date.parse(now) > LIMITS.albumPubAheadDays * 86400e3) fail(422, 'err.album.pub_at_far', { days: LIMITS.albumPubAheadDays });
  return at;
}
// 3-24 활동하는 나라: ISO 3166-1 두 글자 대문자(목록 = public/_app/countries.json). null·'' = 지우기
function vCountry(v) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !COUNTRY_SET.has(v)) fail(400, 'err.request.invalid', { field: 'country' });
  return v;
}
// M-7: 새로 정한 이름 중 유명 음악가 이름이 있으면 422 err.name.famous (비교표는 이때만 읽는다)
async function noFamous(values, field) {
  if (await famous(values.filter((x) => typeof x === 'string' && x))) fail(422, 'err.name.famous', { field });
}
function vArtists(v, site) {
  if (!Array.isArray(v) || v.length > LIMITS.maxArtists) fail(422, 'err.artist.too_many', { max: LIMITS.maxArtists });
  const out = [];
  for (const x of v) {
    const s = vStr(x, 'artists', 1, 60);
    if (s !== site.name && !out.includes(s)) out.push(s);
  }
  return out;
}
const getTrack = (db, id) => db.tracks[id] || fail(404, 'err.not_found', { track_id: id });
const getAlbum = (db, id) => db.albums[id] || fail(404, 'err.not_found', { album_id: id });
const amlAlbumWith = (db, trackId) => amlAlbumsAll(db).find((a) => a.track_ids.includes(trackId));   // 3-24 예약 중인 공개 앨범도 잠금
// (VIS3) 3단계 공개 값 검사
// (VIS-2) 비공개 / 공개 — 옛 값('site'·'site_only' 등)은 비공개(400 내지 않음, 옛 PC판 호환)
function vVis(v) { return normVis(v); }
// (VIS3) 곡은 그 곡이 든 앨범보다 낮은 단계로 못 내린다 (앨범 공개를 먼저 바꾸면 됨). 가장 높은 앨범을 돌려줌
function albumAbove(db, trackId, v) {
  let top = null;
  for (const a of Object.values(db.albums)) if (a.track_ids.includes(trackId) && visRank(visOf(a)) > visRank(v) && (!top || visRank(visOf(a)) > visRank(visOf(top)))) top = a;
  return top;
}
// (VIS3) 앨범 단계를 정하면 그 앨범의 곡도 모두 같은 단계로
function albumVisToTracks(db, a) {
  const v = visOf(a);
  for (const id of a.track_ids) if (db.tracks[id]) applyVis(db.tracks[id], v);
}

async function handleAdmin(request, env, ctx, url) {
  const admin = await requireAdmin(request, env);
  const [res, id, sub, extra] = url.pathname.slice('/api/admin/'.length).split('/');
  const M = request.method;
  const origin = await originOf(env, url);
  const defer = url.searchParams.get('defer') === '1';
  if (extra !== undefined || (id !== undefined && !ID_RE.test(id))) fail(404, 'err.not_found');

  if (res === 'state' && !id && M === 'GET') return adminState(env, ctx, origin, admin, url.origin);
  if (res === 'usage' && !id && M === 'GET') {
    // (USAGE-WARN 3.76.0) ?flag=1 = 남겨 둔 표시만 (PC판 채널 관리 — Cloudflare 에 묻지 않음, R2 읽기 1번)
    if (url.searchParams.get('flag') === '1') return json({ ok: true, flag: await readUsageFlag(env), warn_pct: 80 });
    return json(await getUsage(env, admin, url.searchParams.get('refresh') === '1'));
  }
  if (res === 'site' && !id && M === 'PUT') return adminSite(request, env, ctx, origin);
  if (res === 'commit' && !id && M === 'POST') return json({ ok: true, ...(await commitNow(env, ctx, origin)) });
  if (res === 'register' && !id && M === 'POST') {
    await ensureAml(env, origin);
    const r = await registerAndCommit(env, ctx, origin, true);
    return json({ ok: true, result: r, aml: statusOf(env, (await loadAml(env, true)).data) });
  }
  if (res === 'publish' && !id && M === 'POST') return adminPublishCompat(request, env, ctx, origin);
  // 3-6: 배너·프로필 이미지 (PUT 본문 = WebP, DELETE = 지우기)
  if (res === 'site' && (id === 'banner' || id === 'profile') && !sub && (M === 'PUT' || M === 'DELETE')) return siteImage(request, env, ctx, id, origin);
  // (ADS-3) 내 광고 파일 올리기: PUT /api/admin/promo/{광고id}/{i|v|p} (그림·대표 그림 = WebP, 영상 = MP4). 저장은 PUT /api/admin/site {promos}
  if (res === 'promo' && id && (sub === 'i' || sub === 'v' || sub === 'p') && M === 'PUT') return promoFile(request, env, id, sub);
  // (AQ, 형 11-20) 광고 빨리 만들기: 태그 안 상품 그림을 이 Worker 가 대신 받아 준다(브라우저는 남의 사이트 그림으로 새 그림을 못 만듦 — CORS). 주인만, 그림만, 4MB
  if (res === 'imgfetch' && !id && M === 'GET') return imgFetch(env, url);
  // 3-6: 방명록 (관리자: 꺼져 있어도 보기, 글 지우기)
  if (res === 'gb' && !id && M === 'GET') return json(await listPosts(env, Number(url.searchParams.get('page') || 1)));
  if (res === 'gb' && id && !sub && M === 'DELETE') return deletePost(env, id);
  if (res === 'gb' && id && sub === 'reply' && M === 'PUT') return replyPost(request, env, id);   // (GB-PASS) 주인 답글
  // 3-6: 내 도메인
  if (res === 'domain' && !id && M === 'POST') return adminDomain(request, env, ctx, url, origin);
  // (SUB) 내 주소 {아이디}.aimusiclist.com — 보기·쓸 수 있는지(GET ?h=)·바꾸기(POST)
  if (res === 'handle' && !id && (M === 'GET' || M === 'POST')) return adminHandle(request, env, url, origin);
  // 3-7: 여러 곡 곡 언어 한꺼번에 바꾸기
  if (res === 'langs' && !id && M === 'POST') return bulkLangs(request, env, ctx, origin);
  // 3-8: [Update fields] 바로 받기 (1분에 1번) · 여러 곡 확장 항목(select·multiselect) 한꺼번에
  if (res === 'fields' && !id && M === 'POST') return adminFieldsUpdate(env);
  if (res === 'ext' && !id && M === 'POST') return bulkExt(request, env, ctx, origin);
  if (res === 'aitool' && !id && M === 'POST') return bulkAiTool(request, env, ctx, origin);   // 3-20
  if (res === 'bgm' && !id && M === 'POST') return bulkBgm(request, env, ctx, origin);   // (BGM-SEARCH 3.78.0)
  // (STUDIO-WEB 3.68.0, 형 12-02) 분석·통계 탭을 지워서 GET stats · POST stats/refresh · GET insights 도 지움 (우리사이트·피씨판은 안 씀).
  //   재생 세기(statsPlay·cronStats)·좋아요는 그대로. 3-14 곡별 내 사이트 재생 횟수 · 여러 곡 "방문자에게 보이기" 한꺼번에:
  if (res === 'plays' && !id && M === 'GET') return adminPlays(env);
  if (res === 'plays' && !id && M === 'POST') return bulkPlays(request, env, ctx, origin);
  if (res === 'prompts' && !id && M === 'POST') return bulkPrompts(request, env, ctx, origin);   // (PROMPT-1) 여러 곡 프롬프트 한꺼번에

  // (UPLOAD-VERIFY) 곡 올리기 전 확인 · [인증 메일 보내기] {send:true} → {ok, need?, email?, sent?}
  if (res === 'owner-verify' && !id && M === 'POST') {
    const b = await readJson(request, 256, true).catch(() => ({}));
    const r = await ownerVerify(env, !!(b && b.send));
    return json({ ok: true, need: !r.ok, email: r.email || '', ...(r.sent !== undefined ? { sent: r.sent } : {}) });
  }
  if (res === 'tracks') {
    if (!id && M === 'POST') return trackCreate(request, env, ctx, origin, defer);
    if (id && !sub && M === 'PATCH') return trackUpdate(request, env, ctx, id, origin);
    if (id && !sub && M === 'DELETE') return trackDelete(env, ctx, id, origin);
    if (id && sub === 'audio' && M === 'PUT') return trackAudio(request, env, ctx, id, origin, defer);
    if (id && sub === 'image' && (M === 'PUT' || M === 'DELETE')) return trackImage(request, env, ctx, id, origin, url);   // 3-6 (3-16 ?s=l 큰 그림)
    if (id && sub === 'lyrics' && (M === 'PUT' || M === 'DELETE')) return trackLyrics(request, env, ctx, id, origin); // 3-6
    if (id && sub === 'prompt' && (M === 'GET' || M === 'PUT' || M === 'DELETE')) return trackPrompt(request, env, ctx, id, origin);   // (PROMPT-1)
  }
  if (res === 'albums') {
    if (!id && M === 'POST') return albumCreate(request, env, ctx, origin);
    if (id && !sub && M === 'PATCH') return albumUpdate(request, env, ctx, id, origin);
    if (id && !sub && M === 'DELETE') return albumDelete(env, ctx, id, origin);
    if (id && sub === 'cover' && (M === 'PUT' || M === 'DELETE')) return albumCover(request, env, ctx, id, origin, url);   // IMG-800 ?s=l 큰 표지
  }
  fail(404, 'err.not_found');
}

// GET /api/admin/state
async function adminState(env, ctx, origin, admin, requestOrigin) {
  const { db, etag } = await loadDb(env);
  if (db._vis2new) await saveDb(env, db, etag).catch(() => {});   // (VIS-2) 「내 사이트만」 → 비공개 옮긴 것을 한 번 저장 (다른 저장과 겹치면 다음에)
  const aml = (await loadAml(env)).data;
  const [fs, gu] = await Promise.all([fieldsState(env), gamesUrl(env).catch(() => '')]);   // 3-8 확장 항목 정상본 + 받은 기록 + 새 버전 안내 · 3-15 소식 받은 기록(작은 파일)
  // 한 번도 받아 본 적이 없으면(3-7에서 업데이트한 직후 등) 뒤에서 바로 받는다 → 다음 화면부터 "추가 정보"
  if (!fs.fields.checked) ctx.waitUntil(refreshFields(env, {}).catch((e) => console.error(e)));
  return json({
    ok: true,
    site: db.site,
    tracks: Object.values(db.tracks).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    albums: Object.values(db.albums).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    live_track_ids: [...liveTrackIds(db)],
    config: {
      site_url: origin, api_base: apiBase(env), img_base: imgOrigin(env) + '/img/default/',
      upload_batch: LIMITS.uploadBatch, max_artists: LIMITS.maxArtists,
      default_song_lang: defaultSongLang(db.site.default_lang),   // 3-7 업로드 때 곡 언어 기본값
      uploaded_bytes: Object.values(db.tracks).reduce((s, t) => s + (t.has_audio ? t.size || 0 : 0), 0),
    },
    aml: statusOf(env, aml),
    domain: domainOf(env, aml, requestOrigin),   // 3-6 내 도메인
    account: accountInfo(admin),
    fields: fs.fields,   // 3-8: { doc, version, ok_at, tried_at, error }
    app: fs.app,         // 3-8: { version, latest, url, newer }
    games: gu,           // (GAME-1) 게임 서버 주소('' = 아직 없음) — [사이트 정보] 「게임」 칸 안내
    multi: env.AML_SITE_NAME ? { site: env.AML_SITE_NAME, base: env.SITE_URL } : null,   // MS-1 여러 사이트 Worker
    gb_remote: await guestbookState(env).then((x) => x.remote).catch(() => false),   // (GB-MODE) 운영자가 한 번에 닫은 채널이면 true
  });
}

// PUT /api/admin/site
async function adminSite(request, env, ctx, origin) {
  const body = await readJson(request);
  const { db, etag } = await loadDb(env);
  const s = db.site;
  const oldName = s.name, oldArtist = s.artist_name, oldArtists = [...(s.artists || [])];
  if (body.name !== undefined) s.name = vStr(body.name, 'name', 1, 40);
  if (body.artist_name !== undefined) s.artist_name = vStr(body.artist_name, 'artist_name', 1, 40);
  if (body.default_lang !== undefined) {
    if (typeof body.default_lang !== 'string' || !LANG_RE.test(body.default_lang)) fail(400, 'err.request.invalid', { field: 'default_lang' });
    s.default_lang = body.default_lang;
  }
  if (body.description !== undefined) s.description = vStr(body.description, 'description', 0, 200);
  if (body.country !== undefined) setOrDelete(s, 'country', vCountry(body.country) || undefined);   // 3-24 활동하는 나라 (catalog site.country)
  if (body.artists !== undefined) s.artists = vArtists(body.artists, s);
  // 3-6: 하단 문구(글자만, 한 줄), 방명록 켜기/끄기, 애드센스
  if (body.footer !== undefined) s.footer = vStr(String(body.footer ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' '), 'footer', 0, LIMITS.footerMax);
  if (body.guestbook !== undefined) { s.guestbook = vBool(body.guestbook, 'guestbook'); GB(env).v.at = 0; }
  if (body.gb_mode !== undefined) {   // (GB-MODE 3.66.0) 'open' 누구나 · 'members' 회원만 (비공개 = guestbook false)
    if (body.gb_mode !== 'open' && body.gb_mode !== 'members') fail(400, 'err.request.invalid', { field: 'gb_mode' });
    if (body.gb_mode === 'members') s.gb_mode = 'members'; else delete s.gb_mode;
    GB(env).v.at = 0;
  }
  if (body.ads !== undefined) s.ads = vAds(body.ads);
  let adGone = [];
  if (body.promos !== undefined || body.app_promos !== undefined) {
    const before = promoFiles(s.promos).concat(promoFiles(s.app_promos));
    // (ADS-4) 예전(3.43) 「앱에도 보내기」 를 켠 광고는 처음 저장할 때 「📱 앱 광고」 로 옮겨 둔다(웹에서도 그대로)
    if (!Array.isArray(s.app_promos) && body.app_promos === undefined) { const lg = legacyApp(s.promos); if (lg.length) s.app_promos = lg; }
    if (body.promos !== undefined) setOrDelete(s, 'promos', (() => { const v = vPromos(body.promos); return v.length ? v : undefined; })());   // (ADS-2) 제휴 광고·내 배너 (catalog 제외)
    if (body.app_promos !== undefined) s.app_promos = vAppPromos(body.app_promos);   // (ADS-4) 앱 광고 (빈 목록도 저장 — 예전 app 표시를 다시 옮기지 않게)
    const now = new Set(promoFiles(s.promos).concat(promoFiles(s.app_promos)));
    adGone = [...new Set(before)].filter((n) => !now.has(n));   // (ADS-3) 지우거나 바꾼 광고의 옛 파일
  }
  if (body.socials !== undefined) s.socials = vSocials(body.socials);   // 3-7 SNS (빈 칸은 버림, 큰 5개 → 다른 SNS 순서)
  if (body.ext !== undefined) setOrDelete(s, 'ext', mergeExt(s.ext, body.ext, await loadFields(env), 'site'));   // 3-8 사이트 확장 항목
  if (body.local !== undefined) setOrDelete(s, 'local', vLocal(body.local));                                    // 3-8 사이트 자체 칸 (catalog 제외)
  if (body.profile_color !== undefined) setOrDelete(s, 'profile_color', vColor(body.profile_color) || undefined);            // 3-9 프로필 평균 색 (방문자 머리 영역 바탕, catalog 제외)
  if (body.plays_pub !== undefined) setOrDelete(s, 'plays_pub', vBool(body.plays_pub, 'plays_pub') || undefined);         // 3-14 방문자에게 재생 횟수 보여 주기 (기본 끔, catalog 제외)
  if (body.vis2_ack === true) delete s.vis2_moved;                                     // (VIS-2) 「내 사이트만 → 비공개」 안내 닫기 (다시 안 나옴)
  if (body.terms_ack !== undefined) s.terms_ack = vStr(String(body.terms_ack), 'terms_ack', 0, 10);   // (VIS-2) 약관 변경 안내 닫은 판 (날짜)
  if (body.promo_note !== undefined) setOrDelete(s, 'promo_note_off', vBool(body.promo_note, 'promo_note') ? undefined : true);   // (ADS-EMPTY-OFF) 광고가 없을 때 「아티스트 광고 자리」 안내 (기본 켬 — 끌 때만, catalog 제외)
  if (body.likes !== undefined) setOrDelete(s, 'likes_off', vBool(body.likes, 'likes') ? undefined : true);                // 3-18 좋아요 버튼 보이기 (기본 켬 — 끌 때만 likes_off, catalog 제외)
  if (body.add !== undefined) setOrDelete(s, 'add_off', vBool(body.add, 'add') ? undefined : true);                        // 3-25 + aimusiclist 담기 버튼 보이기 (기본 켬 — 끌 때만 add_off, catalog 제외)
  if (body.games !== undefined) setOrDelete(s, 'games_off', vBool(body.games, 'games') ? undefined : true);                  // (GAME-1) 큰 재생 화면 🎮 게임 보이기 (기본 켬 — 끌 때만 games_off, catalog 제외)
  if (body.bgm_ok !== undefined) setOrDelete(s, 'bgm_ok', vBool(body.bgm_ok, 'bgm_ok') || undefined);                   // (BGM-SEARCH 3.78.0) 영상 배경음악 사용 허락 (기본 끔 — 켤 때만, catalog site.bgm_ok)
  if (body.search !== undefined) setOrDelete(s, 'search_off', vBool(body.search, 'search') ? undefined : true);            // 3-27 검색에 보이기 (기본 켬 — 끌 때만 search_off, catalog 제외)
  if (body.gsv !== undefined) {                                                                                                // 3-27 Google Search Console 소유 확인 값 (catalog 제외)
    const g = cleanGsv(body.gsv);
    if (g === null) fail(400, 'err.site.gsv');
    setOrDelete(s, 'gsv', g || undefined);
  }
  // 사이트 이름을 바꿨는데 기본 아티스트 이름이 옛 사이트 이름 그대로면 함께 바꾼다
  if (s.name !== oldName && body.artist_name === undefined && s.artist_name === oldName) s.artist_name = s.name;
  // M-7: 바꾼 이름만 검사 (이미 있던 이름 때문에 다른 저장이 막히지 않게)
  if (s.name !== oldName) await noFamous([s.name], 'name');
  if (s.artist_name !== oldArtist) await noFamous([s.artist_name], 'artist_name');
  await noFamous((s.artists || []).filter((x) => !oldArtists.includes(x)), 'artists');
  const result = await finish(env, ctx, db, etag, origin, false);
  if (adGone.length) ctx.waitUntil(env.BUCKET.delete(adGone.map(adKey)).catch((e) => console.error(e)));   // (ADS-3) 저장한 뒤에만 지운다
  return json({ ok: true, site: s, ...result });
}

// (ADS-3) 내 광고 파일 올리기 — 그림·대표 그림은 브라우저가 WebP(최대 960, 200KB)로, 영상은 MP4 그대로(3MB·15초 이하, 서버는 길이만 읽음)
const IMGF_MAX = 4 * 1024 * 1024;
async function imgFetch(env, url) {
  let u;
  try { u = new URL(String(url.searchParams.get('u') || '')); } catch { fail(400, 'err.aq.img_url'); }
  const devHttp = apiBase(env).startsWith('http://');   // 내 컴퓨터 시험(가짜 aimusiclist = http)일 때만 http 허용
  if (!(u.protocol === 'https:' || (devHttp && u.protocol === 'http:')) || u.username || u.password || u.href.length > 1000) fail(400, 'err.aq.img_url');
  if (!devHttp && (/^(localhost|.*\.local|.*\.internal)$/i.test(u.hostname) || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(':'))) fail(400, 'err.aq.img_url');
  let r;
  try { r = await fetch(u.href, { headers: { accept: 'image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1', 'user-agent': 'Mozilla/5.0 (aimusiclist ad maker)' }, signal: AbortSignal.timeout(8000) }); }
  catch { fail(502, 'err.aq.img_fetch'); }
  const ct = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!r.ok || !/^image\/(png|jpeg|webp|gif)$/.test(ct)) fail(502, 'err.aq.img_fetch');
  if (+(r.headers.get('content-length') || 0) > IMGF_MAX) fail(413, 'err.aq.img_big');
  const buf = await r.arrayBuffer();
  if (buf.byteLength > IMGF_MAX) fail(413, 'err.aq.img_big');
  return new Response(buf, { headers: { 'content-type': ct, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
async function promoFile(request, env, pid, f) {
  if (!/^[a-z0-9]{6,12}$/.test(pid)) fail(404, 'err.not_found');
  if (f !== 'v') {
    const img = await readWebp(request, AD_RULES.img);
    await env.BUCKET.put(adKey(adName(pid, f, img.v)), img.buf, { httpMetadata: { contentType: 'image/webp' } });
    return json({ ok: true, file: { v: img.v, w: img.w, h: img.h } });
  }
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'video/mp4') fail(415, 'err.upload.type_invalid', { allowed: 'mp4' });
  const max = AD_RULES.vid.maxBytes;
  if (Number(request.headers.get('content-length') || 0) > max) fail(413, 'err.upload.too_large', { max_kb: max / 1024 });
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) fail(411, 'err.upload.length_required');
  if (buf.length > max) fail(413, 'err.upload.too_large', { max_kb: max / 1024 });
  const info = mp4Info(buf);
  if (!info) fail(415, 'err.upload.type_invalid', { allowed: 'mp4' });
  if (info.sec > AD_RULES.vid.maxS + 0.5) fail(422, 'err.ads.video_long', { max: AD_RULES.vid.maxS, s: Math.round(info.sec) });
  const v = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');   // 3MB 해시는 CPU 가 커서 무작위 8자리
  await env.BUCKET.put(adKey(adName(pid, 'v', v)), buf, { httpMetadata: { contentType: 'video/mp4' } });
  return json({ ok: true, file: { v, s: Math.max(1, Math.round(info.sec)), b: buf.length } });
}

// (ADS-3) GET /x/{광고id}-{i|v|p}-{v} — 주소가 바뀌면 새 파일이라 1년 보관. 영상은 Range(206).
async function serveAdFile(request, env, name) {
  if (!AD_FILE_RE.test(name)) fail(404, 'err.not_found');
  const key = adKey(name), vid = name.split('-')[1] === 'v';
  const headers = new Headers({ 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' });
  headers.set('content-type', vid ? 'video/mp4' : 'image/webp');
  if (request.method === 'HEAD') {
    const head = await env.BUCKET.head(key);
    if (!head) fail(404, 'err.not_found');
    headers.set('etag', head.httpEtag); headers.set('content-length', String(head.size));
    return new Response(null, { headers });
  }
  const hasRange = vid && request.headers.has('range');
  let obj;
  try { obj = await env.BUCKET.get(key, hasRange ? { range: request.headers } : { onlyIf: request.headers }); } catch { fail(416, 'err.range_invalid'); }
  if (!obj) fail(404, 'err.not_found');
  headers.set('etag', obj.httpEtag);
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  if (hasRange && obj.range) {
    const r = obj.range;
    const length = r.suffix != null ? Math.min(r.suffix, obj.size) : (r.length ?? obj.size - (r.offset || 0));
    const offset = r.suffix != null ? obj.size - length : (r.offset || 0);
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    headers.set('content-length', String(length));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set('content-length', String(obj.size));
  return new Response(obj.body, { headers });
}

// (호환) POST /api/admin/publish {"tracks":{"t_x":true},"albums":{"a_y":false}} → aml 값으로 반영
async function adminPublishCompat(request, env, ctx, origin) {
  const body = await readJson(request, LIMITS.jsonBodyMaxBytes, true);
  const { db, etag } = await loadDb(env);
  for (const [id, v] of Object.entries(body.albums || {})) { const a = getAlbum(db, id); applyVis(a, vBool(v, 'albums.' + id) ? 'all' : 'site'); albumVisToTracks(db, a); }
  for (const [id, v] of Object.entries(body.tracks || {})) applyVis(getTrack(db, id), vBool(v, 'tracks.' + id) ? 'all' : 'site');
  for (const [id, v] of Object.entries(body.tracks || {})) {
    const a = v === false && amlAlbumWith(db, id);
    if (a) fail(409, 'err.track.in_public_album', { track_id: id, album_id: a.id });
  }
  return json({ ok: true, ...(await finish(env, ctx, db, etag, origin, false)) });
}

// --- 곡 ---
// POST /api/admin/tracks[?defer=1]  {"title","artist"?(null=사이트 이름),"genres":[...],"duration":초,"aml"?:true}
async function trackCreate(request, env, ctx, origin, defer) {
  await requireOwnerVerified(env);   // (UPLOAD-VERIFY) 새 곡 = 곡 올리기 — 주인 계정 이메일 인증 한 번
  const body = await readJson(request);
  const img = await randomImage(env);
  const { db, etag } = await loadDb(env);
  const t = {
    id: newId('t', db.tracks),
    title: vStr(body.title, 'title', 1, 100),
    artist: vArtist(body.artist, db.site),
    genres: vGenres(body.genres),
    duration: vDuration(body.duration),
    aml: body.aml === undefined ? true : vBool(body.aml, 'aml'),   // 기본 = 내 사이트 + aimusiclist
    has_audio: false,
    img,                       // 기본 곡 이미지 번호 (aimusiclist.com/img/default/{5자리}.webp)
    created_at: nowIso(),
  };
  const langs = vLangs(body.langs);   // 3-7 곡 언어 (보내지 않으면 지정 안 함)
  if (langs) t.langs = langs;
  const aiTool = vAiTool(body.ai_tool);   // 3-20 만든 AI 툴 (업로드 화면에서 고른 것, 보내지 않으면 없음)
  if (aiTool) t.ai_tool = aiTool;
  if (body.ext !== undefined) setOrDelete(t, 'ext', mergeExt(undefined, body.ext, await loadFields(env), 'track'));   // 3-8 업로드 화면 "추가 정보"
  if (body.local !== undefined) setOrDelete(t, 'local', vLocal(body.local));
  if (body.vis !== undefined) applyVis(t, vVis(body.vis));   // VIS3
  if (t.artist) await noFamous([t.artist], 'artist');   // M-7
  const now = t.created_at;
  const pubAt = vPubAt(body.pub_at, now);   // (RSV) 곡만 먼저 올리고 앨범은 나중에 예약으로 묶는 경우(자동 업로드 도구) — 그 시각까지 숨김
  if (pubAt) t.pub_at = pubAt;
  const pr = body.prompt !== undefined && body.prompt !== null ? vPrompt(body.prompt) : '';   // (PROMPT-1) 업로드 화면·피씨판 업로드 (보내지 않으면 없음)
  if (pr) { t.prompt_v = await promptHash(pr); if (body.prompt_public !== undefined && !vBool(body.prompt_public, 'prompt_public')) t.prompt_priv = true; }
  db.tracks[t.id] = t;
  // (RSV, 형 11-19) 앨범 먼저: album_id = 그 앨범 끝에 넣기, new_album = 이 곡으로 새 앨범 만들기. 곡의 공개 단계 = 앨범 단계, 예약 앨범이면 곡도 그 시각까지
  const alb = trackAlbum(db, body, t, now);
  if (alb && alb.artist) await noFamous([alb.artist], 'artist');
  // 음원이 아직 없으므로 catalog는 바뀌지 않는다 → db만 저장
  if (pr) await env.BUCKET.put(KEY.prompt(t.id), pr, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });   // (PROMPT-1) 곡 번호가 새것이라 db 보다 먼저 올려도 남의 것을 덮지 않음
  await saveDb(env, db, etag);
  if (defer) await env.BUCKET.put(KEY.todoCommit, nowIso());
  return json({ ok: true, track: t, ...(alb ? { album: alb } : {}) }, 201);
}
function trackAlbum(db, body, t, now) {
  let a = null;
  if (body.album_id != null) {
    if (body.new_album != null) fail(400, 'err.request.invalid', { field: 'album_id' });
    if (typeof body.album_id !== 'string' || !ID_RE.test(body.album_id)) fail(400, 'err.request.invalid', { field: 'album_id' });
    a = getAlbum(db, body.album_id);
    if (a.track_ids.length >= LIMITS.albumMax) fail(422, 'err.album.track_count', { count: a.track_ids.length + 1, min: LIMITS.albumMin, max: LIMITS.albumMax });
    a.track_ids.push(t.id);
  } else if (body.new_album != null) {
    const n = body.new_album;
    if (typeof n !== 'object' || Array.isArray(n)) fail(400, 'err.request.invalid', { field: 'new_album' });
    a = { id: newId('a', db.albums), title: vStr(n.title, 'title', 1, 100), artist: vArtist(n.artist, db.site), track_ids: [t.id], aml: false, has_cover: false, created_at: now };
    applyVis(a, n.vis !== undefined ? vVis(n.vis) : visOf(t));
    const desc = vDesc(n.desc);
    if (desc) a.desc = desc;
    const lg = vAlbumLang(n.lang);   // (ALBUM-LANG) 앨범 언어 (피씨판·관리 화면 업로드)
    if (lg) a.lang = lg;
    const at = vPubAt(n.pub_at, now);
    if (at) a.pub_at = at;
    db.albums[a.id] = a;
  } else return null;
  if (body.vis === undefined && body.aml === undefined) applyVis(t, visOf(a));
  else if (visRank(visOf(t)) < visRank(visOf(a))) applyVis(t, visOf(a));   // 곡은 앨범보다 낮을 수 없다 (VIS3 albumAbove 와 같은 규칙)
  if (albumPending(a, now) && !t.published_at) t.pub_at = a.pub_at;
  return a;
}

// PATCH /api/admin/tracks/{id}  — 보낸 항목만, 바로 반영
async function trackUpdate(request, env, ctx, id, origin) {
  const body = await readJson(request);
  const { db, etag } = await loadDb(env);
  const t = getTrack(db, id);
  if (body.title !== undefined) t.title = vStr(body.title, 'title', 1, 100);
  if (body.artist !== undefined) { const v = vArtist(body.artist, db.site); if (v && v !== t.artist) await noFamous([v], 'artist'); t.artist = v; }   // M-7
  if (body.genres !== undefined) t.genres = vGenres(body.genres);
  if (body.duration !== undefined) t.duration = vDuration(body.duration);
  if (body.langs !== undefined) { const l = vLangs(body.langs); if (l) t.langs = l; else delete t.langs; }   // 3-7
  if (body.ai_tool !== undefined) setOrDelete(t, 'ai_tool', vAiTool(body.ai_tool) || undefined);   // 3-20 (null·'' = 선택 안 함)
  if (body.ext !== undefined) setOrDelete(t, 'ext', mergeExt(t.ext, body.ext, await loadFields(env), 'track'));   // 3-8 (보낸 key만, 모르는 key 보관)
  if (body.local !== undefined) setOrDelete(t, 'local', vLocal(body.local));
  if (body.plays_hide !== undefined) setOrDelete(t, 'plays_hide', vBool(body.plays_hide, 'plays_hide') || undefined);   // 3-14 이 곡 재생 횟수는 방문자에게 숨김 (catalog 제외)
  if (body.vocal !== undefined) setOrDelete(t, 'vocal', vVocal(body.vocal) || undefined);                                // (BGM-SEARCH) 보컬 f·m·duet·inst (null·'' = 모름)
  if (body.bgm_off !== undefined) setOrDelete(t, 'bgm_off', vBool(body.bgm_off, 'bgm_off') || undefined);               // (BGM-SEARCH) 이 곡은 배경음악 허락에서 빼기
  // (STUDIO-WEB 3.68.0) album_id: 곡 1개 = 앨범 1개 — 다른 앨범에서 빼고 고른 앨범 끝에 넣기를 한 번에(db 저장 1번). null·'' = 「앨범 없음」.
  //   빈 앨범은 지우지 않는다(피씨판·관리 화면과 같음). 곡의 공개 단계 = 들어간 앨범 단계(앨범 곡 넣기와 같은 규칙)
  if (body.album_id !== undefined) trackMoveAlbum(db, t, body.album_id);
  // VIS3: vis = private | site | all (옛 aml true/false 도 받는다 = all/site)
  const vis = body.vis !== undefined ? vVis(body.vis) : body.aml !== undefined ? (vBool(body.aml, 'aml') ? 'all' : (t.hide ? 'private' : 'site')) : null;
  if (vis) {
    const a = albumAbove(db, id, vis);
    if (a) fail(409, 'err.track.in_public_album', { track_id: id, album_id: a.id, album: a.title });
    applyVis(t, vis);
  }
  const result = await finish(env, ctx, db, etag, origin, false);
  return json({ ok: true, track: t, ...result });
}

function trackMoveAlbum(db, t, albumId) {
  const now = nowIso();
  let to = null;
  if (albumId !== null && albumId !== '') {
    if (typeof albumId !== 'string' || !ID_RE.test(albumId)) fail(400, 'err.request.invalid', { field: 'album_id' });
    to = getAlbum(db, albumId);
  }
  for (const a of Object.values(db.albums)) {
    if (a === to || !a.track_ids.includes(t.id)) continue;
    a.track_ids = a.track_ids.filter((x) => x !== t.id);
    releaseTracks(db, a, a.pub_at, now, [t.id]);
  }
  if (to && !to.track_ids.includes(t.id)) {
    if (to.track_ids.length >= LIMITS.albumMax) fail(422, 'err.album.track_count', { album_id: to.id, count: to.track_ids.length + 1, min: LIMITS.albumMin, max: LIMITS.albumMax });
    to.track_ids.push(t.id);
    applyVis(t, visOf(to));
    holdTracks(db, to, now);
  }
}

// PUT /api/admin/tracks/{id}/audio[?defer=1]  — 본문 = 음원 파일 그대로
async function trackAudio(request, env, ctx, id, origin, defer) {
  await requireOwnerVerified(env);   // (UPLOAD-VERIFY) 음원 바꾸기도 같은 확인 (인증되면 파일 1개로 기억 — 다시 묻지 않음)
  const type = AUDIO_TYPES[(request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()];
  if (!type) fail(415, 'err.upload.type_invalid', { allowed: 'mp3,m4a' });
  const size = Number(request.headers.get('content-length') || 0);
  if (!size) fail(411, 'err.upload.length_required');
  if (size > LIMITS.audioMaxBytes) fail(413, 'err.upload.too_large', { max_bytes: LIMITS.audioMaxBytes });
  { const { db } = await loadDb(env); getTrack(db, id); } // 없는 곡이면 파일을 올리기 전에 404
  await env.BUCKET.put(KEY.audio(id), request.body, { httpMetadata: { contentType: type } }); // 메모리에 올리지 않고 흘려보냄
  for (let i = 0; i < 3; i++) {   // 업로드 중 다른 변경이 있었으면 다시 읽어서 기록
    const { db, etag } = await loadDb(env);
    const t = getTrack(db, id);
    Object.assign(t, { has_audio: true, size, type, audio_updated_at: nowIso() });
    try {
      const result = await finish(env, ctx, db, etag, origin, defer);
      return json({ ok: true, track: t, ...result });
    } catch (e) { if (!(e instanceof ApiError && e.code === 'err.conflict') || i === 2) throw e; }
  }
}

// DELETE /api/admin/tracks/{id}
async function trackDelete(env, ctx, id, origin) {
  const { db, etag } = await loadDb(env);
  const t = getTrack(db, id);
  const had = albumsWithTracks(db);
  for (const a of Object.values(db.albums)) if (a.track_ids.includes(id)) a.track_ids = a.track_ids.filter((x) => x !== id);
  const gone = dropEmptyAlbums(db, had);   // (RSV, 형 11-19) 마지막 곡을 지우면 앨범도 지운다 (전 VIS3: 앨범은 남기고 aimusiclist 에서만 내림)
  delete db.tracks[t.id];
  const result = await finish(env, ctx, db, etag, origin, false, true);   // 3-21: 곡 지우기는 언제나 된다
  await env.BUCKET.delete([KEY.audio(id), KEY.trackImg(id), KEY.trackImgL(id), KEY.lyrics(id), KEY.prompt(id), ...gone.flatMap((x) => [KEY.cover(x), KEY.coverL(x)])]); // 3-6: 곡 이미지·가사도 함께 (3-16 큰 그림도) · 지운 앨범 표지
  return json({ ok: true, deleted: id, ...(gone.length ? { deleted_albums: gone } : {}), ...result });
}

// ===== (TDEL-AML, 11-22 형) aimusiclist 관리 화면이 서명한 「곡 삭제」 명령 =====
//   POST /api/aml/tdel {token} — 관리 화면 [곡 지우기]와 같은 일(trackDelete): 음악 파일·곡 그림(작은·큰)·가사, 마지막 곡이면 앨범·앨범 표지도.
//   token = {payload base64url}.{HMAC-SHA256(이 사이트 site_secret, "tdel:" + payload) 16진수}  (닫힘·옮기기 신호와 같은 방식, 다른 머리말)
//   payload = {s: 이 사이트 site_id, a: "tdel", e: 만료(1시간 안), n: 무작위, t: [곡 번호…] (20곡까지)}
//   이미 없는 곡은 건너뛰고 missing 에 적는다(두 번 눌러도 안전).
// 서명 확인 (tdel·langs 공용) → payload
async function amlSigned(request, env, head) {
  const b = await readJson(request, 8192);
  const m = String(b.token || '').match(/^([A-Za-z0-9_-]{20,3000})\.([a-f0-9]{64})$/);
  if (!m) fail(400, 'err.' + head + '.invalid');
  const { data: aml } = await loadAml(env, true);
  const eff = effective(env, aml);
  if (!eff.secret || !eff.site_id || !await safeEqual(await hmacHex(eff.secret, head + ':' + m[1]), m[2])) fail(401, 'err.' + head + '.invalid');
  let p = null;
  try { p = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { /* 아래에서 거절 */ }
  const now = Math.floor(Date.now() / 1000);
  if (!p || p.s !== eff.site_id || p.a !== head) fail(401, 'err.' + head + '.invalid');
  if (!(+p.e > now && +p.e <= now + 3600)) fail(401, 'err.' + head + '.expired');
  return p;
}

async function amlTrackDelete(request, env, ctx, url) {
  const p = await amlSigned(request, env, 'tdel');
  const ids = p.t;
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) fail(400, 'err.request.invalid', { field: 't' });
  const origin = await originOf(env, url);
  const deleted = [], missing = [], albums = [];
  for (const id of ids) {
    try {
      const j = await (await trackDelete(env, ctx, id, origin)).json();
      deleted.push(id);
      if (j.deleted_albums) albums.push(...j.deleted_albums);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) { missing.push(id); continue; }
      throw e;
    }
  }
  return json({ ok: true, deleted, missing, deleted_albums: albums });
}

// (TDEL-AML) POST /api/aml/langs {token} — 곡 언어 바꾸기 (관리 화면 [곡 언어]와 같은 규칙 vLangs).
//   payload = {s, a: "langs", e, n, t: [곡 번호…] (20곡까지), l: [곡 언어 1~2개]}  머리말 "langs:"
async function amlTrackLangs(request, env, ctx, url) {
  const p = await amlSigned(request, env, 'langs');
  const ids = p.t;
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || new Set(ids).size !== ids.length || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) fail(400, 'err.request.invalid', { field: 't' });
  const langs = vLangs(p.l);
  if (!langs) fail(400, 'err.request.invalid', { field: 'l' });
  const origin = await originOf(env, url);
  const r = await mutate(env, ctx, origin, (db) => {
    for (const id of ids) getTrack(db, id);
    for (const id of ids) db.tracks[id].langs = langs.slice();
    return ids.length;
  });
  return json({ ok: true, ...r.result, count: r.value, langs });
}

// 3-7: POST /api/admin/langs {"track_ids":[...], "langs":["ko","en"]|null} — 여러 곡의 곡 언어를 한 번에 (db 1번 저장 + catalog 1번 + ping 1번)
async function bulkLangs(request, env, ctx, origin) {
  const body = await readJson(request);
  const ids = body.track_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || new Set(ids).size !== ids.length || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) {
    fail(400, 'err.request.invalid', { field: 'track_ids' });
  }
  const langs = vLangs(body.langs);
  const r = await mutate(env, ctx, origin, (db) => {
    for (const id of ids) getTrack(db, id);       // 없는 곡이 있으면 아무것도 바꾸지 않고 404
    for (const id of ids) { if (langs) db.tracks[id].langs = langs.slice(); else delete db.tracks[id].langs; }
    return ids.length;
  });
  return json({ ok: true, ...r.result, count: r.value, langs });
}

// 3-14: POST /api/admin/plays {"track_ids":[...], "show": true|false} — 여러 곡의 "방문자에게 재생 횟수 보이기"를 한 번에 (db 1번 저장)
async function bulkPlays(request, env, ctx, origin) {
  const body = await readJson(request);
  const ids = body.track_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || new Set(ids).size !== ids.length || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) {
    fail(400, 'err.request.invalid', { field: 'track_ids' });
  }
  const show = vBool(body.show, 'show');
  const r = await mutate(env, ctx, origin, (db) => {
    for (const id of ids) getTrack(db, id);       // 없는 곡이 있으면 아무것도 바꾸지 않고 404
    for (const id of ids) setOrDelete(db.tracks[id], 'plays_hide', show ? undefined : true);
    return ids.length;
  });
  return json({ ok: true, ...r.result, count: r.value, show });
}

// 3-8: POST /api/admin/ext {"track_ids":[...], "key":"mood", "value":["calm"]|null}
// select·multiselect 곡 항목 하나를 여러 곡에 한 번에 (db 1번 저장 + catalog 1번 + ping 1번). 다른 key는 그대로.
async function bulkExt(request, env, ctx, origin) {
  const body = await readJson(request);
  const ids = body.track_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || new Set(ids).size !== ids.length || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) {
    fail(400, 'err.request.invalid', { field: 'track_ids' });
  }
  const doc = await loadFields(env);
  if (!doc) fail(409, 'err.fields.none');
  const f = typeof body.key === 'string' ? fieldOf(doc, body.key) : null;
  if (!f || f.scope !== 'track' || !f.known || f.status !== 'active' || (f.type !== 'select' && f.type !== 'multiselect')) {
    fail(422, 'err.ext.unknown_field', { key: String(body.key || '').slice(0, 32) });
  }
  const patch = { [f.key]: body.value === undefined ? null : body.value };
  const r = await mutate(env, ctx, origin, (db) => {
    for (const id of ids) getTrack(db, id);       // 없는 곡이 있으면 아무것도 바꾸지 않고 404
    for (const id of ids) { const t = db.tracks[id]; setOrDelete(t, 'ext', mergeExt(t.ext, patch, doc, 'track')); }
    return ids.length;
  });
  return json({ ok: true, ...r.result, count: r.value, key: f.key });
}

// 3-20: POST /api/admin/aitool {"track_ids":[...], "ai_tool":"suno"|null} — 여러 곡의 만든 AI 툴을 한 번에 (db 1번 저장 + catalog 1번 + ping 1번)
async function bulkAiTool(request, env, ctx, origin) {
  const body = await readJson(request);
  const ids = body.track_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || new Set(ids).size !== ids.length || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) {
    fail(400, 'err.request.invalid', { field: 'track_ids' });
  }
  const ai = vAiTool(body.ai_tool);
  const r = await mutate(env, ctx, origin, (db) => {
    for (const id of ids) getTrack(db, id);       // 없는 곡이 있으면 아무것도 바꾸지 않고 404
    for (const id of ids) setOrDelete(db.tracks[id], 'ai_tool', ai || undefined);
    return ids.length;
  });
  return json({ ok: true, ...r.result, count: r.value, ai_tool: ai });
}

// (BGM-SEARCH 3.78.0, 형 12-17) 영상 배경음악 허락 — 채널 스위치 site.bgm_ok(기본 끔) · 곡마다 빼기 bgm_off · 보컬 vocal
//   catalog: site.bgm_ok:true(켰을 때만) · tracks[].bgm_ok:false(켰는데 이 곡만 뺀 경우만) · tracks[].vocal(모름이면 안 넣음)
const VOCALS = new Set(['f', 'm', 'duet', 'inst']);
function vVocal(v) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !VOCALS.has(v)) fail(400, 'err.request.invalid', { field: 'vocal' });
  return v;
}
// POST /api/admin/bgm {"track_ids":[...], "vocal"?: "f"|"m"|"duet"|"inst"|null, "bgm_off"?: true|false} — 여러 곡 한꺼번에(형 PC 프로그램 · db 1번 + catalog 1번 + ping 1번)
async function bulkBgm(request, env, ctx, origin) {
  const body = await readJson(request);
  const ids = body.track_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || new Set(ids).size !== ids.length || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) {
    fail(400, 'err.request.invalid', { field: 'track_ids' });
  }
  if (body.vocal === undefined && body.bgm_off === undefined) fail(400, 'err.request.invalid', { field: 'vocal' });
  const vocal = body.vocal !== undefined ? vVocal(body.vocal) : undefined;
  const off = body.bgm_off !== undefined ? vBool(body.bgm_off, 'bgm_off') : undefined;
  const r = await mutate(env, ctx, origin, (db) => {
    for (const id of ids) getTrack(db, id);       // 없는 곡이 있으면 아무것도 바꾸지 않고 404
    for (const id of ids) {
      if (vocal !== undefined) setOrDelete(db.tracks[id], 'vocal', vocal || undefined);
      if (off !== undefined) setOrDelete(db.tracks[id], 'bgm_off', off || undefined);
    }
    return ids.length;
  });
  return json({ ok: true, ...r.result, count: r.value });
}

// 3-8: POST /api/admin/fields — [Update fields] 바로 받기 (1분에 1번)
async function adminFieldsUpdate(env) {
  const r = await refreshFields(env, { manual: true });
  if (r.throttled) fail(429, 'err.fields.too_soon', { wait: r.wait });
  const fs = await fieldsState(env);
  return json({ ok: true, result: { changed: r.changed, version: r.version, error: r.error }, fields: fs.fields, app: fs.app });
}
function setOrDelete(o, k, v) { if (v === undefined) delete o[k]; else o[k] = v; }

// --- 앨범 ---
// POST /api/admin/albums {"title","artist"?,"track_ids":[...],"aml"?:false,"lang"?:"ko"}
async function albumCreate(request, env, ctx, origin) {
  const body = await readJson(request);
  const { db, etag } = await loadDb(env);
  const now = nowIso();
  const a = {
    id: newId('a', db.albums),
    title: vStr(body.title, 'title', 1, 100),
    artist: vArtist(body.artist, db.site),
    track_ids: vTrackIds(body.track_ids ?? [], db),
    aml: false,
    has_cover: false,
    created_at: now,
  };
  // VIS3: 만들면 기본 = 내 사이트 + aimusiclist (곡이 1곡 이상·모두 음원일 때). vis 를 보내면 그 값, 옛 aml 도 받음
  //   앨범 단계는 그 앨범의 곡에도 그대로 적용된다
  if (body.vis !== undefined) applyVis(a, vVis(body.vis));
  else applyVis(a, (body.aml === undefined ? albumReady(db, a) : vBool(body.aml, 'aml')) ? 'all' : 'site');
  albumVisToTracks(db, a);
  const desc = vDesc(body.desc);
  if (desc) a.desc = desc;
  const lang = vAlbumLang(body.lang);   // (ALBUM-LANG) 앨범 언어 (없으면 칸 없음)
  if (lang) a.lang = lang;
  const pubAt = vPubAt(body.pub_at, now);
  if (pubAt) a.pub_at = pubAt;
  if (a.artist) await noFamous([a.artist], 'artist');   // M-7
  db.albums[a.id] = a;
  holdTracks(db, a, now);   // (RSV) 예약 앨범이면 아직 나간 적 없는 곡도 그 시각까지
  const result = await finish(env, ctx, db, etag, origin, false);
  return json({ ok: true, album: a, ...result }, 201);
}

// PATCH /api/admin/albums/{id} {title?, artist?, track_ids?, order?, aml?, lang?}
//   (PC-10) order = 순서만 바꾸기: 보낸 곡을 그 순서로 앞에, 보내지 않은 이 앨범 곡은 뒤에 그대로 (곡을 더하거나 빼지 않는다 — 피씨판 [순서 바꾸기] [완료])
async function albumUpdate(request, env, ctx, id, origin) {
  const body = await readJson(request);
  const { db, etag } = await loadDb(env);
  const a = getAlbum(db, id);
  const now = nowIso(), oldAt = a.pub_at, oldIds = a.track_ids.slice();   // (RSV)
  if (body.title !== undefined) a.title = vStr(body.title, 'title', 1, 100);
  if (body.artist !== undefined) { const v = vArtist(body.artist, db.site); if (v && v !== a.artist) await noFamous([v], 'artist'); a.artist = v; }   // M-7
  if (body.track_ids !== undefined) a.track_ids = vTrackIds(body.track_ids, db);
  if (body.order !== undefined) a.track_ids = vOrder(body.order, a.track_ids || []);   // (PC-10)
  if (body.vis !== undefined) {
    const nv = vVis(body.vis);
    // (STUDIO-WEB 3.68.0) 비공개 → 공개로 바꿀 때만 10~35곡 (이미 공개된 앨범·곡 수만 바꾸는 저장은 막지 않음 — 옛 설치본 호환)
    if (nv === 'all' && visOf(a) !== 'all' && (a.track_ids.length < LIMITS.albumPubMin || a.track_ids.length > LIMITS.albumMax)) fail(422, 'err.album.track_count', { album_id: a.id, count: a.track_ids.length, min: LIMITS.albumPubMin, max: LIMITS.albumMax });
    applyVis(a, nv);                      // VIS3
  } else if (body.aml !== undefined) applyVis(a, vBool(body.aml, 'aml') ? 'all' : (a.hide ? 'private' : 'site'));
  if (body.vis !== undefined || body.aml !== undefined || body.track_ids !== undefined) albumVisToTracks(db, a);   // 앨범 단계 = 곡 단계
  if (body.desc !== undefined) setOrDelete(a, 'desc', vDesc(body.desc) || undefined);                 // 3-24 소개글 ('' = 지우기)
  if (body.lang !== undefined) setOrDelete(a, 'lang', vAlbumLang(body.lang) || undefined);            // (ALBUM-LANG) 앨범 언어 (null·'' = 지우기)
  if (body.pub_at !== undefined) setOrDelete(a, 'pub_at', vPubAt(body.pub_at, nowIso()) || undefined);  // 3-24 예약 (null = 지금 공개)
  // (RSV) 예약이 바뀌면 붙잡힌 곡도 새 시각으로(지금 공개면 놓아 줌), 앨범에서 뺀 곡은 놓아 줌, 새로 넣은 곡은 붙잡음
  if (a.pub_at !== oldAt) for (const tid of a.track_ids) { const t = db.tracks[tid]; if (t && typeof oldAt === 'string' && t.pub_at === oldAt) { if (albumPending(a, now)) t.pub_at = a.pub_at; else delete t.pub_at; } }
  releaseTracks(db, a, oldAt, now, oldIds.filter((x) => !a.track_ids.includes(x)));
  holdTracks(db, a, now);
  const result = await finish(env, ctx, db, etag, origin, false); // aml 앨범이면 6~35곡·음원 검사 (예약 중도)
  return json({ ok: true, album: a, ...result });
}

// PUT /api/admin/albums/{id}/cover — 3-6: 브라우저가 200×200 WebP로 만든 것만(100KB). DELETE = 커버만 지우기 (큰 표지도 함께).
// (3-5 이전에 올린 JPG 커버는 그대로 보인다)
// IMG-800: 큰 표지는 곡 큰 그림(3-16)과 같은 방식 — 먼저 PUT .../cover?s=l (200~800px 정사각, 200KB) 로 창고에만 올리고 → v.
//   이어서 작은 표지 PUT 에 X-Aml-Large: v 를 붙이면 창고의 큰 표지가 그 v 와 같을 때만 cover_lg_v 로 함께 저장. 머리글이 없거나 다르면 옛 큰 표지를 지운다.
async function albumCover(request, env, ctx, id, origin, url) {
  if (request.method === 'DELETE') {
    const r = await mutate(env, ctx, origin, (db) => { const a = getAlbum(db, id); a.has_cover = false; delete a.cover_v; delete a.cover_lg_v; return a; });
    await env.BUCKET.delete([KEY.cover(id), KEY.coverL(id)]);
    return json({ ok: true, album: r.value, ...r.result });
  }
  if (url && url.searchParams.get('s') === 'l') {
    const big = await readWebp(request, IMAGE_RULES.coverLg);
    { const { db } = await loadDb(env); getAlbum(db, id); }
    await env.BUCKET.put(KEY.coverL(id), big.buf, { httpMetadata: { contentType: 'image/webp' }, customMetadata: { v: big.v } });
    return json({ ok: true, large: { v: big.v, w: big.w, h: big.h } });
  }
  const img = await readWebp(request, IMAGE_RULES.cover);
  { const { db } = await loadDb(env); getAlbum(db, id); }
  const want = String(request.headers.get('x-aml-large') || '').toLowerCase();
  let lg = '';
  if (/^[0-9a-f]{8}$/.test(want)) {
    const h = await env.BUCKET.head(KEY.coverL(id));
    if (h && h.customMetadata && h.customMetadata.v === want) lg = want;
  }
  await env.BUCKET.put(KEY.cover(id), img.buf, { httpMetadata: { contentType: 'image/webp' } });
  if (!lg) await env.BUCKET.delete(KEY.coverL(id));
  const r = await mutate(env, ctx, origin, (db) => { const a = getAlbum(db, id); a.has_cover = true; a.cover_v = img.v; if (lg) a.cover_lg_v = lg; else delete a.cover_lg_v; return a; });
  return json({ ok: true, album: r.value, ...r.result });
}

// ===== 3-6: 이미지·가사 =====================================================
// db를 읽어 고치고(fn) 반영한다. 다른 곳에서 동시에 바꿨으면(409) 다시 읽어서 최대 3번.
async function mutate(env, ctx, origin, fn) {
  for (let i = 0; ; i++) {
    const { db, etag } = await loadDb(env);
    const value = fn(db);
    try {
      const result = await finish(env, ctx, db, etag, origin, false);
      return { value, result };
    } catch (e) { if (!(e instanceof ApiError && e.code === 'err.conflict') || i >= 2) throw e; }
  }
}

// PUT /api/admin/tracks/{id}/image — 100×100 WebP (50KB). DELETE = 기본 이미지로 되돌리기 (큰 그림도 함께 지움)
// 3-16: 큰 그림은 먼저 PUT .../image?s=l (200~400px 정사각, 60KB) 로 창고에만 올리고(db·catalog 그대로) → 내용 해시 v 를 돌려준다.
//   이어서 작은 그림 PUT 에 머리글 X-Aml-Large: v 를 붙이면, 창고의 큰 그림이 그 v 와 같을 때만 img_lg_v 로 함께 저장(반영·ping 1번).
//   머리글이 없거나 다르면 옛 큰 그림을 지운다(작은 그림만 바뀌었는데 예전 큰 그림이 남지 않게).
async function trackImage(request, env, ctx, id, origin, url) {
  if (request.method === 'DELETE') {
    const r = await mutate(env, ctx, origin, (db) => { const t = getTrack(db, id); delete t.img_v; delete t.img_lg_v; return t; });
    await env.BUCKET.delete([KEY.trackImg(id), KEY.trackImgL(id)]);
    return json({ ok: true, track: r.value, ...r.result });
  }
  if (url && url.searchParams.get('s') === 'l') {
    const big = await readWebp(request, IMAGE_RULES.trackLg);
    { const { db } = await loadDb(env); getTrack(db, id); }
    await env.BUCKET.put(KEY.trackImgL(id), big.buf, { httpMetadata: { contentType: 'image/webp' }, customMetadata: { v: big.v } });
    return json({ ok: true, large: { v: big.v, w: big.w, h: big.h } });
  }
  const img = await readWebp(request, IMAGE_RULES.track);
  { const { db } = await loadDb(env); getTrack(db, id); }   // 없는 곡이면 저장 전에 404
  const want = String(request.headers.get('x-aml-large') || '').toLowerCase();
  let lg = '';
  if (/^[0-9a-f]{8}$/.test(want)) {
    const h = await env.BUCKET.head(KEY.trackImgL(id));
    if (h && h.customMetadata && h.customMetadata.v === want) lg = want;
  }
  await env.BUCKET.put(KEY.trackImg(id), img.buf, { httpMetadata: { contentType: 'image/webp' } });
  if (!lg) await env.BUCKET.delete(KEY.trackImgL(id));
  const r = await mutate(env, ctx, origin, (db) => { const t = getTrack(db, id); t.img_v = img.v; if (lg) t.img_lg_v = lg; else delete t.img_lg_v; return t; });
  return json({ ok: true, track: r.value, ...r.result });
}

// PUT /api/admin/tracks/{id}/lyrics — 본문 = .srt 파일 그대로 (UTF-8, 100KB). DELETE = 가사 지우기
async function trackLyrics(request, env, ctx, id, origin) {
  if (request.method === 'DELETE') {
    const r = await mutate(env, ctx, origin, (db) => { const t = getTrack(db, id); delete t.lyrics_v; return t; });
    await env.BUCKET.delete(KEY.lyrics(id));
    return json({ ok: true, track: r.value, ...r.result });
  }
  if (Number(request.headers.get('content-length') || 0) > LIMITS.lyricsMaxBytes) fail(413, 'err.upload.too_large', { max_kb: 100 });
  let buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) fail(411, 'err.upload.length_required');
  if (buf.length > LIMITS.lyricsMaxBytes) fail(413, 'err.upload.too_large', { max_kb: 100 });
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.slice(3);        // BOM 제거
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { fail(422, 'err.lyrics.encoding'); }
  if (!/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/.test(text)) fail(422, 'err.lyrics.format');
  const v = (await sha256Hex(text)).slice(0, 8);
  { const { db } = await loadDb(env); getTrack(db, id); }
  await env.BUCKET.put(KEY.lyrics(id), text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
  const r = await mutate(env, ctx, origin, (db) => { const t = getTrack(db, id); t.lyrics_v = v; return t; });
  return json({ ok: true, track: r.value, ...r.result });
}

// ===== (PROMPT-1, 형 11-24) 곡 프롬프트 (Suno 스타일 글) =====================
//   R2 prompts/{곡} = 글 그대로(UTF-8, 3000자). db 곡에는 prompt_v(글 해시 8자리)·prompt_priv(비공개일 때만 true) 만.
//   방문자 화면·catalog 에는 글을 절대 넣지 않는다(catalog 는 아무나 받음). catalog site.prompts_v = 공개 프롬프트 묶음 버전만.
//   aimusiclist 는 서명 요청 POST /api/aml/prompts 로 「공개」 프롬프트만 받는다. 비공개는 채널 밖으로 나가지 않는다.
//   주인(관리 화면·피씨판 [내 채널]): GET/PUT/DELETE /api/admin/tracks/{곡}/prompt · POST /api/admin/prompts(여러 곡)
function vPrompt(v) {
  if (typeof v !== 'string') fail(400, 'err.request.invalid', { field: 'prompt' });
  const s = v.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (charLen(s) > LIMITS.promptMax) fail(422, 'err.prompt.too_long', { max: LIMITS.promptMax });
  return s;
}
const promptHash = async (s) => (await sha256Hex(s)).slice(0, 8);
// catalog 곡(ids) 중 공개 프롬프트가 있는 곡의 「곡:버전」 묶음 → 8자리 (FNV-1a). 없으면 ''
function promptsVer(db, ids) {
  const parts = [];
  for (const id of ids) { const t = db.tracks[id]; if (t && /^[0-9a-f]{8}$/.test(t.prompt_v || '') && !t.prompt_priv) parts.push(id + ':' + t.prompt_v); }
  if (!parts.length) return '';
  let h = 0x811c9dc5;
  for (const ch of parts.sort().join(',')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
const promptOut = (t) => ({ id: t.id, prompt_v: t.prompt_v || '', prompt_public: !t.prompt_priv });
async function promptRead(env, id) {
  const o = await env.BUCKET.get(KEY.prompt(id));
  return o ? await o.text() : '';
}
// GET → {text, public} · PUT {text, public} (빈 글 = 지우기) · DELETE
async function trackPrompt(request, env, ctx, id, origin) {
  if (request.method === 'GET') {
    const { db } = await loadDb(env);
    const t = getTrack(db, id);
    const text = t.prompt_v ? await promptRead(env, id) : '';
    return json({ ok: true, id, text, public: !t.prompt_priv, prompt_v: text ? t.prompt_v : '' }, 200, { 'cache-control': 'private, no-store' });
  }
  let text = '', pub = true;
  if (request.method === 'PUT') {
    const b = await readJson(request);
    text = vPrompt(b.text === undefined ? b.prompt : b.text);
    if (b.public !== undefined) pub = vBool(b.public, 'public');
    else if (b.prompt_public !== undefined) pub = vBool(b.prompt_public, 'prompt_public');   // 곡 만들기와 같은 이름도 받음 (4.음악만들기 13-2번)
  }
  if (!text) {
    const r = await mutate(env, ctx, origin, (db) => { const t = getTrack(db, id); delete t.prompt_v; delete t.prompt_priv; return t; });
    await env.BUCKET.delete(KEY.prompt(id));
    return json({ ok: true, track: promptOut(r.value), ...r.result });
  }
  const v = await promptHash(text);
  { const { db } = await loadDb(env); getTrack(db, id); }   // 없는 곡이면 저장 전에 404
  await env.BUCKET.put(KEY.prompt(id), text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
  const r = await mutate(env, ctx, origin, (db) => { const t = getTrack(db, id); t.prompt_v = v; if (pub) delete t.prompt_priv; else t.prompt_priv = true; return t; });
  return json({ ok: true, track: promptOut(r.value), ...r.result });
}
// POST /api/admin/prompts {items:[{id, text, public}] (200개까지), skip_existing?: true}
//   빈 글 = 그 곡 프롬프트 지우기. 없는 곡은 missing, skip_existing 이면 이미 프롬프트가 있는 곡은 skipped. 반영(catalog·ping)은 1번.
async function bulkPrompts(request, env, ctx, origin) {
  const b = await readJson(request, 1024 * 1024);
  const items = b.items;
  if (!Array.isArray(items) || !items.length || items.length > LIMITS.promptBatch) fail(400, 'err.request.invalid', { field: 'items' });
  const seen = new Set(), list = [];
  for (const it of items) {
    if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !ID_RE.test(it.id) || seen.has(it.id)) fail(400, 'err.request.invalid', { field: 'items' });
    seen.add(it.id);
    const text = vPrompt(it.text === undefined ? it.prompt : it.text);
    list.push({ id: it.id, text, pub: it.public !== undefined ? vBool(it.public, 'public') : it.prompt_public !== undefined ? vBool(it.prompt_public, 'prompt_public') : true, v: text ? await promptHash(text) : '' });
  }
  const skip = b.skip_existing === true;
  const { db } = await loadDb(env);
  const set = [], cleared = [], skipped = [], missing = [];
  const todo = [];
  for (const x of list) {
    const t = db.tracks[x.id];
    if (!t) { missing.push(x.id); continue; }
    if (skip && t.prompt_v && x.text) { skipped.push(x.id); continue; }
    todo.push(x);
  }
  for (const x of todo) if (x.text) await env.BUCKET.put(KEY.prompt(x.id), x.text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
  let result = {};
  if (todo.length) {
    const r = await mutate(env, ctx, origin, (d) => {
      for (const x of todo) {
        const t = d.tracks[x.id];
        if (!t) continue;
        if (x.text) { t.prompt_v = x.v; if (x.pub) delete t.prompt_priv; else t.prompt_priv = true; }
        else { delete t.prompt_v; delete t.prompt_priv; }
      }
      return 0;
    });
    result = r.result;
    for (const x of todo) (x.text ? set : cleared).push(x.id);
    if (cleared.length) await env.BUCKET.delete(cleared.map((id) => KEY.prompt(id)));
  }
  return json({ ok: true, set, cleared, skipped, missing, ...result });
}
// (PROMPT-1) POST /api/aml/prompts {token} — aimusiclist 만 (이 사이트 site_secret 서명, 머리말 "prompts:")
//   payload = {s, a: "prompts", e, n} → {ok, v, index: {곡: 버전}} : catalog 곡 중 공개 프롬프트 목록 (글 없음)
//   payload + t: [곡…] (50개까지) → {ok, v, items: {곡: 글}} : 그 중 지금 공개인 것만 (비공개·없는 곡은 빠짐 — 구별하지 않음)
async function amlPrompts(request, env) {
  const p = await amlSigned(request, env, 'prompts');
  const { db } = await loadDb(env);
  const ids = liveTrackIds(db);
  const v = promptsVer(db, ids);
  const pubOf = (id) => { const t = ids.has(id) && db.tracks[id]; return t && /^[0-9a-f]{8}$/.test(t.prompt_v || '') && !t.prompt_priv ? t : null; };
  if (p.t === undefined) {
    const index = {};
    for (const id of ids) { const t = pubOf(id); if (t) index[id] = t.prompt_v; }
    return json({ ok: true, v, index }, 200, { 'cache-control': 'no-store' });
  }
  if (!Array.isArray(p.t) || !p.t.length || p.t.length > 50 || !p.t.every((x) => typeof x === 'string' && ID_RE.test(x))) fail(400, 'err.request.invalid', { field: 't' });
  const items = {};
  for (const id of [...new Set(p.t)]) {
    const t = pubOf(id);
    if (!t) continue;
    const text = await promptRead(env, id);
    if (text) items[id] = text;
  }
  return json({ ok: true, v, items }, 200, { 'cache-control': 'no-store' });
}

// PUT/DELETE /api/admin/site/banner (최대 1600×400, 300KB) · /api/admin/site/profile (400×400, 150KB — 3.31)
// 3-9: 프로필은 머리글 X-Aml-Color: #rrggbb (브라우저가 계산한 평균 색, 선택)도 함께 저장한다 → db site.profile_color
async function siteImage(request, env, ctx, which, origin) {
  const key = which === 'banner' ? KEY.banner : KEY.profile;
  if (request.method === 'DELETE') {
    const r = await mutate(env, ctx, origin, (db) => { if (which === 'banner') delete db.site.banner; else { delete db.site.profile_v; delete db.site.profile_color; } return db.site; });
    await env.BUCKET.delete(key);
    return json({ ok: true, site: r.value, ...r.result });
  }
  const img = await readWebp(request, IMAGE_RULES[which]);
  const color = which === 'profile' ? vColor(request.headers.get('x-aml-color'), true) : null;
  await env.BUCKET.put(key, img.buf, { httpMetadata: { contentType: 'image/webp' } });
  const r = await mutate(env, ctx, origin, (db) => {
    if (which === 'banner') db.site.banner = { v: img.v, w: img.w, h: img.h };
    else {
      db.site.profile_v = img.v;          // catalog site.profile_url 의 v
      if (color) db.site.profile_color = color; else delete db.site.profile_color;
    }
    return db.site;
  });
  return json({ ok: true, site: r.value, ...r.result });
}

// ===== 3-6: 내 도메인 (src/domain.js) ========================================
// POST /api/admin/domain {"domain":"mymusic.com"}
async function adminDomain(request, env, ctx, url, origin) {
  if (env.SITE_URL) fail(409, 'err.domain.env');   // 옛 설정 SITE_URL 이 있으면 그 값이 우선이라 여기서 바꿀 수 없다
  const body = await readJson(request);
  const target = normalizeDomain(body.domain, env);
  const aml = await ensureAml(env, origin);
  const eff = effective(env, aml);
  if (target === origin && aml.domain === target) {
    return json({ ok: true, unchanged: true, domain: domainOf(env, (await loadAml(env, true)).data, url.origin) });
  }
  // ① 그 주소로 이 사이트(Worker)가 열리는지
  const reach = await reachCheck(env, target, url.origin, eff.secret);
  if (!reach.ok) fail(422, reach.code, { domain: target, ...(reach.params || {}) });
  // ② aimusiclist에 등록된 사이트면 우리사이트 주소도 바꾼다 (등록 전이면 새 주소로 등록하게 된다)
  let aimusiclist = 'not_registered';
  if (eff.site_id) {
    const r = await requestUrlChange(env, eff.site_id, eff.secret, target);
    if (!r.ok) fail(r.code === 'err.site.url_taken' ? 409 : 502, r.code, { domain: target, ...(r.params || {}) });
    aimusiclist = 'changed';
  }
  // ③ 이 사이트의 공식 주소를 바꾸고 catalog 다시 만들기 + ping
  await updateAml(env, { origin: target, domain: target, domain_at: nowIso(), domain_from: origin });
  let commit = null;
  try { commit = await commitNow(env, ctx, target); } catch (e) { console.error(e); }
  if (!eff.site_id && needsRegister(env, (await loadAml(env, true)).data)) ctx.waitUntil(registerAndCommit(env, ctx, target).catch((e) => console.error(e)));
  return json({ ok: true, aimusiclist, commit, domain: domainOf(env, (await loadAml(env, true)).data, url.origin) });
}

// ===== (SUB) 내 주소 {아이디}.aimusiclist.com ==================================
// aimusiclist 의 /api/v1/sites/{site_id}/handle 로 그대로 묻고 바꾼다 (site_secret 은 이 Worker 안에서만)
async function adminHandle(request, env, url, origin) {
  const eff = effective(env, await ensureAml(env, origin));
  if (!eff.site_id || !eff.secret) return json({ ok: false, error: { code: 'err.handle.not_registered' } });
  const h = url.searchParams.get('h');
  const init = { headers: { authorization: 'Bearer ' + eff.secret, accept: 'application/json', 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000) };
  if (request.method === 'POST') { init.method = 'POST'; init.body = JSON.stringify({ handle: String((await readJson(request)).handle || '') }); }
  let res, data = null;
  try {
    res = await fetch(apiBase(env) + '/sites/' + encodeURIComponent(eff.site_id) + '/handle' + (h != null && request.method !== 'POST' ? '?h=' + encodeURIComponent(h) : ''), init);
    data = await res.json();
  } catch { fail(502, 'err.aml.unreachable'); }
  if (!res.ok || !data || data.ok === false) fail(res.status === 409 || res.status === 429 || res.status === 400 ? res.status : 502, (data && data.error && data.error.code) || 'err.aml.http', (data && data.error && data.error.params) || {});
  // (SEO-1) 받은 아이디 주소를 기억 → 검색용 주소(canonical·sitemap)와 옛 주소 301 이 바로 새 주소로
  if (data.url) await afterSub(env, await saveSub(env, data).catch(() => null));
  return json(data);
}

// (SEO-1) 아이디 주소가 바뀌었으면 sitemap.xml 도 새 주소로 (페이지는 saveSub 가 지워 두면 다음 방문 때 새로 만든다)
async function afterSub(env, res) {
  if (res && res.changed) await writeSitemap(env, null, publicOrigin(env, res.aml, '')).catch((e) => console.error(e));
}
// 하루 1번 aimusiclist 에 아이디 주소를 다시 묻는다 (아이디를 바꿨거나 aimusiclist 가 주소를 켰을 때). 메모리로 1시간에 1번만 aml.json 을 본다
const SUB_CRON_MS = 20 * 3600 * 1000;
// (RSV, 형 11-19) 한 번만: 어느 앨범에도 없는 곡을 앨범으로 — 1곡이면 곡 제목 싱글, 2곡 이상이면 채널 이름 앨범 하나.
//   곡의 공개 단계는 바꾸지 않는다(앨범 단계 = 그 곡들 중 가장 낮은 단계 — 앨범 단계를 곡에 덮어쓰지 않음).
//   앨범 날짜 = 그 곡들이 처음 올라온·공개된 때(aimusiclist "새 앨범"에 갑자기 끼어들지 않게). 하루 안에 올린 곡은 올리는 중일 수 있어 빼고 표시만.
//   곡이 하나도 없는 예전 앨범(VIS3 때 남겨 둔 것)도 이때 지운다.
function groupLoose(db, now) {
  if (db.loose_v === 1) return false;
  db.loose_v = 1;
  for (const a of Object.values(db.albums)) if (!(a.track_ids || []).length) delete db.albums[a.id];   // 예전에 남겨 둔 빈 앨범(곡을 다 지운 앨범)도 정리
  const inAlb = new Set(Object.values(db.albums).flatMap((a) => a.track_ids || []));
  const day = new Date(Date.parse(now) - 86400e3).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const loose = Object.values(db.tracks).filter((t) => !inAlb.has(t.id) && (t.created_at || '') <= day)
    .sort((x, y) => (x.created_at || '').localeCompare(y.created_at || '') || x.id.localeCompare(y.id));
  if (!loose.length) return true;
  const one = loose.length === 1;
  const artists = [...new Set(loose.map((t) => t.artist || null))];
  const a = {
    id: newId('a', db.albums),
    title: Array.from(String(one ? loose[0].title : (db.site.name || loose[0].title)).trim()).slice(0, 100).join('') || 'Songs',
    artist: artists.length === 1 ? artists[0] : null,
    track_ids: loose.map((t) => t.id), aml: false, has_cover: false,
    created_at: loose[0].created_at || now,
  };
  applyVis(a, VIS[Math.min(...loose.map((t) => visRank(visOf(t))))]);
  const pubs = loose.map((t) => t.published_at).filter((x) => typeof x === 'string').sort();
  if (a.aml && pubs.length) a.published_at = pubs[0];
  db.albums[a.id] = a;
  return true;
}
async function cronLoose(env, ctx) {
  const box = siteBox(env, 'looseCron', () => ({ next: 0 }));
  if (Date.now() < box.next) return;
  box.next = Date.now() + 6 * 3600 * 1000;
  const { db, etag } = await loadDb(env);
  const before = Object.keys(db.albums);
  if (!etag || !groupLoose(db, nowIso())) return;
  const gone = before.filter((id) => !db.albums[id]);
  const origin = await storedOrigin(env);
  if (!origin) await saveDb(env, db, etag);
  else await finish(env, ctx, db, etag, origin, false, true);
  if (gone.length) await env.BUCKET.delete(gone.flatMap((id) => [KEY.cover(id), KEY.coverL(id)])).catch((e) => console.error(e));   // 지운 빈 앨범의 표지
}
async function cronSub(env) {
  const box = siteBox(env, 'subCron', () => ({ next: 0 }));
  if (Date.now() < box.next) return;
  box.next = Date.now() + 3600 * 1000;
  const { data } = await loadAml(env);
  if (!data || !effective(env, data).site_id || !subStale(data, SUB_CRON_MS)) return;
  await afterSub(env, await refreshSub(env));
}

// DELETE /api/admin/albums/{id} — 곡은 남긴다
async function albumDelete(env, ctx, id, origin) {
  const { db, etag } = await loadDb(env);
  const a = getAlbum(db, id);
  delete db.albums[id];
  releaseTracks(db, a, a.pub_at, nowIso());   // (RSV) 예약 앨범을 지우면 그 시각으로 붙잡힌 곡은 놓아 줌(곡의 공개 단계대로 바로)
  const result = await finish(env, ctx, db, etag, origin, false);
  await env.BUCKET.delete([KEY.cover(id), KEY.coverL(id)]);
  return json({ ok: true, deleted: id, ...result });
}

function newId(prefix, existing) {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const id = prefix + '_' + [...bytes].map((b) => (b % 36).toString(36)).join('');
    if (!existing[id]) return id;
  }
}

// ===== MS-1 여러 사이트 Worker (src/multi.js) ==================================
// AML_MULTI = "1" 이면 요청마다 사이트를 고른 뒤(주소 /s/{이름} → 쿠키 aml_site → 첫 사이트) 한 사이트 Worker(SITE)를 그 사이트 env 로 부른다.
const SITE_COOKIE = (site, url) => `aml_site=${site}; Path=/; Max-Age=31536000; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;
const randName = () => 'site-' + [...crypto.getRandomValues(new Uint8Array(5))].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
function slugName(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, ''); }
async function newSiteName(env, want) {
  const { data } = await loadReg(env, true);
  const gone = goneNames(data);   // (CH-DEL) 지운 채널 이름은 다시 쓰지 않는다(마지막 채널은 파일이 그 폴더에 남아 있음)
  let n = slugName(want);
  if (!n || !SITE_NAME_RE.test(n) || data.sites[n] || gone[n]) n = randName();
  while (data.sites[n] || gone[n]) n = randName();
  return n;
}
function migrateOk(request, env) {
  const tok = String(env.AML_MIGRATE_TOKEN || '');
  const got = String(request.headers.get('x-aml-migrate') || '');
  if (tok.length < 32 || got.length !== tok.length) return false;
  const a = new TextEncoder().encode(got), b = new TextEncoder().encode(tok);
  return crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(a, b) : got === tok;
}
async function multiFetch(request, env, ctx) {
  const url = new URL(request.url);
  try {
    if (url.pathname === '/api/version' && (request.method === 'GET' || request.method === 'HEAD')) return versionResponse(env);   // (SITE-UPD) 사이트를 고르기 전에
    if (url.pathname.startsWith('/_multi/')) return await multiTool(request, env, ctx, url);
    // (CH-SWITCH) Worker 주소로 건너오기: /_hop?site=&t=&tab= → 채널 쿠키 + 세션 쿠키 → /admin/#tab
    if (url.pathname === '/_hop') return await hopLand(env, url, url.searchParams.get('site'), true);
    // 관리 화면에서 다른 사이트 고르기: /_site/{이름} → 쿠키를 바꾸고 /admin/ 으로 (/admin/ 은 정적 파일이라 Worker 를 거치지 않음)
    const pm = url.pathname.match(/^\/_site\/([a-z0-9-]{1,40})$/), pick = pm && pm[1];
    if (pick && SITE_NAME_RE.test(pick)) {
      const { data } = await loadReg(env, true);
      if (data.sites[pick]) return new Response(null, { status: 302, headers: { location: '/admin/', 'set-cookie': SITE_COOKIE(pick, url), 'cache-control': 'no-store' } });
    }
    let r = await multiResolve(request, env);
    let setCookie = '';
    if (!r.site) {
      if (r.how === 'path') return errorResponse(new ApiError(404, 'err.not_found'));
      // 고른 사이트가 없으면 첫 사이트(없으면 하나 만든다) — 주인이 workers.dev 주소를 직접 열 때
      const { data } = await loadReg(env);
      let first = Object.keys(data.sites).sort((a, b) => String(data.sites[a].t).localeCompare(String(data.sites[b].t)))[0];
      if (!first) { first = await newSiteName(env, ''); await addSite(env, first, '', url.origin); }
      const h = new Headers(request.headers);
      h.set('cookie', (h.get('cookie') ? h.get('cookie') + '; ' : '') + 'aml_site=' + first);
      const init = { method: request.method, headers: h, redirect: 'manual' };
      if (!['GET', 'HEAD'].includes(request.method)) { init.body = request.body; init.duplex = 'half'; }
      r = await multiResolve(new Request(request.url, init), env);
      setCookie = SITE_COOKIE(first, url);
      if (!r.site) return errorResponse(new ApiError(404, 'err.not_found'));
    }
    // /s/{이름}/ 을 브라우저로 직접 열면(중계 Worker 를 거치지 않으면) 화면의 주소가 /… 로 시작해 깨진다
    //   → 그 사이트를 쿠키로 고르고 같은 화면을 /… 로 다시 연다 (중계는 X-Forwarded-Host 를 붙인다)
    // (SEO-1) 옛 주소 /s/{이름}/… 로 바로 온 방문자 화면·robots·sitemap → {아이디}.aimusiclist.com 으로 301 (검색 로봇도 새 주소만 보게)
    if (r.how === 'path' && !request.headers.get('x-forwarded-host') && (request.method === 'GET' || request.method === 'HEAD')
      && (seoRoute(r.url.pathname) || r.url.pathname === '/robots.txt' || r.url.pathname === '/sitemap.xml')) {
      const red = await visitorRedirect(siteEnv(env, r.site, r.base), r.url, request);
      if (red) return red;
    }
    if (r.how === 'path' && !request.headers.get('x-forwarded-host') && (request.method === 'GET' || request.method === 'HEAD')
      && /text\/html/.test(request.headers.get('accept') || '') && !/^\/(api|\.well-known)\//.test(r.url.pathname)) {
      return new Response(null, { status: 302, headers: { location: r.url.pathname + r.url.search, 'set-cookie': SITE_COOKIE(r.site, url), 'cache-control': 'no-store' } });
    }
    // (CH-SWITCH) 중계 주소로 건너오기: ○○.aimusiclist.com/_hop → /s/{이름}/_hop (채널은 주소가 정함)
    if (r.how === 'path' && r.url.pathname === '/_hop') return await hopLand(env, r.url, r.site, false);
    // (형 11-18) ○○.aimusiclist.com/admin/ — 주소를 바꾸지 않고 그 자리에서 관리 화면(정적 파일). API 는 /s/{이름}/api/admin/… 으로 그 사이트에 간다
    if (r.how === 'path' && /^\/admin(\/|$)/.test(r.url.pathname)) {
      if (r.url.pathname === '/admin') return new Response(null, { status: 301, headers: { location: 'admin/' } });
      return env.ASSETS.fetch(new Request(new URL(r.url.pathname + r.url.search, url.origin), { method: request.method, headers: request.headers }));
    }
    // (형 11-18) 중계(○○.aimusiclist.com)는 /s/{이름}/_app/… 처럼 경로를 붙여 부른다 — 정적 파일은 /s/{이름} 없이 그대로 (스킨·글자·화면 코드)
    if (r.how === 'path' && /^\/(_app|_skins)\/|^\/favicon\.ico$/.test(r.url.pathname)) {
      return env.ASSETS.fetch(new Request(new URL(r.url.pathname + r.url.search, url.origin), { method: request.method, headers: request.headers }));
    }
    const senv = siteEnv(env, r.site, r.base);
    let res;
    if (r.url.pathname.startsWith('/api/admin/multi')) res = await multiAdmin(r.request, senv, env, ctx, r.url, r);
    else if (r.url.pathname === '/api/admin/mm/move') res = await multiMove(r.request, senv, env, ctx, r.url, r);   // (MV-1) 내 다른 사이트로 곡 보내기
    else if (r.url.pathname === '/api/aml/move' && request.method === 'POST' && !(await closedOf(senv))) res = await amlMove(r.request, senv, env, ctx, r);   // (MOVE-AML) aimusiclist 관리 화면의 옮기기
    else res = await SITE.fetch(r.request, senv, ctx);
    // (CH-SWITCH) 프로필 그림을 바꾸면 아티스트 바꾸기 목록 그림 번호도
    if (r.url.pathname === '/api/admin/site/profile' && res.ok) ctx.waitUntil(syncRegPv(env, r.site).catch(() => {}));
    // 사이트 이름을 바꾸면 '내 사이트들' 목록 이름도
    if (r.url.pathname === '/api/admin/site' && request.method === 'PUT' && res.ok) ctx.waitUntil(syncTitle(env, senv, r.site).catch(() => {}));
    if (r.url.pathname === '/api/admin/handle' && res.ok) ctx.waitUntil(syncRegSub(env, senv, r.site).catch(() => {}));   // (11-18) 내 사이트들 주소
    if (setCookie) { res = new Response(res.body, res); res.headers.append('set-cookie', setCookie); }
    // (11-18 형) 쿠키로 고른 사이트(주소에 /s/{이름} 없음)의 이동 응답은 브라우저·중간 캐시에 남기지 않는다
    //   — 전에는 workers.dev/ 의 301(1시간 캐시)이 남아, 다른 사이트를 골라도 처음 사이트 주소로 갔다
    if (r.how !== 'path' && res.status >= 300 && res.status < 400) {
      res = new Response(res.body, res);
      res.headers.set('cache-control', 'no-store');
    }
    return res;
  } catch (e) {
    if (e instanceof ApiError) return errorResponse(e);
    console.error(e);
    return errorResponse(new ApiError(500, 'err.server'));
  }
}

// ===== (MV-1, 형 11-18) 같은 주인의 다른 사이트로 곡 보내기 — meshmelo(php/app/mm/move.php) 와 같은 API·같은 관리 화면 =====
//   GET  /api/admin/mm/move            → 보낼 수 있는 내 다른 사이트 [{name,title}]
//   GET  /api/admin/mm/move?to={이름}   → + 그 사이트 앨범 [{id,title,n,aml}]
//   POST /api/admin/mm/move {track_ids:[..] (20곡까지), to, album_id?: string|null, langs?: [..]|null}
// 여러 사이트 Worker 는 R2 버킷 1개(사이트마다 s/{이름}/)라 파일은 같은 버킷 안에서 옮긴다.
// 순서: ① 검사 ② 받는 쪽에 파일 복사 ③ 받는 사이트에 곡 추가(+앨범) ④ 보낸 사이트에서 빼기 ⑤ 보낸 쪽 파일 지우기.
//   ②·③ 이 실패하면 복사한 파일을 지우고 아무것도 바꾸지 않는다. 두 사이트 모두 catalog 를 다시 만들고 aimusiclist 에 알린다.
//   aimusiclist 의 재생·좋아요 기록은 따라가지 않는다(다른 사이트의 새 곡이 됨) — 관리 화면 안내문에 적혀 있음.
const MOVE_MAX = 20;
const MOVE_KEYS = [KEY.audio, KEY.trackImg, KEY.trackImgL, KEY.lyrics, KEY.prompt];   // (PROMPT-1) 프롬프트도 함께
async function multiMove(request, senv, env, ctx, url, r) {
  await requireAdmin(request, senv);
  const { data: reg } = await loadReg(env, true);
  const origin = new URL(r.base).origin;
  const target = (name) => {
    name = String(name || '');
    if (!SITE_NAME_RE.test(name) || name === r.site || !reg.sites[name]) fail(404, 'err.not_found', { field: 'to' });
    return siteEnv(env, name, origin + '/s/' + name);
  };
  if (request.method === 'GET') {
    const sites = Object.entries(reg.sites).filter(([n]) => n !== r.site).map(([name, v]) => ({ name, title: v.title || name }))
      .sort((a, b) => a.title.localeCompare(b.title));
    const out = { ok: true, sites };
    const to = url.searchParams.get('to');
    if (to) {
      const { db } = await loadDb(target(to));
      out.albums = Object.values(db.albums).map((a) => ({ id: a.id, title: a.title || '', n: (a.track_ids || []).length, aml: a.aml === true }));
    }
    return json(out);
  }
  if (request.method !== 'POST') fail(404, 'err.not_found');
  const b = await readJson(request);
  return json(await moveTracks(senv, env, ctx, r, b));
}

// (MV-1 · MOVE-AML 11-22) 곡 옮기기 본체 — 관리 화면(multiMove)과 aimusiclist 서명 명령(amlMove)이 같이 쓴다.
//   b = {track_ids, to (받는 사이트 이름), album_id?, langs?}
async function moveTracks(senv, env, ctx, r, b) {
  const { data: reg } = await loadReg(env, true);
  const origin = new URL(r.base).origin;
  const target = (name) => {
    name = String(name || '');
    if (!SITE_NAME_RE.test(name) || name === r.site || !reg.sites[name]) fail(404, 'err.not_found', { field: 'to' });
    return siteEnv(env, name, origin + '/s/' + name);
  };
  const ids = b.track_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > MOVE_MAX || new Set(ids).size !== ids.length || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) {
    fail(400, 'err.request.invalid', { field: 'track_ids', max: MOVE_MAX });
  }
  const albumId = b.album_id ?? null;
  if (albumId !== null && (typeof albumId !== 'string' || !ID_RE.test(albumId))) fail(400, 'err.request.invalid', { field: 'album_id' });
  const langs = b.langs !== undefined && b.langs !== null ? vLangs(b.langs) : null;
  const denv = target(b.to);
  const dOrigin = denv.SITE_URL;

  // ① 검사 + 새 곡 번호(가능하면 같은 번호)
  const src = (await loadDb(senv)).db;
  for (const id of ids) getTrack(src, id);
  const dst0 = (await loadDb(denv)).db;
  if (albumId !== null) {
    const al = dst0.albums[albumId];
    if (!al) fail(404, 'err.not_found', { album_id: albumId });
    const n = (al.track_ids || []).length + ids.length;
    if (n > LIMITS.albumMax) fail(422, 'err.album.track_count', { album_id: albumId, count: n, min: LIMITS.albumMin, max: LIMITS.albumMax });
  }
  const map = {};
  for (const id of ids) {
    let nid = id;
    while (dst0.tracks[nid] || Object.values(map).includes(nid)) nid = newId('t', dst0.tracks);
    map[id] = nid;
  }
  const srcArtist = String((src.site && (src.site.artist_name || src.site.name)) || '');

  // ② 파일 복사 (같은 버킷 안 — 원본이 없는 그림·가사는 건너뜀)
  const copied = [];
  let targetResult = null;
  try {
    for (const id of ids) for (const k of MOVE_KEYS) {
      const o = await senv.BUCKET.get(k(id));
      if (!o) continue;
      await denv.BUCKET.put(k(map[id]), o.body, { httpMetadata: o.httpMetadata, customMetadata: o.customMetadata });
      copied.push(k(map[id]));
    }
    // ③ 받는 사이트에 곡 추가 (+앨범)
    targetResult = (await mutate(denv, ctx, dOrigin, (db) => {
      if (albumId !== null && !db.albums[albumId]) fail(404, 'err.not_found', { album_id: albumId });
      for (const id of ids) {
        const t = JSON.parse(JSON.stringify(src.tracks[id]));
        t.id = map[id];
        if (langs) t.langs = langs;
        if (t.artist && srcArtist && t.artist === srcArtist) delete t.artist;   // 보낸 사이트 아티스트 이름이 그대로 따라가지 않게 → 받는 사이트 이름
        delete t.plays_hide;
        db.tracks[t.id] = t;
      }
      if (albumId !== null) db.albums[albumId].track_ids = [...(db.albums[albumId].track_ids || []), ...ids.map((id) => map[id])];
    })).result;
  } catch (e) {
    if (copied.length) await denv.BUCKET.delete(copied).catch((x) => console.error('move undo', x));
    throw e;
  }

  // ④ 보낸 사이트에서 빼기 (곡 지우기처럼 공개 곡 수 규칙은 막지 않는다)
  let srcResult = null, goneAlbums = [];
  for (let i = 0; ; i++) {
    const { db, etag } = await loadDb(senv);
    const had = albumsWithTracks(db);
    for (const a of Object.values(db.albums)) a.track_ids = a.track_ids.filter((x) => !ids.includes(x));
    goneAlbums = dropEmptyAlbums(db, had);   // (RSV) 곡이 하나도 남지 않은 앨범은 지운다
    for (const id of ids) delete db.tracks[id];
    try { srcResult = await finish(senv, ctx, db, etag, origin + '/s/' + r.site, false, true); break; }
    catch (e) { if (!(e instanceof ApiError && e.code === 'err.conflict') || i >= 2) throw e; }
  }
  // ⑤ 보낸 쪽 파일 지우기
  await senv.BUCKET.delete([...ids.flatMap((id) => MOVE_KEYS.map((k) => k(id))), ...goneAlbums.flatMap((x) => [KEY.cover(x), KEY.coverL(x)])]).catch((e) => console.error('move delete', e));
  return { ok: true, to: String(b.to), album_id: albumId, moved: ids.map((id) => ({ from: id, to: map[id] })), target: targetResult, ...(srcResult || {}) };
}

// ===== (MOVE-AML, 11-22 형) aimusiclist 관리 화면이 서명한 「곡 옮기기」 명령 =====
//   POST /api/aml/move {token}   (여러 사이트 Worker 에서만 — 같은 Worker 안의 다른 사이트로만 옮긴다)
//   token = {payload base64url}.{HMAC-SHA256(보내는 사이트 site_secret, "move:" + payload) 16진수}  (닫힘 신호 /api/aml/close 와 같은 방식, 다른 머리말)
//   payload = {s: 보내는 사이트 site_id, a: "move", e: 만료(유닉스 초, 1시간 안), n: 무작위, t: [곡 번호…] (20곡까지),
//              to: 받는 사이트 site_id (aimusiclist 번호), h?: 받는 사이트 호스트(빨리 찾기용), al?: 받는 앨범 번호|null, l?: [곡 언어…]|null}
//   site_secret 은 이 사이트와 aimusiclist 만 안다 → 다른 누구도 보낼 수 없다. 받는 사이트도 이 Worker 의 사이트여야 한다(같은 주인).
async function amlMove(request, senv, env, ctx, r) {
  const b = await readJson(request, 8192);
  const m = String(b.token || '').match(/^([A-Za-z0-9_-]{20,3000})\.([a-f0-9]{64})$/);
  if (!m) fail(400, 'err.move.invalid');
  const { data: aml } = await loadAml(senv, true);
  const eff = effective(senv, aml);
  if (!eff.secret || !eff.site_id || !await safeEqual(await hmacHex(eff.secret, 'move:' + m[1]), m[2])) fail(401, 'err.move.invalid');
  let p = null;
  try { p = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { /* 아래에서 거절 */ }
  const now = Math.floor(Date.now() / 1000);
  if (!p || p.s !== eff.site_id || p.a !== 'move' || typeof p.to !== 'string' || !p.to) fail(401, 'err.move.invalid');
  if (!(+p.e > now && +p.e <= now + 3600)) fail(401, 'err.move.expired');
  // 받는 사이트 찾기: 호스트(h)가 맞는 사이트부터, 없으면 모든 사이트의 aimusiclist 번호를 본다
  const { data: reg } = await loadReg(env, true);
  const origin = new URL(r.base).origin;
  const names = Object.keys(reg.sites).filter((n) => n !== r.site);
  const h = typeof p.h === 'string' ? p.h.toLowerCase() : '';
  names.sort((x, y) => (reg.sites[y].sub === h) - (reg.sites[x].sub === h));
  let to = null;
  for (const n of names) {
    const { data: a } = await loadAml(siteEnv(env, n, origin + '/s/' + n), true).catch(() => ({ data: null }));
    if (a && effective(siteEnv(env, n, origin + '/s/' + n), a).site_id === p.to) { to = n; break; }
  }
  if (!to) fail(404, 'err.not_found', { field: 'to' });
  return json(await moveTracks(senv, env, ctx, r, { track_ids: p.t, to, album_id: p.al ?? null, langs: p.l ?? null }));
}


async function syncTitle(env, senv, site) {
  const { db } = await loadDb(senv);
  const title = String((db.site && db.site.name) || '').slice(0, 100);
  for (let i = 0; i < 3; i++) {
    const { data, etag } = await loadReg(env, true);
    if (!data.sites[site] || data.sites[site].title === title) return;
    data.sites[site].title = title;
    if (await saveReg(env, data, etag)) return;
  }
}
// (CH-SWITCH 3.66.0) /_hop 도착: 표 확인 → 세션·힌트 쿠키(+ Worker 주소면 채널 쿠키) → 관리 화면. 실패하면 관리 화면(로그인 칸)으로
async function hopLand(env, url, site, setSite) {
  const tab = String(url.searchParams.get('tab') || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 30);
  const h = new Headers({ location: '/admin/' + (tab ? '#' + tab : ''), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  const { data } = await loadReg(env, true);
  if (!site || !SITE_NAME_RE.test(site) || !data.sites[site]) return new Response(null, { status: 302, headers: h });
  try {
    const ck = await hopCookies(siteEnv(env, site, url.origin + '/s/' + site), site, url.searchParams.get('t'));
    for (const c of ck) h.append('set-cookie', c);
  } catch (e) { /* 표가 틀리거나 지남 → 로그인 칸 */ }
  if (setSite) h.append('set-cookie', SITE_COOKIE(site, url));
  return new Response(null, { status: 302, headers: h });
}
// (CH-SWITCH) 아티스트 바꾸기 목록의 그림 번호(pv) = 그 채널 프로필 그림 R2 etag 앞 8자(그림 주소 ?v= 캐시 깨기용). 없으면 ''
const PV_FRESH = 7 * 86400e3, PV_BATCH = 60;
async function pvOf(env, name) {
  const o = await env.BUCKET.head('s/' + name + '/' + KEY.profile).catch(() => null);
  return o ? String(o.etag || '').replace(/[^0-9a-f]/gi, '').slice(0, 8).toLowerCase() : '';
}
async function regPvs(env, data) {
  const now = Date.now();
  const due = Object.entries(data.sites).filter(([, v]) => !(now - Date.parse((v && v.pv_at) || '') < PV_FRESH)).slice(0, PV_BATCH).map(([n]) => n);
  if (!due.length) return;
  const got = await Promise.all(due.map(async (n) => [n, await pvOf(env, n)]));
  await setRegPvs(env, got, data);
}
async function setRegPvs(env, list, shown) {
  if (!list.length) return;
  const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  for (let i = 0; i < 3; i++) {
    const { data, etag } = await loadReg(env, true);
    for (const [n, pv] of list) {
      if (!data.sites[n]) continue;
      data.sites[n].pv = pv || undefined; data.sites[n].pv_at = at;
      if (shown && shown.sites[n]) { shown.sites[n].pv = pv || undefined; shown.sites[n].pv_at = at; }
    }
    if (await saveReg(env, data, etag)) return;
  }
}
async function syncRegPv(env, site) { await setRegPvs(env, [[site, await pvOf(env, site)]]); }
// (11-18 형) "내 사이트들" 목록에 사이트마다 {아이디}.aimusiclist.com 호스트(sub)를 기억 — 화면이 옛 workers.dev 주소를 보이지 않게
const SUB_REG_FRESH = 24 * 3600e3, SUB_REG_EMPTY = 3600e3, SUB_REG_BATCH = 60;
async function regSubs(env, origin, data) {
  const now = Date.now();
  const due = Object.entries(data.sites).filter(([, v]) => {
    const at = Date.parse((v && v.sub_at) || '');
    // (11-20) 방금 만든 사이트(15분 안)는 아이디 주소가 1~2분 뒤 붙으므로 20초마다 다시 본다 — 목록에 wind.aimusiclist.com 이 곧 나오게
    const young = now - Date.parse((v && v.t) || '') < 15 * 60e3;
    return !(at > 0) || now - at > (v.sub ? SUB_REG_FRESH : (young ? 20e3 : SUB_REG_EMPTY));
  }).slice(0, SUB_REG_BATCH).map(([n]) => n);
  if (!due.length) return;
  const got = await Promise.all(due.map(async (n) => {
    try { const { data: a } = await loadAml(siteEnv(env, n, origin + '/s/' + n), true); return [n, subOrigin(a).replace(/^https:\/\//, '')]; } catch { return [n, null]; }
  }));
  await setRegSubs(env, got.filter((x) => x[1] !== null), data);
}
async function setRegSubs(env, list, shown) {
  if (!list.length) return;
  const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  for (let i = 0; i < 3; i++) {
    const { data, etag } = await loadReg(env, true);
    for (const [n, host] of list) {
      if (!data.sites[n]) continue;
      data.sites[n].sub = host || undefined; data.sites[n].sub_at = at;
      if (shown && shown.sites[n]) { shown.sites[n].sub = host || undefined; shown.sites[n].sub_at = at; }
    }
    if (await saveReg(env, data, etag)) return;
  }
}
// 사이트 하나의 아이디 주소가 바뀌었을 수 있을 때(관리 화면 "내 주소" 보기·바꾸기) 목록에도 바로
async function syncRegSub(env, senv, site) {
  const { data: a } = await loadAml(senv, true);
  await setRegSubs(env, [[site, subOrigin(a).replace(/^https:\/\//, '')]]);
}
// (CH-SUB) 주소 영어 규칙 = aimusiclist Handles::RE (영문 소문자·숫자·하이픈, 3~30자, 맨 앞·뒤 하이픈·'--' 금지)
const HANDLE_MIN = 3, HANDLE_MAX = 30;
const HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
function origin0(r) { try { return new URL(r.base).origin; } catch { return ''; } }
// 쓸 수 있나: {handle, free, code} — 모양이 틀리면 묻지 않고 바로, 맞으면 지금 채널(senv)의 site_secret 으로 aimusiclist 에 묻는다(다른 사이트·평론가·30일 안 옛 이름·예약 이름)
async function handleFree(senv, h, origin) {
  if (!h) return { handle: h, free: false, code: 'handle.err.format' };
  if (!HANDLE_RE.test(h) || h.includes('--')) return { handle: h, free: false, code: 'handle.err.format' };
  const eff = effective(senv, await ensureAml(senv, origin));
  if (!eff.site_id || !eff.secret) return { handle: h, free: false, code: 'err.handle.not_registered' };
  try {
    const res = await fetch(apiBase(senv) + '/sites/' + encodeURIComponent(eff.site_id) + '/handle?h=' + encodeURIComponent(h), {
      headers: { authorization: 'Bearer ' + eff.secret, accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.check) return { handle: h, free: false, code: (j && j.error && j.error.code) || 'err.handle.unreachable' };
    // 지금 채널 자기 아이디와 같으면 aimusiclist 는 free 로 답한다 → 새 채널에는 못 씀
    if (j.handle === h) return { handle: h, free: false, code: 'handle.err.taken' };
    return { handle: j.check.handle, free: !!j.check.free, code: j.check.code || null };
  } catch { return { handle: h, free: false, code: 'err.handle.unreachable' }; }
}
// 관리 화면 "내 사이트들" (주인 로그인): GET 목록 · POST new 새 사이트 · POST use 이 브라우저에서 관리할 사이트 고르기 · GET limits 무료 한도
async function multiAdmin(request, senv, env, ctx, url, r) {
  await requireAdmin(request, senv);
  const M = request.method, sub = url.pathname.replace(/^\/api\/admin\/multi\/?/, '');
  if (M === 'GET' && sub === '') {
    const { data } = await loadReg(env, true);
    const origin = new URL(r.base).origin;
    // (11-18 형) 주소 = {아이디}.aimusiclist.com — 목록(_sites/index.json)에 사이트마다 sub(호스트)를 기억해 두고 쓴다.
    //   아직 모르는 사이트만 그 사이트 aml.json 을 읽어 채운다(한 번에 최대 SUB_REG_BATCH 개, 다음에 열 때 나머지)
    await regSubs(env, origin, data);
    const sites = Object.entries(data.sites).map(([name, v]) => ({ name, title: v.title || '', t: v.t, base: origin + '/s/' + name,
      url: v.sub ? 'https://' + v.sub : origin + '/s/' + name }))
      .sort((a, b) => String(a.t).localeCompare(String(b.t)));
    // (SKIN-BULK 3.77.0) 템플릿 새 판 일괄 적용 진행 — 기록 파일 1번 읽기
    const sk = await skinRefreshState(env).catch(() => null);
    const skDone = sk ? sk.done.filter((n) => data.sites[n]).length : 0;
    return json({ ok: true, current: r.site, sites, count: sites.length,
      skins: sk ? { v: GALLERY_V, done: skDone, total: sites.length, changed: sk.changed, failed: sk.failed.length } : null });
  }
  // (CH-SWITCH 3.66.0) 아티스트 바꾸기 목록 — 목록 파일 1번(+ 그림 번호 모르는 채널 60개씩 채움). 우리 서버 요청 0
  if (M === 'GET' && sub === 'pick') {
    const { data } = await loadReg(env, true);
    const origin = new URL(r.base).origin;
    await regPvs(env, data);
    const sites = Object.entries(data.sites).map(([name, v]) => ({ name, title: v.title || name,
      pv: v.pv || '', img: v.pv ? origin + '/s/' + name + '/p?v=' + v.pv : '', url: v.sub ? 'https://' + v.sub : origin + '/s/' + name }))
      .sort((a, b) => a.title.localeCompare(b.title));
    return json({ ok: true, current: r.site, sites, count: sites.length }, 200, { 'cache-control': 'no-store' });
  }
  // (CH-SWITCH) POST {site, tab} → {url}: 그 채널 관리 화면으로 로그인 그대로 (60초 표 → /_hop)
  if (M === 'POST' && sub === 'hop') {
    const b = await readJson(request);
    const site = String(b.site || ''), tab = String(b.tab || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 30);
    const { data } = await loadReg(env, true);
    if (!SITE_NAME_RE.test(site) || !data.sites[site]) fail(404, 'err.not_found');
    const t = await hopToken(request, senv, site);
    const origin = new URL(r.base).origin, sub = data.sites[site].sub;
    // 중계 주소(○○.aimusiclist.com)에서 왔으면 그 채널 주소로, Worker 주소에서 왔으면 같은 Worker 주소로(쿠키로 채널 고름)
    const relay = !!request.headers.get('x-forwarded-host') && sub;
    const base = relay ? 'https://' + sub : origin;
    return json({ ok: true, site, url: base + '/_hop?site=' + encodeURIComponent(site) + '&t=' + encodeURIComponent(t) + (tab ? '&tab=' + tab : '') });
  }
  if (M === 'POST' && sub === 'use') {
    const b = await readJson(request);
    const site = String(b.site || '');
    const { data } = await loadReg(env, true);
    if (!SITE_NAME_RE.test(site) || !data.sites[site]) fail(404, 'err.not_found');
    const res = json({ ok: true, site });
    res.headers.append('set-cookie', SITE_COOKIE(site, url));
    return res;
  }
  // (CH-SUB, 형 11-20) 새 채널 주소로 쓸 영어(예: wind → wind.aimusiclist.com)를 다른 사람이 쓰고 있지 않은지 — 지금 채널의 열쇠로 aimusiclist 에 묻는다
  if (M === 'GET' && sub === 'check') {
    const h = String(url.searchParams.get('h') || '').trim().toLowerCase();
    return json({ ok: true, check: await handleFree(senv, h, origin0(r)) });
  }
  if (M === 'POST' && sub === 'new') {
    const b = await readJson(request);
    const title = String(b.title || '').trim().slice(0, 100);
    if (title) await famous([title]).then((x) => { if (x) fail(422, 'err.name.famous', { field: 'name' }); });
    // 주소 영어(handle)를 고르면: 쓸 수 있을 때만 만든다 → 등록되자마자(약 1~2분) {handle}.aimusiclist.com. 안 고르면 예전처럼 무작위 주소
    const handle = String(b.handle || '').trim().toLowerCase();
    if (handle) {
      const c = await handleFree(senv, handle, origin0(r));
      if (!c.free) fail(c.code === 'err.handle.unreachable' ? 502 : 409, c.code || 'handle.err.taken', { field: 'handle', min: HANDLE_MIN, max: HANDLE_MAX });
    }
    const name = await newSiteName(env, b.name || handle || title);
    const origin = new URL(r.base).origin, base = origin + '/s/' + name;
    await addSite(env, name, title, origin);
    const nenv = siteEnv(env, name, base);
    // (CH-QUICK 3-1) 새 채널은 아티스트 이름도 채널 이름으로 — 기본값 「My Music」 이 남아 aimusiclist 에 그 이름으로 처음 등록되지 않게(첫 등록 전에 저장)
    if (title) { const { db, etag } = await loadDb(nenv); db.site.name = title; db.site.artist_name = title; await saveDb(nenv, db, etag); }
    if (handle) { await ensureAml(nenv, origin); await updateAml(nenv, { want_handle: handle, want_handle_err: undefined }); }
    ctx.waitUntil(afterSetup(nenv, ctx, new URL(base)).catch((e) => console.error(e)));
    const res = json({ ok: true, site: name, base, handle: handle || null, url: handle ? 'https://' + handle + '.aimusiclist.com' : null }, 201);
    // (11-20 형) 관리 화면 [내 사이트들] 은 그 자리에 머물며 목록에 새 사이트를 보여 준다(stay) → 지금 관리 중인 사이트를 몰래 바꾸지 않음.
    //   stay 가 없으면 예전처럼 새 사이트로 고름(AIMusicList Player 1.18 이 이 쿠키로 새 사이트에 이름을 넣음)
    if (b.stay !== true) res.headers.append('set-cookie', SITE_COOKIE(name, url));
    return res;
  }
  // (CH-DEL, 형 11-20) [채널 삭제] — 채널 이름을 그대로 적어야 지운다. 마지막 채널은 파일(음악·그림)을 R2 에 남긴다 (src/chdel.js)
  if (M === 'POST' && sub === 'delete') {
    const b = await readJson(request);
    const out = await deleteChannel(env, ctx, b, new URL(r.base).origin);
    const res = json(out);
    // 지금 관리 중인 채널을 지웠으면 이 브라우저가 고른 채널도 바꾼다(남은 채널 → 없으면 쿠키 지움)
    if (out.deleted === r.site) res.headers.append('set-cookie', out.next ? SITE_COOKIE(out.next.name, url) : 'aml_site=; Path=/; Max-Age=0; SameSite=Lax' + (url.protocol === 'https:' ? '; Secure' : ''));
    return res;
  }
  if (M === 'GET' && sub === 'limits') return json({ ok: true, ...(await multiLimits(senv, env)) });
  // (형 11-26) 이 광고를 내 다른 채널에도 똑같이 — POST {id, country ('' = 모든 채널), from} → 한 번에 COPY_BATCH 채널씩(요청마다 CPU 가 적게)
  if (M === 'POST' && sub === 'copy-promo') return json(await copyPromo(senv, env, ctx, r, await readJson(request)));
  fail(404, 'err.not_found');
}

// (형 11-26) 광고 복사 — 쿠팡·제휴 링크·글·그림·영상 모두. 그림·영상은 R2 파일도 받는 채널 창고(같은 버킷의 그 채널 칸)로 복사한다.
//   이 광고로 만든 Player(앱) 광고가 있으면 그것도 함께(받는 채널의 앱 광고가 가득 차지 않았을 때).
//   이미 같은 광고(쿠팡 id+trackingCode / 링크+그림 / 종류+링크+글)가 있는 채널, 광고가 가득 찬(PROMO_MAX) 채널은 건너뛴다.
const COPY_BATCH = 4;
const promoSig = (p) => !p ? '' : p.type === 'coupang' ? 'c|' + (p.cp && p.cp.id) + '|' + (p.cp && p.cp.tc) + '|' + (p.slot || 'top')
  : p.type === 'mine' ? 'm|' + p.k + '|' + p.link + '|' + (p.t || '') + '|' + (p.slot || 'top') : 'l|' + p.link + '|' + (p.img || '') + '|' + (p.slot || 'top');
const appSig = (a) => !a ? '' : 'a|' + a.k + '|' + a.link + '|' + (a.t || '');
const AD_FS = ['i', 'v', 'p'];
const freshId = (taken) => { let id; do { id = Math.random().toString(36).slice(2, 10).padEnd(8, '0'); } while (taken.has(id)); return id; };
// 파일 복사: 원래 id 의 파일 → 새 id 이름으로 받는 채널에. 돌려주는 값 = 복사한 키(실패하면 지우려고)
async function copyAdFiles(senv, denv, x, newId, done) {
  for (const f of AD_FS) {
    const o = x.f && x.f[f];
    if (!o || !/^[0-9a-f]{8}$/.test(o.v || '')) continue;
    const obj = await senv.BUCKET.get(adKey(adName(x.id, f, o.v)));
    if (!obj) fail(404, 'err.ads.copy_file_missing');
    const key = adKey(adName(newId, f, o.v));
    await denv.BUCKET.put(key, obj.body, { httpMetadata: obj.httpMetadata, customMetadata: obj.customMetadata });
    done.push(key);
  }
}
async function copyPromo(senv, env, ctx, r, b) {
  const id = String(b.id || '');
  const country = b.country === '' || b.country == null ? '' : vCountry(b.country);
  const from = Math.max(0, Math.min(100000, Number.isInteger(b.from) ? b.from : 0));
  const src = (await loadDb(senv)).db;
  const p = (Array.isArray(src.site && src.site.promos) ? src.site.promos : []).find((x) => x && x.id === id);
  if (!p) fail(404, 'err.not_found', { field: 'id' });
  const app = appList(src.site).find((a) => a && (a.from === p.id || a.id === p.id)) || null;   // 이 광고로 만든 Player 광고
  const { data: reg } = await loadReg(env, true);
  const origin = new URL(r.base).origin;
  const names = Object.keys(reg.sites).filter((n) => n !== r.site).sort((a, z) => String(reg.sites[a].t).localeCompare(String(reg.sites[z].t)) || a.localeCompare(z));
  const out = { ok: true, total: names.length, from, next: null, added: 0, same: 0, other: 0, full: 0, failed: 0, app: 0 };
  const sig = promoSig(p);
  const end = Math.min(names.length, from + COPY_BATCH);
  for (let i = from; i < end; i++) {
    const name = names[i];
    const denv = siteEnv(env, name, origin + '/s/' + name);
    const copied = [];
    try {
      const { db } = await loadDb(denv);
      const s = db.site || {};
      if (country && s.country !== country) { out.other++; continue; }
      const list = Array.isArray(s.promos) ? s.promos : [];
      if (list.some((x) => promoSig(x) === sig)) { out.same++; continue; }
      if (list.length >= PROMO_MAX) { out.full++; continue; }
      const dApps = appList(s);
      const taken = new Set(list.map((x) => x && x.id).concat(dApps.map((x) => x && x.id)));
      const pid = taken.has(p.id) ? freshId(taken) : p.id;
      taken.add(pid);
      await copyAdFiles(senv, denv, p, pid, copied);
      const copy = JSON.parse(JSON.stringify(p)); copy.id = pid;
      let acopy = null;
      if (app && dApps.length < PROMO_APP_MAX && !dApps.some((x) => appSig(x) === appSig(app))) {
        const aid = taken.has(app.id) ? freshId(taken) : app.id;
        await copyAdFiles(senv, denv, app, aid, copied);
        acopy = JSON.parse(JSON.stringify(app)); acopy.id = aid;
        if (app.from) acopy.from = pid;
      }
      await mutate(denv, ctx, denv.SITE_URL, (d) => {
        const cur = Array.isArray(d.site.promos) ? d.site.promos : [];
        if (cur.some((x) => promoSig(x) === sig)) return;   // 그사이 같은 광고가 생김
        d.site.promos = vPromos(cur.concat([copy]));
        if (acopy) d.site.app_promos = vAppPromos(appList(d.site).concat([acopy]));
      });
      out.added++;
      if (acopy) out.app++;
    } catch (e) {
      console.error('copy promo', name, e);
      if (copied.length) await denv.BUCKET.delete(copied).catch(() => {});
      out.failed++;
    }
  }
  if (end < names.length) out.next = end;
  return out;
}

// 무료 한도 모니터링: Worker 수·예약 작업 수(계정 전체, 토큰에 Workers 읽기 권한이 있을 때) + 사이트 수·R2 사용량(관리 화면 사용량 칸과 같은 값)
async function multiLimits(senv, env) {
  const { data } = await loadReg(env);
  const out = { sites: Object.keys(data.sites).length, plan_limits: { free: { workers: 100, crons: 5, requests_day: 100000 }, paid: { workers: 500, crons: 250, requests_day: null } } };
  const { data: admin } = await loadAdmin(senv);
  const cf = (admin && admin.cf) || {};
  if (!cf.token || !cf.account_id) { out.workers = { error: 'err.cf.no_token' }; return out; }
  const base = String(env.AML_CF_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
  try {
    const res = await fetch(base + '/accounts/' + cf.account_id + '/workers/scripts', { headers: { authorization: 'Bearer ' + cf.token }, signal: AbortSignal.timeout(8000) });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.success) out.workers = { error: res.status === 403 || res.status === 401 ? 'err.cf.permission' : 'err.cf.query_failed' };
    else {
      const scripts = j.result || [];
      let crons = 0, cronsKnown = 0;
      for (const sc of scripts.slice(0, 40)) {   // 예약 작업은 Worker 마다 1번씩 물어야 한다 (40개까지 — 넘으면 "약")
        try {
          const cr = await fetch(base + '/accounts/' + cf.account_id + '/workers/scripts/' + encodeURIComponent(sc.id) + '/schedules', { headers: { authorization: 'Bearer ' + cf.token }, signal: AbortSignal.timeout(5000) });
          const cj = await cr.json().catch(() => null);
          if (cr.ok && cj && cj.success) { crons += ((cj.result && cj.result.schedules) || []).length; cronsKnown++; }
        } catch (_) { /* 하나 실패는 건너뜀 */ }
      }
      out.workers = { count: scripts.length, crons, crons_checked: cronsKnown, names: scripts.map((x) => x.id).slice(0, 200) };
    }
  } catch (_) { out.workers = { error: 'err.cf.unreachable' }; }
  return out;
}

// 옮기기 도구 (meshmelo → 여러 사이트 Worker). 머리글 X-AML-Migrate = 비밀 설정 AML_MIGRATE_TOKEN (32자 이상, Cloudflare 대시보드에서 Secret 으로)
//   POST /_multi/import {site, title, files:{키: 글자}}  — meta/db.json·meta/ui.json·meta/aml.json·skins/*·gb/* 등 사이트 자료를 그대로 넣는다
//   POST /_multi/copy   {site, r2:{endpoint,bucket,key,secret}, keys:[...]}  — 옛 R2 버킷에서 같은 키로 복사 (한 번에 40개)
//   POST /_multi/finish {site}  — 공식 주소를 이 Worker 주소로 바꾸고(aimusiclist 주소 변경) catalog·방문자 화면 다시 만들기 + ping
//   GET  /_multi/sites — 사이트 이름 목록 (진행 확인용)
//   POST /_multi/skins {site} — 그 사이트가 쓰는 갤러리 스킨을 새 판(public/_skins/gallery)으로 (형 11-18 프로필 160px)
//   POST /_multi/pull {site, title, r2, cursor} — 따로 있던 Worker 사이트의 R2 버킷을 통째로 (40개씩, next 로 이어서)
//   POST /_multi/move {site, to, step: plan|copy|commit, albums|keys} — 앨범(곡·그림·가사 포함)을 다른 사이트로 (형 11-17)
const IMPORT_KEY = /^(meta\/(db|ui|aml|catalog)\.json|skins\/[a-z0-9_-]{1,64}\.html|gb\/[a-z0-9_]{1,40}\.json|meta\/stats\/[a-z]{1,10}\.json)$/;
const COPY_KEY = /^(audio|covers|covers-l|images|images-l|lyrics|prompts)\/[a-z0-9_-]{1,64}$|^site\/(profile|banner)$/;
async function multiTool(request, env, ctx, url) {
  if (!isMulti(env)) fail(404, 'err.not_found');
  if (!migrateOk(request, env)) fail(403, 'err.auth.required');
  const M = request.method, sub = url.pathname.slice('/_multi/'.length);
  if (M === 'GET' && sub === 'sites') { const { data } = await loadReg(env, true); return json({ ok: true, sites: data.sites }); }
  if (M !== 'POST') fail(405, 'err.method_not_allowed');
  const b = await readJson(request, 8 * 1024 * 1024);
  const site = String(b.site || '');
  if (!SITE_NAME_RE.test(site)) fail(400, 'err.validation', { field: 'site' });
  const base = url.origin + '/s/' + site;
  const senv = siteEnv(env, site, base);
  if (sub === 'import') {
    await addSite(env, site, String(b.title || '').slice(0, 100), url.origin);
    const files = b.files && typeof b.files === 'object' ? b.files : {};
    const done = [];
    for (const [k, v] of Object.entries(files)) {
      if (!IMPORT_KEY.test(k)) continue;
      const text = typeof v === 'string' ? v : JSON.stringify(v);
      const ct = k.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json';
      await senv.BUCKET.put(k, text, { httpMetadata: { contentType: ct } });
      done.push(k);
    }
    return json({ ok: true, site, base, written: done });
  }
  if (sub === 'copy') {
    const r2 = b.r2 || {};
    const ep = String(r2.endpoint || '').replace(/\/+$/, '');
    if (!(/^https:\/\/[a-z0-9.-]+$/.test(ep) || (env.AML_DEV_LOCAL === '1' && /^http:\/\/127\.0\.0\.1:\d+$/.test(ep))) || !r2.bucket || !r2.key || !r2.secret) fail(400, 'err.validation', { field: 'r2' });   // 시험 때만 로컬
    const keys = (Array.isArray(b.keys) ? b.keys : []).filter((k) => typeof k === 'string' && COPY_KEY.test(k)).slice(0, 40);
    const out = { copied: [], missing: [], failed: [], skipped: [] };
    for (const k of keys) {
      try {
        if (!b.overwrite && await senv.BUCKET.head(k)) { out.skipped.push(k); continue; }
        const res = await s3get(r2, k);
        if (res.status === 404) { out.missing.push(k); continue; }
        if (!res.ok) { out.failed.push(k + ':' + res.status); continue; }
        const ct = res.headers.get('content-type') || 'application/octet-stream';
        const len = Number(res.headers.get('content-length')) || 0;
        const body = len ? res.body.pipeThrough(new FixedLengthStream(len)) : await res.arrayBuffer();
        await senv.BUCKET.put(k, body, { httpMetadata: { contentType: ct, cacheControl: res.headers.get('cache-control') || undefined } });
        out.copied.push(k);
      } catch (e) { out.failed.push(k + ':' + String(e && e.message || e).slice(0, 60)); }
    }
    return json({ ok: true, site, ...out });
  }
  if (sub === 'finish') {
    const { data: aml } = await loadAml(senv, true);
    const eff = effective(senv, aml);
    let aimusiclist = 'not_registered';
    if (eff.site_id && aml && aml.origin !== base) {
      const r = await requestUrlChange(senv, eff.site_id, eff.secret, base);
      aimusiclist = r.ok ? 'changed' : 'failed:' + r.code;
      if (r.ok) await updateAml(senv, { origin: base, moved_from: aml.origin || null, moved_at: nowIso() });
    } else if (eff.site_id) aimusiclist = 'same';
    let commit = null;
    try { commit = await commitNow(senv, ctx, base); } catch (e) { commit = { error: String(e && e.message || e).slice(0, 100) }; }
    if (!eff.site_id && !b.noregister) ctx.waitUntil(registerAndCommit(senv, ctx, base).catch((e) => console.error(e)));
    return json({ ok: true, site, base, aimusiclist, commit });
  }
  // (형 11-17) 따로 있던 Worker 사이트(다른 계정 R2 버킷)를 통째로 가져오기 — 40개씩, cursor 로 이어서
  //   {site, title, r2:{endpoint,bucket,key,secret}, cursor} → {copied, skipped, next}
  //   관리자 계정·사용량·로그인 기록·미리 만든 화면은 가져오지 않는다(이 Worker 것을 쓰거나 다시 만든다)
  if (sub === 'pull') {
    const r2 = b.r2 || {};
    const ep = String(r2.endpoint || '').replace(/\/+$/, '');
    if (!(/^https:\/\/[a-z0-9.-]+$/.test(ep) || (env.AML_DEV_LOCAL === '1' && /^http:\/\/127\.0\.0\.1:\d+$/.test(ep))) || !r2.bucket || !r2.key || !r2.secret) fail(400, 'err.validation', { field: 'r2' });
    await addSite(env, site, String(b.title || '').slice(0, 100), url.origin);
    const l = await s3list(r2, b.cursor ? String(b.cursor) : null);
    if (!l.ok) fail(502, 'err.upstream', { status: l.status });
    const out = { copied: [], skipped: [], ignored: [], failed: [] };
    for (const k of l.keys) {
      if (!(IMPORT_KEY.test(k) || COPY_KEY.test(k))) { out.ignored.push(k); continue; }
      try {
        if (!b.overwrite && !k.startsWith('meta/') && await senv.BUCKET.head(k)) { out.skipped.push(k); continue; }
        const res = await s3get(r2, k);
        if (!res.ok) { out.failed.push(k + ':' + res.status); continue; }
        const ct = res.headers.get('content-type') || 'application/octet-stream';
        const len = Number(res.headers.get('content-length')) || 0;
        const body = len ? res.body.pipeThrough(new FixedLengthStream(len)) : await res.arrayBuffer();
        await senv.BUCKET.put(k, body, { httpMetadata: { contentType: ct, cacheControl: res.headers.get('cache-control') || undefined } });
        out.copied.push(k);
      } catch (e) { out.failed.push(k + ':' + String(e && e.message || e).slice(0, 60)); }
    }
    return json({ ok: true, site, next: l.next, ...out });
  }
  // (형 11-18) 갤러리 스킨 새 판으로 바꾸기 — 사이트가 쓰는 스킨이 public/_skins/gallery/{id}.html 에 있으면 그것으로 덮고 화면 다시 만들기 (사이트 1개씩)
  if (sub === 'skins') return json({ ok: true, site, ...(await refreshOneSkin(env, ctx, site, base)) });   // (11-18) 손으로 한 곳 (보통은 예약 작업이 저절로)
  // (형 11-17) 앨범을 다른 사이트로 옮기기 — 같은 Worker 안의 두 사이트. 옛 사이트의 파일은 지우지 않는다(목록에서만 뺀다)
  //   step plan   {site, to, albums} → 옮길 파일 키 목록
  //   step copy   {site, to, keys}   → 40개씩 같은 키로 복사 (이미 있으면 건너뜀)
  //   step commit {site, to, albums} → 두 사이트 db 고치기 + catalog·방문자 화면 다시 만들기
  if (sub === 'move') {
    const to = String(b.to || '');
    if (!SITE_NAME_RE.test(to) || to === site) fail(400, 'err.validation', { field: 'to' });
    const { data: reg } = await loadReg(env, true);
    if (!reg.sites[site] || !reg.sites[to]) fail(404, 'err.not_found', { field: 'site' });
    const tbase = url.origin + '/s/' + to;
    const tenv = siteEnv(env, to, tbase);
    const step = String(b.step || '');
    if (step === 'copy') {
      const keys = (Array.isArray(b.keys) ? b.keys : []).filter((k) => typeof k === 'string' && COPY_KEY.test(k)).slice(0, 40);
      const out = { copied: [], missing: [], skipped: [], failed: [] };
      for (const k of keys) {
        try {
          if (await tenv.BUCKET.head(k)) { out.skipped.push(k); continue; }
          const o = await senv.BUCKET.get(k);
          if (!o) { out.missing.push(k); continue; }
          await tenv.BUCKET.put(k, o.body, { httpMetadata: o.httpMetadata, customMetadata: o.customMetadata });
          out.copied.push(k);
        } catch (e) { out.failed.push(k + ':' + String(e && e.message || e).slice(0, 60)); }
      }
      return json({ ok: true, site, to, ...out });
    }
    const ids = [...new Set((Array.isArray(b.albums) ? b.albums : []).filter((x) => typeof x === 'string'))].slice(0, 20);
    const { db: from, etag: fe } = await loadDb(senv);
    const { db: dest, etag: de } = await loadDb(tenv);
    const albums = ids.map((id) => from.albums[id] || (dest.albums[id] ? null : fail(404, 'err.not_found', { album_id: id }))).filter(Boolean);
    const tids = [...new Set(albums.flatMap((a) => a.track_ids || []))];
    if (step === 'plan') {
      const keys = [];
      for (const a of albums) keys.push(KEY.cover(a.id), KEY.coverL(a.id));
      for (const id of tids) keys.push(KEY.audio(id), KEY.trackImg(id), KEY.trackImgL(id), KEY.lyrics(id), KEY.prompt(id));
      return json({ ok: true, site, to, albums: albums.map((a) => ({ id: a.id, title: a.title, tracks: (a.track_ids || []).length })), already: ids.filter((id) => !from.albums[id] && dest.albums[id]), keys });
    }
    if (step !== 'commit') fail(400, 'err.validation', { field: 'step' });
    for (const id of tids) if (from.tracks[id]) dest.tracks[id] = from.tracks[id];
    for (const a of albums) dest.albums[a.id] = a;
    for (const id of tids) delete from.tracks[id];
    for (const a of albums) delete from.albums[a.id];
    { const had = albumsWithTracks(from);
      for (const a of Object.values(from.albums)) a.track_ids = (a.track_ids || []).filter((id) => !tids.includes(id));   // 옮긴 곡이 다른 앨범에도 있었다면 빼기
      dropEmptyAlbums(from, had); }   // (RSV) 그래서 빈 앨범이 되면 지운다 (옛 사이트 파일은 지우지 않는 규칙 그대로)
    await saveDb(tenv, dest, de);
    await saveDb(senv, from, fe);
    const r = {};
    for (const [n, e, o] of [[to, tenv, tbase], [site, senv, base]]) {
      try { r[n] = await commitNow(e, ctx, o); } catch (x) { r[n] = { error: String(x && x.message || x).slice(0, 100) }; }
    }
    return json({ ok: true, site, to, moved: { albums: albums.length, tracks: tids.length }, commit: r });
  }
  fail(404, 'err.not_found');
}

// 예약 작업(1분마다) — 사이트를 모두 돌지 않는다: ① 할 일 표시가 있는 사이트(_todo/) ② 이번 분이 "하루 1번 일"의 분인 사이트
async function multiScheduled(event, env, ctx) {
  const now = new Date(event.scheduledTime || Date.now());
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const STEP = Math.max(1, Math.min(30, Number(env.AML_CRON_STEP) || 1));   // (11-18) wrangler.multi.toml 예약 작업 간격(분)
  const [{ data }, todo] = await Promise.all([loadReg(env), todoSites(env).catch(() => [])]);
  const names = Object.keys(data.sites);
  const origin = String(data.origin || '').replace(/\/+$/, '');
  const jobs = [cronFields(env, event.scheduledTime).catch((e) => console.error(e))];   // 확장 항목은 계정 전체 1벌
  jobs.push(cronGone(env, data).catch((e) => console.error(e)));   // (CH-DEL) 지운 채널: 못 보낸 닫기 신호·남은 파일
  const baseOf = async (site, senv0) => {
    if (origin) return origin + '/s/' + site;
    const { data: aml } = await loadAml(senv0);
    return (aml && aml.origin) || '';
  };
  for (const site of todo) {
    if (!data.sites[site]) { await env.BUCKET.delete('_todo/' + site).catch(() => {}); continue; }
    jobs.push((async () => {
      const tmp = siteEnv(env, site, '');
      if (await closedOf(tmp).catch(() => null)) { await env.BUCKET.delete('_todo/' + site).catch(() => {}); return; }   // (WD-1) 닫힌 사이트
      const senv = siteEnv(env, site, await baseOf(site, tmp));
      await Promise.all([
        retryPendingPing(senv).catch((e) => console.error(e)),
        cronRegister(senv, ctx).catch((e) => console.error(e)),
        cronCommit(senv, ctx).catch((e) => console.error(e)),
        cronAlbumPub(senv, ctx, event.scheduledTime).catch((e) => console.error(e)),
      ]);
      // 남은 표시가 없으면 _todo 도 지운다
      const left = await Promise.all(TODO_KEYS.map((k) => senv.BUCKET.head(k).catch(() => null)));
      if (!left.some(Boolean)) await env.BUCKET.delete('_todo/' + site).catch(() => {});
    })());
  }
  for (const site of names) {
    const seed = 'multi:' + site;
    const ss = statsSlotOf(seed), fs = feedSlot(seed);
    const stats = ((minute % 60 - ss) % 60 + 60) % 60 < STEP && minute >= ss;   // (11-18) 5분마다 돌아도 내 차례(매시 그 분)를 놓치지 않게
    const feed = ((minute - fs) % 1440 + 1440) % 1440 < STEP;
    if (!stats && !feed) continue;
    jobs.push((async () => {
      const tmp = siteEnv(env, site, '');
      if (await closedOf(tmp).catch(() => null)) return;   // (WD-1) 닫힌 사이트
      const senv = siteEnv(env, site, await baseOf(site, tmp));
      if (stats) await cronStats(senv, ctx, event.scheduledTime).catch((e) => console.error(e));
      if (feed) await cronSub(senv).catch((e) => console.error(e));   // (SEO-1) 하루 1번 아이디 주소 확인
      if (feed) await cronLoose(senv, ctx).catch((e) => console.error(e));   // (RSV) 앨범 없는 예전 곡 묶기 (한 번만)
    })());
  }
  jobs.push(skinRefresh(env, ctx, names, baseOf).catch((e) => console.error(e)));   // (11-18) 갤러리 스킨 새 판 (한 번에 5곳씩, 끝나면 R2 읽기 1번뿐)
  ctx.waitUntil(Promise.all(jobs));
}

export default {
  fetch(request, env, ctx) { return isMulti(env) ? multiFetch(request, env, ctx) : SITE.fetch(request, env, ctx); },
  scheduled(event, env, ctx) { return isMulti(env) ? multiScheduled(event, env, ctx) : SITE.scheduled(event, env, ctx); },
};

// (11-18 · SKIN-BULK 3.77.0, 형 12-16) 템플릿 새 판 일괄 적용 — 여러 사이트 Worker 의 모든 채널
//   엔진 안 묶음 public/_skins/gallery/{id}.html + 표 src/gallery-bundle.json (둘 다 tools/sync-gallery.mjs 가 skins/ 원본에서 만든다 — 손으로 고치지 않음).
//   표의 v(묶음 지문)가 바뀐 엔진이 올라오면, 예약 작업이 돌 때마다 아직 안 본 채널 5곳씩:
//     그 채널에 설치된 템플릿(쓰는 것 + 설치만 해 둔 것) 중 「손대지 않은 공식 템플릿」을 묶음의 새 판으로 덮는다.
//   손대지 않은 공식 템플릿 = ① 내용이 지난 공식 판과 같음(표 old 의 지문) 또는 ② 둘러보기에서 설치한 기록(source gallery)이 있고 그 판 번호가 묶음보다 낮음.
//   건드리지 않는 것: 직접 올린 템플릿(기록 없음·모르는 내용), 묶음보다 새 판, 판 번호는 같은데 모르는 내용(더 새것일 수 있음), 기본 light·dark, 닫힌 채널.
//   방문자 화면은 ui.json 이 바뀌면 다음 방문 때 저절로 다시 만들어진다(makeStamp) → 덮은 뒤 skins_meta(version·sha)를 꼭 쓴다. sha = 끝났다는 표시(중간에 끊겨도 다음에 이어서).
//   기록 _skins_gv.json {gv, done:[채널], fail:{채널:횟수}, failed:[채널], changed:바뀐 채널 수} — 모두 끝나면 다음부터는 이 파일 읽기 1번뿐. 실패한 채널은 3번까지 다시.
const GALLERY_V = String(GALLERY.v || '');
const SKIN_GV_KEY = '_skins_gv.json';
const SKIN_BATCH = 5, SKIN_TRIES = 3;
async function sha16(text) { return (await sha256Hex(text)).slice(0, 16); }
async function skinRefreshState(env) {
  let st = null;
  try { const o = await env.BUCKET.get(SKIN_GV_KEY); st = o ? await o.json() : null; } catch { st = null; }
  if (!st || st.gv !== GALLERY_V || !Array.isArray(st.done)) st = { gv: GALLERY_V, done: [], fail: {}, failed: [], changed: 0 };
  if (!st.fail || typeof st.fail !== 'object' || Array.isArray(st.fail)) st.fail = {};
  if (!Array.isArray(st.failed)) st.failed = [];
  st.changed = Number(st.changed) || 0;
  return st;
}
async function skinRefresh(env, ctx, names, baseOf) {
  if (!GALLERY_V) return;
  const st = await skinRefreshState(env);
  const done = new Set(st.done);
  const todo = names.filter((n) => !done.has(n)).slice(0, SKIN_BATCH);
  if (!todo.length) return;
  for (const site of todo) {
    try {
      const r = await refreshOneSkin(env, ctx, site, await baseOf(site, siteEnv(env, site, '')));
      if (r.changed) st.changed++;
      done.add(site); delete st.fail[site];
    } catch (e) {
      console.error('skin', site, e);
      st.fail[site] = (Number(st.fail[site]) || 0) + 1;
      if (st.fail[site] >= SKIN_TRIES) { done.add(site); delete st.fail[site]; if (!st.failed.includes(site)) st.failed.push(site); }   // 3번 안 되면 넘어간다(기록에 남김)
    }
  }
  st.done = [...done].filter((n) => names.includes(n));
  st.failed = st.failed.filter((n) => names.includes(n)).slice(0, 200);
  await env.BUCKET.put(SKIN_GV_KEY, JSON.stringify(st), { httpMetadata: { contentType: 'application/json' } });
}
// 묶음의 템플릿 1개 읽기 — 표의 지문과 다르거나 검사에 떨어지면 쓰지 않는다(올린 묶음이 깨졌을 때 채널을 망치지 않게)
async function bundledSkin(env, id) {
  const want = GALLERY.skins[id];
  if (!want) return null;
  const res = await env.ASSETS.fetch(new Request('https://assets.local/_skins/gallery/' + id + '.html'));
  if (!res.ok) throw new Error('skin bundle missing: ' + id + ' ' + res.status);
  const html = await res.text();
  if (await sha16(html) !== want.sha) throw new Error('skin bundle mismatch: ' + id);
  if (checkSkin(html)) throw new Error('skin bundle invalid: ' + id);
  return html;
}
// 채널 1곳. 돌려주는 값 { changed, skins:[바꾼 id], skipped:{id: 이유} } — 실패는 throw (skinRefresh 가 다시 시도)
async function refreshOneSkin(env, ctx, site, base) {
  const senv = siteEnv(env, site, base);
  if (await closedOf(senv).catch(() => null)) return { changed: false, reason: 'closed' };   // (WD-1)
  const { ui } = await readUi(senv);
  const put = {}, skipped = {};
  for (const id of ui.skins) {
    const want = GALLERY.skins[id];
    if (!want) continue;                                             // 공식 템플릿이 아님(직접 만든 이름)
    const meta = ui.skins_meta[id];
    const official = !!(meta && meta.source === 'gallery');
    const obj = await senv.BUCKET.get('skins/' + id + '.html');
    const cur = obj ? await obj.text() : null;
    const curSha = cur == null ? '' : await sha16(cur);
    if (curSha === want.sha) {                                       // 이미 새 판 — 기록만 맞춘다(끊겼다 이어서 하는 경우 포함)
      if (official && (meta.sha !== want.sha || meta.version !== want.version)) put[id] = null;
      continue;
    }
    const knownOld = !!curSha && (GALLERY.old[id] || []).includes(curSha);
    const c = official ? cmpVer(meta.version, want.version) : 0;
    if (!(knownOld || (official && c < 0) || (official && cur == null))) {
      skipped[id] = !official ? 'custom' : c > 0 ? 'newer' : 'unknown';
      continue;
    }
    put[id] = await bundledSkin(env, id);
  }
  const ids = Object.keys(put);
  if (!ids.length) return { changed: false, skipped };
  for (const id of ids) if (put[id] != null) await senv.BUCKET.put('skins/' + id + '.html', put[id], { httpMetadata: { contentType: 'text/html; charset=utf-8' } });
  // ui.json 기록(= 방문자 화면 다시 만들기 신호). 관리 화면에서 동시에 고치면 겹칠 수 있어 3번까지
  let ok = false;
  for (let i = 0; i < 3 && !ok; i++) {
    const r = await updateUi(senv, null, (u) => {
      const skins_meta = { ...u.skins_meta };
      for (const id of ids) {
        if (!u.skins.includes(id)) continue;
        const was = skins_meta[id] || {};
        skins_meta[id] = { ...was, version: GALLERY.skins[id].version, sha: GALLERY.skins[id].sha, source: 'gallery', installed_at: put[id] != null ? nowIso() : (was.installed_at || nowIso()) };
      }
      return { ...u, skins_meta };
    });
    ok = !(r.conflict || r.error);
  }
  if (!ok) throw new Error('skin meta write failed: ' + site);
  const skins = ids.filter((id) => put[id] != null);
  return { changed: skins.length > 0, skins, skin: ui.skin, skipped };
}
