// (ADS-2, 형 11-19) 제휴 광고(쿠팡 파트너스·네이버 쇼핑 커넥트·나라별 프로그램·내 배너) — 저장 검사와 방문자 화면 HTML
//   보안: 광고 회사의 코드(스크립트)는 받지 않는다. 관리 화면과 방문자 화면이 같은 주소라 남의 스크립트가 들어가면 관리자 계정이 위험하다.
//   받는 것 = 링크 주소 + 배너 그림 주소(https) + 고지 문구(글자). 쿠팡 다이나믹 배너는 배너 ID·트래킹코드만 받아 iframe 을 직접 만든다.
//   PHP판 php/app/lib/promos.php 와 같은 규칙·같은 HTML (dev/php-test parity)
import { fail } from './common.js';

// 프로그램 id — public/_app/ad-programs.json 과 같아야 한다 (관리 화면 목록·고지 문구는 그 파일)
export const PROMO_PROGS = [
  'coupang', 'naver_sc',
  'amazon_jp', 'rakuten_jp', 'a8', 'moshimo', 'valuecommerce',
  'shopee_tw', 'ichannels',
  'amazon_us', 'amazon_uk', 'awin', 'cj', 'impact',
  'amazon_es', 'amazon_mx', 'mercadolibre',
  'amazon_br', 'mercadolivre', 'shopee_br',
  'amazon_fr', 'awin_fr', 'amazon_de', 'awin_de', 'amazon_it', 'awin_it',
  'ozon', 'yandex_market', 'admitad',
  'shopee_id', 'involve_id', 'accesstrade_id',
  'shopee_vn', 'accesstrade_vn', 'involve_vn',
  'shopee_th', 'involve_th', 'accesstrade_th',
  'amazon_tr', 'admitad_tr',
  'amazon_in', 'flipkart', 'cuelinks', 'earnkaro',
  'custom',
];
export const PROMO_MAX = 20;
// (ADS-3, 형 11-20) 앱(안드로이드)·AIMusicList Player(PC)로도 보내는 광고 — 내 홍보(custom)만, 채널당 5개까지.
//   (ADS-4, 형 11-20 15:37) 웹 배너는 나라·프로그램마다 모양이 제각각이라 앱 칸(3:1)과 맞지 않는다 → 앱 광고는 [광고] 「📱 앱 광고」 칸에서 따로
//   만든다(site.app_promos — 그림 3:1 올리기·소리 없는 영상·글, 링크는 무엇이든). 웹 광고(site.promos)는 웹에만. 예전 app:true 는 옮겨 받는다.
//   쿠팡 파트너스 링크도 된다(11-20 형 메일 확답 — 대가성 문구 필수). 아마존은 승인받은 앱만 링크를 허용 → 앱 광고에서 막는다
//   (형 11-20: "나중에 아마존에 앱을 승인받으면 그때" → 그때 APP_BLOCK_HOSTS 에서 아마존 줄만 지우면 된다).
export const PROMO_APP_PROGS = ['custom'];   // 예전 「앱에도 보내기」(3.43) 를 옮겨 받을 때만 씀
export const PROMO_APP_MAX = 5;
export const APP_BLOCK_HOSTS = /(^|\.)(amazon\.[a-z]{2,3}(\.[a-z]{2})?|amzn\.(to|eu|asia|com)|a\.co)$/i;   // 아마존 어소시에이트 (승인받은 앱만)
export const APP_DISC_HOSTS = /(^|\.)(coupang\.com|coupa\.ng)$/i;   // 쿠팡 파트너스 → 대가성 문구 필수
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
export const PROMO_KINDS = ['img', 'vid', 'txt'];
// 올린 광고 파일: R2 ads/{광고id}-{i 그림 | v 영상 | p 대표 그림}-{v 8자리} → 방문자·앱 주소 /x/{광고id}-{f}-{v} (바뀌면 새 주소)
export const AD_FILE_RE = /^([a-z0-9]{6,12})-([ivp])-([0-9a-f]{8})$/;
export const AD_RULES = { img: { maxBytes: 200 * 1024, maxW: 960, maxH: 960 }, vid: { maxBytes: 3 * 1024 * 1024, maxS: 15 } };
export const adKey = (name) => 'ads/' + name;
export const adName = (id, f, v) => id + '-' + f + '-' + v;
export const PROMO_SLOTS = ['top', 'left', 'bottom'];
export const COUPANG_WIDGET = 'https://ads-partners.coupang.com/widgets.html';

const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
function vUrl(v, field, httpsOnly) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s.length > 600 || /[\s"'<>\\`]/.test(s)) fail(400, 'err.request.invalid', { field });
  let u;
  try { u = new URL(s); } catch { fail(400, 'err.request.invalid', { field }); }
  if (!(u.protocol === 'https:' || (!httpsOnly && u.protocol === 'http:')) || !u.hostname || u.username || u.password) fail(400, 'err.request.invalid', { field });
  return s;
}
const int = (v, lo, hi) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : 0; };
const vFile = (o, maxW, maxH, vid) => {
  if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.v !== 'string' || !/^[0-9a-f]{8}$/.test(o.v)) return null;
  const w = int(o.w, 16, maxW), h = int(o.h, 16, maxH);
  if (!w || !h) return null;
  const f = { v: o.v, w, h };
  if (vid) { const sec = int(o.s, 1, AD_RULES.vid.maxS); if (!sec) return null; f.s = sec; }
  if (o.own === true) f.own = true;
  return f;
};
// 보여 줄 나라: 없음 = 전 세계, {m:'o', cc} = 이 나라들만, {m:'x', cc} = 이 나라들 빼고
export function vGeo(g) {
  if (!g || typeof g !== 'object' || Array.isArray(g) || (g.m !== 'o' && g.m !== 'x') || !Array.isArray(g.cc)) return undefined;
  const cc = [];
  for (const c of g.cc) if (typeof c === 'string' && /^[A-Z]{2}$/.test(c) && !cc.includes(c) && cc.length < 60) cc.push(c);
  return cc.length ? { m: g.m, cc } : undefined;
}
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

// PUT /api/admin/site { promos: [...] } — 목록 전체를 바꾼다 (최대 20개)
export function vPromos(v) {
  if (!Array.isArray(v) || v.length > PROMO_MAX) fail(400, 'err.request.invalid', { field: 'promos' });
  const seen = new Set();
  const list = v.map((x) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) fail(400, 'err.request.invalid', { field: 'promos' });
    if (!PROMO_PROGS.includes(x.prog)) fail(400, 'err.request.invalid', { field: 'promos.prog' });
    let id = typeof x.id === 'string' && /^[a-z0-9]{6,12}$/.test(x.id) && !seen.has(x.id) ? x.id : newId();
    while (seen.has(id)) id = newId();
    seen.add(id);
    const out = { id, prog: x.prog, slot: PROMO_SLOTS.includes(x.slot) ? x.slot : 'top', on: x.on !== false };
    const type = x.type === 'coupang' && x.prog === 'coupang' ? 'coupang' : (x.type === 'mine' && x.prog === 'custom' ? 'mine' : 'link');
    out.type = type;
    if (type === 'mine') {
      // (ADS-3) 내 홍보: 올린 그림 · 소리 없는 영상(+ 대표 그림) · 글만
      if (!PROMO_KINDS.includes(x.k)) fail(400, 'err.request.invalid', { field: 'promos.k' });
      out.k = x.k;
      out.link = vUrl(x.link, 'promos.link', false);
      const tt = clean(x.t, 40); if (tt) out.t = tt;
      const f = x.f && typeof x.f === 'object' ? x.f : {};
      if (x.k === 'txt') { if (!tt) fail(400, 'err.request.invalid', { field: 'promos.t' }); }
      else if (x.k === 'img') {
        const i = vFile(f.i, AD_RULES.img.maxW, AD_RULES.img.maxH, false); if (!i) fail(400, 'err.request.invalid', { field: 'promos.f' });
        delete i.own; out.f = { i };
      } else {
        const vv = vFile(f.v, 1920, 1920, true), pp = vFile(f.p, AD_RULES.img.maxW, AD_RULES.img.maxH, false);
        if (!vv || !pp) fail(400, 'err.request.invalid', { field: 'promos.f' });
        delete vv.own; out.f = { v: vv, p: pp };
      }
    } else if (type === 'coupang') {
      const c = x.cp && typeof x.cp === 'object' ? x.cp : {};
      const cid = String(c.id == null ? '' : c.id).trim(), tc = String(c.tc == null ? '' : c.tc).trim();
      if (!/^\d{3,10}$/.test(cid)) fail(400, 'err.request.invalid', { field: 'promos.cp.id' });
      if (!/^AF\d{5,10}$/.test(tc)) fail(400, 'err.request.invalid', { field: 'promos.cp.tc' });
      out.cp = { id: cid, tc, tpl: c.tpl === 'banner' ? 'banner' : 'carousel', w: int(c.w, 100, 1200) || 680, h: int(c.h, 50, 800) || 140 };
    } else {
      out.link = vUrl(x.link, 'promos.link', false);
      out.img = vUrl(x.img, 'promos.img', true);
      const w = int(x.w, 16, 1600), h = int(x.h, 16, 1000);
      if (w && h) { out.w = w; out.h = h; }
      const alt = clean(x.alt, 100); if (alt) out.alt = alt;
    }
    const disc = clean(x.disc, 300); if (disc) out.disc = disc;
    if (x.prog === 'custom') { const n = clean(x.name, 60); if (n) out.name = n; }
    const geo = vGeo(x.geo); if (geo) out.geo = geo;   // (ADS-3)
    return out;   // (ADS-4) 웹 광고는 웹에만 — 앱 광고는 vAppPromos (예전 app 표시는 저장하지 않는다)
  });
  return list;
}

// (ADS-4) PUT /api/admin/site { app_promos: [...] } — 앱 광고 목록 전체 (최대 5개)
//   { id, k: img|vid|txt, link, t?, f, disc?, geo?, on, name? }   그림은 브라우저가 3:1(960×300)로 맞춰 올린다
export function vAppPromos(v) {
  if (!Array.isArray(v) || v.length > PROMO_APP_MAX) fail(400, 'err.ads.app_max', { max: PROMO_APP_MAX });
  const seen = new Set();
  return v.map((x) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) fail(400, 'err.request.invalid', { field: 'app_promos' });
    let id = typeof x.id === 'string' && /^[a-z0-9]{6,12}$/.test(x.id) && !seen.has(x.id) ? x.id : newId();
    while (seen.has(id)) id = newId();
    seen.add(id);
    if (!PROMO_KINDS.includes(x.k)) fail(400, 'err.request.invalid', { field: 'app_promos.k' });
    const out = { id, k: x.k, on: x.on !== false };
    out.link = vUrl(x.link, 'app_promos.link', false);
    const host = hostOf(out.link);
    if (APP_BLOCK_HOSTS.test(host)) fail(422, 'err.ads.amazon', { field: 'app_promos.link' });
    const tt = clean(x.t, 40); if (tt) out.t = tt;
    const f = x.f && typeof x.f === 'object' ? x.f : {};
    if (x.k === 'txt') { if (!tt) fail(400, 'err.request.invalid', { field: 'app_promos.t' }); }
    else if (x.k === 'img') {
      const i = vFile(f.i, AD_RULES.img.maxW, AD_RULES.img.maxH, false); if (!i) fail(400, 'err.request.invalid', { field: 'app_promos.f' });
      delete i.own; out.f = { i };
    } else {
      const vv = vFile(f.v, 1920, 1920, true), pp = vFile(f.p, AD_RULES.img.maxW, AD_RULES.img.maxH, false);
      if (!vv || !pp) fail(400, 'err.request.invalid', { field: 'app_promos.f' });
      delete vv.own; out.f = { v: vv, p: pp };
    }
    const disc = clean(x.disc, 300); if (disc) out.disc = disc;
    if (!disc && APP_DISC_HOSTS.test(host)) fail(422, 'err.ads.disc', { field: 'app_promos.disc' });
    const n = clean(x.name, 60); if (n) out.name = n;
    const geo = vGeo(x.geo); if (geo) out.geo = geo;
    if (typeof x.from === 'string' && /^[a-z0-9]{6,12}$/.test(x.from)) out.from = x.from;   // (AQ) 이 앱 광고를 만든 사이트 광고 id (그 광고를 지우면 같이 빠짐)
    return out;
  });
}
// (ADS-4) 예전(3.43) 「앱에도 보내기」 를 켠 내 홍보 → 앱 광고 모양으로 (쿠팡 배너 등 3:1 이 아닌 그림 광고는 옮기지 않음)
export function legacyApp(promos) {
  if (!Array.isArray(promos)) return [];
  const out = [];
  for (const p of promos) {
    if (out.length >= PROMO_APP_MAX) break;
    if (!p || p.app !== true || p.type !== 'mine' || !PROMO_KINDS.includes(p.k)) continue;
    const a = { id: p.id, k: p.k, on: p.on !== false, link: p.link };
    for (const key of ['t', 'f', 'disc', 'name', 'geo']) if (p[key] !== undefined) a[key] = p[key];
    out.push(a);
  }
  return out;
}
// 이 사이트의 앱 광고 목록 (app_promos 가 있으면 그것, 없으면 예전 app 표시에서)
export function appList(site) {
  return site && Array.isArray(site.app_promos) ? site.app_promos : legacyApp(site && site.promos);
}
// (ADS-3) 이 광고 목록이 쓰는 R2 파일 이름들 (지울 때·바꿀 때 옛 파일을 지운다)
export function promoFiles(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const p of list) if (p && (p.type === 'mine' || p.type === undefined) && p.f && typeof p.f === 'object') for (const f of ['i', 'v', 'p']) if (p.f[f] && /^[0-9a-f]{8}$/.test(p.f[f].v || '')) out.push(adName(p.id, f, p.f[f].v));   // (ADS-4) 앱 광고(type 없음)도
  return out;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// 저장된 값을 한 번 더 확인한다 (예전 값·손으로 고친 db.json 이 화면을 깨지 않게) — 맞지 않으면 그 광고만 뺀다
export function promoList(list) {
  if (!Array.isArray(list)) return [];
  const ok = (u, https) => typeof u === 'string' && u.length <= 600 && !/[\s"'<>\\`]/.test(u) && (https ? /^https:\/\/[^/]/i : /^https?:\/\/[^/]/i).test(u);
  return list.slice(0, PROMO_MAX).filter((p) => p && p.on !== false && PROMO_PROGS.includes(p.prog) &&
    (p.type === 'coupang' ? p.cp && /^\d{3,10}$/.test(p.cp.id) && /^AF\d{5,10}$/.test(p.cp.tc)
      : p.type === 'mine' ? ok(p.link, false) && mineOk(p) : ok(p.link, false) && ok(p.img, true)));
}
const fOk = (f) => f && typeof f === 'object' && typeof f.v === 'string' && /^[0-9a-f]{8}$/.test(f.v);
function mineOk(p) {
  const f = p.f || {};
  if (p.k === 'txt') return typeof p.t === 'string' && p.t !== '';
  if (p.k === 'img') return fOk(f.i);
  if (p.k === 'vid') return fOk(f.v) && fOk(f.p);
  return false;
}
// 나라 표시 (방문자 화면에서 visitor.js 가 고른다 — ADS-3 2단계)
export function geoAttr(g) {
  if (!g || (g.m !== 'o' && g.m !== 'x') || !Array.isArray(g.cc)) return '';
  const cc = g.cc.filter((c) => typeof c === 'string' && /^[A-Z]{2}$/.test(c)).slice(0, 60);
  return cc.length ? ' data-geo="' + g.m + ':' + cc.join(',') + '"' : '';
}
// 광고 1개
export function promoItem(p, first) {
  const note = '<p class="aml-promo-note"><span class="aml-promo-tag" data-aml-ad>AD</span>' + (p.disc ? ' ' + esc(String(p.disc).slice(0, 300)) : '') + '</p>';
  let body;
  if (p.type === 'mine') {
    const f = p.f || {}, cap = p.t ? '<span class="aml-promo-cap">' + esc(String(p.t).slice(0, 40)) + '</span>' : '';
    const a = '<a class="aml-promo-link' + (p.k === 'txt' ? ' aml-promo-txt' : '') + '" href="' + esc(p.link) + '" target="_blank" rel="nofollow noopener">';
    if (p.k === 'txt') body = a + esc(String(p.t || '').slice(0, 40)) + '</a>';
    else if (p.k === 'img') body = a + '<img class="aml-promo-img" src="/x/' + adName(p.id, 'i', f.i.v) + '" alt="' + esc(p.t || '') + '" width="' + int(f.i.w, 16, 960) + '" height="' + int(f.i.h, 16, 960) + '" loading="lazy" decoding="async">' + cap + '</a>';
    else body = a + '<video class="aml-promo-img aml-promo-vid" src="/x/' + adName(p.id, 'v', f.v.v) + '" poster="/x/' + adName(p.id, 'p', f.p.v) + '" width="' + int(f.p.w, 16, 960) + '" height="' + int(f.p.h, 16, 960) + '" muted loop playsinline autoplay preload="none"' + (p.t ? ' aria-label="' + esc(p.t) + '"' : '') + '></video>' + cap + '</a>';
  } else if (p.type === 'coupang') {
    const c = p.cp, w = int(c.w, 100, 1200) || 680, h = int(c.h, 50, 800) || 140;
    const src = COUPANG_WIDGET + '?id=' + encodeURIComponent(c.id) + '&template=' + (c.tpl === 'banner' ? 'banner' : 'carousel') +
      '&trackingCode=' + encodeURIComponent(c.tc) + '&subId=&width=' + w + '&height=' + h + '&tsource=';
    body = '<iframe class="aml-promo-frame" src="' + esc(src) + '" width="' + w + '" height="' + h + '" frameborder="0" scrolling="no" referrerpolicy="unsafe-url" loading="lazy" title="Coupang"></iframe>';
  } else {
    const w = int(p.w, 16, 1600), h = int(p.h, 16, 1000);
    body = '<a class="aml-promo-link" href="' + esc(p.link) + '" target="_blank" rel="sponsored nofollow noopener">' +
      '<img class="aml-promo-img" src="' + esc(p.img) + '" alt="' + esc(p.alt || '') + '"' + (w && h ? ' width="' + w + '" height="' + h + '"' : '') + ' loading="lazy" decoding="async"></a>';
  }
  return '<div class="aml-promo"' + geoAttr(p.geo) + (first ? '' : ' hidden') + '>' + body + note + '</div>';
}
// 한 자리(top·left·bottom)의 광고 묶음 — 여러 개면 visitor.js 가 하나를 골라 보인다(자바스크립트가 없으면 첫 번째)
//   (형 11-26) empty = true 면 광고가 없을 때(또는 이 방문자 나라에 맞는 광고가 없을 때) 「아티스트 광고 자리」 안내를 보인다 — 위쪽 자리만
export function promoSlot(list, slot, empty) {
  const ps = list.filter((p) => (p.slot || 'top') === slot);
  if (!ps.length && !empty) return '';
  return '<div class="aml-promos aml-promos-' + slot + '" data-n="' + ps.length + '">' + ps.map((p, i) => promoItem(p, i === 0)).join('') +
    (empty ? promoEmpty(!ps.length) : '') + '</div>';
}
// (형 11-26) 아티스트 광고 자리 안내 — 글은 방문자 언어로 visitor.js 가 바꾼다(data-aml-t, 자바스크립트가 없으면 영어)
export function promoEmpty(show) {
  return '<div class="aml-promo aml-promo-empty" data-aml-empty' + (show ? '' : ' hidden') + '>' +
    '<span class="aml-pe-k" data-aml-t="promo.empty.k">Artist ad space</span>' +
    '<strong class="aml-pe-t" data-aml-t="promo.empty.t">No ads here yet. Place your ad in this spot.</strong>' +
    '<span class="aml-pe-r" data-aml-t="promo.empty.r">All ad revenue goes to the artist.</span></div>';
}

// (ADS-3·4) catalog site.app_ads — 앱(안드로이드)·AIMusicList Player(PC)로 보내는 광고 목록 (최대 5개, 저장 순서) — 「📱 앱 광고」 칸(appList)에서
//   { k: img|video|text, i: 그림, v: 영상, p: 대표 그림, w, h, t: 짧은 글, u: 링크, n: 고지 문구, cc: [이 나라들만], x: [이 나라들 빼고] }
//   주소는 모두 https 절대 주소. 파일이 바뀌면 주소(끝 8자리)가 바뀐다.
export function appAds(site, origin) {
  const out = [];
  const ok = (u) => typeof u === 'string' && u.length <= 600 && !/[\s"'<>\\`]/.test(u) && /^https?:\/\/[^/]/i.test(u);
  for (const p of appList(site)) {
    if (out.length >= PROMO_APP_MAX) break;
    if (!p || p.on === false || !PROMO_KINDS.includes(p.k) || !ok(p.link) || APP_BLOCK_HOSTS.test(hostOf(p.link)) || !mineOk(p)) continue;
    const f = p.f || {}, a = {};
    a.k = p.k === 'vid' ? 'video' : p.k === 'txt' ? 'text' : 'img';
    if (p.k === 'img') { a.i = origin + '/x/' + adName(p.id, 'i', f.i.v); a.w = f.i.w; a.h = f.i.h; }
    if (p.k === 'vid') { a.v = origin + '/x/' + adName(p.id, 'v', f.v.v); a.p = origin + '/x/' + adName(p.id, 'p', f.p.v); a.w = f.v.w; a.h = f.v.h; }
    if (p.t) a.t = String(p.t).slice(0, 40);
    a.u = p.link;
    if (p.disc) a.n = String(p.disc).slice(0, 300);
    const gc = p.geo && (p.geo.m === 'o' || p.geo.m === 'x') && Array.isArray(p.geo.cc) ? p.geo.cc.filter((c) => typeof c === 'string' && /^[A-Z]{2}$/.test(c)).slice(0, 60) : [];
    if (gc.length) a[p.geo.m === 'x' ? 'x' : 'cc'] = gc;
    out.push(a);
  }
  return out;
}
