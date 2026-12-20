/**
 * (CH-DEL, 형 11-20) 여러 사이트 Worker — 관리 화면 [내 사이트들] 의 [채널 삭제]
 * ------------------------------------------------------------
 * POST /api/admin/multi/delete {site, confirm}   (주인 로그인, confirm = 채널 이름을 그대로)
 *
 * 채널이 2개 이상일 때 (보통)
 *   - 그 채널 폴더 s/{이름}/ 아래 파일을 모두 지운다: 음악 파일·곡 그림(직접 올린 것)·큰 그림·가사·앨범 표지·프로필·배너·스킨·방명록·설정.
 *     기본 곡 그림(aimusiclist.com/img/default/…)은 aimusiclist 의 것이라 이 채널에 없다 → 상관없음.
 *   - 음악 파일을 남기려면 지우기 전에 [곡] 탭 「내 다른 사이트로 보내기」(MV-1)로 다른 채널에 옮긴다 — 옮긴 곡은 받은 채널 폴더로 가서 지워지지 않는다.
 * 마지막 채널 1개일 때
 *   - 채널만 목록에서 지운다. 파일(음악·그림)은 R2 에 그대로 둔다(audio/_list.json 에 곡 번호 → 제목을 남겨 어떤 파일이 어떤 곡인지 알 수 있게).
 *     meta/aml.json 에 닫힘 표시도 남겨 누가 목록에 되살려도 열리지 않게 한다.
 * 둘 다
 *   - 목록(_sites/index.json)의 sites 에서 빼고 gone 에 적는다 → /s/{이름}/ 은 바로 404, 같은 이름은 새 채널에 다시 쓰지 않는다.
 *   - aimusiclist.com 에 닫기 신호(POST /api/v1/sites/{site_id}/close, Bearer site_secret, 2-W) → 그 채널 곡·앨범이 차트·목록에서 바로 빠진다.
 *     네트워크·5xx·429 로 못 보내면 예약 작업이 다시 보낸다(하루까지). 그동안 site_secret 이 든 meta/aml.json 은 지우지 않는다.
 *   - 파일이 많아 한 번에 다 못 지우면 예약 작업이 이어서 지운다(gone[이름].purge).
 */
import { KEY, apiBase, fail, nowIso } from './common.js';
import { loadAml, updateAml, effective } from './aml.js';
import { loadDb } from './db.js';
import { loadReg, saveReg, siteEnv, NAME_RE } from './multi.js';
import { LIST_KEY } from './close.js';

const PAGES_NOW = 8;               // 요청 하나에서 지울 목록 쪽수(1,000개씩) — 나머지는 예약 작업
const PAGES_CRON = 4;
const CLOSE_GIVE_UP = 24 * 3600e3; // 닫기 신호는 하루 지나면 포기 (aimusiclist 는 가져가기 실패로도 결국 숨긴다)
const CLOSE_GAP = [0, 0, 15 * 60e3, 60 * 60e3];   // 다시 보내는 간격: 다음 예약 작업(5분 뒤) → 15분 → 그 뒤 1시간마다

const now = () => Date.now();
const iso = () => nowIso();

// 목록 고치기 (동시에 쓰면 3번까지 다시)
async function editReg(env, fn) {
  for (let i = 0; i < 4; i++) {
    const { data, etag } = await loadReg(env, true);
    const out = fn(data);
    if (out === false) return data;
    if (await saveReg(env, data, etag)) return data;
  }
  throw new Error('registry busy');
}

// aimusiclist 에 닫기 신호 1번: 'done' · 'retry' · 'gave_up'
async function sendClose(senv) {
  const { data: aml } = await loadAml(senv, true);
  const eff = effective(senv, aml);
  if (!eff.site_id || !eff.secret) return 'done';   // 아직 aimusiclist 에 등록 안 된 채널 — 알릴 곳이 없음
  try {
    const res = await fetch(apiBase(senv) + '/sites/' + encodeURIComponent(eff.site_id) + '/close', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + eff.secret, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ reason: 'deleted' }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return 'done';
    if (res.status === 429 || res.status >= 500) return 'retry';
    return 'gave_up';   // 401·403(정지된 사이트)·404 — 다시 보내도 같다 (옛 aimusiclist 가 close 를 모르면 404)
  } catch {
    return 'retry';
  }
}

// s/{이름}/ 아래 지우기 — keepAml 이면 meta/aml.json 은 남김(닫기 신호를 아직 못 보냈을 때). 다 지웠으면 true
async function purge(env, name, pages, keepAml) {
  const prefix = 's/' + name + '/', amlKey = prefix + KEY.aml;
  let cursor;
  for (let p = 0; p < pages; p++) {
    const l = await env.BUCKET.list({ prefix, cursor, limit: 1000 });
    const keys = (l.objects || []).map((o) => o.key).filter((k) => !(keepAml && k === amlKey));
    if (keys.length) await env.BUCKET.delete(keys);
    if (!l.truncated) {
      if (keepAml) return false;
      return true;
    }
    cursor = l.cursor;
  }
  return false;
}

// 마지막 채널: 파일은 남기고 곡 목록 파일 + 닫힘 표시만
async function keepFiles(senv) {
  try {
    const { db } = await loadDb(senv);
    const albumOf = {};
    for (const a of Object.values(db.albums || {})) for (const id of (a.track_ids || [])) albumOf[id] = a.title || '';
    const tracks = Object.entries(db.tracks || {}).map(([id, t]) => ({ id, file: KEY.audio(id), image: KEY.trackImg(id), title: (t && t.title) || '', artist: (t && t.artist) || '', album: albumOf[id] || '' }));
    await senv.BUCKET.put(LIST_KEY, JSON.stringify({ note: 'AIMusicList: this channel was deleted. Music files (audio/…) and images were kept.', at: iso(), tracks }, null, 1),
      { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
  } catch (e) { console.error(e); }
  try { const { data } = await loadAml(senv, true); if (data) await updateAml(senv, { closed: { at: iso(), mode: 'close' } }); } catch (e) { console.error(e); }
}

export function goneNames(data) { return (data && data.gone) || {}; }

export async function deleteChannel(env, ctx, body, origin) {
  const name = String((body && body.site) || '');
  if (!NAME_RE.test(name)) fail(404, 'err.not_found');
  const { data } = await loadReg(env, true);
  const v = data.sites[name];
  if (!v) fail(404, 'err.not_found');
  const names = Object.keys(data.sites);
  const last = names.length === 1;
  const senv = siteEnv(env, name, origin + '/s/' + name);
  const { db } = await loadDb(senv);
  const title = String((db.site && db.site.name) || v.title || name).trim();
  const typed = String((body && body.confirm) || '').trim();
  if (!typed || (typed !== title && typed !== name)) fail(422, 'err.mm.confirm_name', { name: title, field: 'confirm' });
  const tracks = Object.keys(db.tracks || {}).length;

  // ① 목록에서 빼기 → 바로 404 · 같은 이름 다시 안 씀
  await editReg(env, (d) => {
    if (!d.sites[name]) return false;
    delete d.sites[name];
    d.gone = d.gone || {};
    d.gone[name] = { at: iso(), title: title.slice(0, 100), files: last ? 'keep' : 'purge', close: 'pending', tries: 0, next: 0 };
  });
  await env.BUCKET.delete('_todo/' + name).catch(() => {});

  // ② 마지막 채널이면 파일을 남길 준비(곡 목록·닫힘 표시)
  if (last) await keepFiles(senv);

  // ③ aimusiclist 에 알리기 + (보통) 파일 지우기 — 응답 뒤에 이어서
  const job = (async () => {
    const c = await sendClose(senv);
    let purged = last;
    if (!last) purged = await purge(env, name, PAGES_NOW, c === 'retry');
    await editReg(env, (d) => {
      const g = d.gone && d.gone[name]; if (!g) return false;
      g.close = c === 'retry' ? 'pending' : c; g.tries = 1; g.next = now() + CLOSE_GAP[1];
      if (purged) g.purged = iso();
    });
  })().catch((e) => console.error('ch-del', e));
  if (ctx) ctx.waitUntil(job); else await job;

  const left = names.filter((n) => n !== name).sort((a, b) => String(data.sites[a].t).localeCompare(String(data.sites[b].t)));
  const next = left[0] ? { name: left[0], title: data.sites[left[0]].title || left[0] } : null;
  return { ok: true, deleted: name, title, last, tracks, files: last ? 'kept' : 'deleted', next };
}

// 예약 작업: 못 보낸 닫기 신호 · 못 다 지운 파일 (목록은 cron 이 이미 읽었음 → R2 읽기 추가 0, 할 일이 있을 때만)
export async function cronGone(env, regData) {
  const gone = goneNames(regData);
  const due = Object.entries(gone).filter(([, g]) => (g.close === 'pending' && now() >= (g.next || 0)) || (g.files === 'purge' && !g.purged));
  if (!due.length) return;
  for (const [name, g] of due.slice(0, 5)) {
    const senv = siteEnv(env, name, '');
    let close = g.close, purged = !!g.purged;
    if (close === 'pending' && now() >= (g.next || 0)) {
      close = now() - Date.parse(g.at || 0) > CLOSE_GIVE_UP ? 'gave_up' : await sendClose(senv);
      if (close === 'retry') close = 'pending';
    }
    if (g.files === 'purge' && !purged) purged = await purge(env, name, PAGES_CRON, close === 'pending');
    await editReg(env, (d) => {
      const x = d.gone && d.gone[name]; if (!x) return false;
      if (close === 'pending') { x.tries = (x.tries || 0) + 1; x.next = now() + CLOSE_GAP[Math.min(x.tries, CLOSE_GAP.length - 1)]; }
      x.close = close;
      if (purged && !x.purged) x.purged = iso();
    }).catch((e) => console.error(e));
  }
}
