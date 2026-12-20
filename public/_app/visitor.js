/* public/_app/visitor.js — 방문자 화면 (홈 / 곡 / 메뉴 / 앨범 / 방명록 / SNS / 재생 바)
 * -----------------------------------------------------------------------------
 * - 데이터는 페이지 안의 <script id="aml-data"> 하나만 쓴다. 화면 이동은 해시 주소라 Worker 요청이 없고 재생이 끊기지 않는다.
 *   #/ 홈(앨범 선반 + 최신 곡) · #/tracks 모든 곡 · #/tracks/top 인기순(3-12) · #/m/{메뉴} · #/albums · #/album/{id} · #/gb[/{곡}] · #/links[/{key}]
 * - 재생: <audio src="/a/{id}"> (preload=none). 서버 약속은 /a/ /l/ /api/gb 와 페이지 응답뿐 (Workers·PHP판 공용, 3-9).
 * - 스킨이 꾸밀 수 있는 클래스: docs/스킨규격.md. 기본 모양은 /_app/base.css (+ kit.css).
 * - 3-6 썸네일·비주얼라이저·가사·방명록·광고 / 3-7 SNS #/links / 3-8 확장 항목 칩 .aml-ext
 * - 3-9 새 재생 바(떠 있는 둥근 막대·음량·가사·진행선) + 휴대폰 전체 화면 재생, 머리 영역 {{hero}}의 [전체 재생][섞어 재생],
 *       곡 줄 오른쪽 둥근 버튼(가사·방명록·⋯ 메뉴), 넓은 비주얼라이저(곡 줄 폭 70%), SVG 아이콘 /_app/icons.svg, Pretendard.
 * - 3-12 모든 곡 화면의 [최신순 | 인기순] (.aml-sort) · 인기순 순위 칸 .aml-rank(.aml-rank-n + .aml-mv.is-up|is-down|is-same|is-new).
 *       순위는 page 데이터 D.tracks[].rk·mv (cron 이 하루 1번). 순위가 없으면 버튼도 없다 — 서버 요청 추가 0.
 * - 3-13 홈 = 앨범 선반 → 곡 목록. 곡 목록(홈·#/tracks·#/m/)은 10곡씩 이어 보기: 목록 끝 .aml-load(표시 요소, IntersectionObserver)
 *       + [더 보기] .aml-load-more. 그리는 양만 줄이고 데이터 D 와 재생 대기열(목록 전체)은 그대로. 앨범 상세는 전부.
 * - 3-14 재생 횟수 .aml-plays (곡 줄 .aml-genres 맨 앞): page 데이터 D.tracks[].pl = 아티스트가 방문자에게 보이기를 켠 곡만(서버 요청 +0).
 *       관리자로 로그인했던 브라우저(관리 화면이 남긴 표시 aml_adm — 비밀 없음)만 관리 API(/api/admin/plays, 세션 쿠키)로 모든 곡 숫자를
 *       한 번 받아 .aml-plays.is-admin 으로 덧붙인다. 표시가 없는 일반 방문자는 요청이 하나도 늘지 않는다.
 * - 3-18 [최신순 | 인기순] 을 모든 곡 목록(홈 · #/tracks · #/m/)에. 인기순 = 사이트 누적 재생 순 — page 데이터 D.tracks[].po
 *       (1,2,3… 순서값만, 숫자 아님 → 아티스트가 숨긴 재생 횟수가 새지 않는다). po 없는 곡(0회)은 맨 아래 최신순. 순위 번호·▲▼ 없음.
 *       고른 정렬은 주소 끝 /top (#/top · #/tracks/top · #/m/{메뉴}/top) — 버튼은 history.replaceState 로 주소만 바꾸고 그 자리에서 다시 그린다.
 *       재생 횟수 .aml-plays 는 곡 줄 맨 오른쪽(재생 시간 .aml-track-time 아래, 줄에 .has-plays) · 0회는 그리지 않는다.
 *       좋아요 ♥ .aml-like (곡 줄 tools 칸 · 재생 바 · 큰 재생 화면): 누를 때만 POST /api/like 1번. 이 기기에서 누른 곡은 localStorage.
 *       숫자 D.tracks[].lk 는 하루 1번 집계(D.lkd = 그날 전까지 셈) — 누른 날이 아직 안 들어갔으면 화면에서만 +1.
 *       재생 안내 한 줄(재생 바 위 알약 .aml-player-notice.is-toast): 곡 줄로 목록 재생을 처음 시작할 때 1번 · "다음에 재생" 때마다.
 *       방명록 쪽 번호 ‹ 1 2 … 10 › (.aml-gb-num · .aml-gb-arrow).
 * - 3-27 진짜 주소: / · /song/{id} · /album/{id} · /m/{메뉴} · /songs · /albums (인기순 = ?sort=top). 방명록·SNS 는 해시 그대로(/#/gb · /#/links).
 *       서버가 그 주소의 내용을 <main> 에 미리 그려 보낸다(검색·자바스크립트 없이 보기) → 여기서 같은 자리를 다시 그린다.
 *       화면 안 링크는 진짜 주소, 누르면 history.pushState 로 이동(페이지를 다시 받지 않음 = 음악 안 끊김), 뒤로 가기 = popstate.
 *       옛 해시 주소(#/album/x · #/tracks · #/m/x · #/top …)로 오면 같은 화면을 진짜 주소로 바꿔 보여 준다.
 *       미리보기 창(about:srcdoc)은 주소를 바꿀 수 없어 예전처럼 해시 주소를 쓴다.
 *       PHP 판의 홈 밖 페이지는 데이터를 <script id="aml-data" data-src="/data.json"> 로 따로 받는다(곡 페이지마다 데이터를 넣지 않으려고).
 *       곡 화면(.aml-view-song): 큰 그림 · 제목 · 아티스트 · 장르 · 길이 · 앨범 · [재생] · 가사 · 다른 곡. ⋯ 메뉴에 "곡 페이지".
 * - 3-20 만든 AI 툴 배지: 곡 줄 둘째 줄(.aml-genres) 맨 앞 <span class="aml-genre aml-ai">✦ Suno</span> (장르와 같은 글자·색, 구분점도 같은 규칙).
 *       page 데이터 D.tracks[].at = 툴 id, D.aitools = { id: 이름 } (쓰인 것만). 'other' 는 언어팩 문장. 서버 요청 +0.
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var AML = window.AML, t = AML.t;
  // 3-27: 데이터는 페이지 안 글자, 또는 data-src 의 같은 사이트 파일(PHP 판 홈 밖 페이지). 못 받으면 서버가 미리 그린 화면 그대로.
  var dataEl = document.getElementById('aml-data'), dataSrc = dataEl ? dataEl.getAttribute('data-src') : '';
  if (dataSrc && /^\/[a-z0-9_.-]{1,40}\.json$/.test(dataSrc)) {
    fetch(dataSrc, { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && Array.isArray(d.tracks)) start(d); }).catch(function () { /* 미리 그린 화면만 */ });
  } else if (dataEl) start(JSON.parse(dataEl.textContent));

  function start(D) {
  AML.data = D;

  var trackById = {};
  D.tracks.forEach(function (tr) { trackById[tr.id] = tr; });
  var byNew = function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); };
  D.tracks.sort(byNew);
  D.albums.sort(byNew);
  var allIds = function () { return D.tracks.map(function (x) { return x.id; }); };
  // 3-18 인기순: 누적 재생 순서값 po(1부터) → 없는 곡(0회)은 그 뒤에 최신순. 넣는 목록은 이미 최신순이다.
  function byPop(tracks) {
    return tracks.filter(function (x) { return x.po >= 1; }).sort(function (a, b) { return a.po - b.po; })
      .concat(tracks.filter(function (x) { return !(x.po >= 1); }));
  }

  var $menu = document.getElementById('aml-menu');
  var $content = document.getElementById('aml-content');
  var $player = document.getElementById('aml-player');
  var MOBILE = window.matchMedia ? matchMedia('(max-width: 733px)') : { matches: false };
  var RM = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  // ── 도우미 ──────────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }
  var ICONS = /^\/_app\/icons\.svg(\?v=[0-9a-z]+)?$/.test(D.icons || '') ? D.icons : '/_app/icons.svg';
  function ic(name, cls) {
    return '<svg class="aml-ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true" focusable="false"><use href="' + ICONS + '#' + name + '"></use></svg>';
  }
  function empty(text, icon) { return '<p class="aml-empty">' + ic(icon || 'music', 'aml-empty-ic') + esc(text) + '</p>'; }
  AML.genreName = function (key) {
    var g = D.genres[key] || {};
    return g[AML.lang] || g.en || key;
  };
  function menuLabel(m) { return m.label || AML.genreName(m.sub || m.main); }
  // 메뉴에 들어갈 곡: 곡의 장르 3개 중 하나라도 메뉴 장르(세부 장르가 있으면 세부)와 같으면
  function menuTracks(m) {
    var key = m.sub || m.main;
    return D.tracks.filter(function (tr) { return tr.genres.indexOf(key) >= 0; });
  }
  // (SINGLE-MENU 3.79.0, 형 12-18) 싱글 = 공개곡 중 어느 앨범에도 들어 있지 않은 곡. 따로 저장하지 않고 그때그때 센다
  //   (D.tracks = 방문자에게 보이는 공개곡, D.albums = 보이는 앨범). 최근에 올린 곡부터(D.tracks 가 이미 최신순).
  function singleTracks() {
    var inAlb = {};
    D.albums.forEach(function (a) { a.track_ids.forEach(function (i) { inAlb[i] = 1; }); });
    return D.tracks.filter(function (tr) { return !inAlb[tr.id]; });
  }
  function shuffled(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  }

  // ── 3-27 주소 ───────────────────────────────────────────────────────────────
  // 화면 = { view: ''(홈)|'song'|'album'|'m'|'tracks'|'albums'|'gb'|'links'|'nf', id, top }
  var REAL = /^https?:$/.test(location.protocol);   // 미리보기 창(about:srcdoc)이면 false → 해시 주소
  var PATHS = { song: '/song/', album: '/album/', m: '/m/' };
  function link(view, id, top) {
    var q = top ? '?sort=top' : '';
    if (view === 'gb' || view === 'links' || view === 'search' || view === 'games' || view === 'singles') return (REAL ? '/' : '') + '#/' + view + (id ? '/' + encodeURIComponent(id) : '');
    if (!REAL) {   // 옛 해시 주소 그대로 (#/top · #/tracks/top · #/m/{메뉴}/top)
      if (!view) return top ? '#/top' : '#/';
      return '#/' + view + (id ? '/' + encodeURIComponent(id) : '') + (top && (view === 'tracks' || view === 'm') ? '/top' : '');
    }
    if (!view) return '/' + q;
    if (view === 'tracks') return '/songs' + q;
    if (view === 'albums') return '/albums';
    return PATHS[view] + encodeURIComponent(id) + (view === 'm' ? q : '');
  }
  function fromHash(h) {
    var p = h.replace(/^#\/?/, '').split('/'), view = p[0] || '', id = decodeURIComponent(p[1] || ''), top = false;
    if (view === 'search') { try { id = decodeURIComponent(h.replace(/^#\/?search\/?/, '')); } catch (e) { id = ''; } }   // (SEARCH-1) 검색어에 / 가 있어도
    if (view === 'top') { view = ''; top = true; } else if (view === 'tracks') top = p[1] === 'top'; else if (view === 'm') top = p[2] === 'top';
    if (view === 'tracks') id = '';
    return { view: view, id: id, top: top };
  }
  function here() {
    if (/^#\/./.test(location.hash) || !REAL) return fromHash(location.hash);
    var p = location.pathname, top = /(^|[?&])sort=top(&|$)/.test(location.search.slice(1)), m;
    if (p === '/') return { view: '', id: '', top: top };
    if (p === '/songs') return { view: 'tracks', id: '', top: top };
    if (p === '/albums') return { view: 'albums', id: '', top: false };
    if ((m = /^\/(song|album|m)\/([a-z0-9_-]{1,64})$/.exec(p))) return { view: m[1], id: m[2], top: m[1] === 'm' && top };
    return { view: 'nf', id: '', top: false };
  }
  // 옛 해시 주소로 왔으면 진짜 주소로 (방명록·SNS 는 해시 그대로)
  (function upgrade() {
    if (!REAL || !/^#\/./.test(location.hash)) return;
    var h = fromHash(location.hash);
    if (h.view === 'gb' || h.view === 'links' || h.view === 'search' || h.view === 'games' || h.view === 'singles' || ['', 'tracks', 'albums', 'album', 'm', 'song'].indexOf(h.view) < 0) return;
    try { history.replaceState(history.state, '', link(h.view, h.id, h.top)); } catch (e) { /* 그대로 해시 */ }
  })();
  function go(href) {
    if (!REAL) { location.hash = href.replace(/^\/?#?/, '#'); return; }
    try { history.pushState(null, '', href); } catch (e) { location.href = href; return; }
    keepDraft(); render();
  }
  // 같은 사이트의 진짜 주소 링크는 페이지를 다시 받지 않고 이동한다 (새 탭·수정 키·다른 창 대상은 그대로)
  document.addEventListener('click', function (e) {
    if (!REAL || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    var u;
    try { u = new URL(a.getAttribute('href'), location.href); } catch (x) { return; }
    if (u.origin !== location.origin) return;
    if (!/^\/(?:(?:song|album|m)\/[a-z0-9_-]{1,64}|songs|albums)?$/.test(u.pathname)) return;
    e.preventDefault();
    if (u.pathname + u.search + u.hash === location.pathname + location.search + location.hash) return;
    go(u.pathname + u.search + u.hash);
  });
  window.addEventListener('popstate', function () { keepDraft(); render(); });

  // ── 곡 목록 ─────────────────────────────────────────────────────────────────
  // 그린 목록을 기억해 두었다가, 누르면 그 목록을 재생 대기열로 쓴다.
  var lists = [];
  var GB_ON = D.site.guestbook !== false;
  var GB_MEM = D.site.gb_mode === 'members';   // (GB-MODE 3.66.0) 회원만 쓰기 — 웹은 읽기만 (회원증은 피씨판에만)
  var eager = 0; // 화면 위쪽 이미지 6장만 바로 받고 나머지는 lazy
  // (11-18) ○○.aimusiclist.com 처럼 중계 주소로 볼 때는 그림을 원래 주소에서 바로 받는다(중계 요청 0). 중계가 <html data-aml-o="원래 주소"> 를 붙인다
  var MB = (function () { var o = document.documentElement.getAttribute('data-aml-o') || ''; return /^https:\/\/[^\s"'<>]+$/.test(o) ? o.replace(/\/+$/, '') : ''; })();
  function mu(p) { return p && p.charAt(0) === '/' ? MB + p : p; }
  function rawImg(tr) {
    var s = tr && tr.img;
    return typeof s === 'string' && (/^\/i\/[a-z0-9_-]+\?v=[0-9a-f]{8}$/.test(s) || /^https:\/\/[^\s"'<>]+\.webp$/.test(s) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[^\s"'<>]+\.webp$/.test(s)) ? s : '';
  }
  function imgOf(tr) { return mu(rawImg(tr)); }
  // (IMG-HOME 3.75.0) 앨범 표지 = 서버가 준 /c/{id}?v= 주소(1년 캐시). 모양이 다르면 예전처럼 /c/{id}
  function coverOf(a) { var c = a && a.cover; return mu(typeof c === 'string' && /^\/c\/[a-z0-9_-]+\?v=[0-9a-f]{8}$/.test(c) ? c : '/c/' + encodeURIComponent(a.id)); }
  // 3-16 큰 재생 화면용 큰 그림 (있는 곡만, 화면을 열었을 때만 받는다 — 목록·작은 재생 바는 그대로 작은 그림)
  function bigOf(tr) {
    return tr && /^[0-9a-f]{8}$/.test(tr.il || '') && rawImg(tr).indexOf('/i/') === 0 ? mu('/i/' + encodeURIComponent(tr.id) + '?s=l&v=' + tr.il) : imgOf(tr);
  }
  function fullArt() {
    var el = $('.aml-fp-art img', $full), tr = pos >= 0 ? trackById[queue[pos]] : null, s = bigOf(tr);
    el.hidden = !s; if (s) { if (el.getAttribute('src') !== s) el.src = s; } else el.removeAttribute('src');
  }
  function thumb(tr) {
    var s = imgOf(tr);
    return s ? '<img class="aml-thumb" src="' + esc(s) + '" alt=""' + (eager++ < 6 ? '' : ' loading="lazy"') + ' decoding="async" width="100" height="100">' : '';
  }
  // 3-8 확장 항목 칩. D.fields = { key: { type, label:{언어:글자}, order, opts:{옵션키:{언어:글자}} } }
  var FIELDS = D.fields && typeof D.fields === 'object' ? D.fields : {};
  var FIELD_KEYS = Object.keys(FIELDS).filter(function (k) { return /^[a-z][a-z0-9_]{1,31}$/.test(k); })
    .sort(function (a, b) { return ((FIELDS[a].order | 0) - (FIELDS[b].order | 0)) || (a < b ? -1 : 1); });
  function lbl(o, fallback) {
    o = o && typeof o === 'object' ? o : {};
    var s = o[AML.lang] || o[String(AML.lang).split('-')[0]] || o.en;
    return typeof s === 'string' && s ? s : fallback;
  }
  function extChips(tr) {
    var x = tr.ext;
    if (!x || typeof x !== 'object' || !FIELD_KEYS.length) return '';
    var out = '';
    FIELD_KEYS.forEach(function (k) {
      if (!(k in x)) return;
      var f = FIELDS[k], v = x[k], name = lbl(f.label, k), texts = [];
      if (f.type === 'multiselect' && Array.isArray(v)) texts = v.map(function (o) { return lbl(f.opts && f.opts[o], o); });
      else if (f.type === 'select' && typeof v === 'string') texts = [lbl(f.opts && f.opts[v], v)];
      else if (f.type === 'text' && typeof v === 'string') texts = [v];
      else if (f.type === 'number' && typeof v === 'number') texts = [name + ' ' + v];
      else if (f.type === 'bool' && v === true) texts = [name];
      texts.forEach(function (s) { out += '<span class="aml-ext is-' + k + '" title="' + esc(name) + '">' + esc(s) + '</span>'; });
    });
    return out;
  }

  // 3-14 재생 횟수: 1만 이상은 언어별 줄임(1.23만 · 12.3K · 1.23 लाख), 나머지는 언어별 숫자 모양(1,234).
  // 그 언어가 천 단위를 줄이지 않으면(독일어 12.345 등) 반올림한 숫자 대신 그대로 보인다.
  var ADM = null;   // 관리자 본인: { id: [누적, 7일, 오늘] } (관리 API 로 받은 것)
  function fmtCount(n) {
    try {
      var plain = new Intl.NumberFormat(AML.lang).format(n);
      if (n < 10000) return plain;
      var c = new Intl.NumberFormat(AML.lang, { notation: 'compact', maximumSignificantDigits: 3 }).format(n);
      return /^[\d\s.,'  ’]+$/.test(c) ? plain : c;
    } catch (e) { return String(n); }
  }
  // 3-18: 0회는 그리지 않는다(방문자·관리자 보기 모두). 자리는 곡 줄 맨 오른쪽 — 재생 시간 아래(kit.css grid-area: plays).
  //       ▶ + 숫자만 보이고, 문장(재생 12회)은 화면 읽기 프로그램용으로 남긴다 — 언어가 길어도 곡 줄 폭이 늘지 않게.
  function playsCell(tr) {
    var a = ADM && ADM[tr.id], n = a ? a[0] : (tr.pl >= 1 ? tr.pl | 0 : 0);
    if (!(n >= 1)) return '';
    var tip = ADM ? t('plays.tip', { w: fmtCount(a ? a[1] : 0), d: fmtCount(a ? a[2] : 0) }) + (tr.pl >= 1 ? '' : ' · ' + t('plays.only_you')) : '';
    var full = AML.tn('plays.count', n, { n: fmtCount(n) });
    return '<span class="aml-plays' + (ADM ? ' is-admin' : '') + '" title="' + esc(tip || full) + '">' + ic('play', 'aml-plays-ic') +
      '<span class="aml-plays-t">' + esc(full) + '</span><span class="aml-plays-n" aria-hidden="true">' + esc(fmtCount(n)) + '</span></span>';
  }
  // 이미 그린 곡 줄에 덧붙이기 (관리자 숫자를 받은 뒤)
  function applyPlays() {
    var rows = $content.querySelectorAll('.aml-track[data-id]');
    for (var i = 0; i < rows.length; i++) {
      var tr = trackById[rows[i].getAttribute('data-id')], tm = rows[i].querySelector('.aml-track-time');
      if (!tr || !tm) continue;
      var old = rows[i].querySelector('.aml-plays');
      if (old) old.parentNode.removeChild(old);
      var h = playsCell(tr);
      if (h) tm.insertAdjacentHTML('afterend', h);
      rows[i].classList.toggle('has-plays', !!h);
    }
  }

  // ── 3-18 좋아요 ♥ (로그인 없이 누구나 · 다시 누르면 취소) ──────────────────────────
  // 이 기기에서 누른 곡 = localStorage aml_likes {id: 누른 날(UTC)}. 막혀 있으면 이 화면에서만 기억한다(화면은 정상).
  // 서버에는 누를 때만 POST /api/like {id, on} 1번(0.7초 안에 여러 번 누르면 마지막 것만). 숫자는 하루 1번 집계라 화면에서만 +1.
  var LIKE_ON = !!(D.site && D.site.likes === true);
  var LKA = D.lka && /^https:\/\/[^\s"'<>]+\/api\/v1\/likes$/.test(D.lka.u || '') && /^s_[a-z0-9]{4,20}$/.test(D.lka.s || '') ? D.lka : null;
  var amlLk = {};   // (11-18) aimusiclist 가 돌려준 지금 하트 수 (누른 곡만)
  function devId() {   // aimusiclist 비회원 좋아요 = 기기 1개당 곡 1번
    var k = 'aml_dev', v = '';
    try { v = localStorage.getItem(k) || ''; } catch (e) { /* */ }
    if (!/^[A-Za-z0-9-]{8,40}$/.test(v)) {
      v = 'p' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
      try { localStorage.setItem(k, v); } catch (e) { /* */ }
    }
    return v;
  }
  var LK_KEY = 'aml_likes', liked = {}, likeT = {}, likeSent = {};
  var ID_OK = /^[a-z0-9_-]{1,64}$/, DAY_OK = /^\d{4}-\d{2}-\d{2}$/;
  try {
    var lkRaw = JSON.parse(localStorage.getItem(LK_KEY) || '{}');
    if (lkRaw && typeof lkRaw === 'object') Object.keys(lkRaw).forEach(function (k) { if (ID_OK.test(k) && DAY_OK.test(String(lkRaw[k]))) liked[k] = String(lkRaw[k]); });
  } catch (e) { /* 저장소 없음 */ }
  function utcDay() { return new Date().toISOString().slice(0, 10); }
  function likeCount(tr) {
    if (tr && typeof amlLk[tr.id] === 'number') return amlLk[tr.id];
    var n = tr.lk >= 1 ? tr.lk | 0 : 0;
    // 누른 날이 집계(D.lkd 전날까지)에 아직 안 들어갔으면 +1 (같은 날 누르고 취소하면 서버도 0)
    if (liked[tr.id] && !(DAY_OK.test(D.lkd || '') && liked[tr.id] < D.lkd)) n++;
    return n;
  }
  function likeInner(tr) {
    var on = !!liked[tr.id], n = likeCount(tr);
    return ic(on ? 'heart-fill' : 'heart') + (n ? '<span class="aml-like-n">' + esc(fmtCount(n)) + '</span>' : '');
  }
  function likeLabel(tr) {
    var n = likeCount(tr);
    return t(liked[tr.id] ? 'like.remove' : 'like.add', { title: tr.title }) + (n ? ' (' + fmtCount(n) + ')' : '');
  }
  function likeBtn(tr) {
    return '<button type="button" class="aml-tool aml-like' + (liked[tr.id] ? ' is-on' : '') + '" data-like="' + esc(tr.id) + '" aria-label="' + esc(likeLabel(tr)) + '">' + likeInner(tr) + '</button>';
  }
  // 같은 곡의 ♥ 모두(곡 줄 · 재생 바 · 큰 재생 화면)를 다시 칠한다
  function paintLike(id) {
    var tr = trackById[id], els = document.querySelectorAll('.aml-like[data-like]');
    if (!tr) return;
    for (var i = 0; i < els.length; i++) {
      if (els[i].getAttribute('data-like') !== id) continue;
      els[i].classList.toggle('is-on', !!liked[id]);
      els[i].innerHTML = likeInner(tr);
      els[i].setAttribute('aria-label', likeLabel(tr));
    }
  }
  function toggleLike(id) {
    if (!LIKE_ON || !trackById[id]) return;
    if (liked[id]) delete liked[id]; else liked[id] = utcDay();
    try { localStorage.setItem(LK_KEY, JSON.stringify(liked)); } catch (e) { /* 이 화면에서만 기억 */ }
    paintLike(id);
    clearTimeout(likeT[id]);
    likeT[id] = setTimeout(function () {
      var on = !!liked[id];
      if (likeSent[id] === on) return;   // 눌렀다 바로 되돌린 것 — 보낼 것 없음
      likeSent[id] = on;
      var tr = trackById[id];
      // (11-18) aimusiclist 공개곡이면 aimusiclist 좋아요로 바로 (aimusiclist 순위·하트 수와 같은 것). 로그인 쿠키는 보내지 않는다(기기 1개 = 1번)
      if (LKA && tr && tr.add) {
        try {
          fetch(LKA.u, { method: 'POST', mode: 'cors', credentials: 'omit', keepalive: true, headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ site: LKA.s, key: id, device_id: devId(), liked: on }) })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (j) { if (j && j.ok && typeof j.likes === 'number') { amlLk[id] = j.likes; paintLike(id); } })
            .catch(function () { delete likeSent[id]; });
        } catch (e) { /* 표시는 그대로 */ }
      }
      if (D.lkl !== false && (D.lkl || !LKA)) {
        try {
          fetch('/api/like', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, on: on }) })
            .catch(function () { delete likeSent[id]; });
        } catch (e) { /* 표시는 그대로 */ }
      }
    }, 700);
  }
  // 처음 상태: 이 기기에서 누른 곡은 서버도 on 으로 알고 있다고 본다(같은 것을 다시 보내지 않게)
  Object.keys(liked).forEach(function (k) { likeSent[k] = true; });

  // ── 3-25 + aimusiclist 담기 (로그인 없이, 이 곡이 aimusiclist 공개일 때만) ───────────────
  // D.add = "https://aimusiclist.com/add?site=…" (기능이 켜져 있을 때만, 비어 있으면 기능 꺼짐). 곡마다 tr.add = 1 이면 공개곡.
  var ADD_ON = typeof D.add === 'string' && /^https:\/\/[^\s"'<>`\\]+\/add\?site=/.test(D.add);
  // 조율15: 방문자가 보는 언어로 aimusiclist 담기 화면을 연다 (2-J: ?lang=ko → /ko/add, 모르는 언어·영어는 붙이지 않음)
  function addUrl(tr) {
    if (!(ADD_ON && tr && tr.add)) return '';
    var lg = AML.lang && AML.lang !== 'en' && /^[a-z]{2}(-[a-z]{2})?$/.test(AML.lang) ? '&lang=' + AML.lang : '';
    return D.add + '&track=' + encodeURIComponent(tr.id) + lg;
  }
  function addLabel(tr) { return t('add.aml', { title: tr.title }); }
  function addBtn(tr) {
    if (!ADD_ON || !tr.add) return '';
    return '<button type="button" class="aml-tool aml-add-btn aml-add" data-add="' + esc(tr.id) + '" aria-label="' + esc(addLabel(tr)) + '" title="' + esc(addLabel(tr)) + '">' + ic('plus') + '</button>';
  }
  // PC는 작은 새 창(약 420×600), 휴대폰은 새 탭 (지시문 3-25)
  function openAdd(id) {
    var tr = trackById[id], u = addUrl(tr);
    if (!u) return;
    if (MOBILE.matches) window.open(u, '_blank');
    else window.open(u, 'amlAdd', 'width=420,height=600,noopener,noreferrer');
  }
  (function adminPlays() {
    var flag = null;
    try { flag = localStorage.getItem('aml_adm'); } catch (e) { /* 저장소 없음 = 일반 방문자 */ }
    if (flag !== '1' || !window.fetch) return;
    fetch('/api/admin/plays', { credentials: 'same-origin', headers: { accept: 'application/json' } }).then(function (r) {
      if (r.status === 401 || r.status === 403) { try { localStorage.removeItem('aml_adm'); } catch (e) { /* */ } return null; }
      return r.ok ? r.json() : null;
    }).then(function (j) {
      if (!j || !j.ok || !j.on || !j.plays || typeof j.plays !== 'object') return;
      ADM = j.plays; applyPlays();
    }).catch(function () { /* 숫자만 안 보일 뿐 */ });
  })();

  // 3-13 이어 보기: 처음 PAGE 곡만 그리고, 끝 표시 요소가 보이거나 [더 보기]를 누르면 PAGE 곡씩 덧붙인다.
  // lists[li] = 목록 전체 id(재생 대기열 — 고른 정렬 순서 그대로), pages[li] = { tracks, shown }.
  var PAGE = 10, pages = [], loadIO = null;
  function trackList(tracks, all) {
    if (!tracks.length) return empty(t('list.empty'));
    var li = lists.push(tracks.map(function (x) { return x.id; })) - 1;
    var n = all ? tracks.length : Math.min(PAGE, tracks.length);
    pages[li] = { tracks: tracks, shown: n };
    return '<ol class="aml-list" data-list="' + li + '">' + rowsHtml(tracks, 0, n) + '</ol>' +
      (n < tracks.length ? loadMoreHtml(li) : '');
  }
  function loadMoreHtml(li) {
    return '<div class="aml-load" data-load="' + li + '"><button type="button" class="aml-load-more" data-load-more="' + li + '">' + esc(t('list.more')) + '</button></div>';
  }
  function loadMore(li, focus) {
    var p = pages[li], ol = $content.querySelector('.aml-list[data-list="' + li + '"]');
    if (!p || !ol || p.shown >= p.tracks.length) return;
    var from = p.shown, to = Math.min(p.tracks.length, from + PAGE);
    ol.insertAdjacentHTML('beforeend', rowsHtml(p.tracks, from, to));
    p.shown = to;
    var box = $content.querySelector('.aml-load[data-load="' + li + '"]');
    if (to >= p.tracks.length && box) { if (loadIO) loadIO.unobserve(box); box.parentNode.removeChild(box); box = null; }
    markPlaying();
    // 키보드로 [더 보기]를 누르면 새로 붙은 첫 곡으로 초점을 옮긴다(목록 순서대로 이어서 들을 수 있게)
    if (focus) { var b = ol.children[from] && ol.children[from].querySelector('.aml-play'); if (b) b.focus(); }
    // 아직 화면 안이면 한 번 더(키 큰 화면). unobserve → observe 는 지금 상태를 다시 알려 준다.
    else if (box && loadIO) { loadIO.unobserve(box); loadIO.observe(box); }
  }
  // 첫 화면은 꼭 10곡: 자동 이어 보기는 방문자가 스크롤(휠·터치 포함)을 시작한 뒤에 켠다(화면 이동 때의 scrollTo 는 무시).
  // 스크롤할 수 없는 짧은 화면은 [더 보기] 버튼으로 더 본다.
  var loadArmAt = 0;
  function armLoads() {
    if (!loadIO || Date.now() < loadArmAt) return;
    armOff();
    var boxes = $content.querySelectorAll('.aml-load');
    for (var i = 0; i < boxes.length; i++) loadIO.observe(boxes[i]);
  }
  function watchLoads() {
    if (loadIO) { loadIO.disconnect(); loadIO = null; }
    armOff();
    if (!$content.querySelector('.aml-load') || !('IntersectionObserver' in window)) return;   // 없으면 [더 보기] 버튼만
    loadIO = new IntersectionObserver(function (ents) {
      ents.forEach(function (en) { if (en.isIntersecting) loadMore(+en.target.getAttribute('data-load'), false); });
    }, { rootMargin: '0px 0px 160px 0px' });
    loadArmAt = Date.now() + 200;
    ARM_EV.forEach(function (ev) { window.addEventListener(ev, armLoads, { passive: true }); });
  }
  var ARM_EV = ['scroll', 'wheel', 'touchmove'];
  function armOff() { ARM_EV.forEach(function (ev) { window.removeEventListener(ev, armLoads); }); }
  function rowsHtml(tracks, from, to) {
    return tracks.slice(from, to).map(function (tr, k) {
      var i = from + k;
      var genres = aiBadge(tr) + tr.genres.map(function (k, gi) {
        return '<span class="aml-genre' + (gi === 0 ? ' is-main' : '') + '">' + esc(AML.genreName(k)) + '</span>';
      }).join('');
      // 오른쪽 둥근 버튼: 가사(있을 때) · 방명록(켰을 때) · + aimusiclist(3-25, 이 곡이 공개일 때) · ♥(3-18, 켰을 때) · ⋯(다음에 재생 등). 휴대폰은 ♥ · ⋯ 만.
      var n = 1, m = 1, x = 0, tools = '';
      if (tr.ly) { n++; tools += '<button type="button" class="aml-tool aml-lyrics-btn" data-lyrics="' + esc(tr.id) + '" aria-label="' + esc(t('lyrics.open', { title: tr.title })) + '" title="SRT">' + ic('lyrics') + '</button>'; }
      if (GB_ON && !GB_MEM) { n++; tools += '<button type="button" class="aml-tool aml-gb-btn" data-gb="' + esc(tr.id) + '" aria-label="' + esc(t('gb.about_song', { title: tr.title })) + '">' + ic('chat') + '</button>'; }
      if (ADD_ON && tr.add) { n++; tools += addBtn(tr); }
      if (LIKE_ON) { n++; m++; x = 14; tools += likeBtn(tr); }   // ♥ 칸은 50px (36 + 14)
      tools += '<button type="button" class="aml-tool aml-more-btn" data-more="' + esc(tr.id) + '" aria-haspopup="menu" aria-label="' + esc(t('track.more', { title: tr.title })) + '">' + ic('more') + '</button>';
      var plays = playsCell(tr);
      return '<li class="aml-track has-tools' + (plays ? ' has-plays' : '') + '" style="--aml-tools-n:' + n + ';--aml-tools-m:' + m + (x ? ';--aml-tools-x:' + x + 'px' : '') + '" data-id="' + esc(tr.id) + '" data-i="' + i + '">' +
        '<button type="button" class="aml-play" aria-label="' + esc(t('track.play', { title: tr.title })) + '">' + thumb(tr) + '</button>' +
        '<span class="aml-track-main">' +
          '<a class="aml-track-title" href="' + esc(link('song', tr.id)) + '">' + esc(tr.title) + '</a>' +   // (SONG-LINK 3.73.0) 제목 = 곡 화면(큰 그림·가사), 줄의 다른 곳 = 재생
          '<span class="aml-track-artist">' + esc(tr.artist) + '</span>' +
          '<span class="aml-track-tools">' + tools + '</span>' +
        '</span>' +
        '<span class="aml-genres">' + genres + extChips(tr) + '</span>' +
        '<span class="aml-track-time">' + fmtTime(tr.duration) + '</span>' + plays +
      '</li>';
    }).join('');
  }

  // 3-20 만든 AI 툴 배지 (아이콘 = 글자 ✦, 화면 읽기에는 "Made with Suno")
  function aiBadge(tr) {
    if (!tr.at) return '';
    var n = tr.at === 'other' ? t('ai_tool.other') : ((D.aitools && D.aitools[tr.at]) || tr.at);
    return '<span class="aml-genre aml-ai" title="' + esc(t('ai_tool.label') + ': ' + n) + '"><span class="aml-sr">' + esc(t('ai_tool.label')) + ': </span><span aria-hidden="true">✦ </span>' + esc(n) + '</span>';
  }

  function albumCards(albums) {
    if (!albums.length) return empty(t('albums.empty'), 'album');
    return '<div class="aml-albums">' + albums.map(function (a) {
      return '<a class="aml-album" href="' + esc(link('album', a.id)) + '">' +
        (a.has_cover
          ? '<img class="aml-album-cover" loading="lazy" decoding="async" alt="" width="200" height="200" src="' + esc(coverOf(a)) + '">'
          : '<span class="aml-album-cover is-empty"></span>') +
        '<span class="aml-album-title">' + esc(a.title) + '</span>' +
        '<span class="aml-album-artist">' + esc(a.artist) + '</span>' +
      '</a>';
    }).join('') + '</div>';
  }

  // ── 3-27 곡 화면 /song/{id} ─────────────────────────────────────────────────────
  // 서버가 미리 그린 것과 같은 뼈대(.aml-song-head·.aml-song-lyrics·.aml-song-more) + [재생]·♥·담기·방명록 버튼.
  // 가사: 처음 연 곡이면 서버가 넣어 둔 글자를 그대로(요청 0), 화면 이동으로 온 곡은 /l/{id} 를 1번 받는다.
  var ssrLy = (function () {   // 서버가 그린 가사 (처음 연 주소가 곡 페이지일 때만)
    var el = document.querySelector('#aml-content .aml-song-lyrics-text'), at = REAL ? /^\/song\/([a-z0-9_-]{1,64})$/.exec(location.pathname) : null;
    if (!el || !at) return null;
    var out = '';
    for (var n = el.firstChild; n; n = n.nextSibling) out += n.nodeName === 'BR' ? '\n' : n.textContent;   // <br> = 줄바꿈
    return { id: at[1], text: out };
  })();
  function songMore(tr) {   // 다른 곡: 같은 앨범에서 이 곡 다음부터 → 최신순에서 이 곡 앞뒤로 (서버 src/seo.js moreSongs 와 같은 순서)
    var pick = [], seen = {};
    seen[tr.id] = 1;
    function add(x) { if (x && !seen[x.id] && pick.length < 6) { seen[x.id] = 1; pick.push(x); } }
    var al = albumOfTrack(tr.id);
    if (al) {
      var ids = al.track_ids.filter(function (i) { return trackById[i]; }), i0 = ids.indexOf(tr.id);
      for (var k = 1; k < ids.length; k++) add(trackById[ids[(i0 + k) % ids.length]]);
    }
    var p = D.tracks.indexOf(tr);
    for (var j = 1; j < D.tracks.length && pick.length < 6; j++) { add(D.tracks[p + j]); add(D.tracks[p - j]); }
    return pick;
  }
  function albumOfTrack(id) { return D.albums.filter(function (a) { return a.track_ids.indexOf(id) >= 0; })[0] || null; }
  function songView(tr) {
    var al = albumOfTrack(tr.id), big = bigOf(tr), more = songMore(tr);
    var genres = aiBadge(tr) + tr.genres.map(function (k, gi) { return '<span class="aml-genre' + (gi === 0 ? ' is-main' : '') + '">' + esc(AML.genreName(k)) + '</span>'; }).join('');
    var tools = '';
    if (GB_ON && !GB_MEM) tools += '<button type="button" class="aml-tool aml-gb-btn" data-gb="' + esc(tr.id) + '" aria-label="' + esc(t('gb.about_song', { title: tr.title })) + '">' + ic('chat') + '</button>';
    if (ADD_ON && tr.add) tools += addBtn(tr);
    if (LIKE_ON) tools += likeBtn(tr);
    var ly = '';
    if (tr.ly) {
      var known = ssrLy && ssrLy.id === tr.id ? ssrLy.text : lyCache[tr.id + '?v=' + tr.ly];
      ly = '<div class="aml-song-lyrics"><h2 class="aml-section-title">' + esc(t('song.lyrics')) + '</h2><p class="aml-song-lyrics-text" id="aml-song-ly" data-id="' + esc(tr.id) + '">' +
        esc(known != null ? known : t('lyrics.loading')) + '</p></div>';
      if (known == null) setTimeout(function () { songLyrics(tr); }, 0);
    }
    return '<section class="aml-section aml-view-song" data-id="' + esc(tr.id) + '"><div class="aml-song-head">' +
      (big ? '<img class="aml-song-art" src="' + esc(big) + '" alt="' + esc(tr.title) + '" width="400" height="400">' : '<span class="aml-song-art is-empty"></span>') +
      '<div class="aml-song-info"><h1 class="aml-song-title">' + esc(tr.title) + '</h1>' +
      '<p class="aml-song-artist"><a href="' + esc(link('')) + '">' + esc(tr.artist) + '</a></p>' +
      '<p class="aml-song-meta">' + genres + '<span class="aml-song-time">' + fmtTime(tr.duration) + '</span>' + playsCell(tr) + '</p>' +
      (al ? '<p class="aml-song-album">' + esc(t('song.album')) + ': <a href="' + esc(link('album', al.id)) + '">' + esc(al.title) + '</a></p>' : '') +
      '<div class="aml-song-actions"><button type="button" class="aml-play-all aml-song-play" data-song-play="' + esc(tr.id) + '">' + ic('play') + '<span>' + esc(t('player.play')) + '</span></button>' +
      (tools ? '<span class="aml-song-tools">' + tools + '</span>' : '') + '</div></div></div>' + ly +
      (more.length ? '<div class="aml-song-more">' + section(t('song.more'), trackList(more, true), 'aml-view-song-more') + '</div>' : '') + '</section>';
  }
  function songLyrics(tr) {
    var key = tr.id + '?v=' + tr.ly;
    fetch('/l/' + encodeURIComponent(tr.id) + '?v=' + encodeURIComponent(tr.ly))
      .then(function (r) { if (!r.ok) throw 0; return r.text(); })
      .then(function (txt) { lyCache[key] = srtText(txt) || t('lyrics.empty'); return lyCache[key]; }, function () { return t('lyrics.failed'); })
      .then(function (text) { var el = document.getElementById('aml-song-ly'); if (el && el.getAttribute('data-id') === tr.id) el.textContent = text; });
  }

  // ── 3-7 SNS 모음 ────────────────────────────────────────────────────────────
  var SOCIALS = (D.socials || []).filter(function (x) {
    return x && /^[a-z0-9_-]+$/.test(x.key) && /^[a-z0-9_-]+$/.test(x.icon) && /^https:\/\//.test(x.url);
  });
  var SPRITE = /^\/_app\/socials\.svg(\?v=[0-9a-z]+)?$/.test(D.sprite || '') ? D.sprite : '/_app/socials.svg';
  // SNS 이름은 브랜드 이름이라 번역하지 않는다. 언어팩에 social.{key} 가 있으면 그것을 쓴다.
  function socialName(x) { var k = 'social.' + x.key, v = t(k); return v !== k ? v : x.name; }
  function socialItem(x, on) {
    return '<li><a class="aml-social is-' + esc(x.key) + (on ? ' is-highlight' : '') + '" href="' + esc(x.url) + '" target="_blank" rel="noopener">' +
      '<svg class="aml-social-icon" aria-hidden="true" focusable="false"><use href="' + esc(SPRITE + '#' + x.icon) + '"></use></svg>' +
      '<span class="aml-social-name">' + esc(socialName(x)) + '</span></a></li>';
  }
  function linksView(key) {
    var head = '<section class="aml-section aml-view-links"><h2 class="aml-section-title">' + esc(t('links.title')) + '</h2>';
    if (!SOCIALS.length) {
      return head + '<p class="aml-empty">' + ic('link', 'aml-empty-ic') + esc(t('links.empty')) + '<br><a class="aml-links-home" href="' + esc(link('')) + '">' + esc(t('links.home')) + '</a></p></section>';
    }
    var hit = SOCIALS.filter(function (x) { return x.key === key; })[0];
    var list = hit ? [hit].concat(SOCIALS.filter(function (x) { return x !== hit; })) : SOCIALS;
    return head + '<ul class="aml-socials">' + list.map(function (x) { return socialItem(x, x === hit); }).join('') + '</ul></section>';
  }
  // 스킨의 {{socials}} 아이콘 줄: 이름(숨김 글자)을 지금 언어로
  function labelSocialBar() {
    var els = document.querySelectorAll('.aml-socials .aml-social');
    for (var i = 0; i < els.length; i++) {
      if (els[i].closest('.aml-view-links')) continue;
      var m = /\bis-([a-z0-9_-]+)/.exec(els[i].className.replace(/\bis-highlight\b/, ''));
      var x = m && SOCIALS.filter(function (s) { return s.key === m[1]; })[0];
      if (!x) continue;
      var nm = els[i].querySelector('.aml-social-name');
      if (nm) nm.textContent = socialName(x);
      els[i].title = socialName(x);
    }
  }

  // ── 3-9 머리 영역 {{hero}}: 곡 수 · [전체 재생][섞어 재생] · 소개 "더 보기" ──────────────
  function labelHero() {
    var c = document.querySelector('.aml-hero-count');
    if (c) c.textContent = AML.tn('hero.track_count', D.tracks.length);
    var a = document.getElementById('aml-hero-actions');
    if (a) {
      a.innerHTML = D.tracks.length
        ? '<button type="button" class="aml-btn aml-btn-primary" data-hero="play">' + ic('play') + '<span>' + esc(t('hero.play_all')) + '</span></button>' +
          '<button type="button" class="aml-btn" data-hero="shuffle">' + ic('shuffle') + '<span>' + esc(t('hero.shuffle')) + '</span></button>'
        : '';
    }
    var more = document.querySelector('.aml-hero-more');
    if (more) { more.textContent = t('hero.more'); fitDesc(); }
  }
  function fitDesc() {
    var d = document.querySelector('.aml-hero-desc'), p = d && d.querySelector('p');
    if (p && !d.classList.contains('is-open')) d.classList.toggle('has-more', p.scrollHeight > p.clientHeight + 2);
  }
  var fitT = 0;
  window.addEventListener('resize', function () { clearTimeout(fitT); fitT = setTimeout(fitDesc, 150); });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-hero], .aml-hero-more');
    if (!b) return;
    if (b.classList.contains('aml-hero-more')) { b.parentNode.classList.add('is-open'); return; }
    var ids = allIds();
    if (ids.length) playQueue(b.getAttribute('data-hero') === 'shuffle' ? shuffled(ids) : ids, 0);
  });

  function section(title, body, extraClass, link) {
    return '<section class="aml-section' + (extraClass ? ' ' + extraClass : '') + '">' +
      '<h2 class="aml-section-title"><span>' + esc(title) + '</span>' + (link || '') + '</h2>' + body + '</section>';
  }
  function seeAll(href) { return '<a class="aml-more-link" href="' + esc(href) + '">' + esc(t('home.see_all')) + ' &#8250;</a>'; }
  // 3-18 [최신순 | 인기순]: 목록 위 버튼 2개. 3-27: 주소는 link(화면, id, 인기순) — 진짜 주소는 ?sort=top, 미리보기 창은 옛 해시(/top).
  //       누르면 주소만 바꾸고(replaceState — 뒤로 가기 기록이 늘지 않는다) 그 자리에서 다시 그린다(처음 10곡부터).
  function sortBar(top, view, id) {
    var base = link(view, id, false), pop = link(view, id, true);
    if (view === '' || view === 'tracks') { var cs0 = chipSel(); base = withChip(base, cs0); pop = withChip(pop, cs0); }   // (GENRE-CHIP) 정렬을 바꿔도 고른 칩 그대로
    var b = function (href, on, key) {
      return '<button type="button" class="aml-sort-btn' + (on ? ' is-on' : '') + '" data-sort="' + esc(href) + '" aria-pressed="' + on + '">' + esc(t(key)) + '</button>';
    };
    return '<span class="aml-sort" role="group" aria-label="' + esc(t('sort.label')) + '">' + b(base, !top, 'sort.latest') + b(pop, top, 'sort.popular') + '</span>';
  }
  // 곡 목록 칸 하나: 제목 옆 정렬 버튼(곡이 있을 때) + 목록. top 이면 누적 재생 순.
  function listSection(title, tracks, cls, top, view, id, more, pre) {
    return section(title, (pre || '') + trackList(top ? byPop(tracks) : tracks), cls + (top ? ' aml-view-top' : ''), (tracks.length ? sortBar(top, view, id) : '') + (more || ''));
  }

  // ── (GENRE-CHIP 3.74.0, 형 12-15) 「전체 곡」 위 장르 칩 ───────────────────────────────────────
  //   D.gchips = [{g, n, subs?}] (서버가 페이지를 만들 때 센 것, 장르 2개 이상일 때만). 주소 ?g={큰 장르}&s={세부 장르}.
  //   칩은 <a href> (서버도 같은 링크를 미리 그림 → 스크립트 없이도 됨). 누르면 페이지를 다시 받지 않고 목록만 거른다(음악 계속, 뒤로 가기 됨).
  //   D.tracks 는 공개 곡 전부라 거른 뒤 10곡씩 이어 보기 → 빠지는 곡 없음. 홈·/songs 만(메뉴·곡·게임 화면은 칩 없음).
  var CHIPS = Array.isArray(D.gchips) && D.gchips.length >= 2 ? D.gchips.filter(function (c) { return c && /^[a-z0-9_-]{1,64}$/.test(c.g || ''); }) : [];
  var chipHash = { g: '', s: '' };   // 미리보기 창(해시 주소)은 주소 대신 여기
  function chipOf(g) { for (var i = 0; i < CHIPS.length; i++) if (CHIPS[i].g === g) return CHIPS[i]; return null; }
  function chipSel() {
    var g = '', s = '', m;
    if (!CHIPS.length) return { g: '', s: '' };
    if (REAL && !/^#\/./.test(location.hash)) {
      m = /(?:^|&)g=([a-z0-9_-]{1,64})(?:&|$)/.exec(location.search.slice(1)); g = m ? m[1] : '';
      m = /(?:^|&)s=([a-z0-9_-]{1,64})(?:&|$)/.exec(location.search.slice(1)); s = m ? m[1] : '';
    } else { g = chipHash.g; s = chipHash.s; }
    var c = chipOf(g);
    if (!c) return { g: '', s: '' };
    var ok = false;
    if (s && c.subs) for (var i = 0; i < c.subs.length; i++) if (c.subs[i].s === s) ok = true;
    return { g: g, s: ok ? s : '' };
  }
  function chipGenres(tr) {   // 곡의 큰 장르들 (세부 장르는 그 큰 장르로)
    var out = [];
    (tr.genres || []).forEach(function (k) { var mk = chipMain(k); if (out.indexOf(mk) < 0) out.push(mk); });
    return out;
  }
  var CHIP_MAIN = null;
  function chipMain(k) {
    if (!CHIP_MAIN) {   // 세부 장르 → 큰 장르 (서버가 센 그대로 D.gmap — 없으면 칩 목록에서)
      CHIP_MAIN = {};
      CHIPS.forEach(function (c) { (c.subs || []).forEach(function (x) { CHIP_MAIN[x.s] = c.g; }); });
      if (D.gmap && typeof D.gmap === 'object') Object.keys(D.gmap).forEach(function (k) { if (typeof D.gmap[k] === 'string') CHIP_MAIN[k] = D.gmap[k]; });
    }
    return Object.prototype.hasOwnProperty.call(CHIP_MAIN, k) ? CHIP_MAIN[k] : k;
  }
  function chipFilter(tracks, cs) {
    if (!cs.g) return tracks;
    return tracks.filter(function (tr) { return cs.s ? (tr.genres || []).indexOf(cs.s) >= 0 : chipGenres(tr).indexOf(cs.g) >= 0; });
  }
  function chipQuery(cs) { return cs.g ? 'g=' + cs.g + (cs.s ? '&s=' + cs.s : '') : ''; }
  function withChip(href, cs) {   // 진짜 주소에 고른 칩을 붙임 (정렬 버튼·「모두 보기」)
    var q = chipQuery(cs);
    if (!q || !REAL || href.indexOf('#') >= 0) return href;
    return href + (href.indexOf('?') >= 0 ? '&' : '?') + q;
  }
  function chipHref(view, top, g, s) {
    if (!REAL) return '#';
    return withChip(link(view, '', top), { g: g, s: s });
  }
  function chipsHtml(view, top, cs) {
    if (!CHIPS.length) return '';
    var nf = null; try { nf = new Intl.NumberFormat(AML.lang || 'en'); } catch (e) { nf = null; }
    var n = function (x) { return '<span class="aml-gchip-n">' + esc(nf ? nf.format(x) : String(x)) + '</span>'; };
    var a = function (g, s, on, label, cnt) {
      return '<a class="aml-gchip' + (on ? ' is-on' : '') + '" href="' + esc(chipHref(view, top, g, s)) + '" data-g="' + esc(g) + '"' + (s !== null ? ' data-s="' + esc(s) + '"' : '') +
        (on ? ' aria-current="true"' : '') + '>#' + esc(label) + (cnt === null ? '' : n(cnt)) + '</a>';
    };
    var h = '<nav class="aml-gchips" aria-label="' + esc(t('chips.label')) + '"><div class="aml-gchips-row">' + a('', null, !cs.g, t('chips.all'), D.tracks.length);
    CHIPS.forEach(function (c) { h += a(c.g, null, cs.g === c.g, AML.genreName(c.g), c.n); });
    h += '</div>';
    var c = chipOf(cs.g);
    if (c && c.subs && c.subs.length >= 2) {
      h += '<div class="aml-gchips-row aml-gchips-sub">' + a(c.g, '', !cs.s, t('chips.sub_all', { genre: AML.genreName(c.g) }), null);
      c.subs.forEach(function (x) { h += a(c.g, x.s, cs.s === x.s, AML.genreName(x.s), x.n); });
      h += '</div>';
    }
    return h + '</nav>';
  }
  function chipSection(title, cls, top, view, moreFn) {
    var cs = chipSel(), list = chipFilter(D.tracks, cs);
    return listSection(title, list, cls + (cs.g ? ' is-chip' : ''), top, view, '', moreFn ? moreFn(list, cs) : '', chipsHtml(view, top, cs));
  }
  function pickChip(a) {
    var g = a.getAttribute('data-g') || '', s = a.getAttribute('data-s') || '', y = window.scrollY;
    if (REAL) {
      var href = a.getAttribute('href');
      if (href === location.pathname + location.search) return;
      try { history.pushState(null, '', href); } catch (e) { location.href = href; return; }   // 뒤로 가기로 앞 칩
    } else { chipHash = { g: g, s: s }; }
    render(true);
    window.scrollTo(0, y);
    var on = $content.querySelector('.aml-gchip[data-g="' + g + '"]' + (s || a.hasAttribute('data-s') ? '[data-s="' + s + '"]' : ':not([data-s])'));
    if (on) { try { on.focus({ preventScroll: true }); } catch (e) { on.focus(); } }
  }
  function resort(href) {
    var y = window.scrollY;
    if (!REAL) { location.hash = href; return; }
    try { history.replaceState(history.state, '', href); } catch (e) { location.href = href; return; }
    render(true);
    window.scrollTo(0, y);
    // 다시 그린 뒤에도 누른 버튼이 보이게 + 초점 유지 (목록이 짧아져 화면이 위로 당겨졌을 수 있다)
    var on = $content.querySelector('.aml-sort-btn.is-on');
    if (!on) return;
    var r = on.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight - 100) window.scrollTo(0, Math.max(0, window.scrollY + r.top - 80));
    try { on.focus({ preventScroll: true }); } catch (e) { on.focus(); }
  }

  // ── (E-3, 총괄 12-15) 첫 화면에 없는 화면의 꾸밈 /_app/views.css — 첫 화면 base.css 를 가볍게(20KB 안쪽).
  //   base.css <link> 바로 뒤에 넣는다(스킨 <style> 보다 앞 → 스킨 규칙이 그대로 이김). 첫 화면을 그린 뒤 한가할 때 받고,
  //   곡·방명록·SNS 모음·검색 화면·큰 재생 화면·창·⋯ 메뉴를 열 때 아직이면 그때 받는다(한 번만, 브라우저가 기억).
  var VIEWS_ON = { song: 1, gb: 1, links: 1, search: 1 }, VCSS = null;
  function idle(f) { if (window.requestIdleCallback) requestIdleCallback(f, { timeout: 2500 }); else setTimeout(f, 1200); }
  function viewsCss(cb) {
    if (VCSS) { if (cb) { if (VCSS.ok) cb(); else VCSS.q.push(cb); } return; }
    var pre = document.querySelector('link[href*="/_app/views.css"]');   // 곡 화면은 서버가 이미 걸어 둠(seo.js)
    if (pre) { VCSS = { ok: true, q: [] }; if (cb) cb(); return; }
    VCSS = { ok: false, q: cb ? [cb] : [] };
    var base = document.querySelector('link[href*="/_app/base.css"]'), l = document.createElement('link');
    var v = base && /[?&]v=([^&#]+)/.exec(base.getAttribute('href') || '');
    l.rel = 'stylesheet'; l.href = '/_app/views.css' + (v ? '?v=' + v[1] : '');
    var done = function () { if (VCSS.ok) return; VCSS.ok = true; VCSS.q.splice(0).forEach(function (f) { try { f(); } catch (e) { /* 그리기 오류는 따로 */ } }); };
    l.onload = done; l.onerror = done; setTimeout(done, 1500);   // 못 받아도 1.5초 뒤엔 그냥 그림
    if (base && base.parentNode) base.parentNode.insertBefore(l, base.nextSibling); else document.head.appendChild(l);
  }

  // ── 화면(라우트) ────────────────────────────────────────────────────────────
  function render(keep) {
    var at = here(), view = at.view, id = at.id, top = at.top;   // 3-27: 진짜 주소(또는 해시)
    if (VIEWS_ON[view]) viewsCss();   // (E-3) 아직 안 받았으면 지금
    roomLeave();   // (GAME-WEB) 게임 화면을 떠나면 그 칸의 게임을 닫는다(칸이 지워지기 전에)
    lists = []; pages = []; eager = 0;
    var html = '', title = D.site.name, sub = '';   // sub = 곡·앨범 화면의 아티스트 (탭 제목 "제목 — 아티스트 | 사이트")

    if (view === 'm') {
      var m = D.menus.filter(function (x) { return x.id === id; })[0];
      if (m) { title = menuLabel(m); html = listSection(title, menuTracks(m), 'aml-view-menu', top, 'm', m.id); }
      else html = empty(t('menu.not_found'));
    } else if (view === 'tracks') {
      title = t('home.tracks');
      html = chipSection(title, 'aml-view-tracks', top, 'tracks');   // (GENRE-CHIP) 장르 칩 + 거른 목록
    } else if (view === 'singles') {
      title = t('nav.singles');
      var sl = singleTracks();
      html = section(title, sl.length ? trackList(sl) : empty(t('singles.empty')), 'aml-view-singles');
    } else if (view === 'albums') {
      title = t('nav.albums');
      html = section(title, albumCards(D.albums), 'aml-view-albums');
    } else if (view === 'song') {
      var st = trackById[id];
      if (st) { title = st.title; sub = st.artist; html = songView(st); }
      else html = empty(t('song.not_found'));
    } else if (view === 'album') {
      var a = D.albums.filter(function (x) { return x.id === id; })[0];
      if (a) {
        title = a.title; sub = a.artist;
        var tracks = a.track_ids.map(function (i) { return trackById[i]; }).filter(Boolean);
        html = '<section class="aml-section aml-view-album"><div class="aml-album-head">' +
          (a.has_cover ? '<img class="aml-album-cover" alt="" width="200" height="200" src="' + esc(coverOf(a)) + '">' : '<span class="aml-album-cover is-empty"></span>') +
          '<div class="aml-album-info"><h2 class="aml-section-title">' + esc(a.title) + '</h2>' +
          (a.desc ? '<p class="aml-album-desc">' + esc(a.desc) + '</p>' : '') +   // 3-24 앨범 소개글 (글자만, 줄바꿈은 CSS pre-line)
          '<p class="aml-album-artist">' + esc(a.artist) + '</p>' +
          '<p class="aml-album-count">' + esc(AML.tn('album.track_count', tracks.length)) + '</p>' +
          '<button type="button" class="aml-play-all">' + ic('play') + '<span>' + esc(t('album.play_all')) + '</span></button></div></div>' +
          trackList(tracks, true) + '</section>';
      } else html = empty(t('album.not_found'), 'album');
    } else if (view === 'links') {
      // (형 11-17) #/links/youtube 처럼 SNS 하나를 가리키면 모음 화면을 거치지 않고 바로 그 주소로
      var go = id && id !== 'more' && SOCIALS.filter(function (x) { return x.key === id; })[0];
      if (go && /^https:\/\//.test(go.url)) { location.replace(go.url); return; }
      title = t('links.title');
      html = linksView(id);
    } else if (view === 'search') {
      title = id ? t('search.title_q', { q: id }) : t('search.title');
      html = searchView(id);
    } else if (view === 'games' && GAMES) {
      title = t('nav.games');
      html = gamesView();
    } else if (view === 'gb' && GB_ON) {
      title = t('gb.title');
      html = gbView(id);
    } else if (view === 'nf') {
      html = empty(t('page.not_found'));
    } else {
      // 3-13 홈: 앨범 선반(12개까지, 4개 넘으면 "모두 보기") → 곡 목록(10곡씩 이어 보기). 곡이 많아도 앨범이 첫 화면에 보이게 앨범이 먼저.
      view = '';
      if (D.albums.length) html += section(t('home.albums'), albumCards(D.albums.slice(0, 12)), 'aml-view-home-albums', D.albums.length > 4 ? seeAll(link('albums')) : '');
      html += chipSection(t('home.tracks'), 'aml-view-home-tracks', top, '', function (list, cs) { return list.length > PAGE ? seeAll(withChip(link('tracks', '', top), cs)) : ''; });   // (GENRE-CHIP)
    }

    $content.innerHTML = html;
    watchLoads();
    document.body.setAttribute('data-aml-view', view && /^[a-z]+$/.test(view) ? view : 'home');   // 3-9: 스킨이 화면별로 꾸밀 수 있게
    // 3-27 탭 제목 = 서버가 만든 <title> 과 같은 모양 (홈 "사이트 — 아티스트" · 곡/앨범 "제목 — 아티스트 | 사이트" · 그 밖 "제목 | 사이트")
    var an = D.site.artist_name || D.site.name;
    document.title = !view ? (an !== D.site.name ? D.site.name + ' — ' + an : D.site.name) : (title === D.site.name ? D.site.name : title + (sub ? ' — ' + sub : '') + ' | ' + D.site.name);
    renderMenu(view, id);
    var adm = document.querySelector('.aml-admin-text');
    if (adm) adm.textContent = t('admin.link');
    labelSocialBar();
    labelHero();
    labelPlayer();
    closePop();
    markPlaying();
    if (view === 'gb' && GB_ON) gbLoad(gb.page || 1);
    if (view === 'games' && GAMES) gamesFill();
    srch.sync(view === 'search' ? id : '');
    if (view === 'search' && id) { searchSnips(id); if (srch.ly()) srch.loadLyrics(id); }
    // 화면 이동: 머리 영역({{hero}})이 있으면 그 아래(메뉴 막대·본문)부터 보이게. 첫 화면·홈은 맨 위.
    var hero = document.querySelector('.aml-hero');
    if (!keep) window.scrollTo(0, view && hero && rendered ? Math.max(0, hero.getBoundingClientRect().bottom + window.scrollY) : 0);
    rendered = true;
  }
  var rendered = false;

  function renderMenu(view, id) {
    var items = [{ href: link(''), label: t('nav.home'), on: view === '' || view === 'tracks' }];
    items.push({ href: link('singles'), label: t('nav.singles'), on: view === 'singles', tip: t('nav.singles_tip') });   // (SINGLE-MENU) 홈 바로 다음, 0곡이어도 늘
    D.menus.forEach(function (m) { items.push({ href: link('m', m.id), label: menuLabel(m), on: view === 'm' && id === m.id }); });
    if (D.albums.length) items.push({ href: link('albums'), label: t('nav.albums'), on: view === 'albums' || view === 'album' });
    if (GAMES) items.push({ href: link('games'), label: t('nav.games'), on: view === 'games' });   // (GAME-WEB 3.73.0) 게임 (게임 서버가 있고 아티스트가 끄지 않았을 때)
    if (GB_ON) items.push({ href: link('gb'), label: t('gb.title'), on: view === 'gb' });
    if (SOCIALS.length) items.push({ href: link('links'), label: t('nav.links'), on: view === 'links' });
    $menu.innerHTML = items.map(function (x) {
      return '<a class="aml-menu-item' + (x.on ? ' is-active' : '') + (x.tip ? ' aml-has-tip' : '') + '" href="' + esc(x.href) + '"' + (x.on ? ' aria-current="page"' : '') +
        (x.tip ? ' data-tip="' + esc(x.tip) + '" aria-describedby="aml-tip"' : '') + '>' + esc(x.label) + '</a>';
    }).join('');
    menuTip.hide();
    var on = $menu.querySelector('.is-active');
    if (on && on.scrollIntoView && $menu.scrollWidth > $menu.clientWidth) { try { on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* */ } }
  }

  // (SINGLE-MENU, 형 12-18 16:38) 메뉴 말풍선: 마우스를 올리거나 키보드로 오면 바로(지연 없이) 뜬다. 브라우저 title 은 늦게 떠서 안 씀.
  //   메뉴 줄은 가로로 밀리는(overflow) 스킨이 많아 말풍선 하나를 body 에 두고 자리만 맞춘다. 휴대폰(마우스 없음)은 안 띄움.
  var menuTip = (function () {
    var box = null, HOVER = window.matchMedia ? matchMedia('(hover: hover)') : { matches: true };
    function hide() { if (box) box.hidden = true; }
    function show(a, kb) {
      var txt = a.getAttribute('data-tip'); if (!txt || (!kb && !HOVER.matches)) return;
      if (!box) { box = document.createElement('div'); box.id = 'aml-tip'; box.className = 'aml-tip'; box.setAttribute('role', 'tooltip'); document.body.appendChild(box); }
      box.textContent = txt; box.hidden = false;
      var r = a.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
      var x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)), y = r.bottom + 8;
      if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 8);
      box.style.left = Math.round(x) + 'px'; box.style.top = Math.round(y) + 'px';
    }
    function tipOf(e) { return e.target && e.target.closest ? e.target.closest('.aml-has-tip') : null; }
    $menu.addEventListener('mouseover', function (e) { var a = tipOf(e); if (a) show(a, false); });
    $menu.addEventListener('mouseout', function (e) { var a = tipOf(e); if (a && !(e.relatedTarget && a.contains(e.relatedTarget))) hide(); });
    $menu.addEventListener('focusin', function (e) { var a = tipOf(e); if (a && a.matches && a.matches(':focus-visible')) show(a, true); });
    $menu.addEventListener('focusout', hide);
    $menu.addEventListener('click', hide);
    $menu.addEventListener('scroll', hide, { passive: true });
    window.addEventListener('scroll', hide, { passive: true });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
    return { hide: hide };
  })();

  // ── (SEARCH-1 3.65.0, 형 11-28) 검색 ─────────────────────────────────────────────
  //   메뉴 줄 {{menu}} 옆 자리(#aml-search — 모든 스킨에 있음)에 돋보기 + 입력칸. 결과 = #/search/{검색어} (해시 주소라 재생이 끊기지 않음).
  //   기본: 곡 제목 · 앨범 이름 · 장르(모든 언어 이름). 「가사도 찾기」를 켜면 이 채널의 가사 전체(GET /api/lyrics, 곡 바뀔 때만 새로) 도.
  //   모두 브라우저 안에서 찾는다 — aimusiclist 서버 요청 0, 이 채널 요청은 가사 모음 1번(켰을 때·같은 화면에서는 다시 안 받음).
  var srch = (function () {
    var box = document.getElementById('aml-search'), LYK = 'aml_search_ly', lyIdx = null, lyLoading = null;
    function norm(x) { var s2 = String(x == null ? '' : x); try { s2 = s2.normalize('NFKC'); } catch (e) { /* */ } return s2.toLowerCase().replace(/\s+/g, ' ').trim(); }
    function ly() { try { return localStorage.getItem(LYK) === '1'; } catch (e) { return false; } }
    function setLy(on) { try { localStorage.setItem(LYK, on ? '1' : '0'); } catch (e) { /* */ } }
    // 곡마다 찾을 글자 (제목 · 그 곡이 든 앨범 이름 · 장르 키와 모든 언어 이름) — 한 번만 만든다
    var hay = null;
    function hayOf() {
      if (hay) return hay;
      var albumsOf = {};
      D.albums.forEach(function (a) { a.track_ids.forEach(function (i) { (albumsOf[i] = albumsOf[i] || []).push(a.title); }); });
      hay = {};
      D.tracks.forEach(function (tr) {
        var g = (tr.genres || []).map(function (k) { var o = D.genres[k] || {}; return k + ' ' + Object.keys(o).map(function (l) { return o[l]; }).join(' '); }).join(' ');
        hay[tr.id] = { t: norm(tr.title), a: norm((albumsOf[tr.id] || []).join(' ')), g: norm(g) };
      });
      return hay;
    }
    function terms(q) { return norm(q).split(' ').filter(Boolean); }
    function hit(text, ts) { if (!text) return false; var flat = text.replace(/ /g, ''); return ts.every(function (w) { return text.indexOf(w) >= 0 || flat.indexOf(w.replace(/ /g, '')) >= 0; }); }
    // [제목에 있음, 앨범·장르에 있음, 가사에만 있음] 세 묶음 + 이름이 맞는 앨범
    function find(q) {
      var ts = terms(q), H = hayOf(), out = { title: [], meta: [], lyr: [], albums: [] };
      if (!ts.length) return out;
      D.tracks.forEach(function (tr) {
        var h = H[tr.id];
        if (hit(h.t, ts)) out.title.push(tr);
        else if (hit(h.t + ' ' + h.a + ' ' + h.g, ts)) out.meta.push(tr);
        else if (lyIdx && lyIdx[tr.id] && hit(lyIdx[tr.id].n, ts)) out.lyr.push(tr);
      });
      out.albums = D.albums.filter(function (a) { return hit(norm(a.title), ts); });
      return out;
    }
    function snippet(tr, q) {
      var L = lyIdx && lyIdx[tr.id]; if (!L) return '';
      var ts = terms(q), lines = L.raw.split('\n');
      for (var i = 0; i < lines.length; i++) { var nl = norm(lines[i]); if (ts.some(function (w) { return nl.indexOf(w) >= 0; })) return lines[i]; }
      return '';
    }
    function form(q, big) {
      return '<form class="aml-search-form' + (big ? ' is-big' : '') + '" role="search" novalidate>' + ic('search', 'aml-search-ic') +
        '<input class="aml-search-input" type="search" name="q" maxlength="80" autocomplete="off" enterkeyhint="search" value="' + esc(q || '') + '" placeholder="' + esc(t('search.placeholder')) + '" aria-label="' + esc(t('search.placeholder')) + '">' +
        '</form>';
    }
    if (box) box.innerHTML = form('');
    function sync(q) {
      var i = box && box.querySelector('input'); if (!i) return;
      if (document.activeElement !== i) i.value = q || '';
      var ph = t('search.placeholder'); if (i.placeholder !== ph) { i.placeholder = ph; i.setAttribute('aria-label', ph); }   // 언어팩이 늦게 오거나 언어를 바꿔도 (3.66.0)
    }
    function loadLyrics(q) {
      if (lyIdx) return;
      var v = D.tracks.filter(function (x) { return x.ly; }).map(function (x) { return x.id + ':' + x.ly; }).join('|'), h = 0;
      for (var i = 0; i < v.length; i++) h = (h * 31 + v.charCodeAt(i)) | 0;
      if (!v) { lyIdx = {}; return; }
      var st = $content.querySelector('.aml-search-status'); if (st) st.textContent = t('search.lyrics_loading');
      lyLoading = lyLoading || fetch('/api/lyrics?v=' + (h >>> 0).toString(36), { credentials: 'same-origin' })
        .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .then(function (d) { var o = {}; Object.keys((d && d.l) || {}).forEach(function (id) { o[id] = { raw: String(d.l[id]), n: norm(d.l[id]) }; }); lyIdx = o; })
        .catch(function () { lyIdx = null; });
      lyLoading.then(function () {
        lyLoading = null;
        var at = here();
        if (at.view === 'search' && at.id === q) { lists = []; pages = []; $content.innerHTML = searchView(q, true); watchLoads(); searchSnips(q); }
        if (!lyIdx) { var s4 = $content.querySelector('.aml-search-status'); if (s4) s4.textContent = t('search.lyrics_fail'); }
        markPlaying();
      });
    }
    document.addEventListener('submit', function (e) {
      var f = e.target.closest && e.target.closest('.aml-search-form');
      if (!f) return;
      e.preventDefault();
      var q = String(f.elements.q.value || '').trim();
      if (!q) { f.elements.q.focus(); return; }
      f.elements.q.blur();
      var href = link('search', q);
      if (here().view === 'search' && here().id === q) render(true);
      else if (REAL) location.hash = href.replace(/^\/?#?/, '#'); else location.hash = href.replace(/^#?/, '#');
    });
    document.addEventListener('change', function (e) {
      if (!e.target.matches || !e.target.matches('[data-search-ly]')) return;
      setLy(e.target.checked);
      var at = here();
      if (at.view === 'search') { lists = []; pages = []; $content.innerHTML = searchView(at.id); watchLoads(); searchSnips(at.id); markPlaying(); if (e.target.checked) loadLyrics(at.id); }
    });
    return { form: form, find: find, snippet: snippet, sync: sync, ly: ly, loadLyrics: loadLyrics, ready: function () { return !!lyIdx; } };
  })();
  function searchView(q, after) {
    var on = srch.ly();
    var head = '<div class="aml-search-head">' + srch.form(q, true) +
      '<label class="aml-search-ly"><input type="checkbox" data-search-ly' + (on ? ' checked' : '') + '> ' + esc(t('search.lyrics')) + '</label>' +
      '<p class="aml-search-status" role="status">' + (on && !srch.ready() && q ? esc(t('search.lyrics_loading')) : '') + '</p></div>';
    if (!q) return '<section class="aml-section aml-view-search"><h2 class="aml-section-title"><span>' + esc(t('search.title')) + '</span></h2>' + head + '</section>';
    var r = srch.find(q), n = r.title.length + r.meta.length + r.lyr.length + r.albums.length, html = '';
    html += '<section class="aml-section aml-view-search"><h2 class="aml-section-title"><span>' + esc(t('search.title_q', { q: q })) + '</span></h2>' + head;
    if (!n) html += empty(on && !srch.ready() ? t('search.lyrics_loading') : t('search.none'), 'search');
    html += '</section>';
    if (r.albums.length) html += section(t('nav.albums'), albumCards(r.albums), 'aml-view-search-albums');
    var songs = r.title.concat(r.meta);
    if (songs.length) html += section(t('search.songs'), trackList(songs, songs.length <= 50), 'aml-view-search-songs');
    if (r.lyr.length) {
      html += section(t('search.in_lyrics'), trackList(r.lyr, true), 'aml-view-search-lyrics');
    }
    return html;
  }
  // 「가사에서 찾은 곡」 줄마다 찾은 가사 한 줄 (글자만 — textContent)
  function searchSnips(q) {
    Array.prototype.forEach.call($content.querySelectorAll('.aml-view-search-lyrics .aml-track[data-id]'), function (li) {
      var tr = trackById[li.getAttribute('data-id')], line = tr && srch.snippet(tr, q), main = li.querySelector('.aml-track-artist');   // 아티스트 줄 끝에 붙임 (스킨마다 곡 줄 배치가 달라도 같은 자리)
      if (!line || !main || main.querySelector('.aml-search-snip')) return;
      var p2 = document.createElement('span'); p2.className = 'aml-search-snip'; p2.textContent = ' \u00B7 \u201C' + line + '\u201D'; main.appendChild(p2);
    });
  }

  // ── 재생 바 (3-9: 우리사이트 재생 바와 같은 모양, 사이트가 그린다 — 스킨은 색 변수만) ──────────
  // 오디오 요소 2개: audioViz 는 비주얼라이저(소리 분석)를 거치고, audioPlain 은 거치지 않는다.
  // 화면이 꺼져 있을 때(휴대폰 잠금) 다음 곡은 audioPlain 으로 — 꺼진 화면에서 분석기가 멈춰 다음 곡이 안 나오는 것을 막는다.
  var audioViz = new Audio(), audioPlain = new Audio(), audio = audioViz;
  audioViz.preload = 'none'; audioPlain.preload = 'none';
  // 두 요소에 같은 일을 걸되, 지금 쓰는 요소(audio)에서 온 것만 처리
  function onAudio(ev, fn) {
    [audioViz, audioPlain].forEach(function (el) { el.addEventListener(ev, function (e) { if (el === audio) fn(e); }); });
  }
  function useEl(el) {
    if (el === audio) return;
    var old = audio; audio = el;
    old.pause(); old.removeAttribute('src'); try { old.load(); } catch (e) { /* */ }
  }
  var queue = [], pos = -1, failStreak = 0, seeking = false, noticeOn = false, volBefore = 1;
  // 끊김 복구: started 이 곡이 소리를 냈나, moved 마지막으로 앞으로 나간 시각, netFn 기다렸다 다시 할 일
  var started = false, retry = 0, moved = 0, lastT = 0, netWait = 0, netFn = null;
  var MINI = '<span class="aml-viz-mini" aria-hidden="true">' + new Array(8).join('<span class="aml-viz-bar"></span>') + '</span>';
  function B(cls, icon) { return '<button type="button" class="aml-player-btn ' + cls + '">' + ic(icon) + '</button>'; }
  $player.innerHTML =
    '<button type="button" class="aml-player-art" data-p="open"><img alt="" width="44" height="44" hidden>' + MINI + '</button>' +
    '<div class="aml-player-info" data-p="open"><span class="aml-player-title"></span><span class="aml-player-artist"></span></div>' +
    (ADD_ON ? '<button type="button" class="aml-player-btn aml-player-add aml-add" data-add="" hidden>' + ic('plus') + '</button>' : '') +   // 3-25 + aimusiclist (공개곡일 때만 보임)
    (LIKE_ON ? '<button type="button" class="aml-player-btn aml-player-like aml-like" data-like="">' + ic('heart') + '</button>' : '') +   // 3-18 ♥ (휴대폰에서도 보인다)
    '<div class="aml-player-controls">' + B('aml-prev', 'prev') + B('aml-toggle', 'play') + B('aml-next', 'next') + '</div>' +
    '<div class="aml-player-right"><span class="aml-player-time">0:00 / 0:00</span>' + B('aml-player-lyrics', 'lyrics') +
      '<span class="aml-player-vol">' + B('aml-player-mute', 'vol') + '<input class="aml-rng" type="range" min="0" max="100" value="100"></span></div>' +
    '<input class="aml-player-seek aml-player-progress aml-rng" type="range" min="0" max="1000" value="0">' +
    '<span class="aml-player-notice" role="status"></span>';
  $player.setAttribute('role', 'region');
  var $ = function (c, root) { return (root || $player).querySelector(c); };
  var $title = $('.aml-player-title'), $artist = $('.aml-player-artist'), $toggle = $('.aml-toggle'), $art = $('.aml-player-art img');
  var $seek = $('.aml-player-seek'), $time = $('.aml-player-time'), $notice = $('.aml-player-notice');
  var $vol = $('.aml-player-vol input'), $mute = $('.aml-player-mute'), $lyr = $('.aml-player-lyrics');

  // 전체 화면 재생 (휴대폰에서 재생 바를 누르면 위로 올라온다. ⌄·Esc·아래로 끌기로 닫는다)
  var $full = document.createElement('div');
  $full.id = 'aml-fullplayer'; $full.className = 'aml-fullplayer'; $full.hidden = true;
  $full.setAttribute('role', 'dialog'); $full.setAttribute('aria-modal', 'true');
  $full.innerHTML = '<div class="aml-fp-top">' + B('aml-fp-close', 'down') + '<span class="aml-fp-grab" aria-hidden="true"></span><span class="aml-fp-sp"></span></div>' +
    '<div class="aml-fp-art"><img alt="" width="340" height="340" hidden></div>' +
    '<div class="aml-fp-body"><div><div class="aml-fp-title"></div><div class="aml-fp-artist"></div></div>' +
    '<div class="aml-fp-seek"><input class="aml-rng" type="range" min="0" max="1000" value="0"><div class="aml-fp-times"><span class="aml-fp-cur">0:00</span><span class="aml-fp-dur">0:00</span></div></div>' +
    '<div class="aml-fp-ctrl">' + B('aml-prev', 'prev') + B('aml-toggle', 'play') + B('aml-next', 'next') + '</div>' +
    '<div class="aml-fp-more">' + (ADD_ON ? '<button type="button" class="aml-tool aml-fp-add aml-add" data-add="" hidden>' + ic('plus') + '</button>' : '') +   // 3-25 + aimusiclist
      (LIKE_ON ? '<button type="button" class="aml-tool aml-fp-like aml-like" data-like="">' + ic('heart') + '</button>' : '') +
      '<button type="button" class="aml-tool aml-fp-lyrics">' + ic('lyrics') + '</button></div></div>';
  document.body.appendChild($full);
  var $fSeek = $('.aml-fp-seek input', $full), $fToggle = $('.aml-toggle', $full);

  // (GAME-1, 형 11-21) 🎮 게임: 큰 재생 화면의 곡 그림 자리에서 — 누를 때마다 무작위 게임 하나(곡마다 정해진 게임 없음 — 순위 공정).
  //   게임 서버 주소(D.games)가 있을 때만 단추가 보인다. 화면 코드(/_app/games.js)는 처음 누를 때만 받는다(첫 화면 무게 +0).
  //   게임 파일은 게임 서버의 iframe(sandbox=allow-scripts) → 이 사이트 요청·R2 +0. 음악은 그대로 흐른다.
  var GAMES = typeof D.games === 'string' && D.games.length < 300 && /^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)\/([A-Za-z0-9._~-]+\/)*games\/$/.test(D.games) ? D.games : '';
  // (GAME-2) 결과 화면의 세계 순위 1~10위 + [World 순위]: 순위 파일 자리(r)·만든 때(rt)·우리사이트(w) — 모양이 맞을 때만
  var GRANK = GAMES && D.gr && typeof D.gr.r === 'string' && /^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)\/([A-Za-z0-9._~-]+\/)*games-rank\/$/.test(D.gr.r)
    && typeof D.gr.w === 'string' && /^https?:\/\/[a-z0-9.:-]+$/i.test(D.gr.w) ? { r: D.gr.r, rt: typeof D.gr.rt === 'string' ? D.gr.rt : '', w: D.gr.w } : null;
  var GAMES_V = '5', gLoad = null, $fArt = $('.aml-fp-art', $full), $gBtn = null, $gBar = null;
  function gamesJs() {
    if (!gLoad) gLoad = new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = '/_app/games.js?v=' + GAMES_V; s.async = true;
      s.onload = function () { if (window.AML_GAMES) ok(window.AML_GAMES); else { gLoad = null; no(); } };
      s.onerror = function () { gLoad = null; no(); };
      document.head.appendChild(s);
    });
    return gLoad;
  }
  function gameSize(on) {   // 게임 칸은 한 변 280px 이상(크기가 0 이면 게임이 돌기만 하고 안 보인다)
    $full.classList.toggle('is-game', on);
    $fArt.style.width = on ? 'max(280px, min(94vw, 440px, 60vh))' : '';
    $fArt.style.transform = on ? 'none' : '';
  }
  function openGame() {
    if (!GAMES || pos < 0) return;
    if ($full.hidden || !$full.classList.contains('is-open')) openFull();
    gameSize(true);
    gamesJs().then(function (G) {
      G.open(gameOpts({ box: $fArt, onClose: function () { gameSize(false); } }));
    }).catch(function () { gameSize(false); });
  }
  function gamePause() { if (window.AML_GAMES && AML_GAMES.active) AML_GAMES.pause(); }

  // ── (GAME-WEB 3.73.0, 형 12-15) 메뉴 「게임」 화면 — 게임 서버의 모든 게임 · 고르면 이 화면 안에서 · 음악은 계속 ──
  //   곡이 안 나오고 있으면 게임을 고를 때 내 곡 전체를 틀어 준다(노래 들으며 게임). 게임 파일·목록·아이콘은 게임 서버에서만(이 사이트 요청 +0).
  //   「순위에 올리기」: 판이 끝난 순간 나오던 곡과 함께 aimusiclist /game-score 작은 창(로그인·동의·한 번 누르기) — 자동 전송 없음(순위 공정).
  function gameOpts(o) {
    o.base = GAMES; o.rank = GRANK;
    o.levels = function () { return viz.lv.slice(0, 7); };
    o.now = function () { var tr = pos >= 0 ? trackById[queue[pos]] : null; return tr && !audio.paused ? tr.id : ''; };   // 멈춰 있으면 「나오던 곡」 없음
    if (GSC) {
      o.submit = function (g, r) {
        var tr = r.track && trackById[r.track], lg = AML.lang && AML.lang !== 'en' && /^[a-z]{2}(-[a-z]{2})?$/.test(AML.lang) ? '&lang=' + AML.lang : '';
        return GSC + '&g=' + encodeURIComponent(g.id) + '&sv=' + (+g.sv || 1) + '&s=' + Math.max(0, Math.floor(+r.score || 0)) + '&ms=' + Math.max(0, Math.floor(+r.ms || 0)) +
          '&at=' + Math.floor((+r.at || Date.now()) / 1000) + (tr && tr.add ? '&track=' + encodeURIComponent(tr.id) : '') + lg;
      };
      o.openWin = function (u) { if (MOBILE.matches) window.open(u, '_blank'); else window.open(u, 'amlGameScore', 'width=420,height=640,noopener,noreferrer'); };   // 담기(3-25)와 같은 창
    }
    return o;
  }
  var GSC = GAMES && typeof D.gsc === 'string' && /^https?:\/\/[a-z0-9.:-]+\/game-score\?site=[A-Za-z0-9_-]{1,16}$/.test(D.gsc) ? D.gsc : '', room = null;
  function gamesView() {
    return '<section class="aml-section aml-view-games"><h2 class="aml-section-title"><span>' + esc(t('nav.games')) + '</span></h2>' +
      '<p class="aml-games-lead">' + esc(t('games.lead')) + '</p>' +
      '<div class="aml-game-room" id="aml-game-room" hidden><div class="aml-game-box" id="aml-game-box"></div></div>' +
      '<ul class="aml-games" id="aml-games" aria-busy="true"><li class="aml-games-wait">' + esc(t('games.loading')) + '</li></ul></section>';
  }
  function gamesFill() {
    gamesJs().then(function (G) { return G.list(GAMES).then(function (list) { drawGames(G, list); }); })
      .catch(function () { var ul = document.getElementById('aml-games'); if (ul) { ul.removeAttribute('aria-busy'); ul.innerHTML = '<li class="aml-games-wait">' + esc(t('games.failed')) + '</li>'; } });
  }
  function drawGames(G, list) {
    var ul = document.getElementById('aml-games'); if (!ul) return;
    ul.removeAttribute('aria-busy');
    var nf = null; try { nf = new Intl.NumberFormat(AML.lang || 'en'); } catch (e) { nf = null; }
    ul.innerHTML = list.map(function (g) {
      var icon = typeof g.icon === 'string' && /^[A-Za-z0-9._-]{1,80}\.(svg|png|webp)$/.test(g.icon) ? GAMES + g.icon : '', b = G.best(g);
      return '<li class="aml-game-item"><button type="button" class="aml-game-card" data-game="' + esc(g.id) + '">' +
        (icon ? '<img class="aml-game-icon" src="' + esc(icon) + '" alt="" width="96" height="96" loading="lazy" referrerpolicy="no-referrer">' : '<span class="aml-game-icon is-empty">🎮</span>') +
        '<span class="aml-game-text"><span class="aml-game-title">' + esc(G.name(g)) + '</span>' +
        '<span class="aml-game-how">' + esc(G.how(g)) + '</span>' +
        (b ? '<span class="aml-game-best">' + esc(t('games.best', { n: nf ? nf.format(b) : String(b) })) + '</span>' : '') + '</span>' +
        '<span class="aml-game-go" aria-hidden="true">' + ic('play') + '</span></button></li>';
    }).join('');
  }
  function openRoom(id) {
    var box = document.getElementById('aml-game-box'), wrap = document.getElementById('aml-game-room');
    if (!box || !GAMES) return;
    if (pos < 0 && D.tracks.length) playQueue(D.tracks.map(function (x) { return x.id; }), 0);   // 노래 들으며 게임 (누른 순간 = 재생 허용)
    wrap.hidden = false; document.body.classList.add('aml-gaming');
    room = box;
    gamesJs().then(function (G) {
      G.open(gameOpts({ box: box, pick: id, onClose: roomClosed, onOther: function () { roomClosed(); var ul = document.getElementById('aml-games'); if (ul) ul.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }));
      try { wrap.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { wrap.scrollIntoView(); }
    }).catch(roomClosed);
  }
  function roomClosed() {
    var wrap = document.getElementById('aml-game-room'); if (wrap) wrap.hidden = true;
    document.body.classList.remove('aml-gaming'); room = null;
  }
  function roomLeave() { if (room && window.AML_GAMES && AML_GAMES.active && AML_GAMES.box === room) AML_GAMES.close(true); room = null; document.body.classList.remove('aml-gaming'); }
  if (GAMES) {
    $fArt.style.position = 'relative';
    $gBtn = document.createElement('button');
    $gBtn.type = 'button'; $gBtn.className = 'aml-fp-game'; $gBtn.textContent = '🎮';
    $gBtn.style.cssText = 'position:absolute;right:10px;bottom:10px;z-index:1;width:44px;height:44px;border:0;border-radius:50%;background:rgb(0 0 0/.55);color:#fff;font-size:20px;line-height:1;cursor:pointer;display:grid;place-items:center;box-shadow:0 2px 8px rgb(0 0 0/.3)';
    $gBtn.addEventListener('click', openGame);
    $fArt.appendChild($gBtn);
    // PC 처럼 넓은 화면은 아래 재생 바에도 🎮 (누르면 큰 재생 화면이 열리며 바로 게임)
    $gBar = document.createElement('button');
    $gBar.type = 'button'; $gBar.className = 'aml-player-btn aml-player-game'; $gBar.textContent = '🎮'; $gBar.style.fontSize = '17px';
    $gBar.addEventListener('click', openGame);
    var $pr = $('.aml-player-right'); $pr.insertBefore($gBar, $pr.firstChild);
    var wide = window.matchMedia ? matchMedia('(min-width: 700px)') : null;
    var gWide = function () { $gBar.hidden = !(wide && wide.matches); };
    gWide(); if (wide && wide.addEventListener) wide.addEventListener('change', gWide);
  }

  function labelPlayer() {
    $player.setAttribute('aria-label', t('player.label'));
    $full.setAttribute('aria-label', t('player.now'));
    [$player, $full].forEach(function (r) {
      $('.aml-prev', r).setAttribute('aria-label', t('player.prev'));
      $('.aml-next', r).setAttribute('aria-label', t('player.next'));
    });
    $('.aml-player-art').setAttribute('aria-label', t('player.open'));
    $('.aml-fp-close', $full).setAttribute('aria-label', t('player.close'));
    if ($gBtn) { $gBtn.setAttribute('aria-label', t('player.games')); $gBtn.title = t('player.games'); $gBar.setAttribute('aria-label', t('player.games')); $gBar.title = t('player.games'); }   // (GAME-1)
    $seek.setAttribute('aria-label', t('player.seek')); $fSeek.setAttribute('aria-label', t('player.seek'));
    $vol.setAttribute('aria-label', t('player.volume'));
    $mute.setAttribute('aria-label', t($vol.value === '0' ? 'player.unmute' : 'player.mute'));
    $lyr.setAttribute('aria-label', t('player.lyrics')); $('.aml-fp-lyrics', $full).setAttribute('aria-label', t('player.lyrics'));
    setToggle(pos >= 0 && !audio.paused);
    if (noticeOn) $notice.textContent = t('player.unavailable');
    if (LIKE_ON && pos >= 0) paintLike(queue[pos]);   // 3-18 ♥ 숨은 이름을 지금 언어로
    if (ADD_ON && pos >= 0) {   // 3-25 + aimusiclist 숨은 이름을 지금 언어로
      var atr = trackById[queue[pos]];
      if (atr && atr.add) [$('.aml-player-add'), $('.aml-fp-add', $full)].forEach(function (b) { if (b) { b.setAttribute('aria-label', addLabel(atr)); b.title = addLabel(atr); } });
    }
  }

  // 3-18 재생 안내 한 줄: 재생 바 바로 위 가운데 작은 알약 (기존 알림 칸 .aml-player-notice 재사용 · role=status). 약 2초 뒤 사라진다.
  var toastT = 0, toldFrom = false;
  function toast(text) {
    if (noticeOn) return;   // "재생할 수 없는 곡" 알림이 떠 있으면 그것이 먼저
    clearTimeout(toastT);
    $notice.classList.remove('is-toast'); $notice.textContent = '';
    void $notice.offsetWidth;   // 같은 글을 다시 띄울 때도 처음부터 보이게(애니메이션 다시 시작)
    $notice.classList.add('is-toast'); $notice.textContent = text;
    toastT = setTimeout(clearToast, 2000);
  }
  function clearToast() {
    clearTimeout(toastT);
    if ($notice.classList.contains('is-toast')) { $notice.classList.remove('is-toast'); if (!noticeOn) $notice.textContent = ''; }
  }

  function playQueue(ids, start) {
    queue = ids.slice(); failStreak = 0;
    userPlay(start || 0);
  }
  // (GAME-2 세 판 통일 5번, 11-22) 사람이 곡을 바꿀 때(곡 누르기 · 이전 · 다음): 게임 칸이 결과 · 「열 수 없어요」 화면이면 닫고 곡 그림으로.
  //   하는 중 · 멈춤 · 시작 전 · 받는 중, 그리고 곡이 끝나 저절로 넘어갈 때(ended · 오류 건너뛰기)는 그대로 둔다 → 그 둘은 playAt 을 바로 부른다.
  function userPlay(i) {
    if (window.AML_GAMES && AML_GAMES.active && AML_GAMES.ended) AML_GAMES.close();
    playAt(i);
  }
  function playAt(i) {
    unwait(); retry = 0; started = false; moved = Date.now(); lastT = 0;
    if (i < 0 || i >= queue.length) { stopUi(); return; }
    pos = i;
    var tr = trackById[queue[i]];
    useEl(document.hidden && viz.mode === 'audio' ? audioPlain : audioViz);
    audio.src = '/a/' + encodeURIComponent(tr.id);
    vizConnect();
    audio.play().catch(function () { /* 오류는 error 이벤트에서 */ });
    if ($player.hidden) { $player.hidden = false; document.body.classList.add('aml-has-player'); }
    var img = imgOf(tr);
    $art.hidden = !img; if (img) $art.src = img; else $art.removeAttribute('src');
    if (!$full.hidden) fullArt();
    $title.textContent = tr.title; $artist.textContent = tr.artist;
    $('.aml-fp-title', $full).textContent = tr.title; $('.aml-fp-artist', $full).textContent = tr.artist;
    $lyr.hidden = !tr.ly; $('.aml-fp-lyrics', $full).hidden = !tr.ly;
    if (LIKE_ON) { [$('.aml-player-like'), $('.aml-fp-like', $full)].forEach(function (b) { b.setAttribute('data-like', tr.id); }); paintLike(tr.id); }
    if (ADD_ON) {   // 3-25 + aimusiclist: 공개곡일 때만 보이고, 같은 곡을 가리키게 한다
      [$('.aml-player-add'), $('.aml-fp-add', $full)].forEach(function (b) {
        if (!b) return;
        b.hidden = !tr.add;
        if (tr.add) { b.setAttribute('data-add', tr.id); b.setAttribute('aria-label', addLabel(tr)); b.title = addLabel(tr); }
      });
    }
    clearToast(); $notice.textContent = ''; noticeOn = false;
    setProgress(0, tr.duration);
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: tr.title, artist: tr.artist, album: D.site.name,
          artwork: img ? [{ src: new URL(img, location.href).href, sizes: '100x100', type: 'image/webp' }] : [] });
      } catch (e) { /* 미지원 */ }
    }
    markPlaying();
  }
  function stopUi() { unwait(); pos = -1; setToggle(false); markPlaying(); }
  function setToggle(playing) {
    [$toggle, $fToggle].forEach(function (b) {
      b.innerHTML = ic(playing ? 'pause' : 'play');
      b.setAttribute('aria-label', t(playing ? 'player.pause' : 'player.play'));
    });
    $player.classList.toggle('is-playing', playing);
    $full.classList.toggle('is-playing', playing);
  }
  function setProgress(cur, d) {
    var p = d ? Math.min(1000, Math.round(cur / d * 1000)) : 0;
    if (!seeking) { $seek.value = p; $fSeek.value = p; }
    var pc = (seeking ? $seek.value : p) / 10 + '%';
    $seek.style.setProperty('--p', pc); $fSeek.style.setProperty('--p', pc);
    $time.textContent = fmtTime(cur) + ' / ' + fmtTime(d);
    if (!$full.hidden) { $('.aml-fp-cur', $full).textContent = fmtTime(cur); $('.aml-fp-dur', $full).textContent = fmtTime(d); }
  }
  function curDur() { return audio.duration || (pos >= 0 ? trackById[queue[pos]].duration : 0); }
  // 목록에서 지금 재생 중인 곡 표시 + 비주얼라이저를 그 줄로 옮긴다
  function markPlaying() {
    var cur = pos >= 0 ? queue[pos] : null;
    var rows = $content.querySelectorAll('.aml-track'), host = null;
    for (var i = 0; i < rows.length; i++) {
      var on = rows[i].getAttribute('data-id') === cur;
      rows[i].classList.toggle('is-playing', on);
      if (on && !host) host = rows[i];
    }
    if (host) { if (viz.el.parentNode !== host) { host.insertBefore(viz.el, host.firstChild); vizConfigure(host); } vizKick(); }
    else { vizClearHost(); if (viz.el.parentNode) viz.el.parentNode.removeChild(viz.el); }
    var cards = $content.querySelectorAll('.aml-song-card[data-id]');
    for (var j = 0; j < cards.length; j++) cards[j].classList.toggle('is-playing', cards[j].getAttribute('data-id') === cur && !audio.paused);
  }

  onAudio('play', function () { setToggle(true); markPlaying(); });
  onAudio('pause', function () { setToggle(false); markPlaying(); });
  onAudio('playing', function () { failStreak = 0; retry = 0; started = true; moved = Date.now(); });
  onAudio('ended', function () { playAt(pos + 1); });
  onAudio('timeupdate', function () {
    if (audio.currentTime > lastT) moved = Date.now();
    lastT = audio.currentTime;
    setProgress(audio.currentTime, curDur());
  });
  onAudio('error', function () { if (pos >= 0 && audio.getAttribute('src')) failed(); });
  // 휴대폰 야외 연속 재생: 인터넷이 약해 끊기면 목록을 건너뛰며 다 써 버리지 않고, 같은 곡을 기다렸다 그 자리부터 다시
  function failed() {
    if (started && retry < 2) return recover();          // 곡 중간 끊김: 먼저 같은 자리부터
    if (navigator.onLine === false) return recover();
    var i = pos;
    fetch('/a/' + encodeURIComponent(queue[pos]), { method: 'HEAD', cache: 'no-store' }).then(function (r) {
      if (i !== pos) return;
      if (r.ok && retry < 3) recover(); else skipOne();     // 곡이 없음(비공개 404 등) → 다음 곡
    }, function () { if (i === pos) recover(); });          // 서버에 안 닿음 = 인터넷 문제 → 기다림
  }
  // 같은 곡을 2·4·8·10초 뒤(인터넷이 돌아오면 바로) 다시. 20번 넘으면 다음 곡
  function recover() {
    if (++retry > 20) return skipOne();
    var i = pos, at = started ? audio.currentTime : 0;
    unwait();
    netFn = function () {
      unwait();
      if (i !== pos) return;
      if (at) audio.addEventListener('loadedmetadata', function f() { audio.removeEventListener('loadedmetadata', f); try { audio.currentTime = at; } catch (e) { /* */ } });
      moved = Date.now(); lastT = at;
      audio.src = '/a/' + encodeURIComponent(queue[pos]);
      audio.play().catch(function () { /* 오류는 error 이벤트에서 */ });
    };
    moved = Date.now() + 60000;
    netWait = setTimeout(netFn, Math.min(10000, 1000 * Math.pow(2, retry)));
  }
  function unwait() { clearTimeout(netWait); netFn = null; }
  // 재생 실패(비공개 전환 → 404 등): 알리고 다음 곡. 연속 3번 실패하면 멈춘다.
  function skipOne() {
    clearToast(); $notice.textContent = t('player.unavailable'); noticeOn = true;
    if (++failStreak >= 3) { stopUi(); return; }
    setTimeout(function () { playAt(pos + 1); }, 1200);
  }
  window.addEventListener('online', function () { if (netFn) netFn(); });
  // 재생 중인데 20초 동안 한 걸음도 안 나가면(신호 약함·시작 안 됨) 다시 잇기
  setInterval(function () {
    if (pos >= 0 && !netFn && !audio.paused && !audio.ended && Date.now() - moved > 20000) failed();
  }, 5000);

  function toggle() {
    if (pos < 0) { if (D.tracks.length) playQueue(allIds(), 0); return; }
    if (netFn) { var f = netFn; unwait(); if (audio.paused) { f(); return; } }   // 기다리는 중: 누르면 바로 다시 / 멈춤
    if (audio.paused) audio.play(); else audio.pause();
  }
  function prev() { if (audio.currentTime > 3) audio.currentTime = 0; else if (pos > 0) userPlay(pos - 1); }
  function next() { if (pos >= 0) userPlay(pos + 1); }
  function onCtl(e) {
    var b = e.target.closest('button, [data-p]');
    if (!b) return;
    var c = b.classList;
    if (c.contains('aml-like')) { if (pos >= 0) toggleLike(b.getAttribute('data-like')); return; }
    if (c.contains('aml-add')) { if (pos >= 0) openAdd(b.getAttribute('data-add')); return; }
    if (c.contains('aml-toggle')) toggle();
    else if (c.contains('aml-prev')) prev();
    else if (c.contains('aml-next')) next();
    else if (c.contains('aml-player-lyrics') || c.contains('aml-fp-lyrics')) { if (pos >= 0) openLyrics(queue[pos], b); }
    else if (c.contains('aml-player-mute')) setVol($vol.value === '0' ? volBefore : 0);
    else if (c.contains('aml-fp-close')) closeFull();
    else if (b.getAttribute('data-p') === 'open' && MOBILE.matches) openFull();
  }
  $player.addEventListener('click', onCtl);
  $full.addEventListener('click', onCtl);
  // 진행선 끌기: 끄는 동안은 시간만 미리 보여 주고, 놓으면 그 자리로
  [$seek, $fSeek].forEach(function (s) {
    s.addEventListener('input', function () {
      seeking = true;
      var d = curDur(); $seek.value = $fSeek.value = s.value;
      $seek.style.setProperty('--p', s.value / 10 + '%'); $fSeek.style.setProperty('--p', s.value / 10 + '%');
      $time.textContent = fmtTime(s.value / 1000 * d) + ' / ' + fmtTime(d);
      $('.aml-fp-cur', $full).textContent = fmtTime(s.value / 1000 * d);
    });
    s.addEventListener('change', function () {
      seeking = false;
      if (audio.duration) audio.currentTime = s.value / 1000 * audio.duration;
    });
  });
  // 음량 (이 기기에 기억)
  function setVol(v, quiet) {
    v = Math.max(0, Math.min(1, Number(v) || 0));
    if (v > 0) volBefore = v;
    audioViz.volume = audioPlain.volume = v; audioViz.muted = audioPlain.muted = v === 0;
    $vol.value = Math.round(v * 100); $vol.style.setProperty('--p', Math.round(v * 100) + '%');
    $mute.innerHTML = ic(v === 0 ? 'mute' : 'vol');
    $mute.setAttribute('aria-label', t(v === 0 ? 'player.unmute' : 'player.mute'));
    if (!quiet) { try { localStorage.setItem('aml_volume', String(v)); } catch (e) { /* */ } }
  }
  $vol.addEventListener('input', function () { setVol($vol.value / 100); });
  (function () { var v = 1; try { var x = parseFloat(localStorage.getItem('aml_volume')); if (x >= 0 && x <= 1) v = x; } catch (e) { /* */ } setVol(v, true); })();

  var lastFocus = null;
  function openFull() {
    viewsCss();   // (E-3)
    if (pos < 0) return;
    lastFocus = document.activeElement;
    $full.hidden = false;
    fullArt();
    setProgress(audio.currentTime, curDur());
    requestAnimationFrame(function () { $full.classList.add('is-open'); document.body.classList.add('aml-lock'); $('.aml-fp-close', $full).focus(); });
  }
  function closeFull() {
    if ($full.hidden) return;
    gamePause();   // (GAME-1) 화면이 가려지면 게임을 멈춘다(다시 하기는 사용자가 누를 때)
    $full.classList.remove('is-open'); $full.style.transform = '';
    document.body.classList.remove('aml-lock');
    setTimeout(function () { if (!$full.classList.contains('is-open')) $full.hidden = true; }, 420);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  // 아래로 끌어 닫기 (손가락을 따라 내려오고, 90px 넘게 끌면 닫힘)
  var y0 = null;
  $full.addEventListener('touchstart', function (e) { y0 = e.target.closest('input') || $full.scrollTop > 0 ? null : e.touches[0].clientY; }, { passive: true });
  $full.addEventListener('touchmove', function (e) { if (y0 !== null) { var dy = e.touches[0].clientY - y0; $full.style.transform = dy > 0 ? 'translateY(' + dy + 'px)' : ''; } }, { passive: true });
  $full.addEventListener('touchend', function (e) {
    if (y0 === null) return;
    var dy = e.changedTouches[0].clientY - y0; y0 = null;
    if (dy > 90) closeFull(); else $full.style.transform = '';
  }, { passive: true });

  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('play', toggle);
      navigator.mediaSession.setActionHandler('pause', toggle);
      navigator.mediaSession.setActionHandler('previoustrack', function () { if (pos > 0) userPlay(pos - 1); });
      navigator.mediaSession.setActionHandler('nexttrack', next);
    } catch (e) { /* 미지원 */ }
  }

  // 곡 줄 클릭 → 그 목록 전체를 대기열로 재생 / 같은 곡이면 일시정지·재개. 줄 안의 버튼은 먼저 골라낸다.
  $content.addEventListener('click', function (e) {
    var b;
    if ((b = e.target.closest('[data-load-more]'))) { loadMore(+b.getAttribute('data-load-more'), true); return; }
    if ((b = e.target.closest('[data-sort]'))) { if (!b.classList.contains('is-on')) resort(b.getAttribute('data-sort')); return; }
    if ((b = e.target.closest('[data-like]'))) { toggleLike(b.getAttribute('data-like')); return; }
    if ((b = e.target.closest('[data-add]'))) { openAdd(b.getAttribute('data-add')); return; }
    if ((b = e.target.closest('[data-more]'))) { openMore(b, b.getAttribute('data-more')); return; }
    if ((b = e.target.closest('[data-lyrics]'))) { openLyrics(b.getAttribute('data-lyrics'), b); return; }
    if ((b = e.target.closest('[data-gb]'))) { goGb(b.getAttribute('data-gb')); return; }
    if ((b = e.target.closest('[data-card-play]'))) { playOne(b.getAttribute('data-card-play')); return; }
    if ((b = e.target.closest('[data-song-play]'))) { playOne(b.getAttribute('data-song-play')); return; }   // 3-27 곡 화면 [재생]
    if ((b = e.target.closest('[data-gb-page]'))) { if (!b.disabled && !b.classList.contains('is-on')) gbLoad(+b.getAttribute('data-gb-page'), true); return; }
    if (e.target.closest('.aml-gb-unlink')) { gb.draftTrack = ''; keepDraft(); location.hash = '#/gb'; return; }
    if ((b = e.target.closest('[data-game]'))) { openRoom(b.getAttribute('data-game')); return; }   // (GAME-WEB) 게임 목록에서 고른 게임
    if ((b = e.target.closest('a.aml-gchip'))) { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pickChip(b); } return; }   // (GENRE-CHIP) 칩 = 목록만 거름
    if (e.target.closest('a.aml-track-title')) return;   // (SONG-LINK) 제목은 곡 화면으로 (화면 이동은 아래 링크 처리가 한다)
    var row = e.target.closest('.aml-track');
    if (row) {
      var id = row.getAttribute('data-id');
      if (pos >= 0 && queue[pos] === id) { if (audio.paused) audio.play(); else audio.pause(); return; }
      playQueue(lists[+row.parentNode.getAttribute('data-list')], +row.getAttribute('data-i'));
      if (!toldFrom) { toldFrom = true; toast(t('notice.play_from')); }   // 3-18 방문(페이지 열기)당 처음 한 번만
      return;
    }
    if (e.target.closest('.aml-play-all')) {
      var first = $content.querySelector('.aml-list');
      if (first) playQueue(lists[+first.getAttribute('data-list')], 0);
    }
  });
  function goGb(id) { gb.draftTrack = id; location.hash = '#/gb/' + encodeURIComponent(id); }
  function playOne(id) {
    if (!trackById[id]) return;
    if (pos >= 0 && queue[pos] === id) { if (audio.paused) audio.play(); else audio.pause(); return; }
    playQueue([id], 0);
  }
  function playNext(id) {
    if (pos < 0) { playQueue([id], 0); return; }
    var at = queue.indexOf(id, pos + 1);
    if (at > pos) queue.splice(at, 1);
    if (queue[pos] !== id) queue.splice(pos + 1, 0, id);
  }

  // ── ⋯ 메뉴 (다음에 재생 · 가사 · 이 곡에 글 남기기) ────────────────────────────
  var pop = null, popFrom = null, popY = 0;
  function openMore(btn, id) {
    var tr = trackById[id];
    if (!tr) return;
    if (pop && !pop.hidden && popFrom === btn) { closePop(); return; }
    if (!pop) {
      pop = document.createElement('div');
      viewsCss();   // (E-3)
      pop.className = 'aml-pop'; pop.setAttribute('role', 'menu');
      pop.addEventListener('click', function (e) {
        var x = e.target.closest('[data-do]');
        if (!x) return;
        var d = x.getAttribute('data-do'), tid = pop.getAttribute('data-id'), from = popFrom;
        closePop();
        if (d === 'next') { var was = pos >= 0; playNext(tid); if (was) toast(t('notice.play_next')); } else if (d === 'lyrics') openLyrics(tid, from); else if (d === 'gb') goGb(tid);
        else if (d === 'page') go(link('song', tid));   // 3-27 곡 페이지
      });
      document.body.appendChild(pop);
    }
    var item = function (d, icon, label) { return '<button type="button" role="menuitem" data-do="' + d + '">' + ic(icon) + '<span>' + esc(label) + '</span></button>'; };
    pop.setAttribute('data-id', id);
    pop.innerHTML = item('next', 'next-up', t('track.play_next')) + (tr.ly ? item('lyrics', 'lyrics', t('player.lyrics')) : '') + (GB_ON && !GB_MEM ? item('gb', 'chat', t('track.gb_write')) : '') +
      item('page', 'music', t('track.page'));   // 3-27
    pop.hidden = false; popFrom = btn; popY = window.scrollY;
    var r = btn.getBoundingClientRect(), w = pop.offsetWidth, ht = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    pop.style.top = (r.bottom + ht + 8 > window.innerHeight ? Math.max(8, r.top - ht - 4) : r.bottom + 4) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    pop.querySelector('button').focus();
  }
  function closePop() {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    if (popFrom) popFrom.setAttribute('aria-expanded', 'false');
  }
  document.addEventListener('click', function (e) { if (pop && !pop.hidden && !e.target.closest('.aml-pop, [data-more]')) closePop(); }, true);
  window.addEventListener('scroll', function () { if (pop && !pop.hidden && Math.abs(window.scrollY - popY) > 40) closePop(); }, { passive: true });

  // ── 비주얼라이저 ─────────────────────────────────────────────────────────────
  // 막대 7개: 재생 중인 곡 줄 뒤(폭 70%, CSS) + 재생 바 곡 이미지 위(작게). 높이는 transform: scaleY 만 바꾼다.
  // 1) Web Audio 로 실제 소리 분석(음원 /a/ 가 같은 사이트) 2) 안 되거나 iPhone·iPad면 'anim' 흉내.
  // 재생 중이고 탭이 보일 때만 requestAnimationFrame. 움직임 줄이기 설정이면 낮은 막대로 멈춰 있다.
  var VIZ_N = 7;
  var viz = { el: null, bars: [], mini: [], lv: [], mode: '', ctx: null, an: null, buf: null, raf: 0, ph: [],
    fl: null, dl: [0, 0, 0, 0, 0, 0, 0], ref: null, dev: null, src: '', at: 0 };   // (VIZ-LEVEL 3.79.0) 보이는 높이 dl(게임 값 lv 는 그대로)
  (function makeViz() {
    var el = document.createElement('span');
    el.className = 'aml-viz'; el.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < VIZ_N; i++) {
      var b = document.createElement('span'); b.className = 'aml-viz-bar';
      el.appendChild(b); viz.bars.push(b); viz.lv.push(0);
      viz.ph.push({ a: Math.random() * 6.3, s: 2.1 + Math.random() * 2.6, s2: 0.7 + Math.random() * 0.9 });
    }
    viz.el = el;
    viz.mini = Array.prototype.slice.call($player.querySelectorAll('.aml-viz-mini .aml-viz-bar'));
  })();
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function vizConnect() {
    if (viz.mode) { if (viz.ctx && viz.ctx.state === 'suspended') viz.ctx.resume().catch(function () {}); return; }
    viz.mode = 'anim';
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || isIOS()) return;
    try {
      var ctx = new AC();
      var src = ctx.createMediaElementSource(audioViz);
      var an = ctx.createAnalyser();
      an.fftSize = 256; an.smoothingTimeConstant = 0.55;
      src.connect(an); an.connect(ctx.destination);
      viz.ctx = ctx; viz.an = an; viz.buf = new Uint8Array(an.frequencyBinCount); viz.mode = 'audio';
      if (typeof an.getFloatFrequencyData === 'function' && window.Float32Array) viz.fl = new Float32Array(an.frequencyBinCount);   // (VIZ-LEVEL) 실제 dB
      if (ctx.state === 'suspended') ctx.resume().catch(function () {});
      audioViz.addEventListener('play', function () { if (ctx.state !== 'running') ctx.resume().catch(function () {}); });
    } catch (e) { viz.mode = 'anim'; }
  }
  // 막대별 주파수 구간 (낮은 소리 → 높은 소리, 로그 간격 약 60Hz~11kHz)
  function bandsOf(n, rate) {
    var out = [], lo = 60, hi = Math.min(11000, rate / 2), hz = rate / 2 / n;
    for (var i = 0; i < VIZ_N; i++) {
      var f1 = lo * Math.pow(hi / lo, i / VIZ_N), f2 = lo * Math.pow(hi / lo, (i + 1) / VIZ_N);
      var a = Math.max(1, Math.floor(f1 / hz)), b = Math.max(a + 1, Math.ceil(f2 / hz));
      out.push([a, Math.min(n, b)]);
    }
    return out;
  }
  // VISUALIZER-STYLES: row renderers share the existing seven-band analyser.
  // A single SVG, at most 35 marks, is reused; no extra audio graph or requests.
  var VIZ_STYLES = ['bars', 'wave', 'pulse', 'dots', 'ribbon'];
  function vizNode(tag, attrs, parent) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    parent.appendChild(node);
    return node;
  }
  function vizClearHost() {
    if (!viz.host) return;
    viz.host.classList.remove('aml-viz-pulse-host');
    viz.host.style.removeProperty('--aml-viz-halo');
    viz.host = null;
  }
  function vizConfigure(host) {
    if (viz.host !== host) vizClearHost();
    viz.host = host;
    var style = D.viz_pick === true && VIZ_STYLES.indexOf(D.viz_style) >= 0 ? D.viz_style : (getComputedStyle(viz.el).getPropertyValue('--aml-viz-style') || '').trim();
    if (VIZ_STYLES.indexOf(style) < 0) style = VIZ_STYLES.indexOf(D.viz_style) >= 0 ? D.viz_style : 'wave';
    if (style !== viz.style) {
      if (viz.svg && viz.svg.parentNode) viz.svg.parentNode.removeChild(viz.svg);
      viz.svg = null; viz.shapes = []; viz.style = 'bars';
      viz.el.setAttribute('data-viz-style', 'bars');
      if (style !== 'bars' && document.createElementNS) {
        try {
          viz.svg = vizNode('svg', {'class':'aml-viz-graphic', viewBox:'0 0 700 100', preserveAspectRatio:'none', 'aria-hidden':'true', focusable:'false'}, viz.el);
          var i;
          if (style === 'wave' || style === 'ribbon') {
            for (i = 0; i < (style === 'wave' ? 2 : 3); i++) {
              viz.shapes.push(vizNode('path', {fill:'currentColor', 'fill-opacity':i === 0 ? .72 : .34}, viz.svg));
            }
          } else if (style === 'dots') {
            for (i = 0; i < 35; i++) {
              var x = 14 + i * 19.7;
              viz.shapes.push(vizNode('line', {x1:x, x2:x, y1:88, y2:88.1, stroke:'currentColor', 'stroke-linecap':'round', 'vector-effect':'non-scaling-stroke'}, viz.svg));
            }
          } else {
            for (i = 0; i < 6; i++) {
              viz.shapes.push(vizNode('ellipse', {cx:0, cy:50, rx:30+i*95, ry:18+i*9, fill:'none', stroke:'currentColor', 'stroke-opacity':1-i*.12, 'vector-effect':'non-scaling-stroke'}, viz.svg));
            }
          }
          viz.style = style;
          viz.el.setAttribute('data-viz-style', style);
        } catch (_) {
          if (viz.svg && viz.svg.parentNode) viz.svg.parentNode.removeChild(viz.svg);
          viz.svg = null; viz.shapes = [];
        }
      }
    }
    host.classList.toggle('aml-viz-pulse-host', viz.style === 'pulse');
    if (viz.style !== 'pulse') host.style.removeProperty('--aml-viz-halo');
    viz.lastPaint = -Infinity;
  }
  function vizLevel(levels, t) {
    var p = Math.max(0, Math.min(1, t)) * (levels.length - 1), i = Math.floor(p);
    return levels[i] + (levels[Math.min(i+1, levels.length-1)] - levels[i]) * (p-i);
  }
  function vizCurve(points) {
    var d = 'M' + points[0][0].toFixed(1) + ' ' + points[0][1].toFixed(1);
    for (var i = 1; i < points.length; i++) {
      var a = points[i-1], b = points[i], x = ((a[0]+b[0])/2).toFixed(1);
      d += ' C' + x + ' ' + a[1].toFixed(1) + ' ' + x + ' ' + b[1].toFixed(1) + ' ' + b[0].toFixed(1) + ' ' + b[1].toFixed(1);
    }
    return d;
  }
  function vizPaint(levels, now) {
    if (!viz.svg || !viz.el.parentNode) return;
    // Only the row art is limited to ~30fps; the seven player/mini bars keep their existing timing.
    if (typeof now === 'number') {
      if (now - viz.lastPaint < 33) return;
      viz.lastPaint = now;
    } else viz.lastPaint = -Infinity;
    var i,j,p,a,b,w,taper,x,style=viz.style;
    if (style === 'wave' || style === 'ribbon') {
      for (i = 0; i < viz.shapes.length; i++) {
        var top = [], bottom = [];
        for (j = 0; j < 9; j++) {
          p=j/8; a=vizLevel(levels,p+(i-1)*.09); taper=Math.sin(Math.PI*p); x=p*700;
          if (style === 'wave') {
            top.push([x,95-taper*(5+a*(i===0?81:57))]); bottom.push([x,99]);
          } else {
            b=50+Math.sin((p*2.2+i*.55)*Math.PI)*(5+a*26)*taper;
            w=(2+a*(i===0?18:12))*taper;
            top.push([x,b-w]); bottom.push([x,b+w]);
          }
        }
        viz.shapes[i].setAttribute('d',vizCurve(top)+vizCurve(bottom.reverse()).replace(/^M/,' L')+' Z');
      }
    } else if (style === 'dots') {
      for (i = 0; i < viz.shapes.length; i++) {
        a=vizLevel(levels,i/(viz.shapes.length-1));
        var y=88-a*65, length=Math.max(.1,(a-.45)*29);
        viz.shapes[i].setAttribute('y1',y.toFixed(1));
        viz.shapes[i].setAttribute('y2',(y+length).toFixed(1));
        viz.shapes[i].setAttribute('stroke-width',(2.2+a*6).toFixed(1));
        viz.shapes[i].setAttribute('opacity',(.4+a*.6).toFixed(2));
      }
    } else if (style === 'pulse') {
      for (i = 0; i < viz.shapes.length; i++) {
        a=vizLevel(levels,i/(viz.shapes.length-1));
        viz.shapes[i].setAttribute('rx',(26+i*105+a*60).toFixed(1));
        viz.shapes[i].setAttribute('ry',(16+i*9+a*30).toFixed(1));
        viz.shapes[i].setAttribute('stroke-width',(1+a*3).toFixed(1));
      }
      if (viz.host) viz.host.style.setProperty('--aml-viz-halo',(1+levels[0]*4).toFixed(1)+'px');
    }
  }
  function setBars(fn, now) {
    var levels = [];
    for (var i = 0; i < VIZ_N; i++) {
      var level = Math.max(0, Math.min(1, fn(i)));
      levels.push(level);
      var s = 'scaleY(' + level.toFixed(3) + ')';
      viz.bars[i].style.transform = s;
      if (viz.mini[i]) viz.mini[i].style.transform = s;
    }
    vizPaint(levels, now);
  }
  // ── (VIZ-LEVEL 3.79.0, 형 12-18) 보이는 높이 = 소리 크기에 비례 ──
  //   옛 방식: 바이트 값(분석기 기본 -100~-30dB)이라 마스터링된 곡은 늘 -30dB 위 → 중간 소리에도 맨 위에 붙음(형 곡 4곡 실측: 85~94% 시간이 90% 이상).
  //   새 방식: 구간마다 실제 dB(float) → ① 그 곡 최근 3초 평균(ref)과 흔들림(dev)을 기준으로 위아래 ② 구간별 보통 크기(TYP)보다 크면 조금 높게·작으면 낮게
  //   ③ 조용한 곳은 FLOOR 아래로 기준을 안 내려 억지로 키우지 않음 ④ 올라갈 땐 빠르게(30ms)·내려올 땐 부드럽게(140ms), 화면 주사율과 상관없이.
  //   실측(형 곡 4곡, dev/viz_level_test 표): 보통 50~60%, 후렴·드럼 때만 90% 이상(약 6% 시간). 게임에 주는 값(viz.lv)은 옛 방식 그대로.
  var VIZ_FLOOR = [-50, -50, -50, -58, -68, -74, -80], VIZ_TYP = [-26, -26, -28, -35, -45, -51, -57];
  function vizShow(bands, now) {
    var dt = viz.at ? Math.max(0, Math.min(50, now - viz.at)) : 16.7; viz.at = now;
    var src = audio.currentSrc || audio.src || '';
    if (src !== viz.src) { viz.src = src; viz.ref = null; }   // 곡이 바뀌면 기준을 새로
    var kr = 1 - Math.exp(-dt / 3000), ku = 1 - Math.exp(-dt / 30), kd = 1 - Math.exp(-dt / 140);
    if (!viz.ref) { viz.ref = []; viz.dev = []; }
    for (var i = 0; i < VIZ_N; i++) {
      var p = 0, n = 0;
      for (var k = bands[i][0]; k < bands[i][1]; k++) { p += Math.pow(10, Math.max(-140, viz.fl[k]) / 10); n++; }
      var d = n ? 10 * Math.log10(p / n + 1e-14) : -140;
      if (viz.ref[i] == null) { viz.ref[i] = Math.max(d, VIZ_FLOOR[i]); viz.dev[i] = 3; }
      viz.ref[i] = Math.max(VIZ_FLOOR[i], viz.ref[i] + (d - viz.ref[i]) * kr);
      viz.dev[i] += (Math.abs(d - viz.ref[i]) - viz.dev[i]) * kr;
      var h = Math.max(3, 1.7 * viz.dev[i]);
      var x = 0.42 + (d - viz.ref[i]) / (2 * h) + Math.max(-0.25, Math.min(0.15, (viz.ref[i] - VIZ_TYP[i]) * 0.015));
      x = Math.max(0, Math.min(1, x));
      viz.dl[i] += (x - viz.dl[i]) * (x > viz.dl[i] ? ku : kd);
    }
  }
  var REST = [0.3, 0.5, 0.38, 0.6, 0.44, 0.52, 0.34];
  function vizFrame(now) {
    viz.raf = 0;
    var playing = pos >= 0 && !audio.paused;
    if (!playing || document.hidden || RM.matches) {   // 멈춤·숨김·움직임 줄이기: 바로 멈춘다
      for (var r = 0; r < VIZ_N; r++) { viz.lv[r] = 0; viz.dl[r] = 0; }
      viz.at = 0;
      setBars(function (i) { return playing && RM.matches ? REST[i] : 0.12; });
      return;
    }
    var target = [], i;
    if (viz.mode === 'audio' && viz.an && audio === audioViz) {
      viz.an.getByteFrequencyData(viz.buf);
      var bands = viz.bands || (viz.bands = bandsOf(viz.buf.length, viz.ctx.sampleRate));
      for (i = 0; i < VIZ_N; i++) {
        var sum = 0, n = 0;
        for (var k = bands[i][0]; k < bands[i][1]; k++) { sum += viz.buf[k]; n++; }
        var v = n ? sum / n / 255 : 0;
        target.push(Math.min(1, Math.pow(v, 1.6) * (1 + i * 0.18)));  // 높은 소리는 원래 작아서 조금 키운다 (게임 값 — 옛 방식 그대로)
      }
      if (viz.fl) { try { viz.an.getFloatFrequencyData(viz.fl); vizShow(bands, now); } catch (e) { viz.fl = null; } }
    } else {
      var s = now / 1000;
      for (i = 0; i < VIZ_N; i++) {
        var p = viz.ph[i];
        target.push(0.2 + 0.65 * Math.abs(Math.sin(s * p.s + p.a)) * (0.55 + 0.45 * Math.sin(s * p.s2 + p.a * 2)));
      }
    }
    for (i = 0; i < VIZ_N; i++) viz.lv[i] += (target[i] - viz.lv[i]) * (target[i] > viz.lv[i] ? 0.45 : 0.12);
    var shown = viz.fl && viz.mode === 'audio' && audio === audioViz ? viz.dl : viz.lv;   // float 이 없는 옛 브라우저·흉내(anim)는 옛 방식
    setBars(function (j) { return 0.12 + 0.88 * shown[j]; }, now);
    viz.raf = requestAnimationFrame(vizFrame);
  }
  function vizKick() { if (!viz.raf) viz.raf = requestAnimationFrame(vizFrame); }
  onAudio('play', vizKick);
  onAudio('pause', vizKick);
  document.addEventListener('visibilitychange', vizKick);
  if (RM.addEventListener) RM.addEventListener('change', vizKick);
  else if (RM.addListener) RM.addListener(vizKick);

  // ── 가사 창 (3-6): SRT 원문에서 번호·시간 줄을 지우고 글자만 ─────────────────────────
  var lyCache = {};
  var modal = null, modalBack = null;
  function srtText(s) {
    return String(s).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map(function (block) {
      return block.split('\n').filter(function (line) {
        return line.trim() && !/^\s*\d+\s*$/.test(line) && !/-->/.test(line);
      }).map(function (line) {
        return line.replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
      }).filter(Boolean).join('\n');
    }).filter(Boolean).join('\n');
  }
  function openModal(title, bodyHtml, from) {
    viewsCss();   // (E-3)
    if (!modal) {
      modal = document.createElement('div');
      modal.className = 'aml-modal'; modal.hidden = true;
      modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
      modal.innerHTML = '<div class="aml-modal-box"><button type="button" class="aml-modal-close">&times;</button>' +
        '<h2 class="aml-modal-title" id="aml-modal-title"></h2><div class="aml-modal-body"></div></div>';
      modal.setAttribute('aria-labelledby', 'aml-modal-title');
      modal.addEventListener('click', function (e) { if (e.target === modal || e.target.closest('.aml-modal-close')) closeModal(); });
      document.body.appendChild(modal);
    }
    modal.querySelector('.aml-modal-close').setAttribute('aria-label', t('modal.close'));
    modal.querySelector('.aml-modal-title').textContent = title;
    modal.querySelector('.aml-modal-body').innerHTML = bodyHtml;
    modal.hidden = false;
    modalBack = from || null;
    modal.querySelector('.aml-modal-close').focus();
  }
  function closeModal() {
    if (!modal || modal.hidden) return false;
    modal.hidden = true;
    if (modalBack && modalBack.focus) modalBack.focus();
    return true;
  }
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (pop && !pop.hidden) { var f = popFrom; closePop(); if (f) f.focus(); return; }
    if (!closeModal()) closeFull();
  });
  function openLyrics(id, from) {
    gamePause();   // (GAME-1) 가사 창이 게임을 가린다
    var tr = trackById[id];
    if (!tr || !tr.ly) return;
    var title = t('lyrics.title', { title: tr.title });
    var key = id + '?v=' + tr.ly;
    if (lyCache[key] != null) { openModal(title, '<p class="aml-lyrics-text">' + esc(lyCache[key]) + '</p>', from); return; }
    openModal(title, '<p class="aml-lyrics-text aml-loading">' + esc(t('lyrics.loading')) + '</p>', from);
    fetch('/l/' + encodeURIComponent(id) + '?v=' + encodeURIComponent(tr.ly))
      .then(function (r) { if (!r.ok) throw 0; return r.text(); })
      .then(function (txt) {
        lyCache[key] = srtText(txt) || t('lyrics.empty');
        if (!modal.hidden) modal.querySelector('.aml-modal-body').innerHTML = '<p class="aml-lyrics-text">' + esc(lyCache[key]) + '</p>';
      })
      .catch(function () {
        if (!modal.hidden) modal.querySelector('.aml-modal-body').innerHTML = '<p class="aml-lyrics-text">' + esc(t('lyrics.failed')) + '</p>';
      });
  }

  // ── 방명록 (3-6): /api/gb 로만 주고받고 페이지는 그대로 → 재생이 끊기지 않는다. 링크 금지, 숨은 칸 website 는 로봇 함정 ──
  var gb = { page: 1, pages: 1, draftTrack: '', name: '', text: '', seq: 0 };
  var GB_LINK = /(https?:|ftp:|\/\/|www\.|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:[a-z]{2,24}|xn--[a-z0-9-]+)\b)/i;
  try { gb.name = localStorage.getItem('aml_gb_name') || ''; } catch (e) { /* 저장 불가 */ }
  function songCard(id) {
    var tr = trackById[id];
    if (!tr) {
      return '<div class="aml-song-card is-deleted"><span class="aml-song-card-img"></span><span class="aml-song-card-info">' +
        '<span class="aml-song-card-title">' + esc(t('gb.deleted_song')) + '</span></span></div>';
    }
    var s = imgOf(tr);
    return '<div class="aml-song-card" data-id="' + esc(id) + '">' +
      (s ? '<img class="aml-song-card-img" src="' + esc(s) + '" alt="" loading="lazy" width="44" height="44">' : '<span class="aml-song-card-img"></span>') +
      '<span class="aml-song-card-info"><span class="aml-song-card-title">' + esc(tr.title) + '</span><span class="aml-song-card-artist">' + esc(tr.artist) + '</span></span>' +
      '<button type="button" class="aml-song-card-play" data-card-play="' + esc(id) + '" aria-label="' + esc(t('track.play', { title: tr.title })) + '">' + ic('play') + '</button></div>';
  }
  function gbView(trackId) {
    gb.draftTrack = trackId && trackById[trackId] ? trackId : '';
    var about = gb.draftTrack ? '<div class="aml-gb-about">' + songCard(gb.draftTrack) +
      '<button type="button" class="aml-tool aml-gb-unlink">' + esc(t('gb.unlink')) + '</button></div>' : '';
    var head = '<section class="aml-section aml-view-gb"><h2 class="aml-section-title">' + esc(t('gb.title')) + '</h2>';
    var tail = '<ol class="aml-gb-list" id="aml-gb-list"><li class="aml-empty">' + esc(t('gb.loading')) + '</li></ol>' +
      '<div class="aml-gb-pager" id="aml-gb-pager" role="navigation" aria-label="' + esc(t('gb.pages')) + '" hidden></div></section>';
    if (GB_MEM) return head + '<p class="aml-gb-members" style="margin:0 0 14px;padding:12px 14px;border-radius:10px;background:rgba(127,127,127,.10);opacity:.9">' + esc(t('gb.members_only')) + '</p>' + tail;
    return head +
      '<form class="aml-gb-form" id="aml-gb-form" novalidate>' + about +
        '<input class="aml-gb-name" name="name" type="text" maxlength="20" autocomplete="nickname" placeholder="' + esc(t('gb.name')) + '" aria-label="' + esc(t('gb.name')) + '" value="' + esc(gb.name) + '">' +
        '<textarea class="aml-gb-text" name="text" maxlength="500" rows="4" placeholder="' + esc(t('gb.text')) + '" aria-label="' + esc(t('gb.text')) + '">' + esc(gb.text) + '</textarea>' +
        '<div class="aml-hp" aria-hidden="true"><label>Website <input name="website" type="text" tabindex="-1" autocomplete="off" value=""></label></div>' +
        '<div class="aml-gb-row"><span class="aml-gb-count">' + charCount(gb.text) + '/500 · ' + esc(t('gb.no_links')) + '</span>' +
        '<button type="submit" class="aml-gb-submit">' + esc(t('gb.submit')) + '</button></div>' +
        '<p class="aml-gb-msg" role="status"></p></form>' + tail;
  }
  function charCount(s) { return Array.from ? Array.from(s || '').length : String(s || '').length; }
  function keepDraft() {
    var f = document.getElementById('aml-gb-form');
    if (!f) return;
    gb.name = f.elements.name.value; gb.text = f.elements.text.value;
  }
  function fmtDate(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    try { return d.toLocaleString(AML.lang, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }
  function gbMsg(text, isErr) {
    var m = document.querySelector('.aml-gb-msg');
    if (m) { m.textContent = text; m.classList.toggle('is-err', !!isErr); }
  }
  function errText(e) { return AML.errText ? AML.errText(e) : t(e && e.code ? e.code : 'err.unknown'); }
  function gbLoad(page, scroll) {
    var seq = ++gb.seq;
    var list = document.getElementById('aml-gb-list');
    if (!list) return;
    fetch('/api/gb?page=' + (page | 0 || 1), { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: { code: 'err.server' } }; }); })
      .then(function (d) {
        if (seq !== gb.seq || !document.getElementById('aml-gb-list')) return;
        if (!d || d.ok === false) throw (d && d.error) || { code: 'err.server' };
        gb.page = d.page; gb.pages = d.pages;
        list.innerHTML = d.posts.length ? d.posts.map(gbPostHtml).join('') : '<li class="aml-empty">' + ic('chat', 'aml-empty-ic') + esc(t('gb.empty')) + '</li>';
        // (GB-PASS) 프로필 사진을 못 읽으면 이름 첫 글자 동그라미로 (인라인 onerror 는 CSP 가 막음)
        Array.prototype.forEach.call(list.querySelectorAll('img[data-gb-av]'), function (im) {
          im.addEventListener('error', function () { var sp = document.createElement('span'); sp.setAttribute('aria-hidden', 'true'); sp.style.cssText = GB_AV; sp.textContent = im.getAttribute('data-gb-av'); im.replaceWith(sp); }, { once: true });
        });
        var pager = document.getElementById('aml-gb-pager');
        pager.hidden = d.pages <= 1;
        pager.innerHTML = gbPager(d.page | 0, d.pages | 0);
        markPlaying();
        if (scroll) list.scrollIntoView({ block: 'start' });
      })
      .catch(function (e) {
        if (seq !== gb.seq) return;
        var l = document.getElementById('aml-gb-list');
        if (l) l.innerHTML = '<li class="aml-empty">' + esc(e && e.code ? errText(e) : t('err.network')) + '</li>';
      });
  }
  // (GB-PASS 3.63.0) 글 한 개 — 회원 글(mv)은 작은 사진 + 「회원」, 웹 글은 이름만, 남의 비밀글은 한 줄, 주인 답글은 아래 들여쓰기
  var GB_AV = 'width:28px;height:28px;border-radius:50%;flex:none;object-fit:cover;display:inline-grid;place-items:center;font-size:12px;font-weight:600;' +
    'background:rgba(127,127,127,.18);overflow:hidden';
  var GB_TAG = 'display:inline-block;margin-left:6px;padding:0 7px;border-radius:999px;font-size:11px;line-height:18px;font-weight:500;letter-spacing:.02em;' +
    'background:rgba(127,127,127,.14);opacity:.85;vertical-align:1px';
  function gbPostHtml(p) {
    if (p.secret && p.text == null) {
      return '<li class="aml-gb-post aml-gb-secret"><div class="aml-gb-head"><span class="aml-gb-name" style="opacity:.7">\uD83D\uDD12 ' + esc(t('gb.secret_hidden')) +
        '</span><span class="aml-gb-time">' + esc(fmtDate(p.at)) + '</span></div></li>';
    }
    var nm = esc(p.n || p.name || '');
    var who = p.mv
      ? '<span style="display:inline-flex;align-items:center;gap:8px">' + (p.a ? '<img src="' + esc(p.a) + '" alt="" width="28" height="28" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-gb-av="' + esc(Array.from(p.n || p.name || '?')[0] || '?') + '" style="' + GB_AV + '">'
          : '<span aria-hidden="true" style="' + GB_AV + '">' + esc(Array.from(p.n || p.name || '?')[0] || '?') + '</span>') +
        (p.c ? '<a class="aml-gb-name" href="' + esc(p.c) + '" target="_blank" rel="noopener" style="color:inherit;text-decoration:none"><b>' + nm + '</b></a>' : '<b class="aml-gb-name">' + nm + '</b>') +
        '<span style="' + GB_TAG + ';margin-left:0">' + esc(t(p.ar ? 'gb.artist' : 'gb.member')) + '</span>' + (p.secret ? '<span style="' + GB_TAG + '">\uD83D\uDD12 ' + esc(t('gb.secret')) + '</span>' : '') + '</span>'
      : '<b class="aml-gb-name">' + nm + '</b>';
    var reply = p.reply && p.reply.text ? '<div class="aml-gb-reply" style="margin:10px 0 0 14px;padding:8px 0 2px 12px;border-left:2px solid rgba(127,127,127,.35)">' +
        '<div class="aml-gb-head"><b class="aml-gb-name">' + esc(t('gb.artist_reply')) + '</b><span class="aml-gb-time">' + esc(fmtDate(p.reply.at)) + '</span></div>' +
        '<p class="aml-gb-body">' + esc(p.reply.text) + '</p></div>' : '';
    return '<li class="aml-gb-post' + (p.mv ? ' aml-gb-member' : '') + '">' + (p.track ? songCard(p.track) : '') +
      '<div class="aml-gb-head"' + (p.mv ? ' style="display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px"' : '') + '>' + who + '<span class="aml-gb-time">' + esc(fmtDate(p.at)) +
        (p.edited_at ? ' · <span class="aml-gb-edited" title="' + esc(fmtDate(p.edited_at)) + '">' + esc(t('gb.edited')) + '</span>' : '') + '</span></div>' +
      '<p class="aml-gb-body">' + esc(p.text) + '</p>' + reply + '</li>';
  }
  // 3-18 쪽 번호 ‹ 1 2 3 … 10 › : 한 번에 10개, 10쪽이 넘으면 ‹ › 로 앞·뒤 10쪽 묶음(11~20 …). 지금 쪽은 강조 + aria-current="page".
  function gbPager(page, pages) {
    if (pages <= 1) return '';
    var g0 = Math.floor((page - 1) / 10) * 10 + 1, g1 = Math.min(pages, g0 + 9), h = '';
    var arrow = function (to, key, txt, off) {
      return '<button type="button" class="aml-gb-arrow" data-gb-page="' + to + '" aria-label="' + esc(t(key)) + '"' + (off ? ' disabled' : '') + '>' + txt + '</button>';
    };
    if (pages > 10) h += arrow(g0 - 1, 'gb.prev', '&#8249;', g0 <= 1);
    for (var i = g0; i <= g1; i++) {
      h += '<button type="button" class="aml-gb-num' + (i === page ? ' is-on" aria-current="page' : '') + '" data-gb-page="' + i + '">' + i + '</button>';
    }
    if (pages > 10) h += arrow(g1 + 1, 'gb.next', '&#8250;', g1 >= pages);
    return h;
  }
  $content.addEventListener('input', function (e) {
    if (!e.target.closest('#aml-gb-form')) return;
    keepDraft();
    var c = document.querySelector('.aml-gb-count');
    if (c) c.textContent = charCount(gb.text) + '/500 · ' + t('gb.no_links');
  });
  $content.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.id !== 'aml-gb-form') return;
    e.preventDefault();
    keepDraft();
    var name = gb.name.replace(/\s+/g, ' ').trim(), text = gb.text.trim();
    if (!name || charCount(name) > 20) return gbMsg(t('err.gb.name', { max: 20 }), true);
    if (!text || charCount(text) > 500) return gbMsg(t('err.gb.text', { max: 500 }), true);
    if (GB_LINK.test(name) || GB_LINK.test(text)) return gbMsg(t('err.gb.link'), true);
    var btn = f.querySelector('.aml-gb-submit'); btn.disabled = true;
    gbMsg(t('gb.sending'));
    fetch('/api/gb', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, text: text, track: gb.draftTrack || undefined, website: f.elements.website.value }),
    }).then(function (r) { return r.json().catch(function () { return { ok: false, error: { code: 'err.server' } }; }); })
      .then(function (d) {
        if (!d || d.ok === false) throw (d && d.error) || { code: 'err.server' };
        try { localStorage.setItem('aml_gb_name', name); } catch (x) { /* 저장 불가 */ }
        gb.text = ''; f.elements.text.value = '';
        var c = document.querySelector('.aml-gb-count'); if (c) c.textContent = '0/500 · ' + t('gb.no_links');
        gbMsg(t('gb.posted'));
        gbLoad(1);
      })
      .catch(function (err) { gbMsg(err && err.code ? errText(err) : t('err.network'), true); })
      .then(function () { btn.disabled = false; });
  });

  // ── 구글 애드센스 칸 채우기 (3-6): 광고 코드는 Worker가 만든다. 칸마다 한 번 "채워 달라"고만 알린다 ──
  function fillAds() {
    // (ADS-2) 제휴 광고: 「광고」 표시를 방문자 언어로, 한 자리에 여러 개면 하나를 골라 보인다
    var tags = document.querySelectorAll('[data-aml-ad]');
    for (var j = 0; j < tags.length; j++) tags[j].textContent = AML.t('ad.label');
    var pe = document.querySelectorAll('.aml-promo-empty [data-aml-t]');   // (형 11-26) 아티스트 광고 자리 안내 글
    for (var e2 = 0; e2 < pe.length; e2++) pe[e2].textContent = AML.t(pe[e2].getAttribute('data-aml-t'));
    // (ADS-3) 나라별: ① 지금 나라를 고른 광고 → ② 전 세계(나라 없음 · 「빼고」에 지금 나라가 없음) → 없으면 그 자리를 숨김
    var cc = visitorCc();
    var groups = document.querySelectorAll('.aml-promos');
    for (var g = 0; g < groups.length; g++) {
      if (groups[g].getAttribute('data-aml-pick')) continue;
      var items = groups[g].querySelectorAll('.aml-promo'), mine = [], world = [], empty = -1;
      for (var q = 0; q < items.length; q++) {
        if (items[q].hasAttribute('data-aml-empty')) { empty = q; continue; }   // (형 11-26) 안내 칸은 고르는 후보가 아님
        var f = geoFit(items[q].getAttribute('data-geo'), cc); if (f === 2) mine.push(q); else if (f === 1) world.push(q);
      }
      var pool = mine.length ? mine : world;
      var pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : empty;   // 맞는 광고가 없으면 안내 칸(있을 때)
      for (var k = 0; k < items.length; k++) items[k].hidden = k !== pick;
      if (pick < 0) groups[g].hidden = true;
      groups[g].setAttribute('data-aml-pick', '1');
    }
    var units = document.querySelectorAll('.aml-ad[data-geo]');   // (ADS-3) 애드센스 칸도 나라를 골랐으면 맞지 않는 나라에서는 숨김
    for (var u = 0; u < units.length; u++) if (!geoFit(units[u].getAttribute('data-geo'), cc)) units[u].hidden = true;
    var slots = document.querySelectorAll('ins.adsbygoogle');
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].getAttribute('data-aml-pushed')) continue;
      if (slots[i].closest && slots[i].closest('[hidden]')) continue;   // 숨긴 칸은 채워 달라고 하지 않음
      slots[i].setAttribute('data-aml-pushed', '1');
      try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* 광고 차단기 등 */ }
    }
  }
  // (ADS-3) 방문자 나라: Worker(또는 aimusiclist 중계)가 적은 <html data-aml-cc> → 없으면 브라우저 언어 설정의 지역(ko-KR → KR) → 모름('')
  function visitorCc() {
    var c = document.documentElement.getAttribute('data-aml-cc') || '';
    if (/^[A-Z]{2}$/.test(c)) return c;
    var ls = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']);
    for (var i = 0; i < ls.length; i++) { var m = /^[a-z]{2,3}(?:-[A-Za-z]{4})?-([A-Za-z]{2})\b/.exec(ls[i] || ''); if (m) return m[1].toUpperCase(); }
    return '';
  }
  // 2 = 이 나라를 고른 광고, 1 = 전 세계로 보여도 됨, 0 = 이 나라에는 안 보임
  function geoFit(g, cc) {
    var m = /^([ox]):([A-Z,]+)$/.exec(g || '');
    if (!m) return 1;
    var has = !!cc && (',' + m[2] + ',').indexOf(',' + cc + ',') >= 0;
    if (m[1] === 'o') return has ? 2 : 0;
    return has ? 0 : 1;
  }
  // 3-9 글꼴: 스킨 글꼴 목록에 Pretendard 가 있고 애플 기기가 아니면 사이트 글꼴 CSS 를 붙인다(화면에 나온 글자 조각만 받는다)
  function loadFont() {
    try {
      if (/Mac|iPhone|iPad|iPod/.test(navigator.platform || '') || document.getElementById('aml-font')) return;
      if (!/Pretendard/i.test(getComputedStyle(document.body).fontFamily || '')) return;
      var l = document.createElement('link');
      l.id = 'aml-font'; l.rel = 'stylesheet'; l.href = (MB ? new URL(MB).origin : '') + '/_app/fonts/pretendard-1.3.9/pretendard.css';   // (11-18) 중계 주소면 원래 주소에서 (정적 파일)
      document.head.appendChild(l);
    } catch (e) { /* 기기 글꼴 그대로 */ }
  }

  window.addEventListener('hashchange', function () { keepDraft(); render(); });
  AML.render = render;

  // ── 언어 (3-3): 저장값 → 브라우저 언어 → 사이트 기본 언어 → en. 고른 언어팩 1개만 받는다 ──
  function langBox() {
    var box = document.getElementById('aml-lang');
    if (!box) {
      box = document.createElement('div');
      box.id = 'aml-lang'; box.className = 'aml-lang';
      $menu.parentNode.insertBefore(box, $menu.nextSibling);
    }
    return box;
  }
  function rerender() { var y = window.scrollY; render(); fillAds(); acctDraw(); window.scrollTo(0, y); }

  // ── (11-20 형) 위쪽 「로그인」 / 로그인하면 내 프로필 그림 → 관리 메뉴 ──────────────────────────────
  //   언어 고르기 옆(모든 스킨이 위쪽 메뉴 줄에 둠). 페이지 HTML 은 모두에게 같다(캐시) — 로그인 표시 쿠키 aml_li 가 있을 때만
  //   /api/auth/status 를 1번 묻는다(다른 방문자는 요청 0). 로그인 창은 이 화면 위에서 열려 음악이 끊기지 않는다.
  var ACCT = { on: false, multi: false, checked: false };
  var ACCT_LINKS = [['acct.admin', ''], ['acct.upload', 'upload'], ['acct.albums', 'albums'], ['acct.skins', 'skins'], ['acct.site', 'site'], ['acct.ads', 'ads']];
  function hasHint() { return /(?:^|;\s*)aml_li=1/.test(document.cookie || ''); }
  function acctEl() {
    var el = document.getElementById('aml-acct'); if (el) return el;
    var lb = langBox();
    el = document.createElement('span'); el.id = 'aml-acct'; el.className = 'aml-acct';
    lb.parentNode.insertBefore(el, lb.nextSibling);
    if (!document.getElementById('aml-acct-css')) {   // base.css 예산을 늘리지 않게 이 기능의 모양은 여기서 (CSP style-src 'unsafe-inline' 허용)
      var st = document.createElement('style'); st.id = 'aml-acct-css';
      st.textContent = '.aml-acct{position:relative;display:inline-flex;align-items:center;margin-left:8px;vertical-align:middle}' +
        '.aml-acct-btn{font:inherit;font-size:13px;line-height:1;padding:7px 12px;border-radius:999px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer;opacity:.85}' +
        '.aml-acct-btn:hover{opacity:1}.aml-acct-av{width:32px;height:32px;padding:0;border-radius:50%;overflow:hidden;border:2px solid currentColor;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:14px}' +
        '.aml-acct-av img{width:100%;height:100%;object-fit:cover;display:block}' +
        // (12-02 형) 메뉴 판 = 화면 맨 위층(body 아래, position:fixed) — 왼쪽 메뉴 스킨에서 칸에 갇히거나 브라우저 밖으로 잘리지 않게. 색은 스킨과 상관없이 고정(!important)
        '.aml-acct-menu{position:fixed;left:8px;top:8px;width:max-content;min-width:220px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;box-sizing:border-box;background:#fff!important;color:#1b1b1f!important;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:6px;z-index:2147483000;text-align:left;font-size:14px;line-height:1.4;writing-mode:horizontal-tb}' +
        '.aml-acct-menu *{color:#1b1b1f!important;text-shadow:none!important}.aml-acct-menu .aml-acct-who{color:#6b6b75!important}' +
        '.aml-acct-menu a,.aml-acct-menu button{display:block;width:100%;box-sizing:border-box;padding:9px 12px;border:0;background:none;font:inherit;font-size:14px;text-decoration:none;text-align:left;border-radius:8px;cursor:pointer;white-space:nowrap}' +
        '.aml-acct-menu a:hover,.aml-acct-menu button:hover{background:#f1f0f5}.aml-acct-menu hr{border:0;border-top:1px solid #e6e5ea;margin:4px 6px}' +
        '.aml-acct-menu .aml-acct-who{padding:8px 12px 6px;font-size:12px;color:#6b6b75;word-break:break-all}' +
        '.aml-login-bg{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2000;display:flex;align-items:center;justify-content:center;padding:16px}' +
        '.aml-login{background:#fff;color:#1b1b1f;border-radius:16px;padding:22px;width:100%;max-width:360px;box-shadow:0 20px 50px rgba(0,0,0,.3);font-size:14px}' +
        '.aml-login h2{margin:0 0 4px;font-size:18px}.aml-login p{margin:0 0 12px;color:#6b6b75;font-size:13px}' +
        '.aml-login label{display:block;margin:10px 0 4px;font-size:13px}.aml-login input[type=email],.aml-login input[type=password]{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cfcfd6;border-radius:10px;font:inherit;color:#1b1b1f;background:#fff}' +
        '.aml-login .aml-login-keep{display:flex;gap:6px;align-items:center;margin-top:10px}.aml-login .aml-login-row{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}' +
        '.aml-login button{font:inherit;padding:9px 16px;border-radius:999px;border:1px solid #cfcfd6;background:#fff;color:#1b1b1f;cursor:pointer}.aml-login button.p{background:#6d4aff;border-color:#6d4aff;color:#fff}' +
        '.aml-login .aml-login-msg{min-height:18px;margin:10px 0 0;color:#c0262d;font-size:13px}';
      document.head.appendChild(st);
    }
    return el;
  }
  function adminHref(tab) { return '/admin/' + (tab ? '#' + tab : ''); }
  function acctDraw() {
    var el = acctEl(); if (!el) return;
    el.textContent = '';
    if (!ACCT.on) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'aml-acct-btn'; b.textContent = AML.t('acct.login');
      b.addEventListener('click', loginOpen);
      el.appendChild(b); return;
    }
    var av = document.createElement('button'); av.type = 'button'; av.className = 'aml-acct-btn aml-acct-av';
    av.setAttribute('aria-label', AML.t('acct.menu')); av.title = AML.t('acct.menu'); av.setAttribute('aria-haspopup', 'menu'); av.setAttribute('aria-expanded', 'false');
    var pv = D.site && D.site.profile_v;
    if (/^[0-9a-f]{8}$/.test(pv || '')) { var im = document.createElement('img'); im.src = '/p?v=' + pv; im.alt = ''; av.appendChild(im); }
    else av.textContent = String((D.site && (D.site.artist_name || D.site.name)) || '♪').trim().charAt(0).toUpperCase() || '♪';
    var old = document.getElementById('aml-acct-menu'); if (old) old.parentNode.removeChild(old);   // 다시 그릴 때 body 에 둔 옛 판 지우기
    var mn = document.createElement('div'); mn.id = 'aml-acct-menu'; mn.className = 'aml-acct-menu'; mn.setAttribute('role', 'menu'); mn.hidden = true;
    if (ACCT.email) { var w = document.createElement('div'); w.className = 'aml-acct-who'; w.textContent = ACCT.email; mn.appendChild(w); }
    // (CH-SWITCH 3.66.0) 여러 채널이면 맨 위에 아티스트 바꾸기 목록 — 메뉴를 처음 열 때만 /_app/switch.js 를 불러 목록 1번
    var swBox = null;
    if (ACCT.multi) { swBox = document.createElement('div'); swBox.className = 'aml-acct-sw'; swBox.style.cssText = 'min-width:260px;max-width:320px'; mn.appendChild(swBox); mn.appendChild(document.createElement('hr')); }
    var links = ACCT_LINKS.concat(ACCT.multi ? [['acct.sites', 'sites']] : []);
    links.forEach(function (x) {
      var a = document.createElement('a'); a.href = adminHref(x[1]); a.textContent = AML.t(x[0]); a.setAttribute('role', 'menuitem'); mn.appendChild(a);
    });
    mn.appendChild(document.createElement('hr'));
    var lo = document.createElement('button'); lo.type = 'button'; lo.textContent = AML.t('acct.logout'); lo.setAttribute('role', 'menuitem');
    lo.addEventListener('click', function () {
      fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(function () {}).then(function () {
        document.cookie = 'aml_li=; Path=/; Max-Age=0'; ACCT.on = false; acctDraw();
      });
    });
    mn.appendChild(lo);
    av.addEventListener('click', function (e) {
      e.stopPropagation(); mn.hidden = !mn.hidden; av.setAttribute('aria-expanded', String(!mn.hidden));
      if (!mn.hidden) acctPlace();
      if (!mn.hidden && swBox && !swBox.firstChild) swLoad(function () { if (AML.switcher) AML.switcher.mount(swBox, { tab: '' }); acctPlace(); });
    });
    el.appendChild(av); document.body.appendChild(mn);
  }
  // (12-02) 프로필 단추 기준으로 판 놓기: 오른쪽 끝을 단추에 맞추되 화면 밖이면 단추 왼쪽에서 오른쪽으로 펼침, 아래가 모자라면 위로 — 메뉴가 위·왼쪽 어디에 있는 스킨이든 같게
  function acctPlace() {
    var mn = document.getElementById('aml-acct-menu'), av = document.querySelector('.aml-acct-av');
    if (!mn || mn.hidden || !av) return;
    var r = av.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, w = mn.offsetWidth, h = mn.offsetHeight;
    var x = r.right - w;
    if (x < 8) x = r.left;
    x = Math.max(8, Math.min(x, W - w - 8));
    var y = r.bottom + 8;
    if (y + h > H - 8) y = r.top - h - 8 >= 8 ? r.top - h - 8 : Math.max(8, H - h - 8);
    mn.style.left = Math.round(x) + 'px'; mn.style.top = Math.round(y) + 'px';
  }
  window.addEventListener('resize', acctPlace);
  window.addEventListener('scroll', acctPlace, true);
  // (CH-SWITCH) /_app/switch.js 를 한 번만 (visitor.js 와 같은 곳에서 — 중계 주소면 원래 주소의 정적 파일)
  var swState = 0, swWait = [];
  function swLoad(cb) {
    if (swState === 2) return cb();
    swWait.push(cb);
    if (swState === 1) return;
    swState = 1;
    var me = document.querySelector('script[src*="/_app/visitor.js"]'), base = me ? me.src.replace(/\/_app\/visitor\.js.*$/, '') : '';
    var sc = document.createElement('script'); sc.src = base + '/_app/switch.js?v=1'; sc.async = true;
    sc.onload = function () { swState = 2; var w = swWait; swWait = []; w.forEach(function (f) { f(); }); };
    sc.onerror = function () { swState = 0; swWait = []; };
    document.head.appendChild(sc);
  }
  document.addEventListener('click', function (e) {
    var mn = document.querySelector('.aml-acct-menu');
    if (mn && !mn.hidden && !(e.target.closest && (e.target.closest('.aml-acct') || e.target.closest('.aml-acct-menu')))) { mn.hidden = true; var av = document.querySelector('.aml-acct-av'); if (av) av.setAttribute('aria-expanded', 'false'); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var bg = document.querySelector('.aml-login-bg'); if (bg) { bg.parentNode.removeChild(bg); return; }
    var mn = document.querySelector('.aml-acct-menu'); if (mn) mn.hidden = true;
  });
  function acctCheck() {
    if (!hasHint()) { acctDraw(); return; }
    fetch('/api/auth/status', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      ACCT.on = !!(j && j.logged_in); ACCT.multi = !!(j && j.multi); ACCT.email = (j && j.email) || '';
      if (!ACCT.on) document.cookie = 'aml_li=; Path=/; Max-Age=0';   // 세션이 끝났으면 표시도 지운다(다음부터 묻지 않음)
      acctDraw();
    }).catch(function () { acctDraw(); });
  }
  function loginOpen() {
    var bg = document.createElement('div'); bg.className = 'aml-login-bg';
    var f = document.createElement('form'); f.className = 'aml-login'; f.setAttribute('role', 'dialog'); f.setAttribute('aria-modal', 'true'); f.noValidate = true;
    var h = document.createElement('h2'); h.textContent = AML.t('acct.title'); f.appendChild(h);
    var p0 = document.createElement('p'); p0.textContent = AML.t('acct.only'); f.appendChild(p0);
    var mk = function (id, type, lab, ac) {
      var l = document.createElement('label'); l.htmlFor = id; l.textContent = AML.t(lab); f.appendChild(l);
      var i = document.createElement('input'); i.id = id; i.type = type; i.autocomplete = ac; i.required = true; f.appendChild(i); return i;
    };
    var em = mk('aml-login-email', 'email', 'acct.email', 'username'), pw = mk('aml-login-pw', 'password', 'acct.pw', 'current-password');
    var kl = document.createElement('label'); kl.className = 'aml-login-keep';
    var kp = document.createElement('input'); kp.type = 'checkbox'; kp.id = 'aml-login-keep'; kl.appendChild(kp); kl.appendChild(document.createTextNode(AML.t('acct.keep'))); f.appendChild(kl);
    var msg = document.createElement('p'); msg.className = 'aml-login-msg'; msg.setAttribute('role', 'status'); f.appendChild(msg);
    var row = document.createElement('div'); row.className = 'aml-login-row';
    var cx = document.createElement('button'); cx.type = 'button'; cx.textContent = AML.t('acct.close');
    var ok = document.createElement('button'); ok.type = 'submit'; ok.className = 'p'; ok.textContent = AML.t('acct.submit');
    row.appendChild(cx); row.appendChild(ok); f.appendChild(row);
    bg.appendChild(f); document.body.appendChild(bg);
    var close = function () { if (bg.parentNode) bg.parentNode.removeChild(bg); };
    cx.addEventListener('click', close);
    bg.addEventListener('click', function (e) { if (e.target === bg) close(); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!em.value.trim() || !pw.value) { (em.value.trim() ? pw : em).focus(); return; }
      ok.disabled = true; msg.textContent = '…';
      fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: em.value.trim(), password: pw.value, keep: kp.checked }) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (x) {
          if (x.ok && x.j && x.j.ok !== false) { close(); ACCT.checked = false; acctCheck(); return; }
          var c = x.j && x.j.error && x.j.error.code;
          msg.textContent = AML.t(c === 'err.auth.locked' ? 'acct.err_locked' : c === 'err.auth.no_admin' ? 'acct.err_none' : 'acct.err_wrong');
          ok.disabled = false; pw.value = ''; pw.focus();
        }).catch(function () { msg.textContent = AML.t('err.network'); ok.disabled = false; });
    });
    setTimeout(function () { em.focus(); }, 0);
  }

  AML.setLang(AML.pickLang(D.site.default_lang)).then(function () {
    AML.langSelect(langBox(), rerender);
    acctCheck();
    // (E-3) 첫 화면이 곡·방명록·SNS 모음·검색 화면이면 그 꾸밈(views.css)을 받은 뒤 그린다(서버가 미리 그린 글은 그동안 그대로 보임)
    if (VIEWS_ON[here().view]) viewsCss(render); else { render(); idle(function () { viewsCss(); }); }
    fillAds();
    loadFont();
  });
  }
})();
