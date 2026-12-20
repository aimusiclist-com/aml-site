// src/lyidx.js — (SEARCH-1 3.65.0, 형 11-28) 방문자 검색 「가사도 찾기」용 가사 모음 파일
// -----------------------------------------------------------------------------
// GET /api/lyrics?v={방문자 화면이 계산한 버전} → {v:1, fp, l:{곡 id: 가사 글자}}
//   - 방문자에게 보이는 곡(pageSource 와 같은 규칙 — 비공개·예약 곡 제외) 중 가사가 있는 곡만, 가사 전체(1절·2절·후렴 모두, 시간 표시 뺀 글자).
//   - 저장: R2 meta/lyidx.json 한 개. 들어 있는 곡·가사 버전(lyrics_v)의 지문(fp)이 지금과 같으면 그대로 보내고,
//     다르면(곡 올림·지움·가사 넣기/고치기/지우기·공개↔비공개) 그때 한 번 다시 만든다 — 따로 표시·예약 작업 없음, 몇 곡을 바꾸든 다음 검색 때 1번.
//   - 방문자 검색 한 번 = 이 요청 1번(브라우저는 같은 화면에서 다시 받지 않음). aimusiclist 서버 요청 0.
// -----------------------------------------------------------------------------
import { KEY, json, sha256Hex } from './common.js';
import { loadDb } from './db.js';
import { pageSource } from './ui.js';

const LYIDX = 'meta/lyidx.json';
const MAX_SONGS = 2000;         // 곡이 아주 많아도 한 파일은 이만큼까지
const MAX_CHARS = 12000;        // 곡 하나 가사 글자 (긴 가사도 사실상 전부 — seo.js srtText 의 5,000자 자르기는 쓰지 않음)

// .srt → 가사 줄만 (번호·시간 줄·꾸밈 태그 빼고, 바로 앞과 같은 줄은 한 번) — seo.js srtText 와 같은 규칙, 자르지 않음
function lyricLines(srt) {
  const out = [];
  for (const raw of String(srt || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (raw.indexOf('-->') >= 0) continue;
    const l = raw.replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
    if (l === '' || /^[0-9]+$/.test(l)) continue;
    if (out.length && out[out.length - 1] === l) continue;
    out.push(l);
  }
  return out.join('\n');
}

export async function lyricsIndex(request, env) {
  const { db } = await loadDb(env);
  const songs = pageSource(db, '', null).tracks.filter((t) => t.ly).slice(0, MAX_SONGS);
  const fp = (await sha256Hex(songs.map((t) => t.id + ':' + t.ly).sort().join('|'))).slice(0, 16);
  const head = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' };
  const obj = await env.BUCKET.get(LYIDX);
  if (obj) {
    const txt = await obj.text();
    if (txt.startsWith('{"v":1,"fp":"' + fp + '"')) return new Response(txt, { headers: head });
  }
  const l = {};
  for (let i = 0; i < songs.length; i += 25) {             // R2 읽기를 25개씩 함께
    await Promise.all(songs.slice(i, i + 25).map(async (t) => {
      try {
        const o = await env.BUCKET.get(KEY.lyrics(t.id));
        if (o) { const s = lyricLines(await o.text()); if (s) l[t.id] = s.slice(0, MAX_CHARS); }
      } catch (_) { /* 이 곡만 빼고 */ }
    }));
  }
  const txt = JSON.stringify({ v: 1, fp, l });
  await env.BUCKET.put(LYIDX, txt, { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
  return new Response(txt, { headers: head });
}
