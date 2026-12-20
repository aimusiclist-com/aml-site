// src/db.js — 곡·앨범 원본 meta/db.json 읽기·쓰기 (채팅 3-5)
// v2: 곡·앨범의 public → aml(aimusiclist 공개), artist null = "사이트 이름 사용", site.artists = 가상 아티스트, dirty 삭제
import { KEY, fail, nowIso, PAGE_GEN } from './common.js';

function emptyDb() {
  return { v: 2, site: { name: 'My Music', artist_name: 'My Music', default_lang: 'en', description: '', artists: [] }, tracks: {}, albums: {} };
}
// 옛 db.json(v1)을 v2로 옮긴다. 저장은 다음 변경 때 함께 된다.
export function normalizeDb(db) {
  if (!db || typeof db !== 'object') return emptyDb();
  db.site = db.site || {};
  if (!Array.isArray(db.site.artists)) db.site.artists = [];
  db.tracks = db.tracks || {}; db.albums = db.albums || {};
  if (db.v !== 2) {
    for (const t of Object.values(db.tracks)) {
      if (t.aml === undefined) t.aml = !!t.public;   // 이전 "공개" = aimusiclist 공개
      delete t.public;
      if (t.artist === db.site.name) t.artist = null; // 사이트 이름과 같으면 "사이트 이름 사용"
    }
    for (const a of Object.values(db.albums)) {
      if (a.aml === undefined) a.aml = !!a.public;
      delete a.public;
      if (a.artist === db.site.name) a.artist = null;
    }
    delete db.dirty;
    db.migrated_from = db.v || 1;
    db.v = 2;
  }
  // (VIS-2, 형 11-27) 공개 두 단계: 예전 「내 사이트만」(aml 꺼짐 + 숨김 아님) → 비공개. 한 번만 세어 site.vis2_moved 에 남김(관리 화면 안내 한 번).
  //   「내 사이트만」은 aimusiclist 에 보내지 않기로 아티스트가 고른 것이라 공개로 옮기지 않는다(동의 없이 aimusiclist 에 올라가지 않게).
  //   저장은 다음 변경 때(또는 관리 화면을 열 때 — adminState). 방문자 화면은 읽을 때부터 비공개로 본다.
  if (db.vis2 !== 1) {
    const moved = { tracks: forcePrivate(db.tracks), albums: forcePrivate(db.albums) };
    if (moved.tracks || moved.albums) db.site.vis2_moved = { ...moved, at: nowIso() };
    db.vis2 = 1;
    Object.defineProperty(db, '_vis2new', { value: true, configurable: true });
  }
  return db;
}
// (VIS-2) aml 이 아니면 숨김 — 「내 사이트만」 상태가 남지 않게. 바꾼 수
function forcePrivate(map) {
  let n = 0;
  for (const x of Object.values(map || {})) if (x && !x.aml && !x.hide) { x.hide = true; n++; }
  return n;
}
export async function loadDb(env) {
  const obj = await env.BUCKET.get(KEY.db);
  if (!obj) return { db: withPub0(emptyDb()), etag: null };
  let data = null;
  try { data = await obj.json(); } catch {}
  return { db: withPub0(normalizeDb(data)), etag: obj.etag };
}
export async function saveDb(env, db, etag) {
  db.updated_at = nowIso();
  forcePrivate(db.tracks); forcePrivate(db.albums);   // (VIS-2) 새로 만든 곡·앨범도 공개 아니면 비공개 (옛 PC판이 aml:false 만 보내도)
  const opts = { httpMetadata: { contentType: 'application/json' } };
  if (etag) opts.onlyIf = { etagMatches: etag };
  const res = await env.BUCKET.put(KEY.db, JSON.stringify(db), opts);
  if (!res) fail(409, 'err.conflict');
  PAGE_GEN.n++;
}
export const artistOf = (x, site) => x.artist || site.name;


// ===== 3-21: "10곡은 꼭 공개" — 공개 곡 수 ≥ min(10, 전체 곡 수) =====
// 공개 = aimusiclist catalog 에 들어가는 곡(음원 있음 + (곡 공개 켜짐 또는 공개 앨범에 들어 있음)).
// 전체 = 음원이 있는 곡 (음원을 아직 안 올린 곡은 어느 쪽에도 세지 않는다).
// aimusiclist 가 신고 등으로 숨긴 곡은 엔진이 모른다 → catalog 에 그대로 있으므로 "공개"로 센다.
// php/app/lib/catalog.php Change::pubCount 와 같은 규칙.
// (VIS3, 형 결정 11-17) "10곡은 꼭 공개" 규칙은 없앴다 — 곡·앨범마다 3단계(비공개 / 내 사이트만 / 내 사이트 + aimusiclist)를 마음대로.
//   MIN_PUBLIC = 0 이면 아래 셈은 언제나 "모자람 0" → 막는 일이 없다(이름은 다른 코드가 쓰므로 남김)
export const MIN_PUBLIC = 0;
// (VIS-2, 형 11-27) 공개 두 단계: 비공개(hide — 어디에도 안 보임, 관리 화면에서만) / 공개(aml — 내 사이트 + aimusiclist.com + Player).
//   예전 3단계(VIS3)의 'site'(내 사이트만)는 없앴다 — 옛 값('site'·'site_only' 등)이 오면 비공개로 저장(옛 PC판 호환, 400 내지 않음).
export const VIS = ['private', 'all'];
export const normVis = (v) => (v === 'all' ? 'all' : 'private');
export const visOf = (x) => (x && x.aml && !x.hide ? 'all' : 'private');
export const visRank = (v) => VIS.indexOf(normVis(v));
export function applyVis(x, v) {
  x.aml = normVis(v) === 'all';
  if (x.aml) delete x.hide; else x.hide = true;
}
// 3-24 예약 공개: 앨범 pub_at(UTC "YYYY-MM-DDTHH:MM:SSZ") 이 아직 오지 않았으면 공개 앨범이 아니다(catalog·방문자 화면에 없음).
//   시각이 지나면 finish 가 pub_at 을 지우고(albumDue) 그때 공개된다. php Change::albumLive 와 같은 규칙.
export const albumPending = (a, now) => !!(a && typeof a.pub_at === 'string' && a.pub_at > (now || nowIso()));
export const albumLive = (a, now) => !!(a && a.aml) && !albumPending(a, now);
// (RSV, 형 11-19) 예약 공개 앨범의 곡: 곡 pub_at 이 아직 오지 않았으면 catalog·방문자 화면에 없다(앨범과 같은 시각에 함께 나온다).
//   예약 앨범을 만들거나 그 앨범으로 곡을 올릴 때 붙고(아직 한 번도 공개된 적 없는 곡만), 시각이 지나면 finish 가 지운다. php Change::trackHeld 와 같은 규칙.
export const trackHeld = (t, now) => !!(t && typeof t.pub_at === 'string' && t.pub_at > (now || nowIso()));
export function pubCount(db) {
  const inAlbum = new Set();
  const now = nowIso();
  for (const a of Object.values(db.albums || {})) if (albumLive(a, now)) for (const id of a.track_ids || []) inAlbum.add(id);
  let pub = 0, total = 0;
  for (const t of Object.values(db.tracks || {})) {
    if (!t.has_audio) continue;
    total++;
    if (t.aml || inAlbum.has(t.id)) pub++;
  }
  return { pub, total, need: Math.min(MIN_PUBLIC, total) };
}
// 모자란 곡 수 (0 = 규칙 지킴)
export const pubShort = (c) => Math.max(0, c.need - c.pub);
// 읽은 그대로의 공개 상태를 db 에 숨겨 붙인다(저장되지 않음) → finish 가 바뀐 뒤와 비교
function withPub0(db) { Object.defineProperty(db, '_pub0', { value: pubCount(db), configurable: true }); return db; }
// 변경 뒤 모자란 곡 수가 읽었을 때보다 늘면 거부 (규칙보다 적은 기존 사이트는 그대로 두고, 더 줄이는 것만 막는다)
export function checkMinPublic(db) {
  const before = db._pub0;
  if (!before) return;
  const after = pubCount(db);
  if (pubShort(after) > pubShort(before)) fail(422, 'err.track.min_public', { public: after.pub, need: after.need, total: after.total });
}
