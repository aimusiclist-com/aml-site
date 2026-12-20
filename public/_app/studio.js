/* public/_app/studio.js — (STUDIO-WEB 3.68.0, 형 12-02) 관리 화면 [곡] [앨범] 탭 = 피씨판 아티스트 스튜디오와 같은 모양
 * -----------------------------------------------------------------------------
 * 피씨판 desktop/src/renderer/studio.js(1.50~) + 예약 R-STU2 ①~⑤ 와 같은 동작. 다른 점(허락된 차이)만:
 *   - 웹에는 마스터링이 없다 → [올리기] 하나 (WAV = 이 브라우저가 MP3 로 바꿈 wav-mp3.js, MP3 = 그대로) + 「마스터링은 AIMusicList Player 에서」 한 줄
 *   - 그림은 기존 그림 편집 창(pickImage)으로 고른 뒤 큰 그림 → 작은 그림 순서(피씨판과 같은 API)
 *   - 다른 채널로 옮기기는 없음(여러 사이트 Worker 의 [내 사이트들]에서만)
 * 저장은 모두 이 채널 관리 API (/api/admin/*) — 우리사이트(FastComet) 새 요청 0. 칸마다 바로 저장, 「저장됨」.
 *   곡: PATCH /api/admin/tracks/{id} {title|genres|ext.mood|langs|vis|album_id}   ← album_id(3.68.0) = 곡 1개 = 앨범 1개 한 번에
 *   앨범: POST /api/admin/albums · PATCH /api/admin/albums/{id} {title|lang|desc|order|vis} · PUT …/cover(?s=l) · DELETE
 * admin.js 가 AML.adm(도우미)을 넣고 탭 render/after 로 부른다. 화면 글은 lang-admin 의 studio.* (피씨판 i18n 과 같은 키·같은 말)
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var AML = window.AML, t = AML.t;
  var ALB_MAX = 35, ALB_PUB_MIN = 1, DESC_MAX = 200;   // (형 12-14) 공개 앨범 10곡 규칙 없앰 → 1~35곡
  var A = null;                 // admin.js 도우미 (AML.adm)
  var F = { al: '', q: '', open: '' };   // 곡 탭: 앨범 거르기 · 찾기 글 / 앨범 탭: 곡 순서 펼친 앨범
  var SEL = {};                 // 고른 곡 { id: true }
  var UP = [];                  // 올리는 중 [{ key, name, step, error }]
  var RUN = null;               // (12-02 형) 한 번 올리기 전체 { n: 곡 수, done: 끝난 곡 수, fin: 마무리 중 } — 전체 진행 막대
  var pop = null, popBtn = null, modal = null, pv = { audio: null, id: null };

  function esc(s) { return A.esc(s); }
  function S() { return A.S.state; }
  function tracks() { return S().tracks; }
  function albums() { return S().albums; }
  function trackOf(id) { return tracks().filter(function (x) { return x.id === id; })[0] || null; }
  function albumOf(id) { return albums().filter(function (x) { return x.id === id; })[0] || null; }
  function visOf(x) { return x && x.aml && !x.hide ? 'all' : 'private'; }
  function albumsOfTrack(id) { return albums().filter(function (a) { return a.track_ids.indexOf(id) >= 0; }); }
  function multiAlb() { return tracks().filter(function (x) { return albumsOfTrack(x.id).length > 1; }); }
  function byNew(p, q) { return String(q.created_at || '').localeCompare(String(p.created_at || '')); }
  function ic(n) { return A.sIcon(n); }
  function errText(e) { return e && e.text ? e.text : AML.errText(e); }
  function toastErr(e) { A.toast(errText(e), true); }
  function saved(el) {
    if (!el) return;
    var s = document.createElement('span'); s.className = 'stu-saved'; s.textContent = t('studio.saved');
    el.appendChild(s); setTimeout(function () { s.remove(); }, 1600);
  }
  function coverUrl(a) { return a.has_cover ? '/c/' + encodeURIComponent(a.id) + (a.cover_v ? '?v=' + a.cover_v : '') : ''; }
  function langShort(c) { return c ? A.langLabel(c) : ''; }
  function moodField() { return A.moodField(); }
  function moodLabel(k) { var f = moodField(), o = f && f.options.filter(function (x) { return x.key === k; })[0]; return o ? A.fLabel(o.label, k) : k; }

  // ── 서버에서 받은 곡·앨범을 화면 자료에 바로 반영 (다시 불러오기 없이) ──
  function patchTrack(tr) { if (!tr) return; var x = trackOf(tr.id); if (x) A.mergeTrack(x, tr); }
  function patchAlbum(al) { if (!al) return; var x = albumOf(al.id); if (x) A.mergeAlbum(x, al); else albums().unshift(A.mergeAlbum({}, al)); }
  function redraw() { A.render(); }
  function patchT(id, body, el) {
    return A.api('PATCH', '/api/admin/tracks/' + encodeURIComponent(id), body).then(function (r) {
      patchTrack(r.track);
      if (body.album_id !== undefined || body.vis !== undefined) return A.reload().then(function () { return true; });   // 앨범·공개 = 다른 곡·앨범도 바뀜
      redraw(); if (el) saved(el); return true;
    }, function (e) { toastErr(e); return false; });
  }
  function patchA(id, body) {
    return A.api('PATCH', '/api/admin/albums/' + encodeURIComponent(id), body).then(function (r) { patchAlbum(r.album); return r.album; }, function (e) { toastErr(e); return null; });
  }

  // ═════════ 작은 창(팝오버) · 모달 ═════════
  // (R-STU2 ⑤) 같은 칸을 다시 누르면 닫힘, 또 누르면 열림, 다른 칸을 누르면 그 창으로 바뀜
  function closePop() { if (pop) { pop.remove(); pop = null; popBtn = null; } }
  function openPop(btn, html, cls) {
    if (pop && popBtn === btn) { flushPop(); return null; }
    flushPop();
    pop = document.createElement('div');
    pop.className = 'stu-pop ' + (cls || '');
    pop.innerHTML = html;
    document.body.appendChild(pop);
    popBtn = btn;
    var r = btn.getBoundingClientRect(), W = innerWidth, H = innerHeight, w = pop.offsetWidth, h = pop.offsetHeight;
    var x = Math.min(W - w - 10, Math.max(10, r.left)), y = r.bottom + 6;
    if (y + h > H - 10) y = Math.max(10, r.top - h - 6);
    pop.style.left = (x + scrollX) + 'px'; pop.style.top = (y + scrollY) + 'px';
    return pop;
  }
  function closeModal() { if (modal) { modal.remove(); modal = null; } }
  function openModal(html, cls) {
    closeModal(); flushPop();
    modal = document.createElement('div');
    modal.className = 'stu-modal';
    modal.innerHTML = '<div class="stu-box card ' + (cls || '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(modal);
    modal.addEventListener('mousedown', function (e) { if (e.target === modal) closeModal(); });
    var f = modal.querySelector('[autofocus]') || modal.querySelector('input,textarea,select');
    if (f) setTimeout(function () { f.focus(); }, 0);
    return modal;
  }
  function field(label, inner, note) {
    return '<div class="stu-f"><label>' + esc(label) + '</label>' + inner + (note ? '<p class="muted">' + esc(note) + '</p>' : '') + '</div>';
  }

  // ═════════ [곡] 탭 ═════════
  function songsTab() {
    var al = F.al ? albumOf(F.al) : null;
    if (F.al && !al) F.al = '';
    var ids = al ? al.track_ids.slice() : tracks().slice().sort(byNew).map(function (x) { return x.id; });   // 유튜브처럼 최신순 (앨범을 고르면 앨범 순서)
    var list = ids.map(trackOf).filter(Boolean);
    var multi = multiAlb();
    var selN = Object.keys(SEL).length;
    var zone = '<div class="stu-drop-z" data-sx="pick" data-drop="audio" role="button" tabindex="0">' + ic('plus') +
      '<div class="grow"><b>' + esc(t('studio.drop')) + '</b><span class="muted">' + esc(t('studio.drop_d')) + '</span></div>' +
      '<button type="button" class="small" data-sx="tip">💡 ' + esc(t('studio.tip')) + '</button></div>' +
      '<p class="muted stu-drop-n">' + esc(t('studio.web_master')) + '</p>';
    var fix = multi.length ? '<div class="stu-fix notice row"><span class="grow">' + esc(t('studio.multi', { n: multi.length })) + '</span><button type="button" class="small primary" data-sx="multi">' + esc(t('studio.multi_fix')) + '</button></div>' : '';
    var bar = '<div class="stu-albbar"><button type="button" class="small stu-dd" data-sx="alb-filter"><span class="muted">' + esc(t('studio.album')) + ':</span> ' + esc(al ? al.title : t('studio.all')) + ' ▾</button>' +
      (al ? '<span class="muted">' + esc(t('studio.alb_n', { n: al.track_ids.length, max: ALB_MAX })) + '</span>' : '') +
      '<label class="stu-search">' + ic('search') + '<input type="search" data-sxin="q" value="' + esc(F.q) + '" placeholder="' + esc(t('studio.find_song')) + '" aria-label="' + esc(t('studio.find_song')) + '" autocomplete="off" spellcheck="false"></label>' +
      '<span class="grow"></span><button type="button" class="small" data-sx="alb-new">' + ic('plus') + ' ' + esc(t('studio.alb_new')) + '</button></div>';
    var ups = UP.map(function (u) {
      return '<div class="stu-trk stu-uping' + (u.step === 'fail' ? ' fail' : '') + '" data-upkey="' + esc(u.key) + '"><span></span><span class="stu-art">' + ic('music') + '</span><div class="stu-tt"><b class="clip">' + esc(u.name) + '</b>' +
        '<div class="stu-prog' + rowBusy(u) + '"><i style="width:' + rowPct(u) + '%"></i></div></div><span class="muted stu-step">' + esc(rowText(u)) + '</span>' +
        (u.step === 'fail' ? '<button type="button" class="small" data-sx="up-x" data-key="' + esc(u.key) + '" aria-label="✕">✕</button>' : '') + '</div>';
    }).join('');
    ups = totalHtml() + ups;
    var rows = list.map(trackRow).join('');
    return '<section class="card stu stu-songs">' + zone + fix + '<div class="stu-albwrap">' + bar + bulkHtml(selN) + '</div>' +
      '<div class="stu-trks' + (selN ? ' picking' : '') + '">' + ups + (rows || (UP.length ? '' : '<p class="muted stu-empty">' + esc(t('studio.no_songs')) + '</p>')) + '</div>' +
      '<p class="muted stu-none" hidden>' + esc(t('studio.no_match')) + '</p></section>';
  }
  // ── 진행 막대 (12-02 형: 아무 변화 없다가 「완료」만 뜨지 않게 — 늘 움직이는 막대) ──
  //   곡 한 개 = 바꾸기(WAV→MP3) 30% · 음원 올리기 65% · 그림·가사·저장 5%. 전체 = (끝난 곡 + 지금 곡의 몫) / 곡 수
  function rowFrac(u) {
    if (u.step === 'prepare') return 0.3 * (u.pct || 0) / 100;
    if (u.step === 'upload') return 0.3;
    if (u.step === 'audio') return 0.3 + 0.65 * (u.pct || 0) / 100;
    if (u.step === 'side') return 0.97;
    return 0;
  }
  function rowPct(u) { return u.step === 'fail' ? 100 : Math.round(rowFrac(u) * 100); }
  function rowBusy(u) { return u.step === 'fail' ? ' fail' : ' busy'; }   // 줄무늬가 늘 흘러서 멈춘 것처럼 보이지 않게
  function rowText(u) { return u.step === 'fail' ? u.error : t('studio.step.' + u.step) + ' ' + rowPct(u) + '%'; }
  function totalPct() {
    if (!RUN || !RUN.n) return 0;
    if (RUN.fin) return 99;
    var cur = UP.filter(function (u) { return u.step !== 'wait' && u.step !== 'fail'; })[0];
    return Math.min(99, Math.floor((RUN.done + (cur ? rowFrac(cur) : 0)) / RUN.n * 100));
  }
  function totalText() {
    return RUN.fin ? t('studio.up_finish') : t('studio.up_total', { i: Math.min(RUN.n, RUN.done + 1), n: RUN.n, pct: totalPct() });
  }
  function totalHtml() {
    if (!RUN) return '';
    return '<div class="stu-total" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + totalPct() + '"><div class="row"><b class="stu-total-t">' + esc(totalText()) + '</b></div>' +
      '<div class="stu-prog big busy"><i style="width:' + totalPct() + '%"></i></div></div>';
  }
  function paintProgress() {   // 다시 그리지 않고 막대·글자만 (입력 중·작은 창이 열려 있어도 움직임)
    UP.forEach(function (u) {
      var r = document.querySelector('[data-upkey="' + u.key + '"]'); if (!r) return;
      var i = r.querySelector('.stu-prog i'), st = r.querySelector('.stu-step');
      if (i) i.style.width = rowPct(u) + '%';
      if (st) st.textContent = rowText(u);
    });
    var tb = document.querySelector('.stu-total');
    if (tb && RUN) { tb.setAttribute('aria-valuenow', String(totalPct())); tb.querySelector('.stu-prog i').style.width = totalPct() + '%'; tb.querySelector('.stu-total-t').textContent = totalText(); }
  }
  function bulkHtml(n) {
    return n ? '<div class="stu-bulk"><b>' + esc(t('mymusic.selected', { n: n })) + '</b>' +
      '<button type="button" class="small" data-sx="bulk" data-op="all">' + esc(t('chm.vis.all')) + '</button><button type="button" class="small" data-sx="bulk" data-op="private">' + esc(t('chm.vis.private')) + '</button>' +
      '<button type="button" class="small" data-sx="bulk" data-op="genre">' + esc(t('studio.genre')) + '</button>' + (moodField() ? '<button type="button" class="small" data-sx="bulk" data-op="mood">' + esc(t('studio.mood')) + '</button>' : '') +
      '<button type="button" class="small" data-sx="bulk" data-op="lang">' + esc(t('studio.lang')) + '</button>' +
      '<button type="button" class="small" data-sx="bulk" data-op="vocal">' + esc(t('vocal.label')) + '</button>' +   // (BGM-SEARCH) 보컬·배경음악 빼기
      '<button type="button" class="small" data-sx="bulk" data-op="album">' + esc(t('studio.album')) + '</button><button type="button" class="small danger" data-sx="bulk" data-op="del">' + esc(t('chm.del')) + '</button>' +
      '<span class="grow"></span><button type="button" class="small" data-sx="bulk" data-op="clear">' + esc(t('mymusic.clear')) + '</button></div>' : '';
  }
  function bulkPaint() {
    var w = document.querySelector('.stu-albwrap'), list = document.querySelector('.stu-trks');
    if (!w || !list) return;
    var old = w.querySelector('.stu-bulk'); if (old) old.remove();
    var n = Object.keys(SEL).length;
    if (n) w.insertAdjacentHTML('beforeend', bulkHtml(n));
    list.classList.toggle('picking', n > 0);
  }
  function trackRow(x) {
    var playing = pv.id === x.id;
    var im = A.trackImgUrl(x), g = x.genres || [];
    var moods = x.ext && Array.isArray(x.ext.mood) ? x.ext.mood : [];
    var als = albumsOfTrack(x.id), vis = visOf(x), langs = x.langs || [];
    var q = (x.title + ' ' + als.map(function (a) { return a.title; }).join(' ')).toLowerCase();
    return '<div class="stu-trk' + (playing ? ' playing' : '') + '" data-tid="' + esc(x.id) + '" data-q="' + esc(q) + '">' +
      '<input type="checkbox" class="stu-ck" data-sxin="sel" data-id="' + esc(x.id) + '"' + (SEL[x.id] ? ' checked' : '') + ' aria-label="' + esc(t('mymusic.select')) + '">' +
      '<span class="stu-art" data-sx="play" data-id="' + esc(x.id) + '" data-drop="timg" role="button" tabindex="0" aria-label="' + esc(t(playing ? 'studio.pause' : 'studio.play')) + '">' +
        (im ? '<img src="' + esc(im) + '" alt="" loading="lazy">' : ic('music')) + '<i class="stu-ov">' + ic(playing ? 'pause' : 'play') + '</i>' +
        '<button type="button" class="stu-cam" data-sx="timg" data-id="' + esc(x.id) + '" title="' + esc(t('studio.img_change')) + '" aria-label="' + esc(t('studio.img_change')) + '">📷</button></span>' +
      '<div class="stu-tt"><span class="stu-title clip" data-sx="title" data-id="' + esc(x.id) + '" title="' + esc(t('studio.rename')) + '" role="button" tabindex="0">' + esc(x.title) + '</span>' +
        (x.has_audio ? '' : ' <span class="stu-warn">' + esc(t('chm.no_audio')) + '</span>') + '</div>' +
      '<button type="button" class="stu-dd clip" data-sx="genre" data-id="' + esc(x.id) + '">' + esc(g.slice(0, 2).map(A.gName).join(' · ') || t('studio.genre')) + (g.length > 2 ? ' +' + (g.length - 2) : '') + '</button>' +
      (moodField() ? '<button type="button" class="stu-dd clip' + (moods.length ? '' : ' dim') + '" data-sx="mood" data-id="' + esc(x.id) + '">' + esc(moods.length ? moods.slice(0, 2).map(moodLabel).join(' · ') : t('studio.mood')) + '</button>' : '<span></span>') +
      '<button type="button" class="stu-dd clip' + (langs.length ? '' : ' dim') + '" data-sx="lang" data-id="' + esc(x.id) + '">' + esc(langs.length ? langs.map(langShort).join(' · ') : t('studio.lang')) + '</button>' +
      '<button type="button" class="stu-dd clip' + (als.length ? '' : ' dim') + '" data-sx="talb" data-id="' + esc(x.id) + '">' + esc(als.length ? als[0].title + (als.length > 1 ? ' +' + (als.length - 1) : '') : t('studio.no_album')) + '</button>' +
      '<button type="button" class="stu-ib' + (x.lyrics_v ? '' : ' dim') + '" data-sx="lyrics" data-id="' + esc(x.id) + '" title="' + esc(t('studio.lyrics')) + '" aria-label="' + esc(t('studio.lyrics')) + '">' + ic('lyrics') + '</button>' +
      visBtn('vis', x.id, vis) +
      '<button type="button" class="stu-ib" data-sx="more" data-id="' + esc(x.id) + '" aria-label="⋯">' + ic('more') + '</button></div>';
  }
  // 공개/비공개 단추 — 곡 줄과 앨범 줄이 같은 디자인
  function visBtn(act, id, vis) {
    return '<button type="button" class="stu-vis ' + vis + '" data-sx="' + act + '" data-id="' + esc(id) + '" title="' + esc(t('chm.vis.' + (vis === 'all' ? 'all_d' : 'private_d'))) + '">' + (vis === 'all' ? ic('globe') : '🔒') + ' ' + esc(t('chm.vis.' + vis)) + '</button>';
  }
  // 곡 찾기 (R-STU2 ④) — 브라우저 안에서만, 요청 0. 앨범 거르기와 함께
  function applyFind() {
    var q = F.q.trim().toLowerCase(), n = 0;
    document.querySelectorAll('.stu-trks .stu-trk[data-q]').forEach(function (r) { var on = !q || r.getAttribute('data-q').indexOf(q) >= 0; r.hidden = !on; if (on) n++; });
    var no = document.querySelector('.stu-none'); if (no) no.hidden = !q || n > 0;
  }

  // ── 곡 줄 작은 창: 장르 · 분위기 · 언어 · 앨범 ──
  function genreHtml(g) {
    var main = g[0];
    var chip = function (k, on, act) { return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-sx="' + act + '" data-g="' + esc(k) + '">' + esc(A.gName(k)) + '</button>'; };
    var subs = main && A.S.gIdx[main] ? A.S.gIdx[main].subs : [];
    return '<p class="pop-h">' + esc(t('studio.genre')) + '</p><div class="stu-chips">' + A.S.mains.map(function (k) { return chip(k, k === main, 'g-main'); }).join('') + '</div>' +
      '<p class="pop-h">' + esc(t('studio.sub_more')) + '</p><div class="stu-chips">' + (subs.map(function (k) { return chip(k, g.slice(1).indexOf(k) >= 0, 'g-sub'); }).join('') || '<span class="muted">—</span>') + '</div>';
  }
  function mainOf(k) { var g = A.S.gIdx[k]; return g ? g.main : ''; }
  function genrePop(btn, tids) {
    var x = trackOf(tids[0]); if (!x) return;
    var g = (x.genres || []).slice(), main = A.S.mains.indexOf(g[0]) >= 0 ? g[0] : (mainOf(g[0]) || A.S.mains[0]);
    var cur = [main].concat(g.filter(function (k) { return k !== main; })).slice(0, 3);
    var p = openPop(btn, genreHtml(cur), 'stu-pop-g'); if (!p) return;
    p.dataset.tids = tids.join(','); p.dataset.g = JSON.stringify(cur); p.dataset.g0 = JSON.stringify(x.genres || []);
  }
  function moodPop(btn, tids) {
    var x = trackOf(tids[0]), mf = moodField(); if (!x || !mf) return;
    var cur = x.ext && Array.isArray(x.ext.mood) ? x.ext.mood : [], max = mf.max_select || 2;
    var p = openPop(btn, '<p class="pop-h">' + esc(t('studio.mood')) + ' <span class="muted">≤ ' + max + '</span></p><div class="stu-chips">' + mf.options.map(function (o) {
      return '<button type="button" class="chip' + (cur.indexOf(o.key) >= 0 ? ' on' : '') + '" data-sx="m-opt" data-m="' + esc(o.key) + '">' + esc(A.fLabel(o.label, o.key)) + '</button>';
    }).join('') + '</div>', 'stu-pop-g'); if (!p) return;
    p.dataset.tids = tids.join(','); p.dataset.m = JSON.stringify(cur); p.dataset.m0 = JSON.stringify(cur); p.dataset.max = String(max);
  }
  // (R-STU2 ②) 곡 언어 — 2개까지 (연주곡 zxx 는 혼자)
  function langPop(btn, tids) {
    var x = trackOf(tids[0]); if (!x) return;
    var cur = (x.langs || []).slice();
    var p = openPop(btn, '<p class="pop-h">' + esc(t('studio.lang')) + ' <span class="muted">≤ 2</span></p><label class="stu-search sm">' + ic('search') + '<input type="search" data-sxin="lq" placeholder="' + esc(t('studio.lang')) + '" spellcheck="false"></label>' +
      '<div class="stu-chips stu-langs">' + (A.S.songLangs || []).map(function (l) {
        return '<button type="button" class="chip' + (cur.indexOf(l.code) >= 0 ? ' on' : '') + '" data-sx="l-opt" data-l="' + esc(l.code) + '" data-q="' + esc((A.langName(l.code) + ' ' + langShort(l.code) + ' ' + l.code).toLowerCase()) + '">' + esc(A.langName(l.code)) + '</button>';
      }).join('') + '</div>', 'stu-pop-g stu-pop-l'); if (!p) return;
    p.dataset.tids = tids.join(','); p.dataset.l = JSON.stringify(cur); p.dataset.l0 = JSON.stringify(cur);
    var f = p.querySelector('input'); if (f) setTimeout(function () { f.focus(); }, 0);
  }
  function albumPop(btn, tids) {
    var cur = tids.length === 1 ? ((albumsOfTrack(tids[0])[0] || {}).id || '') : null;
    var list = albums().slice().sort(byNew);
    var p = openPop(btn, '<p class="pop-h">' + esc(t('studio.album')) + '</p><button type="button" class="pop-i' + (cur === '' ? ' has' : '') + '" data-sx="pick-alb" data-al=""><span class="clip">' + esc(t('studio.no_album')) + '</span></button>' +
      '<div class="stu-pop-scroll">' + list.map(function (a) { return '<button type="button" class="pop-i' + (cur === a.id ? ' has' : '') + '" data-sx="pick-alb" data-al="' + esc(a.id) + '"><span class="clip">' + esc(a.title) + '</span><span class="n">' + a.track_ids.length + '</span></button>'; }).join('') + '</div><hr>' +
      '<button type="button" class="pop-i" data-sx="alb-new">' + ic('plus') + '<span>' + esc(t('studio.alb_new')) + '</span></button>'); if (!p) return;
    p.dataset.tids = tids.join(',');
  }
  // 장르·분위기·언어 작은 창을 닫을 때 바뀐 것만 저장 (칸마다 바로) — 여러 곡이면 고른 곡 모두
  function flushPop() {
    var p = pop; if (!p) return Promise.resolve();
    closePop();
    var tids = (p.dataset.tids || '').split(',').filter(Boolean); if (!tids.length) return Promise.resolve();
    var body = null;
    if (p.dataset.g && p.dataset.g !== p.dataset.g0) body = { genres: JSON.parse(p.dataset.g) };
    if (p.dataset.m && p.dataset.m !== p.dataset.m0) { var m = JSON.parse(p.dataset.m); body = { ext: { mood: m.length ? m : null } }; }
    if (p.dataset.l && p.dataset.l !== p.dataset.l0) { var l = JSON.parse(p.dataset.l); body = { langs: l.length ? l : null }; }
    if (p.dataset.v !== undefined && (p.dataset.v !== p.dataset.v0 || p.dataset.b !== p.dataset.b0)) {   // (BGM-SEARCH)
      var bb = {}, nv = JSON.parse(p.dataset.v), nb = JSON.parse(p.dataset.b);
      if (p.dataset.v !== p.dataset.v0 && nv !== null) bb.vocal = nv || null;
      if (p.dataset.b !== p.dataset.b0 && nb !== null) bb.bgm_off = nb;
      if (!Object.keys(bb).length) return Promise.resolve();
      if (tids.length === 1) body = bb;
      else {   // 여러 곡 = 한 번에(db 1번 + catalog 1번)
        bb.track_ids = tids;
        return A.api('POST', '/api/admin/bgm', bb).then(function () { return A.reload(); }).then(function () { A.toast(t('studio.saved')); }, toastErr);
      }
    }
    if (!body) return Promise.resolve();
    var chain = Promise.resolve(true);
    tids.forEach(function (id) { chain = chain.then(function (ok) { return ok && A.api('PATCH', '/api/admin/tracks/' + encodeURIComponent(id), body).then(function (r) { patchTrack(r.track); return true; }, function (e) { toastErr(e); return false; }); }); });
    return chain.then(function () { redraw(); A.toast(t('studio.saved')); });
  }
  // (BGM-SEARCH 3.78.0) 보컬 고르기(하나) + 「이 곡은 배경음악 허락에서 빼기」(채널이 허락을 켰을 때만) — 닫을 때 저장(flushPop)
  var VOCALS = ['', 'f', 'm', 'duet', 'inst'];
  function vocalHtml(v, off) {
    var on = S().site.bgm_ok === true;
    return '<p class="pop-h">' + esc(t('vocal.label')) + '</p><div class="stu-chips">' + VOCALS.map(function (k) {
      return '<button type="button" class="chip' + (k === v ? ' on' : '') + '" data-sx="v-opt" data-v="' + k + '">' + esc(t(k ? 'vocal.' + k : 'vocal.none')) + '</button>';
    }).join('') + '</div>' +
      (on ? '<p class="pop-h">' + esc(t('bgm.card.title')) + '</p><div class="stu-chips"><button type="button" class="chip' + (off ? ' on' : '') + '" data-sx="b-off">' + esc(t('bgm.track.off')) + '</button></div>' : '');
  }
  function vocalPop(btn, tids) {
    var x = trackOf(tids[0]); if (!x) return;
    var v = tids.length > 1 ? null : (x.vocal || ''), off = tids.length > 1 ? null : !!x.bgm_off;   // 여러 곡 = 처음엔 아무것도 안 고름
    var p = openPop(btn, vocalHtml(v, off), 'stu-pop-vocal'); if (!p) return;
    p.dataset.tids = tids.join(',');
    p.dataset.v = p.dataset.v0 = JSON.stringify(v); p.dataset.b = p.dataset.b0 = JSON.stringify(off);
  }
  function morePop(btn, id) {
    var p = openPop(btn, '<button type="button" class="pop-i" data-sx="prm">✦ <span>' + esc(t('prm.h')) + '</span></button>' +
      '<button type="button" class="pop-i" data-sx="vocal-pop">🎤 <span>' + esc(t('bgm.track.menu')) + '</span></button>' +
      '<button type="button" class="pop-i danger" data-sx="t-del">🗑 <span>' + esc(t('chm.del')) + '</span></button>'); if (!p) return;
    p.dataset.tids = id;
  }

  // ── 곡 1개 = 앨범 1개 (3.68.0 PATCH {album_id} — 한 번에) ──
  function setAlbum(tids, to) {
    var target = to ? albumOf(to) : null;
    if (target) {
      var add = tids.filter(function (x) { return target.track_ids.indexOf(x) < 0; });
      if (target.track_ids.length + add.length > ALB_MAX) { A.toast(t('studio.alb_full', { n: ALB_MAX }), true); return Promise.resolve(false); }
    }
    var chain = Promise.resolve(true);
    tids.forEach(function (id) {
      chain = chain.then(function (ok) { return ok && A.api('PATCH', '/api/admin/tracks/' + encodeURIComponent(id), { album_id: to || null }).then(function () { return true; }, function (e) { toastErr(e); return false; }); });
    });
    return chain.then(function (ok) { return A.reload().then(function () { if (ok) A.toast(t('studio.saved')); return ok; }); });
  }
  function delTracks(tids) {
    var one = tids.length === 1 ? trackOf(tids[0]) : null;
    // (웹) 피씨판 chm.del_b 는 「이 PC 파일은 남아요」가 붙어 있어 쓰지 않음
    if (!confirm((one ? t('studio.alb_del_h', { t: one.title }) : t('studio.del_n', { n: tids.length })) + '\n' + t('studio.del_b'))) return;
    var chain = Promise.resolve(true);
    tids.forEach(function (id) { chain = chain.then(function (ok) { return ok && A.api('DELETE', '/api/admin/tracks/' + encodeURIComponent(id)).then(function () { delete SEL[id]; return true; }, function (e) { toastErr(e); return false; }); }); });
    chain.then(function () { if (pv.id && tids.indexOf(pv.id) >= 0) stopPlay(); return A.reload(); });
  }

  // ── 재생: 그림을 누르면 재생/멈춤 (비공개 곡도 — 주인 세션) ──
  function stopPlay() { if (pv.audio) pv.audio.pause(); pv = { audio: null, id: null }; }
  function togglePlay(id) {
    if (pv.id === id) { stopPlay(); redraw(); return; }
    stopPlay();
    var x = trackOf(id); if (!x || !x.has_audio) { A.toast(t('chm.no_audio'), true); return; }
    pv = { audio: new Audio('/a/' + encodeURIComponent(id)), id: id };
    pv.audio.onended = function () { stopPlay(); redraw(); };
    pv.audio.onerror = function () { A.toast(t('chm.no_audio'), true); stopPlay(); redraw(); };
    pv.audio.play().catch(function () {});
    redraw();
  }

  // ── 제목 바로 고치기 (Enter 저장 · Esc 취소) ──
  function titleEdit(span, kind) {
    var id = span.getAttribute('data-id'), x = kind === 'album' ? albumOf(id) : trackOf(id); if (!x) return;
    var inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'stu-title-in'; inp.maxLength = 100; inp.value = x.title; inp.setAttribute('aria-label', t('studio.rename'));
    span.replaceWith(inp); inp.focus(); inp.select();
    var done = false;
    var fin = function (keep) {
      if (done) return; done = true;
      var nv = inp.value.trim();
      if (!keep || !nv || nv === x.title) { redraw(); return; }
      if (kind === 'album') patchA(id, { title: nv.slice(0, 100) }).then(function () { redraw(); A.toast(t('studio.saved')); });
      else patchT(id, { title: nv.slice(0, 100) }).then(function (ok) { if (ok && A.renameNote) A.renameNote(); });   // (RENAME-NOTE 3.79.0)
    };
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); fin(true); } else if (e.key === 'Escape') { e.preventDefault(); fin(false); } });
    inp.addEventListener('blur', function () { fin(true); });
  }

  // ── 그림 (곡 그림 · 앨범 그림): 큰 것(?s=l) → 작은 것(X-Aml-Large) — 피씨판과 같은 순서 ──
  function putPair(base, blob, big) {
    var first = big ? A.api('PUT', base + '?s=l', big, 'image/webp').then(function (r) { return (r.large && r.large.v) || ''; }, function () { return ''; }) : Promise.resolve('');
    return first.then(function (v) { return A.api('PUT', base, blob, { type: 'image/webp', headers: { 'X-Aml-Large': v } }); });
  }
  function trackImg(id) {
    A.pickImage('track', function (blob, big) {
      return putPair('/api/admin/tracks/' + encodeURIComponent(id) + '/image', blob, big).then(function (r) { patchTrack(r.track); redraw(); A.toast(t('studio.saved')); });
    });
  }
  function coverImg(id) {
    A.pickImage('cover', function (blob, big) {
      return putPair('/api/admin/albums/' + encodeURIComponent(id) + '/cover', blob, big).then(function (r) { patchAlbum(r.album); redraw(); A.toast(t('studio.saved')); });
    });
  }

  // ── 가사·자막 (쓰기 · 파일 · 내려받기 · 지우기). 글·LRC → SRT 로 바꿔서 같은 자리에 덮어씀(옛 파일 없어짐) ──
  function ts(x) { var ms = Math.max(0, Math.round(x * 1000)); var p2 = function (n, k) { return String(n).padStart(k || 2, '0'); }; return p2(Math.floor(ms / 3600000)) + ':' + p2(Math.floor(ms / 60000) % 60) + ':' + p2(Math.floor(ms / 1000) % 60) + ',' + p2(ms % 1000, 3); }
  function lrcToSrt(s, dur) {
    var L = [];
    s.split('\n').forEach(function (line) {
      var re = /\[(\d+):(\d+(?:\.\d+)?)\]/g, m, at = [], last = 0;
      while ((m = re.exec(line))) { at.push(+m[1] * 60 + +m[2]); last = re.lastIndex; }
      var txt = line.slice(last).trim();
      if (at.length && txt) at.forEach(function (a) { L.push([a, txt]); });
    });
    if (!L.length) return '';
    L.sort(function (a, b) { return a[0] - b[0]; });
    return L.map(function (x, i) { var end = i + 1 < L.length ? L[i + 1][0] - 0.05 : Math.max(x[0] + 3, Number(dur) || x[0] + 4); return (i + 1) + '\n' + ts(x[0]) + ' --> ' + ts(Math.max(x[0] + 0.5, end)) + '\n' + x[1] + '\n'; }).join('\n');
  }
  function toSrt(text, dur) {
    var s = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
    if (!s) return '';
    if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/.test(s)) return s + '\n';
    if (/^\[\d+:\d+(?:\.\d+)?\]/m.test(s)) { var r = lrcToSrt(s, dur); if (r) return r; }
    var lines = s.split('\n').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 400);
    var total = Math.max(30, Math.min(900, Number(dur) || 180)), step = total / lines.length;
    return lines.map(function (l, i) { return (i + 1) + '\n' + ts(i * step) + ' --> ' + ts(Math.max(i * step + 0.5, (i + 1) * step - 0.05)) + '\n' + l + '\n'; }).join('\n');
  }
  function lyricsModal(id) {
    var x = trackOf(id); if (!x) return;
    var m = openModal('<h3 class="clip">' + esc(t('studio.lyrics')) + ' · ' + esc(x.title) + '</h3>' +
      '<div class="stu-lydrop" data-sx="ly-pick" data-drop="lyrics" role="button" tabindex="0">⬆ <span>' + esc(t('studio.ly_drop')) + '</span></div>' +
      '<textarea class="stu-lyt" rows="12" spellcheck="false" placeholder="' + esc(t('studio.ly_ph')) + '"></textarea>' +
      '<div class="row stu-btns">' + (x.lyrics_v ? '<button type="button" class="small" data-sx="ly-dl">⬇ ' + esc(t('studio.ly_dl')) + '</button><button type="button" class="small danger" data-sx="ly-del">' + esc(t('chm.del')) + '</button>' : '') +
      '<span class="grow"></span><button type="button" data-sx="m-close">' + esc(t('btn.cancel')) + '</button><button type="button" class="primary" data-sx="ly-save">' + esc(t('chm.save')) + '</button></div>', 'stu-lybox');
    m.dataset.tid = id;
    if (x.lyrics_v) {
      var ta = m.querySelector('.stu-lyt'); ta.disabled = true;
      fetch('/l/' + encodeURIComponent(id) + '?v=' + x.lyrics_v, { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).catch(function () { return ''; }).then(function (s) {
        if (modal !== m) return; ta.disabled = false; ta.value = String(s || '').replace(/^﻿/, ''); ta.dataset.orig = ta.value;
      });
    }
  }
  function lyricsSet(id, text) {
    var x = trackOf(id); if (!x) return Promise.resolve();
    var srt = toSrt(text, x.duration);
    if (!srt) { A.toast(t('studio.ly_empty'), true); return Promise.resolve(); }
    return A.api('PUT', '/api/admin/tracks/' + encodeURIComponent(id) + '/lyrics', new Blob([srt], { type: 'text/plain' }), 'text/plain; charset=utf-8')
      .then(function (r) { patchTrack(r.track); closeModal(); redraw(); A.toast(t('studio.saved')); }, toastErr);
  }
  function readText(file) { return new Promise(function (ok) { var fr = new FileReader(); fr.onload = function () { ok(String(fr.result || '')); }; fr.onerror = function () { ok(''); }; fr.readAsText(file); }); }
  function lyricsFile(id, file) {
    if (!/\.(srt|lrc|txt)$/i.test(file.name) || file.size > 200 * 1024) { A.toast(t('studio.e.lyr_type'), true); return; }
    readText(file).then(function (s) { lyricsSet(id, s); });
  }

  // ── 프롬프트 (⋯ › 프롬프트) ──
  function promptModal(id) {
    var x = trackOf(id); if (!x) return;
    var m = openModal('<h3 class="clip">' + esc(t('prm.h')) + ' · ' + esc(x.title) + '</h3><textarea class="stu-prm" rows="8" maxlength="3000" placeholder="' + esc(t('prm.ph')) + '" disabled></textarea>' +
      '<label class="check"><input type="checkbox" class="stu-prmpub" checked> ' + esc(t('prm.public')) + '</label>' +
      '<div class="row stu-btns"><span class="grow"></span><button type="button" data-sx="m-close">' + esc(t('btn.cancel')) + '</button><button type="button" class="primary" data-sx="prm-save">' + esc(t('chm.save')) + '</button></div>', 'stu-prmbox');
    m.dataset.tid = id;
    A.api('GET', '/api/admin/tracks/' + encodeURIComponent(id) + '/prompt').then(function (r) {
      if (modal !== m) return;
      var ta = m.querySelector('.stu-prm'); ta.disabled = false; ta.value = r.text || ''; m.querySelector('.stu-prmpub').checked = r.public !== false;
    }, function () { if (modal === m) m.querySelector('.stu-prm').disabled = false; });
  }
  function promptSave() {
    var m = modal; if (!m) return;
    var id = m.dataset.tid, text = m.querySelector('.stu-prm').value.trim(), pub = m.querySelector('.stu-prmpub').checked;
    var p = text ? A.api('PUT', '/api/admin/tracks/' + encodeURIComponent(id) + '/prompt', { text: text, public: pub }) : A.api('DELETE', '/api/admin/tracks/' + encodeURIComponent(id) + '/prompt');
    p.then(function (r) { if (r.track) patchTrack(r.track); closeModal(); A.toast(t('studio.saved')); }, toastErr);
  }

  // ── 여러 앨범에 든 곡 정리 (기본 = 처음 넣은 앨범, 지우는 것 없음) ──
  function multiModal() {
    var list = multiAlb();
    openModal('<h3>' + esc(t('studio.multi_h')) + '</h3><p class="muted">' + esc(t('studio.multi_b')) + '</p><div class="stu-multi">' + list.map(function (x) {
      var als = albumsOfTrack(x.id).slice().sort(function (p, q) { return String(p.created_at || '').localeCompare(String(q.created_at || '')); });
      return '<div class="stu-mrow"><b class="clip">' + esc(x.title) + '</b><select data-tid="' + esc(x.id) + '">' + als.map(function (a, i) { return '<option value="' + esc(a.id) + '"' + (i ? '' : ' selected') + '>' + esc(a.title) + '</option>'; }).join('') + '</select></div>';
    }).join('') + '</div><div class="row stu-btns"><span class="grow"></span><button type="button" data-sx="m-close">' + esc(t('btn.cancel')) + '</button><button type="button" class="primary" data-sx="multi-go">' + esc(t('studio.multi_fix')) + '</button></div>', 'stu-multibox');
  }
  function multiGo() {
    var keep = {}; modal.querySelectorAll('select[data-tid]').forEach(function (s) { keep[s.getAttribute('data-tid')] = s.value; });
    closeModal();
    var chain = Promise.resolve(true);
    Object.keys(keep).forEach(function (id) { chain = chain.then(function (ok) { return ok && A.api('PATCH', '/api/admin/tracks/' + encodeURIComponent(id), { album_id: keep[id] }).then(function () { return true; }, function (e) { toastErr(e); return false; }); }); });
    chain.then(function () { return A.reload(); }).then(function () { A.toast(t('studio.saved')); });
  }

  // ═════════ 올리기 (끌어다 놓기 · 파일 고르기) ═════════
  // 파일 이름 읽기 = admin.js tagRead(새 TITLE-CODE 모양 먼저 → 옛 괄호 모양). 피씨판 titlecode.js 와 같은 답(시험표 dev/titlecode-cases.json)
  function readName(file) {
    var r = A.tagRead(file.name, A.tagCx(), 'file') || {};
    var title = String(r.title || file.name.replace(/\.[^.]+$/, '')).trim().slice(0, 100) || file.name.slice(0, 100);
    var g = r.tag && r.main ? [r.main].concat(r.subs || []).slice(0, 3) : [];
    return { title: title, genres: g, moods: r.tag ? (r.moods || []) : [], langs: r.tag ? (r.langs || []) : [] };
  }
  function base(n) { return String(n || '').replace(/\.[^.]+$/, '').toLowerCase(); }
  function takeFiles(list) {
    var all = Array.prototype.slice.call(list || []);
    var audio = all.filter(function (f) { return /\.(wav|wave|mp3)$/i.test(f.name); }).slice(0, 50);
    if (!audio.length) { A.toast(t('studio.e.type'), true); return; }
    var side = all.filter(function (f) { return /\.(jpe?g|png|webp|srt|lrc)$/i.test(f.name); });
    var items = audio.map(function (f) {
      var r = readName(f), b = base(f.name);
      return { file: f, title: r.title, genres: r.genres, moods: r.moods, langs: r.langs,
        img: side.filter(function (s) { return base(s.name) === b && /\.(jpe?g|png|webp)$/i.test(s.name); })[0] || null,
        lyr: side.filter(function (s) { return base(s.name) === b && /\.(srt|lrc)$/i.test(s.name); })[0] || null };
    });
    var need = items.filter(function (x) { return !x.genres.length; }).length;
    var cnt = {}; tracks().forEach(function (x) { var g = x.genres && x.genres[0]; if (g) cnt[g] = (cnt[g] || 0) + 1; });
    var def = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0] || A.S.mains[0] || 'pop';
    var rightsOk = false; try { rightsOk = localStorage.getItem(A.RIGHTS_KEY) === '1'; } catch (e) { /* */ }
    var m = openModal('<h3>' + esc(t('studio.up_h', { n: items.length })) + '</h3><div class="stu-uplist">' + items.slice(0, 8).map(function (x) {
      return '<div class="clip"><b>' + esc(x.title) + '</b> <span class="muted">' + esc([x.genres.map(A.gName).join(' · '), x.moods.map(moodLabel).join(' · '), x.langs.map(langShort).join(' · ')].filter(Boolean).join(' / ')) + (x.img ? ' 🖼' : '') + (x.lyr ? ' 💬' : '') + '</span></div>';
    }).join('') + (items.length > 8 ? '<div class="muted">+' + (items.length - 8) + '</div>' : '') + '</div>' +
      (need ? field(t('studio.up_genre', { n: need }), '<select data-k="g">' + A.S.mains.map(function (g) { return '<option value="' + esc(g) + '"' + (g === def ? ' selected' : '') + '>' + esc(A.gName(g)) + '</option>'; }).join('') + '</select>') : '') +
      (rightsOk ? '' : '<label class="check"><input type="checkbox" data-k="rights"> ' + esc(t('rights.check')) + '</label>') +
      '<div class="row stu-btns"><span class="grow"></span><button type="button" data-sx="m-close">' + esc(t('btn.cancel')) + '</button><button type="button" class="primary" data-sx="up-go" autofocus>' + esc(t('studio.up_go')) + '</button></div>' +
      '<p class="muted">' + esc(t(items.every(function (x) { return /\.mp3$/i.test(x.file.name); }) ? 'studio.up_mp3_web' : 'studio.up_wav')) + ' ' + esc(t('studio.web_master')) + '</p>', 'stu-upbox');
    m._items = items;
  }
  function upGo() {
    var m = modal; if (!m || !m._items) return;
    var rc = m.querySelector('[data-k="rights"]');
    if (rc && !rc.checked) { A.toast(t('rights.need'), true); rc.focus(); return; }
    if (rc) { try { localStorage.setItem(A.RIGHTS_KEY, '1'); } catch (e) { /* 이번만 */ } }
    var g = (m.querySelector('[data-k="g"]') || {}).value || '';
    var items = m._items.map(function (x, i) { return { key: 'u' + Date.now().toString(36) + i, file: x.file, img: x.img, lyr: x.lyr, title: x.title, genres: x.genres.length ? x.genres : [g], langs: x.langs, moods: x.moods }; });
    closeModal();
    A.ownerVerify().then(function (ok) {
      if (!ok) return;
      items.forEach(function (x) { UP.push({ key: x.key, name: x.title, step: 'wait', pct: 0 }); });
      RUN = { n: items.length, done: 0, fin: false };
      redraw();
      upRun(items);
    });
  }
  function upStep(key, step, extra) {
    var u = UP.filter(function (x) { return x.key === key; })[0]; if (!u) return;
    var changed = u.step !== step;
    u.step = step; if (extra) Object.keys(extra).forEach(function (k) { u[k] = extra[k]; });
    upPaint(changed);
  }
  function upPaint(full) {
    if (A.S.tab !== 'songs' || !document.querySelector('.stu-songs')) return;
    var ae = document.activeElement;
    var typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.closest('.stu') && ae.type !== 'checkbox';
    if (full && !pop && !modal && !typing && document.querySelectorAll('[data-upkey]').length === UP.length) { paintProgress(); return; }   // 같은 줄들이면 그 자리에서
    if (full && !pop && !modal && !typing) { redraw(); return; }
    paintProgress();
  }
  function imgFiles(file) {   // 옆에 둔 같은 이름 그림 → 작은 100px(50KB) + 큰 800px(200KB) — 가운데 정사각 자르기
    return new Promise(function (ok) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var s = Math.min(img.naturalWidth, img.naturalHeight), sx = (img.naturalWidth - s) / 2, sy = (img.naturalHeight - s) / 2;
        var make = function (px) { var cv = document.createElement('canvas'); cv.width = cv.height = px; cv.getContext('2d').drawImage(img, sx, sy, s, s, 0, 0, px, px); return cv; };
        var big = s >= 200 ? make(Math.min(800, s)) : null;
        A.toWebp(make(100), 50).then(function (small) {
          return (big ? A.toWebp(big, 200).catch(function () { return null; }) : Promise.resolve(null)).then(function (lg) { URL.revokeObjectURL(url); ok({ small: small, big: lg }); });
        }, function () { URL.revokeObjectURL(url); ok(null); });
      };
      img.onerror = function () { URL.revokeObjectURL(url); ok(null); };
      img.src = url;
    });
  }
  function upRun(items) {
    var ok = 0, chain = Promise.resolve();
    items.forEach(function (it) {
      chain = chain.then(function () {
        upStep(it.key, /\.wave?$/i.test(it.file.name) ? 'prepare' : 'upload');
        return A.checkAudio(it.file, function (p) { upStep(it.key, 'prepare', { pct: p }); }).then(function (c) {
          if (c.err) throw { text: c.err };
          upStep(it.key, 'upload', { pct: 0 });
          var body = { title: it.title, genres: it.genres, duration: c.duration };
          if (it.langs && it.langs.length) body.langs = it.langs.slice(0, 2);
          if (it.moods && it.moods.length && moodField()) body.ext = { mood: it.moods };
          var ai = A.aiPick(); if (ai) body.ai_tool = ai;
          return A.api('POST', '/api/admin/tracks?defer=1', body).then(function (r) {
            var id = r.track.id, f = c.blob || it.file;
            upStep(it.key, 'audio', { pct: 0 });
            return A.putAudio(id, f, c.type, true, function (l) { upStep(it.key, 'audio', { pct: Math.min(99, l / f.size * 100) }); }).then(function () { return id; });
          });
        }).then(function (id) {
          var side = Promise.resolve();
          if (it.img) side = side.then(function () { return imgFiles(it.img); }).then(function (p) { return p && putPair('/api/admin/tracks/' + encodeURIComponent(id) + '/image', p.small, p.big); }).catch(function () { /* 그림 없이 */ });
          if (it.lyr) side = side.then(function () { return readText(it.lyr); }).then(function (s) { var srt = toSrt(s, 0); return srt && A.api('PUT', '/api/admin/tracks/' + encodeURIComponent(id) + '/lyrics', new Blob([srt], { type: 'text/plain' }), 'text/plain; charset=utf-8'); }).catch(function () { /* 가사 없이 */ });
          upStep(it.key, 'side');
          return side.then(function () { ok++; UP = UP.filter(function (u) { return u.key !== it.key; }); RUN.done++; upPaint(true); });
        }).catch(function (e) { RUN.done++; upStep(it.key, 'fail', { error: errText(e) }); });
      });
    });
    chain.then(function () { RUN.fin = true; upPaint(true); return ok ? A.api('POST', '/api/admin/commit').catch(function () { /* 다음 저장 때 */ }) : null; })
      .then(function () { RUN = null; return A.reload(); })
      .then(function () { if (ok) A.toast(t('studio.up_done', { n: ok })); });
  }
  function pickAudio() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = true; inp.accept = '.wav,.wave,.mp3,.jpg,.jpeg,.png,.webp,.srt,.lrc,audio/wav,audio/mpeg';
    inp.addEventListener('change', function () { if (inp.files && inp.files.length) takeFiles(inp.files); });
    inp.click();
  }
  function tipModal() {
    openModal('<h3>💡 ' + esc(t('studio.tip')) + '</h3><p>' + esc(t('studio.tip_b')) + '</p><pre class="stu-ex">' + esc(t('studio.tip_ex_code')) + '</pre>' +
      '<p class="muted">' + esc(t('studio.tip_more')) + '</p><p class="row"><a class="btn small" href="' + esc(A.guideFile()) + '" target="_blank" rel="noopener" download>' + esc(t('upguide.dl')) + ' ↓</a>' +
      '<a class="muted" href="' + esc(A.guidePage()) + '" target="_blank" rel="noopener">' + esc(t('upguide.more')) + ' ↗</a></p>' +
      '<div class="row stu-btns"><span class="grow"></span><button type="button" class="primary" data-sx="m-close">OK</button></div>', 'stu-tipbox');
  }

  // ═════════ [앨범] 탭 (R-STU2 ③) — 곡 탭처럼 목록형 ═════════
  function albumsTab() {
    var list = albums().slice().sort(byNew);
    var rows = list.map(albumRow).join('');
    return '<section class="card stu stu-albums"><div class="stu-albbar"><b>' + esc(t('studio.tab.albums')) + '</b> <span class="muted">' + list.length + '</span><span class="grow"></span>' +
      '<button type="button" class="small primary" data-sx="alb-new">' + ic('plus') + ' ' + esc(t('studio.alb_new')) + '</button></div>' +
      '<p class="muted">' + esc(t('studio.alb_rule', { min: ALB_PUB_MIN, max: ALB_MAX })) + ' ' + esc(t('studio.alb_one')) + '</p>' +
      '<div class="stu-albs">' + (rows || '<p class="muted stu-empty">' + esc(t('studio.no_albums')) + '</p>') + '</div></section>';
  }
  function albumRow(a) {
    var cov = coverUrl(a), vis = visOf(a), n = a.track_ids.length, open = F.open === a.id;
    var order = open ? '<div class="stu-order" data-al="' + esc(a.id) + '">' + a.track_ids.map(trackOf).filter(Boolean).map(function (x, i) {
      return '<div class="stu-ord" draggable="true" data-id="' + esc(x.id) + '"><span class="grip">⋮⋮</span><span class="n">' + (i + 1) + '</span><span class="clip">' + esc(x.title) + '</span></div>';
    }).join('') + (n ? '' : '<p class="muted">' + esc(t('studio.no_songs')) + '</p>') + '</div>' : '';
    return '<div class="stu-alb" data-al="' + esc(a.id) + '">' +
      '<span class="stu-cov" data-sx="cov" data-id="' + esc(a.id) + '" data-drop="cover" role="button" tabindex="0" title="' + esc(t('studio.prof_tip')) + '">' + (cov ? '<img src="' + esc(cov) + '" alt="" loading="lazy">' : ic('album')) + '</span>' +
      '<div class="stu-alb-m"><span class="stu-title clip" data-sx="a-title" data-id="' + esc(a.id) + '" title="' + esc(t('studio.rename')) + '" role="button" tabindex="0">' + esc(a.title) + '</span>' +
        '<input type="text" class="stu-desc" data-sxin="a-desc" data-id="' + esc(a.id) + '" maxlength="' + DESC_MAX + '" value="' + esc(a.desc || '') + '" placeholder="' + esc(t('studio.alb_desc')) + '" aria-label="' + esc(t('studio.alb_desc')) + '"></div>' +
      '<select class="stu-sel" data-sxin="a-lang" data-id="' + esc(a.id) + '" aria-label="' + esc(t('studio.lang')) + '"><option value="">' + esc(t('studio.lang')) + ' —</option>' +
        (A.S.songLangs || []).map(function (l) { return '<option value="' + esc(l.code) + '"' + (l.code === a.lang ? ' selected' : '') + '>' + esc(A.langName(l.code)) + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="small stu-dd' + (open ? ' on' : '') + '" data-sx="a-order" data-id="' + esc(a.id) + '">' + esc(t('studio.order')) + ' · ' + esc(t('studio.alb_n', { n: n, max: ALB_MAX })) + ' ' + (open ? '▴' : '▾') + '</button>' +
      visBtn('a-vis', a.id, vis) +
      '<button type="button" class="small danger" data-sx="a-del" data-id="' + esc(a.id) + '">' + esc(t('chm.del')) + '</button>' + order + '</div>';
  }
  function albumNew(tids) {
    var name = (prompt(t('studio.alb_name'), '') || '').trim().slice(0, 100);
    if (!name) return;
    A.api('POST', '/api/admin/albums', { title: name, track_ids: [], vis: 'private' }).then(function (r) {
      patchAlbum(r.album);
      if (tids && tids.length) return setAlbum(tids, r.album.id);
      return A.reload();
    }, toastErr);
  }
  function saveOrder(box) {
    var id = box.getAttribute('data-al'), a = albumOf(id); if (!a) return;
    var ord = Array.prototype.map.call(box.querySelectorAll('.stu-ord'), function (x) { return x.getAttribute('data-id'); });
    if (JSON.stringify(ord) === JSON.stringify(a.track_ids)) return;
    patchA(id, { order: ord }).then(function (al) { if (al) { redraw(); A.toast(t('studio.saved')); } });
  }

  // ═════════ 이벤트 ═════════
  function inStu(el) { return el && el.closest && (el.closest('.stu') || el.closest('.stu-pop') || el.closest('.stu-modal')); }
  document.addEventListener('mousedown', function (e) {
    if (pop && !e.target.closest('.stu-pop') && e.target.closest('[data-sx]') !== popBtn) flushPop();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && pop) { flushPop(); return; }
    if (e.key === 'Escape' && modal) { closeModal(); return; }
    var r = e.target.closest && e.target.closest('[role="button"][data-sx]');
    if (r && (e.key === 'Enter' || e.key === ' ') && !e.target.matches('input,textarea,button,select')) { e.preventDefault(); r.click(); }
  }, true);
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-sx]');
    if (!b || !inStu(b) || !A) return;
    e.preventDefault(); e.stopPropagation();
    var a = b.getAttribute('data-sx'), id = b.getAttribute('data-id') || '';
    var ptids = pop && pop.dataset.tids ? pop.dataset.tids.split(',') : [];
    var sel = Object.keys(SEL);
    switch (a) {
      case 'pick': if (e.target.closest('[data-sx="tip"]') === null) pickAudio(); break;
      case 'tip': tipModal(); break;
      case 'up-go': upGo(); break;
      case 'up-x': UP = UP.filter(function (u) { return u.key !== b.getAttribute('data-key'); }); redraw(); break;
      case 'play': if (!e.target.closest('.stu-cam')) togglePlay(id); break;
      case 'timg': trackImg(id); break;
      case 'title': titleEdit(b, 'track'); break;
      case 'genre': genrePop(b, [id]); break;
      case 'mood': moodPop(b, [id]); break;
      case 'lang': langPop(b, [id]); break;
      case 'talb': albumPop(b, [id]); break;
      case 'g-main': { var g = JSON.parse(pop.dataset.g); if (b.getAttribute('data-g') === g[0]) break; var ng = [b.getAttribute('data-g')]; pop.dataset.g = JSON.stringify(ng); pop.innerHTML = genreHtml(ng); break; }   // 큰 장르를 바꾸면 세부는 새로
      case 'g-sub': { var g2 = JSON.parse(pop.dataset.g), k = b.getAttribute('data-g'), i = g2.indexOf(k); if (i > 0) g2.splice(i, 1); else if (g2.length < 3) g2.push(k); else { A.toast(t('studio.max3')); break; } pop.dataset.g = JSON.stringify(g2); b.classList.toggle('on', g2.indexOf(k) >= 0); break; }
      case 'm-opt': { var m = JSON.parse(pop.dataset.m), mk = b.getAttribute('data-m'), mi = m.indexOf(mk); if (mi >= 0) m.splice(mi, 1); else if (m.length < +pop.dataset.max) m.push(mk); else break; pop.dataset.m = JSON.stringify(m); b.classList.toggle('on', m.indexOf(mk) >= 0); break; }
      case 'l-opt': {
        var l = JSON.parse(pop.dataset.l), lc = b.getAttribute('data-l'), li = l.indexOf(lc);
        if (li >= 0) l.splice(li, 1); else if (lc === 'zxx') l = ['zxx']; else { l = l.filter(function (x) { return x !== 'zxx'; }); if (l.length < 2) l.push(lc); else { A.toast(t('studio.max2')); break; } }
        pop.dataset.l = JSON.stringify(l); pop.querySelectorAll('[data-sx="l-opt"]').forEach(function (c) { c.classList.toggle('on', l.indexOf(c.getAttribute('data-l')) >= 0); });
        break;
      }
      case 'pick-alb': closePop(); setAlbum(ptids, b.getAttribute('data-al')); break;
      case 'alb-new': closePop(); albumNew(ptids); break;
      case 'alb-filter': {
        var list = albums().slice().sort(byNew);
        openPop(b, '<button type="button" class="pop-i' + (F.al ? '' : ' has') + '" data-sx="alb-f" data-al=""><span>' + esc(t('studio.all')) + '</span><span class="n">' + tracks().length + '</span></button><hr><div class="stu-pop-scroll">' +
          list.map(function (x) { return '<button type="button" class="pop-i' + (F.al === x.id ? ' has' : '') + '" data-sx="alb-f" data-al="' + esc(x.id) + '"><span class="clip">' + esc(x.title) + '</span><span class="n">' + x.track_ids.length + '</span></button>'; }).join('') + '</div>');
        break;
      }
      case 'alb-f': closePop(); F.al = b.getAttribute('data-al'); redraw(); break;
      case 'lyrics': lyricsModal(id); break;
      case 'ly-pick': { var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.srt,.lrc,.txt'; var tid = modal.dataset.tid; inp.addEventListener('change', function () { if (inp.files[0]) lyricsFile(tid, inp.files[0]); }); inp.click(); break; }
      case 'ly-save': { var ta = modal.querySelector('.stu-lyt'); if (ta.value === (ta.dataset.orig || '')) { closeModal(); break; } if (!ta.value.trim()) { A.toast(t('studio.ly_empty'), true); break; } lyricsSet(modal.dataset.tid, ta.value); break; }
      case 'ly-dl': { var x = trackOf(modal.dataset.tid), an = document.createElement('a'); an.href = '/l/' + encodeURIComponent(modal.dataset.tid) + (x && x.lyrics_v ? '?v=' + x.lyrics_v : ''); an.download = ((x && x.title) || modal.dataset.tid).replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.srt'; document.body.appendChild(an); an.click(); an.remove(); break; }
      case 'ly-del': {
        if (!confirm(t('studio.ly_del_h'))) break;
        var t2 = modal.dataset.tid;
        A.api('DELETE', '/api/admin/tracks/' + encodeURIComponent(t2) + '/lyrics').then(function (r) { patchTrack(r.track); closeModal(); redraw(); }, toastErr);
        break;
      }
      case 'vis': { var tr = trackOf(id); if (tr) patchT(id, { vis: visOf(tr) === 'all' ? 'private' : 'all' }); break; }
      case 'more': morePop(b, id); break;
      case 'prm': closePop(); promptModal(ptids[0]); break;
      case 'vocal-pop': { closePop(); var mb = document.querySelector('.stu [data-sx="more"][data-id="' + ptids[0] + '"]'); if (mb) vocalPop(mb, ptids); break; }   // (BGM-SEARCH)
      case 'v-opt': { var vv = b.getAttribute('data-v'); pop.dataset.v = JSON.stringify(vv); pop.querySelectorAll('[data-sx="v-opt"]').forEach(function (c) { c.classList.toggle('on', c === b); }); break; }
      case 'b-off': { var nb2 = !JSON.parse(pop.dataset.b); pop.dataset.b = JSON.stringify(nb2); b.classList.toggle('on', nb2); break; }
      case 'prm-save': promptSave(); break;
      case 't-del': closePop(); delTracks(ptids); break;
      case 'bulk': {
        var op = b.getAttribute('data-op');
        if (op === 'clear') { SEL = {}; redraw(); break; }
        if (op === 'all' || op === 'private') {
          var ch = Promise.resolve(true);
          sel.forEach(function (sid) { var sx = trackOf(sid); if (sx && visOf(sx) !== op) ch = ch.then(function (okk) { return okk && A.api('PATCH', '/api/admin/tracks/' + encodeURIComponent(sid), { vis: op }).then(function () { return true; }, function (er) { toastErr(er); return false; }); }); });
          ch.then(function () { return A.reload(); });
          break;
        }
        if (op === 'genre') { genrePop(b, sel); break; }
        if (op === 'mood') { moodPop(b, sel); break; }
        if (op === 'lang') { langPop(b, sel); break; }
        if (op === 'vocal') { vocalPop(b, sel); break; }   // (BGM-SEARCH)
        if (op === 'album') { albumPop(b, sel); break; }
        if (op === 'del') delTracks(sel);
        break;
      }
      case 'multi': multiModal(); break;
      case 'multi-go': multiGo(); break;
      case 'm-close': closeModal(); break;
      // 앨범 탭
      case 'cov': coverImg(id); break;
      case 'a-title': titleEdit(b, 'album'); break;
      case 'a-order': F.open = F.open === id ? '' : id; redraw(); break;
      case 'a-vis': {
        var al = albumOf(id); if (!al) break;
        var to = visOf(al) === 'all' ? 'private' : 'all';
        if (to === 'all' && (al.track_ids.length < ALB_PUB_MIN || al.track_ids.length > ALB_MAX)) { A.toast(t('studio.alb_rule', { min: ALB_PUB_MIN, max: ALB_MAX }), true); break; }
        patchA(id, { vis: to }).then(function (r) { if (r) A.reload(); });
        break;
      }
      case 'a-del': {
        var ad = albumOf(id); if (!ad) break;
        if (!confirm(t('studio.alb_del_h', { t: ad.title }) + '\n' + t('studio.alb_del_b'))) break;
        A.api('DELETE', '/api/admin/albums/' + encodeURIComponent(id)).then(function () { if (F.al === id) F.al = ''; return A.reload(); }, toastErr);
        break;
      }
    }
  }, true);
  document.addEventListener('change', function (e) {
    var el = e.target; if (!inStu(el) || !A) return;
    var k = el.getAttribute('data-sxin'), id = el.getAttribute('data-id');
    if (k === 'sel') { if (el.checked) SEL[id] = true; else delete SEL[id]; bulkPaint(); return; }
    if (k === 'a-lang') patchA(id, { lang: el.value || null }).then(function (r) { if (r) saved(el.parentElement); });
    if (k === 'a-desc') { var a = albumOf(id); if (a && el.value.trim() !== (a.desc || '')) patchA(id, { desc: el.value.trim().slice(0, DESC_MAX) }).then(function (r) { if (r) saved(el.parentElement); }); }
  }, true);
  document.addEventListener('input', function (e) {
    var el = e.target; if (!inStu(el)) return;
    var k = el.getAttribute('data-sxin');
    if (k === 'q') { F.q = el.value; applyFind(); }
    if (k === 'lq' && pop) { var q = el.value.trim().toLowerCase(); pop.querySelectorAll('[data-sx="l-opt"]').forEach(function (c) { c.hidden = !!q && c.getAttribute('data-q').indexOf(q) < 0; }); }
  }, true);
  // 끌어다 놓기: [곡] 탭은 화면 아무 곳(음악 파일) · 곡 그림·앨범 그림·가사 칸은 그 칸
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }
  var dropOn = false;
  function dropMark(on) {
    if (on === dropOn) return; dropOn = on;
    var el = document.getElementById('stu-dropall');
    if (on && !el) { el = document.createElement('div'); el.id = 'stu-dropall'; el.className = 'stu-dropall'; el.innerHTML = '<div><b>' + esc(t('studio.drop')) + '</b></div>'; document.body.appendChild(el); }
    if (!on && el) el.remove();
  }
  function stuTab() { return A && A.S.state && (A.S.tab === 'songs' || A.S.tab === 'albums'); }
  document.addEventListener('dragover', function (e) {
    if (!stuTab() || !hasFiles(e)) return;
    var z = e.target.closest && e.target.closest('[data-drop]');
    if (z && z.getAttribute('data-drop') !== 'audio') { e.preventDefault(); dropMark(false); z.classList.add('over'); return; }
    if (A.S.tab === 'songs' && !modal) { e.preventDefault(); dropMark(true); }
  }, true);
  document.addEventListener('dragleave', function (e) {
    var z = e.target.closest && e.target.closest('[data-drop]'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('over');
    if (dropOn && (!e.relatedTarget || e.relatedTarget === document.documentElement)) dropMark(false);
  }, true);
  document.addEventListener('drop', function (e) {
    if (!stuTab() || !hasFiles(e)) return;
    var z = e.target.closest && e.target.closest('[data-drop]');
    e.preventDefault(); dropMark(false);
    if (z) z.classList.remove('over');
    var files = e.dataTransfer.files; if (!files || !files.length) return;
    var kind = z ? z.getAttribute('data-drop') : 'audio';
    if (kind === 'lyrics' && modal) { lyricsFile(modal.dataset.tid, files[0]); return; }
    if (kind === 'timg' || kind === 'cover') {
      var f = files[0]; if (!/^image\//.test(f.type)) { A.toast(t('img.bad_type'), true); return; }
      var host = z.closest('[data-tid]') || z;
      var tid = kind === 'timg' ? host.getAttribute('data-tid') : z.getAttribute('data-id');
      A.editImage(kind === 'timg' ? 'track' : 'cover', f, function (blob, big) {
        var p = kind === 'timg' ? putPair('/api/admin/tracks/' + encodeURIComponent(tid) + '/image', blob, big).then(function (r) { patchTrack(r.track); })
          : putPair('/api/admin/albums/' + encodeURIComponent(tid) + '/cover', blob, big).then(function (r) { patchAlbum(r.album); });
        return p.then(function () { redraw(); A.toast(t('studio.saved')); });
      });
      return;
    }
    if (A.S.tab === 'songs') takeFiles(files);
  }, true);
  // 앨범 곡 순서: 끌어서 바꾸기 → 놓으면 바로 저장
  var ordEl = null;
  document.addEventListener('dragstart', function (e) { var r = e.target.closest && e.target.closest('.stu-ord'); if (r) { ordEl = r; e.dataTransfer.effectAllowed = 'move'; r.classList.add('drag'); } });
  document.addEventListener('dragover', function (e) {
    if (!ordEl) return; var r = e.target.closest && e.target.closest('.stu-ord'); if (!r || r === ordEl || r.parentElement !== ordEl.parentElement) return;
    e.preventDefault(); var bx = r.getBoundingClientRect();
    r.parentElement.insertBefore(ordEl, e.clientY < bx.top + bx.height / 2 ? r : r.nextSibling);
  });
  document.addEventListener('dragend', function () {
    if (!ordEl) return;
    var box = ordEl.parentElement; ordEl.classList.remove('drag'); ordEl = null;
    box.querySelectorAll('.stu-ord .n').forEach(function (n, i) { n.textContent = i + 1; });
    saveOrder(box);
  });

  AML.studio = {
    init: function (helpers) { A = helpers; },
    songs: songsTab,
    albums: albumsTab,
    afterSongs: function () { applyFind(); },
    leave: function () { flushPop(); closeModal(); dropMark(false); stopPlay(); },
    _test: { readName: readName, toSrt: toSrt, F: F, SEL: SEL },
  };
})();
