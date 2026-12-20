/* public/_app/admin.js — 개인사이트 관리 화면 (/admin/, 첫 설치 때는 / 에서도 열린다)
 * -----------------------------------------------------------------------------
 * 1. 시작: GET /api/auth/status → 관리자 없음이면 "관리자 만들기", 로그인 전이면 로그인, 로그인했으면 관리 화면.
 *    로그인은 HttpOnly 쿠키(aml_s)라서 이 스크립트는 비밀번호·세션 값을 저장하지 않는다.
 * 2. 즉시 반영(3-5): 체크·수정·삭제는 누르는 즉시 저장 → 서버가 catalog 갱신 + ping. "변경 저장" 버튼 없음.
 *    여러 곡 업로드는 ?defer=1 로 올린 뒤 마지막에 POST /api/admin/commit 1번.
 * 3. 맨 위: Cloudflare 무료 사용량(GET /api/admin/usage, 서버 10분 캐시) + aimusiclist 연결 상태 한 줄.
 * 4. 장르: 우리사이트 genres.json → 실패하면 내장 샘플.  409(err.conflict): 다시 불러와서 한 번 더.
 * 5. 3-7: 곡 언어(업로드·수정·여러 곡 한꺼번에·미지정 안내) — 목록 /_app/song-langs.json
 *         SNS(사이트 정보 탭: 큰 5개 고정 칸 + 다른 SNS 최대 5칸) — 목록 /_app/socials.json, 아이콘 /_app/socials.svg
 *         사용량 토큰: 권한 2줄(Account Analytics Read + Account Settings Read), 계정 목록이 비면 계정 ID 직접 입력.
 * 6. 3-8: 확장 항목 "추가 정보" — 서버가 준 fields.json 정상본(state.fields.doc)으로 업로드·곡 수정·사이트 정보 칸을
 *         이 브라우저에서 그린다(Worker는 저장·검사만). text·number·bool·select·multiselect / 모르는 type은 작은 안내만 /
 *         deprecated 는 입력란 없음(값은 서버가 보관·전송). 받은 글자는 모두 esc() 로 글자로만 넣는다.
 *         여러 곡 한꺼번에(select·multiselect) · [Update fields] 버튼(사이트 정보 탭) · 맨 위 새 버전 안내 한 줄.
 * 7. 3-20: 곡마다 "만든 AI 툴" 1개 — 목록은 우리사이트 ai-tools.json(장르처럼 이 브라우저가 바로 받기) → 실패하면 내장 /_app/ai-tools.json.
 *         업로드(기본 Suno, 마지막 고른 것 기억 — 이번 묶음 모든 곡) · 곡 고치기(선택 안 함 포함) · 여러 곡 한꺼번에 · "비어 있는 곡 모두".
 *         hidden 툴은 새로 고를 수 없지만 이미 고른 곡에는 그대로 보인다(그 곡의 고르기 칸에만 나옴).
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var AML = window.AML, t = AML.t;

  var MAX_FILES = 20;
  // 권한 2줄(Account Analytics: Read + Account Settings: Read)이 미리 채워진 Cloudflare 토큰 만들기 주소
  // (Cloudflare "API token template URLs" 문서, 2026-10-28 확인. Account Settings: Read 가 없으면 GET /accounts 가 빈 목록 — 실서버 확인, 3-7)
  var TOKEN_URL = 'https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=' +
    encodeURIComponent(JSON.stringify([{ key: 'account_analytics', type: 'read' }, { key: 'account_settings', type: 'read' }])) +
    '&accountId=%2A&zoneId=all&name=aml-usage';
  var SPRITE = '/_app/socials.svg?v=1';   // SNS 아이콘 (src/ui.js SOCIAL_SPRITE 와 같게)
  var S = {
    status: null, state: null, ui: null, gIdx: null, mains: [], usage: null,
    editTrack: null, albumDraft: null, tab: 'site', q: '', skinView: 'inst',   // 3-10 스킨 탭 [설치된 스킨 | 둘러보기]
    up: { items: [], running: false }, setupAccount: '',
    songLangs: [], socials: [], socialMax: 5, socialMaxUrl: 200,   // 3-7 목록 (정적 JSON)
    sel: {}, onlyNoLang: false, sns: null,                          // 3-7 여러 곡 선택 · 곡 언어 없는 곡만 · SNS 입력 중인 칸
    bulkKey: '',                                                    // 3-8 여러 곡 한꺼번에 — 고른 확장 항목
    pubMinErr: '',                                                  // 3-21 공개 곡이 모자라 막혔을 때 목록 위 안내
  };
  var $ = function (id) { return document.getElementById(id); };
  var panel = $('panel');
  // P-1: PHP판(자기 호스팅)일 때만 다른 곳. 서버가 /api/admin/ui(로그인 전에는 /api/auth/status)에 server:"php" 를 보낸다. Workers판은 이 값이 없다.
  function isPhp() { return !!((S.ui && S.ui.server === 'php') || (S.status && S.status.server === 'php')); }
  function phpDisk() { return isPhp() && !(S.ui && S.ui.storage === 'r2'); }
  // PHP판 전용 문장이 있으면 그것을 (관리 전용 언어 파일 lang-admin 의 php.* 키)
  function tp(key, params) {
    if (isMm() && AML.strings.en['mm.' + key] != null) return t('mm.' + key, Object.assign({ portal: mmInfo().portal || '' }, params || {}));   // M-2
    return isPhp() && AML.strings.en['php.' + key] != null ? t('php.' + key, params) : t(key, params);
  }
  // M-2: meshmelo 호스팅({이름}.meshmelo.com)일 때만. 서버가 ui·auth/status 에 mm:{portal,name,status,…} 를 보낸다. 혼자 설치·Workers판은 이 값이 없다.
  function isMm() { return !!((S.ui && S.ui.mm) || (S.status && S.status.mm)); }
  function mmInfo() { return (S.ui && S.ui.mm) || (S.status && S.status.mm) || {}; }

  // ── 공통 도우미 ─────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(sec) { sec = Math.max(0, sec | 0); return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2); }
  function fmtBytes(b) {
    b = +b || 0;
    if (b >= 1e9) return (b / 1e9).toFixed(2) + ' GB';
    if (b >= 1e6) return (b / 1e6).toFixed(1) + ' MB';
    if (b >= 1e3) return Math.round(b / 1e3) + ' KB';
    return b + ' B';
  }
  function fmtNum(n) { try { return Number(n || 0).toLocaleString(AML.lang); } catch (e) { return String(n || 0); } }
  function fmtClock(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    try { return d.toLocaleString(AML.lang, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return d.toISOString(); }
  }
  function toast(msg, isErr, ms) {   // ms = 떠 있는 시간(없으면 오류 6초·보통 2.5초)
    var el = $('toast');
    el.textContent = msg; el.className = isErr ? 'err' : ''; el.hidden = false;
    clearTimeout(toast.tm); toast.tm = setTimeout(function () { el.hidden = true; }, ms || (isErr ? 6000 : 2500));
  }
  // (RENAME-NOTE 3.79.0, 형 12-19) 곡 이름을 바꿔 저장하면 「퍼지는 데 30분쯤」 알림 4.5초 (버그 아님: 알림 1~2분 → 우리사이트 곡 목록 10분 → PC판·앱 10분)
  function renameNote() { toast(t('rename.spread'), false, 4500); }
  function fail(e) { toast(AML.errText(e && e.code ? e : null), true); }
  function applyTexts(root) {
    var els = (root || document).querySelectorAll('[data-t]');
    for (var i = 0; i < els.length; i++) els[i].textContent = t(els[i].getAttribute('data-t'));
    document.title = t('admin.title');
    var st = $('su-terms'); if (st) st.href = 'https://aimusiclist.com/legal/terms' + (AML.lang && AML.lang !== 'en' ? '.' + AML.lang : '') + '.html';   // (LAW) 화면 언어의 약관
    // 안내 목록 (토큰 만들기, 비밀번호 분실)
    $('token-guide').innerHTML = ['token.guide.1', 'token.guide.2', 'token.guide.3', 'token.guide.4', 'token.guide.5'].map(function (k, i) {
      return '<li>' + esc(t(k)) + (i === 0 ? ' <a class="btn small primary" target="_blank" rel="noopener noreferrer" href="' + esc(TOKEN_URL) + '" data-help="help.setup.token_open">' + esc(t('token.guide.open')) + ' ↗</a>' : '') + '</li>';
    }).join('');
    var forgot = forgotHtml();
    var fg = document.querySelectorAll('.forgot-guide');
    for (var j = 0; j < fg.length; j++) fg[j].innerHTML = forgot;
  }
  function forgotHtml() {
    return ['help.forgot.1', 'help.forgot.2', 'help.forgot.3', 'help.forgot.4'].map(function (k) { return '<li>' + esc(tp(k)) + '</li>'; }).join('');
  }
  function val(id) { var el = $(id); return el ? el.value.trim() : ''; }
  function show(which) { ['setup', 'login', 'app'].forEach(function (x) { $(x).hidden = x !== which; }); }

  // ── API 호출 (쿠키 자동 전송) ─────────────────────────────────────────────
  // body: 객체(JSON) / File·Blob·문자열(그대로) / 함수(재시도 때 다시 만들기 — etag를 새로 넣을 때)
  // type: Content-Type 글자, 또는 { type, headers } (3-9: 프로필 평균 색 X-Aml-Color 처럼 머리글을 더 보낼 때)
  function api(method, path, body, type, retried) {
    var b = typeof body === 'function' ? body() : body;
    var headers = {};
    var payload, opt = type && typeof type === 'object' ? type : null;
    if (opt) { Object.keys(opt.headers || {}).forEach(function (k) { if (opt.headers[k]) headers[k] = opt.headers[k]; }); type = opt.type; }
    if (b instanceof Blob || typeof b === 'string') { payload = b; headers['Content-Type'] = type || b.type || 'application/octet-stream'; }
    else if (b != null) { payload = JSON.stringify(b); headers['Content-Type'] = 'application/json'; }
    return fetch(path, { method: method, headers: headers, body: payload, cache: 'no-store', credentials: 'same-origin' })
      .catch(function () { throw { code: 'err.network' }; })
      .then(function (res) {
        return res.text().then(function (txt) {
          var data = null; try { data = txt ? JSON.parse(txt) : {}; } catch (e) { data = {}; }
          if (res.ok && data.ok !== false) return data;
          var err = (data && data.error) || { code: res.status === 404 ? 'err.not_found' : 'err.server', params: {} };
          if (res.ok && data.ok === false) try { Object.defineProperty(err, 'body', { value: data }); } catch (e) { /* */ }   // (USAGE-WARN) 200 + ok:false 의 나머지 칸(사용량 last·flag)도 넘김
          // M-5: "현재 비밀번호가 틀림"은 로그아웃이 아니다 (전에는 계정 저장에서 비밀번호 칸이 비면 로그인 화면으로 튕겼다)
          if (res.status === 401 && /^\/api\/admin\//.test(path) && err.code !== 'err.auth.wrong_password') { toLogin(t('err.auth.required')); throw err; }
          if (res.status === 409 && err.code === 'err.conflict' && !retried) {   // 동시 수정 → 다시 불러와서 한 번 더
            toast(t('err.conflict'));
            return reload().then(function () { return api(method, path, body, opt || type, true); });
          }
          throw err;
        });
      });
  }

  // ── 상태 불러오기 ─────────────────────────────────────────────────────────
  function normTrack(x) {
      return {
        id: x.id, title: x.title || '', artist: x.artist || null, genres: x.genres || [], duration: x.duration | 0,
        has_audio: !!x.has_audio, aml: !!x.aml, hide: !!x.hide, img: x.img || 0, size: x.size || 0,   // VIS3 hide = 비공개
        img_v: x.img_v || '', lyrics_v: x.lyrics_v || '',   // 3-6: 직접 올린 곡 이미지·가사 (내용 해시)
        prompt_v: /^[0-9a-f]{8}$/.test(x.prompt_v || '') ? x.prompt_v : '', prompt_priv: x.prompt_priv === true,   // (PROMPT-1) 글은 편집을 열 때 받아 옴
        img_lg_v: x.img_lg_v || '',   // 3-16: 같은 자르기로 만든 큰 그림 (없으면 옛 곡 — 안내 한 줄)
        langs: Array.isArray(x.langs) && x.langs.length ? x.langs.slice(0, 2) : null,   // 3-7 곡 언어 (없으면 null)
        ai_tool: typeof x.ai_tool === 'string' && AI_RE.test(x.ai_tool) ? x.ai_tool : '',   // 3-20 만든 AI 툴 (없으면 '')
        vocal: ['f', 'm', 'duet', 'inst'].indexOf(x.vocal) >= 0 ? x.vocal : '', bgm_off: x.bgm_off === true,   // (BGM-SEARCH) 보컬 · 배경음악 허락에서 빼기
        ext: x.ext && typeof x.ext === 'object' && !Array.isArray(x.ext) ? x.ext : {},     // 3-8 확장 항목 값
        created_at: x.created_at || '',   // (STUDIO-WEB) 곡 목록 최신순
      };
  }
  function normAlbum(x) {
      return { id: x.id, title: x.title || '', artist: x.artist || null, track_ids: x.track_ids || [], has_cover: !!x.has_cover, cover_v: x.cover_v || '', aml: !!x.aml, hide: !!x.hide,
        desc: typeof x.desc === 'string' ? x.desc : '', pub_at: typeof x.pub_at === 'string' ? x.pub_at : '',
        lang: typeof x.lang === 'string' ? x.lang : '', created_at: x.created_at || '' };   // (ALBUM-LANG) 앨범 언어   // 3-24 소개글 · 예약 공개 시각(UTC)   // (STUDIO-WEB) 최신순
  }
  // (STUDIO-WEB) 서버가 돌려준 곡·앨범 하나를 화면 자료에 그대로 덮기 (다시 불러오기 없이)
  function mergeInto(dst, src) { Object.keys(dst).forEach(function (k) { delete dst[k]; }); Object.keys(src).forEach(function (k) { dst[k] = src[k]; }); return dst; }
  function normalizeState(raw) {
    var tracks = (raw.tracks || []).map(normTrack);
    var albums = (raw.albums || []).map(normAlbum);
    var site = raw.site || {};
    if (!Array.isArray(site.artists)) site.artists = [];
    site.ads = site.ads || {};
    if (!Array.isArray(site.socials)) site.socials = [];
    S.sns = null;   // 3-7: SNS 입력 칸은 서버 값으로 다시 만든다
    if (!site.ext || typeof site.ext !== 'object' || Array.isArray(site.ext)) site.ext = {};
    return { site: site, tracks: tracks, albums: albums, config: raw.config || {}, aml: raw.aml || {}, account: raw.account || null, domain: raw.domain || {},
      fields: normFields(raw.fields), app: raw.app || {}, news_last: raw.news_last || null, multi: raw.multi || null, gb_remote: raw.gb_remote === true };   // (GB-MODE) gb_remote   // MS-1   // 3-8 · 3-15 가장 새 aimusiclist 소식 (분석 탭 점)
  }
  function reload() {
    return Promise.all([api('GET', '/api/admin/state'), api('GET', '/api/admin/ui')]).then(function (r) {
      S.state = normalizeState(r[0]); S.ui = r[1];
      galCalc();
      render();
      backfillProfileColor();
    });
  }

  // ── 장르 (우리사이트 형식) ───────────────────────────────────────────────────
  // genreIndex: src/ui.js 의 genreIndex()와 같은 규칙. 형식이 바뀌면 두 곳을 함께 고친다.
  function genreIndex(g) {
    if (!g || !Array.isArray(g.genres) || !g.genres.length) return null;
    var idx = {}, mains = [];
    g.genres.forEach(function (m) {
      if (!m || !/^[a-z0-9_-]+$/.test(m.key || '')) return;
      var subs = (Array.isArray(m.subs) ? m.subs : []).filter(function (s) { return s && /^[a-z0-9_-]+$/.test(s.key || ''); });
      idx[m.key] = { names: m.names || {}, main: m.key, is_main: true, subs: subs.map(function (s) { return s.key; }) };
      mains.push(m.key);
      subs.forEach(function (s) { if (!idx[s.key]) idx[s.key] = { names: s.names || {}, main: m.key, is_main: false }; });
    });
    return mains.length ? { idx: idx, mains: mains } : null;
  }
  function loadGenres() {
    var base = S.ui && S.ui.api_base;
    var fromSite = base && /^https?:\/\//.test(base)
      ? fetch(base + '/genres.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      : Promise.resolve(null);
    return fromSite.then(function (g) {
      var gi = genreIndex(g);
      if (gi) return gi;
      $('genre-note').hidden = false;
      return fetch('/_app/genres-sample.json').then(function (r) { return r.json(); }).then(genreIndex);
    }).then(function (gi) { S.gIdx = gi.idx; S.mains = gi.mains; tcLoad(); });   // (TITLE-CODE) 코드표도 미리
  }
  // 3-7 곡 언어·SNS 목록 (정적 파일. 실패해도 화면은 열리고 그 기능만 빈 목록)
  function loadLists() {
    var j = function (u) { return fetch(u, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };
    return Promise.all([j('/_app/song-langs.json'), j('/_app/socials.json'), j('/_app/countries.json')]).then(function (r) {
      S.songLangs = (r[0] && r[0].langs) || [];
      S.countries = (r[2] && Array.isArray(r[2].codes)) ? r[2].codes : [];   // 3-24 활동하는 나라
      S.socials = (r[1] && r[1].socials) || [];
      if (r[1]) { S.socialMax = r[1].max_more || 5; S.socialMaxUrl = r[1].max_url || 200; }
    });
  }
  // ── 3-20 만든 AI 툴 ─────────────────────────────────────────────────────
  // aiIndex: src/aitools.js 의 aiToolIndex() 와 같은 규칙(schema ai-tools-1, id ^[a-z0-9-]{1,24}$). 형식이 바뀌면 두 곳을 함께 고친다.
  var AI_RE = /^[a-z0-9-]{1,24}$/, AI_KEY = 'aml_ai_tool', AI_DEF = 'suno';
  function aiIndex(d) {
    if (!d || d.schema !== 'ai-tools-1' || !Array.isArray(d.tools)) return null;
    var idx = {}, ids = [];
    d.tools.slice(0, 500).forEach(function (x) {
      if (!x || typeof x.id !== 'string' || !AI_RE.test(x.id) || idx[x.id]) return;
      var n = typeof x.name === 'string' ? x.name.trim().slice(0, 40) : '';
      idx[x.id] = { name: n || x.id, hidden: x.hidden === true }; ids.push(x.id);
    });
    return ids.length ? { idx: idx, ids: ids } : null;
  }
  function loadAiTools() {
    var base = S.ui && S.ui.api_base;
    var get = function (u) { return fetch(u, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };
    return (base && /^https?:\/\//.test(base) ? get(base + '/ai-tools.json') : Promise.resolve(null)).then(function (d) {
      return aiIndex(d) || get('/_app/ai-tools.json').then(aiIndex);
    }).then(function (a) { a = a || { idx: {}, ids: [] }; S.aiIdx = a.idx; S.aiIds = a.ids; });
  }
  function aiName(id) { if (id === 'other') return t('ai_tool.other'); var x = S.aiIdx && S.aiIdx[id]; return x ? x.name : id; }
  // 고를 수 있는 툴 = 목록(hidden 빼고) + 이미 고른 값(hidden 이나 목록에 없는 것이어도 그 곡에만)
  function aiOptions(sel, none) {
    var ids = (S.aiIds || []).filter(function (id) { return !S.aiIdx[id].hidden || id === sel; });
    if (sel && ids.indexOf(sel) < 0) ids.push(sel);
    return (none ? '<option value="">' + esc(t('ai_tool.none')) + '</option>' : '') + ids.map(function (id) {
      return '<option value="' + esc(id) + '"' + (id === sel ? ' selected' : '') + '>' + esc(aiName(id)) + '</option>';
    }).join('');
  }
  function aiPick() {   // 업로드 처음 값: 이 브라우저가 마지막에 고른 것(목록에 있고 숨김이 아니면) → Suno
    var v = ''; try { v = localStorage.getItem(AI_KEY) || ''; } catch (e) { /* 저장 불가 */ }
    var ok = function (id) { return id && S.aiIdx && S.aiIdx[id] && !S.aiIdx[id].hidden; };
    return ok(v) ? v : ok(AI_DEF) ? AI_DEF : ((S.aiIds || []).filter(ok)[0] || '');
  }
  function aiField(id, sel, none, helps) {
    return '<div class="grid3"><div><label for="' + id + '" data-help="help.tracks.ai_tool">' + esc(t('ai_tool.label')) + '</label><select id="' + id + '">' + aiOptions(sel, none) + '</select></div><div></div><div></div></div>' +
      helps.map(function (k) { return '<p class="muted xhelp">' + esc(t(k)) + '</p>'; }).join('');
  }
  function aiTag(x) { return x.ai_tool ? ' <span class="tag" title="' + esc(t('ai_tool.label')) + '">✦ ' + esc(aiName(x.ai_tool)) + '</span>' : ''; }
  // 곡 목록 위: "AI 툴이 비어 있는 곡 n곡 → [툴] 로 정하기" (확인 창, 1번 요청)
  function aiFillBox() {
    var n = S.state.tracks.filter(function (x) { return !x.ai_tool; }).length;
    if (!n) return '';
    return '<div class="bulk-ext" id="ai-fill-box" style="margin:0 0 10px;border-top:0;padding-top:0"><span class="muted" data-help="help.tracks.ai_fill">' + esc(AML.tn('ai_tool.empty', n)) + '</span>' +
      '<p class="row" style="margin:6px 0 0"><select id="ai-fill" style="width:auto;max-width:100%" aria-label="' + esc(t('ai_tool.label')) + '">' + aiOptions(aiPick(), false) + '</select>' +
      '<button type="button" class="small primary" data-act="ai-fill" data-help="help.tracks.ai_fill_btn">' + esc(t('ai_tool.fill')) + '</button><span id="ai-fill-msg" class="msg"></span></p></div>';
  }
  function aiFill(btn) {
    var ai = val('ai-fill'), msg = $('ai-fill-msg');
    var ids = S.state.tracks.filter(function (x) { return !x.ai_tool; }).map(function (x) { return x.id; });
    if (!ai || !ids.length) return;
    if (!confirm(t('ai_tool.fill_confirm', { n: ids.length, name: aiName(ai) }))) return;
    aiApply(btn, ids, ai, msg);
  }
  function aiApply(btn, ids, ai, msg) {
    btn.disabled = true; if (msg) { msg.className = 'msg'; msg.textContent = ''; }
    api('POST', '/api/admin/aitool', { track_ids: ids, ai_tool: ai || null }).then(function (r) {
      S.sel = {};
      toast(ai ? t('ai_tool.done', { n: r.count, name: aiName(ai) }) : t('ai_tool.cleared', { n: r.count }));
      return reload();
    }).catch(function (e) { if (msg && msg.isConnected) { msg.className = 'msg err'; msg.textContent = AML.errText(e); } else fail(e); })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }
  function bulkAiBox() {
    return '<div class="bulk-ext"><span class="muted" data-help="help.tracks.bulk_ai">' + esc(t('ai_tool.bulk')) + '</span>' +
      '<p class="row" style="margin:6px 0 0"><select id="bai" style="width:auto;max-width:100%" aria-label="' + esc(t('ai_tool.label')) + '">' + aiOptions(aiPick(), true) + '</select>' +
      '<button type="button" class="primary small" data-act="bulk-ai-apply" data-help="help.tracks.bulk_ai_apply">' + esc(t('bulk.apply')) + '</button><span id="bulk-ai-msg" class="msg"></span></p></div>';
  }
  function bulkAiApply(btn) {
    var ids = selIds(), msg = $('bulk-ai-msg');
    if (!ids.length) { msg.className = 'msg err'; msg.textContent = t('bulk.none'); return; }
    aiApply(btn, ids, val('bai'), msg);
  }

  function gName(k) { var g = S.gIdx && S.gIdx[k]; var n = (g && g.names) || {}; return n[AML.lang] || n.en || k; }
  AML.genreName = gName;
  function genreTags(keys) {
    return keys.map(function (k, i) { return '<span class="tag' + (i === 0 ? ' main' : '') + '">' + esc(gName(k)) + '</span>'; }).join('');
  }
  function mainOptions(sel) {
    return '<option value="">' + esc(t('track.field.choose')) + '</option>' + S.mains.map(function (k) {
      return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(gName(k)) + '</option>';
    }).join('');
  }
  function subOptions(sel) {
    return '<option value="">' + esc(t('track.field.none')) + '</option>' + S.mains.map(function (m) {
      var keys = [m].concat(S.gIdx[m].subs);
      return '<optgroup label="' + esc(gName(m)) + '">' + keys.map(function (k) {
        return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(gName(k)) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }
  // prefix: 'g' (곡 수정) / 'ug' (업로드)
  function genreFields(g, prefix) {
    g = g || []; prefix = prefix || 'g';
    return '<div class="grid3">' +
      '<div><label for="' + prefix + '0" data-help="help.tracks.genre_main">' + esc(t('track.field.genre_main')) + '</label><select id="' + prefix + '0" required>' + mainOptions(g[0]) + '</select></div>' +
      '<div><label for="' + prefix + '1" data-help="help.tracks.genre_sub">' + esc(t('track.field.genre_sub1')) + '</label><select id="' + prefix + '1">' + subOptions(g[1]) + '</select></div>' +
      '<div><label for="' + prefix + '2" data-help="help.tracks.genre_sub">' + esc(t('track.field.genre_sub2')) + '</label><select id="' + prefix + '2">' + subOptions(g[2]) + '</select></div></div>';
  }
  function readGenres(prefix) {
    prefix = prefix || 'g';
    var out = [];
    [0, 1, 2].forEach(function (i) { var v = val(prefix + i); if (v && out.indexOf(v) < 0) out.push(v); });
    return out.length && S.gIdx[out[0]] && S.gIdx[out[0]].is_main ? out : null;
  }

  // ── 3-7 곡 언어 칸: 주 언어 1개 + (선택) 두 번째 언어. 연주곡(zxx)은 혼자만. 이름은 그 언어로 쓴 이름(zxx·mis만 언어팩) ──
  function langName(code) {
    var x = S.songLangs.filter(function (l) { return l.code === code; })[0];
    return x && x.name ? x.name : t('songlang.' + code);
  }
  function langsText(langs) { return (langs || []).map(langName).join(' · '); }
  function langOptions(sel, mode) {   // mode: 'main' | 'main-unset' | 'second'
    var head = mode === 'second' ? '<option value="">' + esc(t('track.field.none')) + '</option>'
      : mode === 'main-unset' ? '<option value="">' + esc(t('track.lang.unset')) + '</option>' : '';
    return head + S.songLangs.filter(function (l) { return mode !== 'second' || l.code !== 'zxx'; }).map(function (l) {
      return '<option value="' + esc(l.code) + '"' + (l.code === sel ? ' selected' : '') + ' lang="' + esc(l.code) + '">' + esc(langName(l.code)) + '</option>';
    }).join('');
  }
  // prefix: 'ul' (업로드) · 'tl' (곡 수정) · 'bl' (여러 곡 한꺼번에). langs 가 없으면 unsetOk 일 때 "지정 안 함"
  function langFields(langs, prefix, unsetOk, help) {
    langs = langs || [];
    var main = langs[0] || '', second = main === 'zxx' ? '' : (langs[1] || '');
    return '<div class="grid3"><div><label for="' + prefix + '0" data-help="help.tracks.lang">' + esc(t('track.field.lang')) + '</label><select id="' + prefix + '0" data-lang-main="' + prefix + '">' +
      langOptions(main, unsetOk && !main ? 'main-unset' : 'main') + '</select></div>' +
      '<div><label for="' + prefix + '1" data-help="help.tracks.lang2">' + esc(t('track.field.lang2')) + '</label><select id="' + prefix + '1"' + (!main || main === 'zxx' ? ' disabled' : '') + '>' +
      langOptions(second, 'second') + '</select></div><div></div></div>' +
      (help ? '<p class="muted" style="margin:4px 0 0">' + esc(t('track.lang.help')) + '</p>' : '');
  }
  // (ALBUM-LANG, 11-27) 앨범 언어: 곡 언어 목록의 코드 하나. 처음 값 = 곡들의 첫 언어 중 가장 많은 것(같으면 앞 곡 것)
  function albLangGuess(items) {
    var n = {}, order = [];
    (items || []).forEach(function (l) { var c = l && l[0]; if (!c) return; if (!n[c]) { n[c] = 0; order.push(c); } n[c]++; });
    var best = '';
    order.forEach(function (c) { if (!best || n[c] > n[best]) best = c; });
    return best;
  }
  function albLangOfTracks(ids) { return albLangGuess((ids || []).map(function (id) { var x = trackById(id); return x && x.langs; })); }
  // (VIS-2) 앨범 목록 「N곡」 앞 언어 칩 — 관리 화면 언어로 된 이름(zxx 연주곡 · mis 기타). 앨범 언어가 없으면 곡 언어로 흐리게, 그것도 없으면 칩 없음
  function langLabel(code) {
    if (code === 'zxx') return t('albumlang.zxx');
    if (code === 'mis') return t('albumlang.mis');
    try { var dn = new Intl.DisplayNames([AML.lang || 'en'], { type: 'language' }).of(code); if (dn && dn !== code) return dn.charAt(0).toLocaleUpperCase(AML.lang || 'en') + dn.slice(1); } catch (e) { /* 옛 브라우저 */ }
    return langName(code);
  }
  function albLangChip(a) {
    var c = a.lang || '', guess = !c;
    if (guess) c = albLangOfTracks(a.track_ids);
    if (!c) return '';
    return '<span class="tag alb-lang' + (guess ? ' guess' : '') + '" title="' + esc(t(guess ? 'albumlang.guess' : 'album.lang.label')) + '"' + (guess ? ' style="opacity:.55"' : '') + '>' + esc(langLabel(c)) + '</span> ';
  }
  function albLangSelect(id, sel, head) {
    return '<select id="' + id + '"><option value="">' + esc(head) + '</option>' + langOptions(sel, 'main') + '</select>';
  }
  function readLangs(prefix) {
    var a = val(prefix + '0'), b = val(prefix + '1');
    if (!a) return null;
    if (a === 'zxx') return ['zxx'];
    return b && b !== a && b !== 'zxx' ? [a, b] : [a];
  }
  document.addEventListener('change', function (e) { if (e.target && e.target.id === 'up-rights') S.up.rights = e.target.checked; });
  document.addEventListener('click', function (e) {   // (CH-SWITCH) 목록 밖을 누르면 닫기
    var p = $('sw-pop'); if (p && !p.hidden && !(e.target.closest && e.target.closest('#sw-wrap'))) { p.hidden = true; var b = $('sw-btn'); if (b) b.setAttribute('aria-expanded', 'false'); }
  });   // (RIGHTS-1) 다시 그려도 체크 그대로
  document.addEventListener('change', function (e) {
    var p = e.target.getAttribute && e.target.getAttribute('data-lang-main');
    if (!p) return;
    var two = $(p + '1'); if (!two) return;
    two.disabled = !e.target.value || e.target.value === 'zxx';
    if (two.disabled || two.value === e.target.value) two.value = '';
  });

  // ── 3-22 AI 결과 붙여넣기: AI 가 지침서(aimusiclist /create-site/genre-guide)를 읽고 답 맨 끝에 쓰는 한 줄
  //    "main | sub1, sub2 | lang | mood1, mood2" → 장르 3칸·곡 언어·분위기(확장 항목 mood, fields.json 을 받은 사이트만)를 채운다.
  //    모양 원본: aimusiclist tools/build_genre_guide.php. 관대하게 읽기: 전각 ｜·대소문자·공백·굵게/따옴표, 앞뒤 설명 줄,
  //    줄바꿈이 사라진 붙여넣기(한 줄 입력칸)까지 — 마지막 "|" 3개짜리 조각을 찾는다. 모르는 값은 그 값만 건너뛰고 알려 준다.
  function aiSquash(s) { return String(s).toLowerCase().replace(/&/g, 'n').replace(/_and_/g, 'n').replace(/[^a-z0-9]/g, ''); }
  function aiLine(text) {
    var s = String(text || '').normalize ? String(text || '').normalize('NFKC') : String(text || '');
    s = s.replace(/[│¦]/g, '|').replace(/[、，]/g, ',').replace(/[*`"“”'‘’]/g, ' ');
    var lines = s.split(/\r?\n/), seg = null;
    for (var i = lines.length - 1; i >= 0 && !seg; i--) {
      var l = lines[i].trim().replace(/^\|+|\|+$/g, '');   // 표 모양 | a | b | c | d | 도
      var p = l.split('|');
      if (p.length >= 4) seg = p.slice(-4);   // 앞에 설명이 붙어 있으면 마지막 4조각
    }
    if (!seg) return null;
    var words = function (part) {   // 쉼표로 나눈 조각들 (빈 조각 버림)
      return part.split(/[,;\/]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    };
    var main = seg[0].trim().split(/[\s:：=]+/).filter(Boolean).pop() || '';
    return { main: main, subs: words(seg[1]), langs: words(seg[2]), moods: words(seg[3]) };
  }
  // ── 3-23 제목 괄호 읽기 — "곡 제목 (메인, 보조1, 보조2; 분위기1, 분위기2, 언어코드) [1].wav"
  //    붙여넣기 칸과 업로드 파일 이름이 이 함수 하나(tagRead)를 쓴다. 목록은 인자 cx 로만 받는다(시험: dev/t23/unit.mjs).
  //    cx = { g: {key: {names:{en,ko,..}, main, is_main}}, moods: [{key,label}] | null, moodMax, langs: ['en', ...] }
  //    ";" 앞 = 장르(첫 장르 = 메인), 뒤 = 분위기 + 언어코드(맨 끝). ";" 가 없으면 하나로 보고 장르 → 분위기 → 언어 순으로 알아본다(Chill 은 장르).
  //    이름 = 우리사이트 영어 표시 이름(R&B, Lo-fi Hip-hop, Folk & Acoustic …) · 키(rnb) · 다른 언어 이름. 대소문자·공백·하이픈 무시.
  //    파일 이름에서 & 가 _ 로 바뀐 경우(R_B, Drum _ Bass), ";" 가 "_ " 나 "," 로 바뀐 경우도 읽는다. 끝의 [1] · (1) 과 (괄호가 읽히면) 맨 앞 트랙 번호 "0 " 는 지운다.
  //    옛 3-22 모양 "main | subs | lang | moods" 도 그대로 읽는다(붙여넣기만).
  function tagNorm(s) {
    return String(s).normalize('NFKC').toLowerCase().replace(/(^|[\s_\-])and(?=[\s_\-]|$)/g, '$1&')
      .replace(/&/g, 'n').replace(/[\s\-_.·・'’"`*()\[\]]+/g, '');
  }
  var TAG_ZXX = ['instrumental', 'inst', 'none', 'nolyrics', 'novocals', 'zxx'];
  function tagLists(cx) {
    var g = [], amp = [], add = function (arr, key, names) {
      var n = [tagNorm(key)];
      Object.keys(names || {}).forEach(function (l) { var v = names[l]; if (typeof v === 'string' && v) { n.push(tagNorm(v)); if (l === 'en' && v.indexOf('&') > 0) amp.push(v); } });
      arr.push({ key: key, n: n });
    };
    Object.keys(cx.g || {}).forEach(function (k) { add(g, k, (cx.g[k] || {}).names); });
    var m = [];
    (cx.moods || []).forEach(function (o) { add(m, o.key, o.label); });
    amp.sort(function (a, b) { return b.length - a.length; });   // Contemporary R&B 를 R&B 보다 먼저
    return { g: g, m: m, amp: amp, langs: cx.langs || [] };
  }
  function tagFind(w, list) {
    var q = tagNorm(w);
    if (!q) return null;
    for (var i = 0; i < list.length; i++) { if (list[i].n.indexOf(q) >= 0) return list[i].key; }
    return null;
  }
  function tagLang(w, codes) {
    if (TAG_ZXX.indexOf(tagNorm(w)) >= 0) return codes.indexOf('zxx') >= 0 ? 'zxx' : null;
    var c = String(w).trim().toLowerCase().split(/[-_]/)[0];   // pt-BR → pt
    return /^[a-z]{2,3}$/.test(c) && codes.indexOf(c) >= 0 ? c : null;
  }
  // "R_B" · "R and B" · "Drum _ Bass" → 표시 이름 그대로 (나누기 전에)
  function tagFixAmp(s, amp) {
    amp.forEach(function (n) {
      var p = n.split('&').map(function (x) { return x.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s\-]+/g, '[\\s_\\-]*'); });
      s = s.replace(new RegExp('(^|[^a-z0-9])' + p[0] + '\\s*(?:&|_+|and)\\s*' + p[1] + '(?![a-z0-9])', 'gi'), function (x, pre) { return pre + n; });
    });
    return s;
  }
  function tagWords(part) {
    return String(part).split(/\s*[,，、]\s*|\s+_+\s*|_+\s+/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  // 낱말 목록 → 키. side: G 장르만 · M 분위기만 · L 언어만 · g 장르→분위기→언어 · m 언어→분위기→장르
  function tagResolve(toks, cx, L) {
    var r = { main: '', subs: [], langs: [], moods: [], bad: { genre: [], lang: [], mood: [] }, fixed: '', badMain: '', dropped: [], noMood: false, any: false };
    var max = cx.moodMax || 2, gseen = false;
    var one = function (w, side) {
      var order = { G: 'g', M: 'm', L: 'l', g: 'gml', m: 'lmg' }[side], k = null, kind = '';
      for (var i = 0; i < order.length && !k; i++) {
        kind = order.charAt(i);
        k = kind === 'g' ? tagFind(w, L.g) : kind === 'm' ? tagFind(w, L.m) : tagLang(w, L.langs);
      }
      if (!k && w.indexOf('_') > 0 && side !== 'G' && side !== 'M' && side !== 'L') {   // "Soul_Sad" 처럼 붙은 경우
        var ps = w.split('_').filter(Boolean);
        if (ps.length > 1 && ps.every(function (p) { return tagFind(p, L.g) || tagFind(p, L.m) || tagLang(p, L.langs); })) { ps.forEach(function (p) { one(p, side); }); return; }
      }
      if (!k) {
        if (side === 'g' && !gseen && !r.main && !r.moods.length && !r.langs.length) { r.badMain = w; gseen = true; return; }
        if (side === 'G' && !gseen) { r.badMain = w; gseen = true; return; }
        var bk = side === 'L' || ((side === 'm' || side === 'g') && /^[a-z]{2,3}(-[a-zA-Z0-9]+)?$/.test(w)) ? 'lang' : side === 'M' || side === 'm' ? 'mood' : 'genre';
        if (bk === 'mood' && !cx.moods) { r.noMood = true; return; }
        r.bad[bk].push(w); return;
      }
      r.any = true;
      if (kind === 'g') {
        if (!gseen) {
          gseen = true;
          var e = cx.g[k] || {};
          if (e.is_main) r.main = k;
          else if (e.main) { r.main = e.main; r.fixed = k; r.subs.push(k); }
          return;
        }
        if (!r.main || k === r.main || r.subs.indexOf(k) >= 0) return;
        if (r.subs.length < 2) r.subs.push(k); else r.dropped.push(k);
      } else if (kind === 'm') {
        if (r.moods.indexOf(k) >= 0) return;
        if (r.moods.length < max) r.moods.push(k); else r.dropped.push(k);
      } else if (r.langs.indexOf(k) < 0) r.langs.push(k);
    };
    toks.forEach(function (x) { one(x[0], x[1]); });
    if (r.langs.indexOf('zxx') >= 0) r.langs = ['zxx'];
    if (r.langs.length > 2) { r.dropped = r.dropped.concat(r.langs.slice(2)); r.langs = r.langs.slice(0, 2); }
    if (r.badMain) { r.main = ''; r.subs = []; r.fixed = ''; }   // 메인을 못 읽으면 장르는 그대로 (3-22 와 같음)
    return r;
  }
  // 괄호 안 글자 → 낱말·자리
  function tagToks(tag, L) {
    var s = tagFixAmp(String(tag), L.amp), at = s.search(/[;；]/), toks = [];
    if (at < 0) { tagWords(s).forEach(function (w) { toks.push([w, 'g']); }); return toks; }
    tagWords(s.slice(0, at)).forEach(function (w) { toks.push([w, 'g']); });
    tagWords(s.slice(at + 1).replace(/[;；]/g, ',')).forEach(function (w) { toks.push([w, 'm']); });
    return toks;
  }
  // 제목 끝의 "[1]" · " (1)" 를 지우고 마지막 "( … )" 를 떼어 낸다
  function tagSplitTitle(s) {
    s = String(s).replace(/（/g, '(').replace(/）/g, ')').replace(/［/g, '[').replace(/］/g, ']').trim();
    for (;;) { var x = s.replace(/\s*(\[\s*\d+\s*\]|\(\s*\d+\s*\))\s*$/, ''); if (x === s) break; s = x; }
    s = s.replace(/\)\s*[12]$/, ')');   // (R-STU2 ① 12-02) 옛 모양 끝 숫자가 괄호에 붙은 것 「곡제목 (Pop; Calm, en)1」
    var m = s.match(/^([\s\S]*?)\s*\(([^()]*)\)$/);
    return m ? { title: m[1].trim(), tag: m[2], rest: s } : { title: s, tag: null, rest: s };
  }
  function tagOk(r, tag) {   // 괄호가 정말 태그인지 ("(Live)"·"(feat. X)" 는 제목 그대로)
    if (!r.any || r.badMain) return !!(r.any && /[;；]/.test(tag));
    if (r.main) return /[;；,，_]/.test(tag) || !r.fixed;
    return /[;；]/.test(tag);
  }
  // (TITLE-CODE, 형 12-01) 새 제목 모양 「곡제목(g1 g2 g3,m1 m2,l1 l2)N」 — 2글자 코드, 코드표 /_app/title-codes.json (원본 aimusiclist data/title-codes.json).
  //   N = 1·2(선택), 끝의 " [3baf1328]"(Suno id 조각) 도 허용. 모르는 코드는 그 코드만 버림. 장르가 하나도 안 읽히면 null → 옛 모양으로 읽음.
  //   보조 장르 코드가 먼저 와도 그 메인이 앞. 분위기는 이 사이트가 아는(fields.json mood) 것만, 언어 zx = zxx.
  var TC_RE = /^([\s\S]*?)\s*\(\s*([a-z]{2,3}(?: +[a-z]{2,3}){0,5})\s*,\s*([a-z]{2,3}(?: +[a-z]{2,3}){0,5})?\s*,\s*([a-z]{2,3}(?: +[a-z]{2,3}){0,5})\s*\)\s*[12]?(?:\s*\[[0-9a-zA-Z-]{4,40}\])?$/;
  function tcLoad() {
    if (S.tc || S.tcLoading) return;
    S.tcLoading = fetch('/_app/title-codes.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { S.tc = j && j.genres ? j : null; }).catch(function () { /* 없으면 옛 모양만 */ }).then(function () { S.tcLoading = null; });
  }
  function tcRead(text, cx) {
    var tc = cx.tc; if (!tc) return null;
    var m = TC_RE.exec(String(text || '').replace(/（/g, '(').replace(/）/g, ')').trim()); if (!m) return null;
    var r = { main: '', subs: [], langs: [], moods: [], bad: { genre: [], lang: [], mood: [] }, fixed: '', badMain: '', dropped: [], noMood: false, any: true, fmt: 'code', tag: true };
    var gs = [];
    m[2].split(/ +/).forEach(function (c) { var g = tc.genres[c], k = g && g.key; if (k && cx.g[k] && gs.indexOf(k) < 0) gs.push(k); else if (!k || !cx.g[k]) r.bad.genre.push(c); });
    if (!gs.length) return null;   // 장르가 없으면 새 모양 아님
    var first = cx.g[gs[0]] || {};
    r.main = first.is_main ? gs[0] : (first.main || (tc.genres[m[2].split(/ +/)[0]] || {}).main || '');
    if (!r.main || !(cx.g[r.main] || {}).is_main) return null;
    if (!first.is_main) r.fixed = gs[0];
    gs.forEach(function (k) { if (k === r.main || r.subs.indexOf(k) >= 0) return; if (r.subs.length < 2) r.subs.push(k); else r.dropped.push(k); });
    var known = (cx.moods || []).map(function (o) { return o.key; }), max = cx.moodMax || 2;
    (m[3] || '').split(/ +/).filter(Boolean).forEach(function (c) {
      var mk = (tc.moods[c] || {}).key;
      if (!mk) { r.bad.mood.push(c); return; }
      if (!cx.moods) { r.noMood = true; return; }
      if (known.indexOf(mk) < 0) { r.dropped.push(mk); return; }   // 이 사이트의 분위기 목록이 옛 판이면 그 분위기만 버림
      if (r.moods.indexOf(mk) < 0) { if (r.moods.length < max) r.moods.push(mk); else r.dropped.push(mk); }
    });
    m[4].split(/ +/).forEach(function (c) {
      var l = tc.langs[c] || (c === 'zxx' ? 'zxx' : null);
      if (l && (cx.langs || []).indexOf(l) >= 0) { if (r.langs.indexOf(l) < 0) r.langs.push(l); } else r.bad.lang.push(c);
    });
    if (r.langs.indexOf('zxx') >= 0) r.langs = ['zxx'];
    if (r.langs.length > 2) { r.dropped = r.dropped.concat(r.langs.slice(2)); r.langs = r.langs.slice(0, 2); }
    r.title = m[1].trim();
    return r;
  }
  // mode 'file': 파일 이름 (확장자·[1]·(1) 를 떼고 괄호만) / 'paste': 붙여넣기 (옛 | 줄 → 괄호 줄 → 줄 전체)
  function tagRead(text, cx, mode) {
    var L = tagLists(cx), r, sp;
    if (mode === 'file') {
      r = tcRead(String(text || '').replace(/\.[A-Za-z0-9]{2,5}$/, ''), cx);   // (TITLE-CODE) 새 모양 먼저
      if (r) {
        r.title = r.title.replace(/^\d{1,3}(?:\s*[.\-–—]\s*|\s+)(?=\S)/, '') || r.title;   // 맨 앞 트랙 번호 "01 "
        return r;
      }
      sp = tagSplitTitle(String(text || '').replace(/\.[A-Za-z0-9]{2,5}$/, ''));
      if (sp.tag == null) return { title: sp.title, tag: false };
      r = tagResolve(tagToks(sp.tag, L), cx, L);
      if (!tagOk(r, sp.tag)) {
        // (R-STU2 ③ 12-02) 장르를 못 읽어도 괄호가 장르·분위기·언어 모양(; 로 나눔, 또는 쉼표로 나눴고 언어·분위기가 하나라도 읽힘)이면 제목에서 뗀다 — 피씨판과 같은 답
        if (/[;；]/.test(sp.tag) || (r.any && /[,，]/.test(sp.tag))) return { title: (sp.title || sp.rest).replace(/^\d{1,3}(?:\s*[.\-–—]\s*|\s+)(?=\S)/, '') || sp.title, tag: false };
        return { title: sp.rest, tag: false };
      }
      // 맨 앞 트랙 번호(Suno Multitrack zip 의 "0 곡 제목.wav", "01 ", "1. ", "1 - ")도 지운다 — 괄호 제목이 읽힌 파일만 ("7 Rings.wav" 같은 괄호 없는 제목은 그대로)
      var tt = (sp.title || sp.rest).replace(/^\d{1,3}(?:\s*[.\-–—]\s*|\s+)(?=\S)/, '');
      // 아티스트가 제목 뒤·괄호 앞에 직접 붙인 버전 번호 "곡 제목 (1) (장르…)"·"곡 제목 [2] (…)" 도 지운다 (조율16 11-14 — Suno 가 한 번에 2곡을 만들어서)
      for (var vx; (vx = tt.replace(/\s*[(\[]\s*\d{1,3}\s*[)\]]\s*$/, '')) !== tt && vx;) tt = vx;
      r.title = tt || sp.title || sp.rest; r.tag = true; r.fmt = 'paren';
      return r;
    }
    var bar = aiLine(text);
    if (bar) {
      var toks = [[bar.main, 'G']];
      bar.subs.forEach(function (w) { toks.push([w, 'G']); });
      bar.langs.forEach(function (w) { toks.push([w, 'L']); });
      bar.moods.forEach(function (w) { toks.push([w, 'M']); });
      r = tagResolve(toks, cx, L); r.fmt = 'bar'; r.tag = true;
      return r;
    }
    var lines = String(text || '').replace(/[*`"“”]/g, ' ').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
    for (var ci = lines.length - 1; ci >= 0; ci--) {   // (TITLE-CODE) AI 가 준 새 모양 제목 줄 (앞에 설명 글이 붙어 있어도 괄호까지)
      r = tcRead(lines[ci], cx);
      if (r) { r.title = r.title.replace(/^.*[.!?。！？:：]\s+/, '').trim(); return r; }
    }
    // 끝에서부터 괄호 묶음을 찾는다 — 한 줄 칸에 붙여 넣으면 줄바꿈이 사라져 괄호 뒤에 사용법 글이 이어질 수 있다
    for (var i = lines.length - 1; i >= 0; i--) {
      var line = lines[i].replace(/（/g, '(').replace(/）/g, ')'), groups = [], re = /\(([^()]*)\)/g, g;
      while ((g = re.exec(line))) groups.push(g);
      for (var j = groups.length - 1; j >= 0; j--) {
        r = tagResolve(tagToks(groups[j][1], L), cx, L);
        if (tagOk(r, groups[j][1])) {
          r.title = line.slice(0, groups[j].index).replace(/^.*[.!?。！？:：]\s*/, '').trim();
          r.fmt = 'paren'; r.tag = true; return r;
        }
      }
    }
    if (!lines.length) return null;
    r = tagResolve(tagToks(lines[lines.length - 1], L), cx, L); r.fmt = 'plain'; r.tag = r.any;
    return r.any ? r : null;   // 아무것도 못 읽으면 "결과 줄을 찾지 못했어요"
  }
  // 글자 하나 → 목록 키 (그대로 · 소문자 · 기호를 뺀 모양 · 조각 안 낱말 중 하나)
  function aiKey(word, keys) {
    var w = word.toLowerCase().replace(/[.)(\]\[]+$|^[.)(\]\[]+/g, '').trim();
    if (keys.indexOf(w) >= 0) return w;
    var q = aiSquash(w), hit = keys.filter(function (k) { return aiSquash(k) === q; })[0];
    if (hit) return hit;
    var parts = w.split(/\s+/);
    for (var i = 0; i < parts.length; i++) { if (keys.indexOf(parts[i]) >= 0) return parts[i]; }
    return null;
  }
  var AI_ZXX = ['instrumental', 'inst', 'none', 'nolyrics', 'novocals'];
  function aiLangPick(word) {
    var codes = S.songLangs.map(function (l) { return l.code; });
    var w = word.toLowerCase().trim();
    if (AI_ZXX.indexOf(aiSquash(w)) >= 0) return codes.indexOf('zxx') >= 0 ? 'zxx' : null;
    return aiKey(w.split('-')[0], codes) || aiKey(w, codes);   // pt-BR → pt
  }
  // prefix: 'up' (업로드: 장르 ug·언어 ul·추가 정보 up) · 'te' (곡 수정: g·tl·te)
  var AI_P = { up: ['ug', 'ul', 'up'], te: ['g', 'tl', 'te'] };
  function amlBase() {   // 우리사이트 주소 (api_base 에서 /api/v1 을 뗀 것)
    var base = String((S.ui && S.ui.api_base) || '').replace(/\/api\/v\d+$/, '');
    return /^https?:\/\//.test(base) ? base : 'https://aimusiclist.com';
  }
  function guidePage() { return amlBase() + (AML.lang && AML.lang !== 'en' ? '/' + AML.lang : '') + '/create-site/genre-guide'; }   // 화면 언어 접두어
  function guideFile() { return amlBase() + '/dl/genre-guide.txt'; }   // 파일은 언어와 상관없이 한 주소
  function aiPasteBox(prefix) {
    var guide = guidePage();
    return '<div class="aipaste"><label for="' + prefix + '-aip" data-help="help.tracks.ai_paste">' + esc(t('aipaste.label')) +
      ' <a class="muted" href="' + esc(guide) + '" target="_blank" rel="noopener">' + esc(t('aipaste.guide')) + ' ↗</a></label>' +
      '<div class="row" style="margin:0"><input id="' + prefix + '-aip" type="text" class="grow" autocomplete="off" spellcheck="false" placeholder="' + esc(t('aipaste.placeholder')) + '">' +
      '<button type="button" data-act="ai-paste" data-p="' + prefix + '" data-help="help.tracks.ai_paste_btn">' + esc(t('aipaste.apply')) + '</button></div>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('aipaste.help')) + '</p>' +
      '<p id="' + prefix + '-aip-msg" class="msg" role="status" style="margin:4px 0 0"></p>' + (prefix === 'te' ? promptBox() : '') + '</div>';
  }
  function setSel(id, v) { var el = $(id); if (el) el.value = v; return !!el; }
  // 3-23 장르·분위기·언어 목록 (tagRead 에 넘기는 값). 분위기는 우리사이트 fields.json(mood) 을 받은 사이트만
  function moodField() { return extFields('track').filter(function (x) { return x.key === 'mood' && x.known && x.type === 'multiselect'; })[0] || null; }
  function tagCx() {
    var f = moodField();
    tcLoad();   // (TITLE-CODE) 코드표 — 처음 한 번 (작은 정적 파일)
    return { g: S.gIdx || {}, moods: f ? f.options : null, moodMax: f ? (f.max_select || 5) : 2, langs: (S.songLangs || []).map(function (l) { return l.code; }), tc: S.tc };
  }
  function aiPaste(prefix) {
    var ids = AI_P[prefix], msg = $(prefix + '-aip-msg'), raw = $(prefix + '-aip').value;
    var say = function (cls, lines) { msg.className = 'msg ' + cls; msg.innerHTML = lines.map(esc).join('<br>'); };
    if (!raw.trim()) return say('err', [t('aipaste.empty')]);
    var r = tagRead(raw, tagCx(), 'paste');   // 3-23: 괄호 모양 + 옛 | 모양 (같은 함수)
    if (!r || (!r.any && !r.badMain)) return say('err', [t('aipaste.notfound')]);
    if (prefix === 'up') return aiPasteUp(r, say);   // 3-24 업로드: 아직 안 올린 모든 파일 칸에
    var done = [], warn = [];
    if (r.fixed) warn.push(t('aipaste.fixed_main', { v: r.fixed, main: gName(r.main) }));   // 세부 장르를 메인에 썼으면 → 그 위 메인 + 추가 첫 칸
    if (r.badMain) warn.push(t('aipaste.bad_main', { v: r.badMain }));
    else if (r.main) {   // 장르: 메인이 맞아야 세 칸을 바꾼다 (틀리면 장르는 그대로)
      setSel(ids[0] + '0', r.main); setSel(ids[0] + '1', r.subs[0] || ''); setSel(ids[0] + '2', r.subs[1] || '');
      done.push(t('aipaste.w.genre'));
    }
    if (r.bad.genre.length) warn.push(t('aipaste.bad_genre', { v: r.bad.genre.join(', ') }));
    // 곡 언어: 비어 있으면 그대로. zxx(연주곡)는 혼자만, 최대 2개
    if (r.langs.length) {
      var a = $(ids[1] + '0'), b = $(ids[1] + '1');
      if (a) {
        a.value = r.langs[0];
        if (b) { b.disabled = r.langs[0] === 'zxx'; b.value = r.langs[1] || ''; }
        done.push(t('aipaste.w.lang'));
      }
    } else if (!r.bad.lang.length) warn.push(t('aipaste.no_lang'));
    if (r.bad.lang.length) warn.push(t('aipaste.bad_lang', { v: r.bad.lang.join(', ') }));
    // 분위기: 확장 항목 mood 가 있는 사이트만 (우리사이트 fields.json 을 받은 경우)
    var f = moodField(), box = f && $(xid(ids[2], 'mood') + '-o');
    if (r.noMood || (r.moods.length && !box)) warn.push(t('aipaste.no_mood_field'));
    else if (r.moods.length) {
      var max = f.max_select || 5;
      Array.prototype.forEach.call(box.querySelectorAll('input[type=checkbox]'), function (c) {
        c.checked = r.moods.indexOf(c.value) >= 0; c.disabled = !c.checked && r.moods.length >= max;
      });
      done.push(t('aipaste.w.mood'));
    }
    if (r.bad.mood.length) warn.push(t('aipaste.bad_mood', { v: r.bad.mood.join(', ') }));
    if (r.dropped.length) warn.push(t('aipaste.dropped', { v: r.dropped.join(', ') }));
    if (!done.length) return say('err', warn.length ? warn : [t('aipaste.notfound')]);
    say(warn.length ? 'warn' : 'ok', [t('aipaste.done', { what: done.join(' · ') })].concat(warn));
  }
  // 3-24 업로드 화면의 [AI 결과 붙여넣기] → 파일마다 칸(it.v)에 넣기 (읽은 칸만 바꾼다)
  function aiPasteUp(r, say) {
    var open = S.up.items.filter(function (it) { return ufOpen(it) && it.v; });
    if (!open.length) return say('err', [t('upf.paste_nofile')]);
    var warn = [], f = moodField();
    if (r.fixed) warn.push(t('aipaste.fixed_main', { v: r.fixed, main: gName(r.main) }));
    if (r.badMain) warn.push(t('aipaste.bad_main', { v: r.badMain }));
    if (r.bad.genre.length) warn.push(t('aipaste.bad_genre', { v: r.bad.genre.join(', ') }));
    if (!r.langs.length && !r.bad.lang.length) warn.push(t('aipaste.no_lang'));
    if (r.bad.lang.length) warn.push(t('aipaste.bad_lang', { v: r.bad.lang.join(', ') }));
    if (r.noMood || (r.moods.length && !f)) warn.push(t('aipaste.no_mood_field'));
    if (r.bad.mood.length) warn.push(t('aipaste.bad_mood', { v: r.bad.mood.join(', ') }));
    var done = [];
    if (r.main && !r.badMain) done.push(t('aipaste.w.genre'));
    if (r.langs.length) done.push(t('aipaste.w.lang'));
    if (r.moods.length && f) done.push(t('aipaste.w.mood'));
    if (!done.length) return say('err', warn.length ? warn : [t('aipaste.notfound')]);
    open.forEach(function (it) {
      if (r.main && !r.badMain) it.v.g = [r.main, r.subs[0] || '', r.subs[1] || ''];
      if (r.langs.length) it.v.l = r.langs.slice(0, 2);
      if (r.moods.length && f) it.v.m = r.moods.slice(0, f.max_select || 5);
      it.touched = true;
    });
    renderQueue();
    say(warn.length ? 'warn' : 'ok', [t('aipaste.done', { what: done.join(' · ') }) + ' ' + t('upf.paste_done', { n: open.length })].concat(warn));
  }
  AML.aiLine = aiLine; AML.tagRead = tagRead;   // 시험용 (dev/t22 · dev/t23)

  // ── (PROMPT-2, 형 11-24) 프롬프트로 채우기 — 브라우저 안에서만(바깥 AI·서버 호출 없음) ──────────────────
  //   짝 표 /_app/prompt-words.json (장르·분위기 낱말, 피씨판도 같은 표를 쓸 수 있음 — aimusiclist docs/PROMPT-2_프롬프트로채우기.md).
  //   장르 = 표 낱말 + 우리사이트 장르 표시 이름(모든 언어)을 글에 나온 차례대로 메인 → 보조1 → 보조2 (처음이 세부 장르면 그 위 메인 + 보조1).
  //   분위기 = 표 낱말 + 분위기 이름, 나온 차례로 최대 개수까지. 「Exclude styles:」 줄의 낱말은 빼고 센다. Suno 형식이면 만든 AI 툴 = Suno.
  //   곡 언어는 건드리지 않는다. 긴 말이 먼저(k-pop 이 pop 보다), 대소문자·- _ / 무시, & = and.
  function pwNorm(s) { return ' ' + String(s).normalize('NFKC').toLowerCase().replace(/&/g, ' and ').replace(/[\-_\/|+.,;:!?()\[\]{}"“”'’`*#~]+/g, ' ').replace(/\s+/g, ' ').trim() + ' '; }
  function promptRead(text, W, cx) {
    W = W || {}; var raw = String(text || '');
    var r = { main: '', subs: [], moods: [], ai: '', any: false };
    var tools = W.ai_tools || {};
    Object.keys(tools).some(function (id) {
      return (tools[id] || []).some(function (mk) {
        mk = String(mk).toLowerCase();
        var hit = /:$/.test(mk) ? new RegExp('(^|\\n)\\s*' + mk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(raw) : pwNorm(raw).indexOf(' ' + pwNorm(mk).trim() + ' ') >= 0;
        if (hit) r.ai = id;
        return hit;
      });
    });
    var body = raw.split(/\r?\n/).map(function (l) { return l.replace(/(exclude[ds]?\s*styles?|negative\s*(tags|styles?|prompt)|exclude)\s*[:：].*$/i, ''); }).join('\n');
    var txt = pwNorm(body), ph = [];
    var add = function (kind, key, p) { p = pwNorm(p).trim(); if (p) ph.push({ p: p, kind: kind, key: key }); };
    var g = cx.g || {};
    var skip = (W.skip_names || []).map(function (w) { return pwNorm(w).trim(); });   // world·house 처럼 흔한 낱말은 이름만으로 세지 않음
    Object.keys(g).forEach(function (k) { var n = (g[k] || {}).names || {}; Object.keys(n).forEach(function (l) { if (typeof n[l] === 'string' && skip.indexOf(pwNorm(n[l]).trim()) < 0) add('g', k, n[l]); }); });
    Object.keys(W.genres || {}).forEach(function (k) { if (g[k]) (W.genres[k] || []).forEach(function (p) { add('g', k, p); }); });
    var mk = (cx.moods || []).map(function (o) { return o.key; });
    (cx.moods || []).forEach(function (o) { add('m', o.key, o.key); Object.keys(o.label || {}).forEach(function (l) { if (typeof o.label[l] === 'string') add('m', o.key, o.label[l]); }); });
    Object.keys(W.moods || {}).forEach(function (k) { if (mk.indexOf(k) >= 0) (W.moods[k] || []).forEach(function (p) { add('m', k, p); }); });
    ph.sort(function (a, b) { return b.p.length - a.p.length; });
    var hits = [];
    ['g', 'm'].forEach(function (kind) {   // 장르·분위기는 따로 찾는다 (chill 은 둘 다)
      var m = txt;
      ph.forEach(function (x) {
        if (x.kind !== kind) return;
        for (var i = m.indexOf(' ' + x.p + ' '); i >= 0; i = m.indexOf(' ' + x.p + ' ', i + 1)) {
          hits.push({ at: i, kind: kind, key: x.key });
          m = m.slice(0, i + 1) + new Array(x.p.length + 1).join('\u0000') + m.slice(i + 1 + x.p.length);
        }
      });
    });
    hits.sort(function (a, b) { return a.at - b.at; });
    var max = cx.moodMax || 2;
    hits.forEach(function (h) {
      if (h.kind === 'g') {
        var e = g[h.key] || {};
        if (!r.main) { if (e.is_main) r.main = h.key; else if (e.main) { r.main = e.main; r.subs.push(h.key); } return; }
        if (h.key === r.main || r.subs.indexOf(h.key) >= 0 || r.subs.length >= 2) return;
        r.subs.push(h.key);
      } else if (r.moods.indexOf(h.key) < 0 && r.moods.length < max) r.moods.push(h.key);
    });
    r.any = !!(r.main || r.moods.length);
    return r;
  }
  AML.promptRead = promptRead;   // 시험용 (dev/prompt_fill_unit.mjs)
  var PW = null;
  function pwLoad() {
    PW = PW || fetch('/_app/prompt-words.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
    return PW;
  }
  function pfHit(el) { if (!el) return; el.classList.remove('pf-hit'); void el.offsetWidth; el.classList.add('pf-hit'); setTimeout(function () { el.classList.remove('pf-hit'); }, 2600); }
  function promptFill(btn) {
    var p = btn.getAttribute('data-p'), i = +btn.getAttribute('data-i'), it = p === 'up' ? S.up.items[i] : null;
    var msg = $(p === 'up' ? 'uf' + i + 'pf-msg' : 'te-pf-msg');
    var text = p === 'up' ? ((($('uf' + i + 'p') || {}).value) || '') : ((($('t-prompt') || {}).value) || '');
    var say = function (cls, s) { if (msg) { msg.className = 'msg ' + cls; msg.textContent = s; } };
    if (!text.trim()) return say('err', t('prompt.fill_empty'));
    if (it && it.v) it.v.p = text;
    pwLoad().then(function (W) {
      var f = moodField(), cx = tagCx(), r = promptRead(text, W, cx), done = [], hit = [];
      var ai = r.ai && S.aiIdx && S.aiIdx[r.ai] ? r.ai : '';
      if (!r.main) return say('err', t('prompt.fill_none'));
      if (p === 'te') {
        var g = [r.main, r.subs[0] || '', r.subs[1] || ''];
        g.forEach(function (k, j) { var el = $('g' + j); if (el && el.value !== k) { el.value = k; hit.push(el); } });
        done.push(t('aipaste.w.genre'));
        var box = f && $(xid('te', 'mood') + '-o');
        if (r.moods.length && box) {
          var max = f.max_select || 5, ch = false;
          Array.prototype.forEach.call(box.querySelectorAll('input[type=checkbox]'), function (c) {
            var on = r.moods.indexOf(c.value) >= 0; if (c.checked !== on) ch = true; c.checked = on; c.disabled = !on && r.moods.length >= max;
          });
          if (ch) hit.push(box);
          done.push(t('aipaste.w.mood'));
        }
        var ae = $('t-ai');
        if (ai && ae) { if (ae.value !== ai) { ae.value = ai; hit.push(ae); } done.push(t('ai_tool.label')); }
      } else if (it && it.v) {
        it.v.g = [r.main, r.subs[0] || '', r.subs[1] || '']; done.push(t('aipaste.w.genre'));
        if (r.moods.length && f) { it.v.m = r.moods.slice(0, f.max_select || 5); done.push(t('aipaste.w.mood')); }
        it.touched = true;
        renderQueue();
        ['g0', 'g1', 'g2'].forEach(function (k) { hit.push($('uf' + i + k)); });
        if (r.moods.length && f) { var xo = $('uf' + i + 'mt'); hit.push(xo && xo.closest('.ufg')); }
        var ue = $('up-ai');
        if (ai && ue) { if (ue.value !== ai) { ue.value = ai; hit.push(ue); } done.push(t('ai_tool.label')); }
        msg = $('uf' + i + 'pf-msg');
      }
      hit.forEach(pfHit);
      say('ok', t('prompt.fill_done', { what: done.join(' · ') }));
    });
  }

  // ── 3-8 확장 항목 "추가 정보" (fields.json 정상본 → 입력 칸) ─────────────────────────
  // 서버(src/fields.js)가 이미 정리한 모양: { key, scope, type, status, known, label:{}, help:{}, options:[{key,label}], max_length, min, max, max_select, display }
  function normFields(f) {
    f = f || {};
    var doc = f.doc && Array.isArray(f.doc.fields) ? f.doc : null;
    return { doc: doc, version: f.version || null, ok_at: f.ok_at || null, tried_at: f.tried_at || null, error: f.error || null };
  }
  function fLabel(o, fallback) {
    o = o && typeof o === 'object' ? o : {};
    var s = o[AML.lang] || o[String(AML.lang).split('-')[0]] || o.en;
    return typeof s === 'string' && s ? s : (fallback || '');
  }
  function extFields(scope) {
    var doc = S.state && S.state.fields && S.state.fields.doc;
    if (!doc) return [];
    return doc.fields.filter(function (f) { return f.scope === scope && f.status !== 'deprecated'; })
      .sort(function (a, b) { return ((a.display && a.display.order) | 0) - ((b.display && b.display.order) | 0); });
  }
  function extField(key) {
    var doc = S.state && S.state.fields && S.state.fields.doc;
    return doc ? doc.fields.filter(function (f) { return f.key === key; })[0] || null : null;
  }
  function extName(key) { var f = extField(key); return f ? fLabel(f.label, key) : key; }
  // 오류 문장에 항목 이름 넣기 (err.ext.* 의 {name})
  var baseErrText = AML.errText;
  AML.errText = function (e) {
    if (e && e.code && /^err\.ext\./.test(e.code) && e.params && e.params.key) e = { code: e.code, params: Object.assign({ name: extName(e.params.key) }, e.params) };
    return baseErrText(e);
  };
  function xid(prefix, key) { return prefix + '-x-' + key; }
  function extInput(f, v, prefix) {
    var id = xid(prefix, f.key), name = esc(fLabel(f.label, f.key));
    var help = fLabel(f.help, '');
    var lab = '<label for="' + id + '">' + name + '</label>';
    var input;
    if (f.type === 'text') {
      input = '<input id="' + id + '" type="text" maxlength="' + (f.max_length || 200) + '" value="' + esc(typeof v === 'string' ? v : '') + '" data-ext="' + f.key + '">';
    } else if (f.type === 'number') {
      input = '<input id="' + id + '" type="number" step="' + (f.integer ? '1' : 'any') + '"' + (f.min != null ? ' min="' + f.min + '"' : '') + (f.max != null ? ' max="' + f.max + '"' : '') +
        ' value="' + (typeof v === 'number' ? v : '') + '" data-ext="' + f.key + '"' + (f.min != null || f.max != null ? ' placeholder="' + (f.min != null ? f.min : '') + ' – ' + (f.max != null ? f.max : '') + '"' : '') + '>';
    } else if (f.type === 'bool') {
      input = '<select id="' + id + '" data-ext="' + f.key + '"><option value="">' + esc(t('ext.none')) + '</option>' +
        '<option value="1"' + (v === true ? ' selected' : '') + '>' + esc(t('ext.yes')) + '</option>' +
        '<option value="0"' + (v === false ? ' selected' : '') + '>' + esc(t('ext.no')) + '</option></select>';
    } else if (f.type === 'select') {
      input = '<select id="' + id + '" data-ext="' + f.key + '"><option value="">' + esc(t('ext.none')) + '</option>' + f.options.map(function (o) {
        return '<option value="' + esc(o.key) + '"' + (o.key === v ? ' selected' : '') + '>' + esc(fLabel(o.label, o.key)) + '</option>';
      }).join('') + '</select>';
    } else {   // multiselect: 체크 칸, max_select 개가 차면 나머지는 잠근다
      var cur = Array.isArray(v) ? v : [], full = cur.length >= (f.max_select || 5);
      lab = '<span class="xlabel" id="' + id + '">' + name + ' <span class="muted">(' + esc(t('ext.max_select', { n: f.max_select || 5 })) + ')</span></span>';
      input = '<div class="xopts" id="' + id + '-o" role="group" aria-labelledby="' + id + '" data-ext="' + f.key + '" data-max="' + (f.max_select || 5) + '">' + f.options.map(function (o) {
        var on = cur.indexOf(o.key) >= 0;
        return '<label class="xopt"><input type="checkbox" value="' + esc(o.key) + '"' + (on ? ' checked' : '') + (!on && full ? ' disabled' : '') + '> ' + esc(fLabel(o.label, o.key)) + '</label>';
      }).join('') + '</div>';
    }
    return '<div class="xfield xf-' + f.type + '">' + lab + input + (help ? '<p class="muted xhelp">' + esc(help) + '</p>' : '') + '</div>';
  }
  // 추가 정보 묶음 (항목이 없거나 정상본을 받지 못했으면 빈 글자 = 칸 자체를 숨김)
  function extBox(scope, values, prefix, skip) {
    var list = extFields(scope).filter(function (f) { return !skip || f.key !== skip; });   // 3-24 업로드: 분위기는 파일마다 따로
    if (!list.length) return '';
    values = values || {};
    var known = list.filter(function (f) { return f.known; }), unknown = list.filter(function (f) { return !f.known; });
    return '<fieldset class="extbox" id="' + prefix + '-ext"><legend data-help="' + (scope === 'site' ? 'help.site.ext' : 'help.tracks.ext') + '">' + esc(t('ext.title')) + '</legend>' +
      '<p class="muted" style="margin:0 0 4px">' + esc(t('ext.help')) + '</p>' +
      (known.length ? '<div class="xgrid">' + known.map(function (f) { return extInput(f, values[f.key], prefix); }).join('') + '</div>' : '') +
      unknown.map(function (f) { return '<p class="muted xunsupported">ⓘ ' + esc(t('ext.unsupported', { name: fLabel(f.label, f.key) })) + '</p>'; }).join('') +
      '</fieldset>';
  }
  // 칸 읽기 → { ext: {key: 값|null}, err } (보낼 것: 그린 칸 전부. 빈 칸 = null = 지우기)
  function readExt(scope, prefix) {
    var out = {}, err = '';
    extFields(scope).forEach(function (f) {
      if (!f.known || err) return;
      var el = $(xid(prefix, f.key));
      if (!el) return;
      var v = null;
      if (f.type === 'text') { v = el.value.replace(/\s+/g, ' ').trim() || null; if (v && Array.from(v).length > (f.max_length || 200)) err = t('err.ext.too_long', { name: fLabel(f.label, f.key), max: f.max_length || 200 }); }
      else if (f.type === 'number') {
        if (el.value.trim() !== '') {
          v = Number(el.value);
          if (!isFinite(v) || (f.integer && v % 1) || (f.min != null && v < f.min) || (f.max != null && v > f.max)) err = t('err.ext.value', { name: fLabel(f.label, f.key) });
        }
      } else if (f.type === 'bool') v = el.value === '1' ? true : el.value === '0' ? false : null;
      else if (f.type === 'select') v = el.value || null;
      else {
        var box = $(xid(prefix, f.key) + '-o');
        v = box ? Array.prototype.filter.call(box.querySelectorAll('input[type=checkbox]'), function (c) { return c.checked; }).map(function (c) { return c.value; }) : [];
        if (!v.length) v = null;
      }
      out[f.key] = v;
    });
    return { ext: out, err: err };
  }
  function hasExt(ext) { return Object.keys(ext || {}).length > 0; }
  function setOnly(ext) { var o = {}; Object.keys(ext || {}).forEach(function (k) { if (ext[k] != null) o[k] = ext[k]; }); return o; }
  // 여러 개 고르기: 최대 개수가 차면 나머지 체크 칸을 잠근다
  document.addEventListener('change', function (e) {
    var box = e.target.closest && e.target.closest('.xopts');
    if (!box) return;
    var max = +box.getAttribute('data-max') || 5, cs = box.querySelectorAll('input[type=checkbox]');
    var n = Array.prototype.filter.call(cs, function (c) { return c.checked; }).length;
    Array.prototype.forEach.call(cs, function (c) { if (!c.checked) c.disabled = n >= max; });
  });

  // ── 아티스트 드롭다운: '' = 사이트 이름 사용 (사이트 이름을 바꾸면 함께 바뀜) + 가상 아티스트 ─────
  function artistName(x) { return x.artist || S.state.site.name || ''; }
  function artistSelect(id, cur) {
    var site = S.state.site, list = site.artists.slice();
    if (cur && list.indexOf(cur) < 0) list.push(cur); // 지운 가상 아티스트를 쓰는 곡도 그대로 보이게
    return '<select id="' + id + '"><option value="">' + esc(t('artist.site_name', { name: site.name || '' })) + '</option>' +
      list.map(function (n) { return '<option value="' + esc(n) + '"' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>';
  }

  // ── 상태 계산 ───────────────────────────────────────────────────────────────
  function trackById(id) { return S.state.tracks.filter(function (x) { return x.id === id; })[0]; }
  function albumOk(a) {
    var n = a.track_ids.length;
    return n >= ALB_MIN && n <= ALB_MAX && a.track_ids.every(function (id) { var tr = trackById(id); return tr && tr.has_audio; });   // VIS3 1곡 이상
  }
  function inAmlAlbum(id) { return S.state.albums.some(function (a) { return a.aml && a.track_ids.indexOf(id) >= 0; }); }   // 잠금 (예약 중인 공개 앨범 포함 — 서버와 같음)
  function inLiveAlbum(id) { return S.state.albums.some(function (a) { return albLive(a) && a.track_ids.indexOf(id) >= 0; }); }   // 3-24 지금 공개된 앨범만 (공개 곡 수 세기)

  // ── 3-6 이미지 도구: 고르기 → (자르기 틀 이동 | 전체 줄이기) → WebP로 만들어 올리기 ───────────────
  // 원본은 서버에 올리지 않는다. 브라우저가 정해진 크기로 줄이고, 서버 한도보다 작아질 때까지 화질을 낮춰 WebP로 만든다.
  //   track 100×100(50KB) · cover 200×200(100KB) · profile 800×800(200KB, 동그랗게 보임 — IMG-800: 큰 화면에서도 선명, 3.31 400) · banner 최대 1600×400(300KB)
  //   3-16: track 은 같은 자르기에서 큰 그림(lg)도 함께 만든다 — IMG-800: 최대 800×800·200KB(전 400·60KB), 원본이 200px 보다 작으면 만들지 않음
  //   IMG-800: cover 도 같은 자르기에서 큰 표지(lg: 최대 800×800·200KB, 원본이 300px 보다 작으면 만들지 않음)를 함께 만든다
  var IMG = {
    track: { w: 100, h: 100, kb: 50, lg: { max: 800, min: 200, kb: 200 } },
    cover: { w: 200, h: 200, kb: 100, lg: { max: 800, min: 300, kb: 200 } },
    profile: { w: 800, h: 800, kb: 200, round: true },
    banner: { w: 1600, h: 400, kb: 300, free: true },   // free: "전체 줄이기"는 비율 그대로 1600×400 안에
  };
  var PICK_MAX = 10 * 1024 * 1024;  // 고를 수 있는 원본 크기 (10MB — IMG-800 형 11-20: 2MB→4MB→6MB→10MB. 브라우저가 줄여서 올리므로 원본은 서버로 가지 않는다)
  var ed = null;                    // 지금 열린 이미지 편집 { kind, img, mode, fx, fy, fs, onDone, url }

  function pad5(n) { return ('0000' + (n | 0)).slice(-5); }
  // 곡 이미지 주소 (관리 화면 미리보기): 직접 올린 것 → 기본 이미지
  function trackImgUrl(x) {
    if (x.img_v) return '/i/' + encodeURIComponent(x.id) + '?v=' + x.img_v;
    var base = S.state.config.img_base || '';
    return x.img && /^https?:\/\//.test(base) ? base + pad5(x.img) + '.webp' : '';
  }
  // 파일 고르기 창을 열고, 고른 이미지를 편집 창으로
  function pickImage(kind, onDone) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/jpeg,image/png,image/webp,image/gif,image/avif,.jpg,.jpeg,.png,.webp,.gif';
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (f) editImage(kind, f, onDone);
    });
    inp.click();
  }
  // (STUDIO-WEB) 고른·끌어다 놓은 그림 파일 → 편집 창 (곡 그림·앨범 그림 칸에 놓을 때도)
  function editImage(kind, f, onDone) {
    if (!/^image\//.test(f.type)) { toast(t('img.bad_type'), true); return; }
    if (f.size > PICK_MAX) { toast(t('img.too_big', { mb: 10 }), true); return; }
    var url = URL.createObjectURL(f), img = new Image();
    img.onload = function () { if (kind === 'profile') openCropper(img, url, onDone); else openImgEditor(kind, img, url, onDone); };
    img.onerror = function () { URL.revokeObjectURL(url); toast(t('img.bad_type'), true); };
    img.src = url;
  }
  function openImgEditor(kind, img, url, onDone) {
    var c = IMG[kind];
    ed = { kind: kind, img: img, url: url, onDone: onDone, mode: 'crop', fs: 1, fx: 0.5, fy: 0.5 };
    var box = $('img-editor');
    box.innerHTML = '<div class="imged-box" role="dialog" aria-modal="true" aria-labelledby="imged-title">' +
      '<h2 id="imged-title" data-help="help.img.editor">' + esc(t('img.title.' + kind)) + '</h2>' +
      '<p class="muted">' + esc(t('img.size_note', { w: c.w, h: c.h, kb: c.kb })) + '</p>' +
      '<div class="row"><label class="check" style="margin:0" data-help="help.img.mode_crop"><input type="radio" name="imged-mode" value="crop" checked> ' + esc(t('img.mode.crop')) + '</label>' +
      '<label class="check" style="margin:0" data-help="help.img.mode_fit"><input type="radio" name="imged-mode" value="fit"> ' + esc(t(c.free ? 'img.mode.fit_free' : 'img.mode.fit')) + '</label></div>' +
      '<div class="imged-stage"><canvas id="imged-canvas"></canvas></div>' +
      '<div id="imged-zoom-row"><label for="imged-zoom" data-help="help.img.frame">' + esc(t('img.frame_size')) + '</label><input id="imged-zoom" type="range" min="30" max="100" value="100"></div>' +
      '<p class="muted" id="imged-help">' + esc(t('img.drag_help')) + '</p>' +
      '<div class="row"><span class="muted" data-help="help.img.result">' + esc(t('img.result')) + '</span><canvas id="imged-out" class="imged-out' + (c.round ? ' round' : '') + '"></canvas></div>' +
      '<p class="row" style="margin-top:12px"><button type="button" class="primary" data-act="imged-save" data-help="help.img.save">' + esc(t('img.save')) + '</button>' +
      '<button type="button" data-act="imged-cancel">' + esc(t('track.cancel')) + '</button><span id="imged-msg" class="msg"></span></p></div>';
    box.hidden = false;
    var cv = $('imged-canvas');
    // 미리보기 크기: 원본 비율 그대로, 화면 폭에 맞게
    var maxW = Math.min(480, box.querySelector('.imged-stage').clientWidth || 480), maxH = 320;
    var s = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 1);
    cv.width = Math.max(1, Math.round(img.naturalWidth * s)); cv.height = Math.max(1, Math.round(img.naturalHeight * s));
    ed.scale = s;
    bindFrameDrag(cv);
    drawEditor();
    box.querySelector('[data-act="imged-save"]').focus();
  }
  function closeImgEditor() {
    if (ed && ed.url) URL.revokeObjectURL(ed.url);
    if (cr && cr.url) URL.revokeObjectURL(cr.url);
    ed = null; cr = null; $('img-editor').hidden = true; $('img-editor').innerHTML = '';
    if (lastOpener && lastOpener.isConnected) lastOpener.focus();
    lastOpener = null;
  }
  // 자르기 틀 (원본 좌표): 정해진 비율에서 가장 큰 틀 × 크기 비율, 가운데 위치는 fx·fy(0~1)
  function frameRect() {
    var c = IMG[ed.kind], W = ed.img.naturalWidth, H = ed.img.naturalHeight, ar = c.w / c.h;
    var fw = Math.min(W, H * ar), fh = fw / ar;
    fw *= ed.fs; fh *= ed.fs;
    var x = (W - fw) * ed.fx, y = (H - fh) * ed.fy;
    return { x: x, y: y, w: fw, h: fh };
  }
  function drawEditor() {
    var cv = $('imged-canvas'); if (!cv || !ed) return;
    var g = cv.getContext('2d'), s = ed.scale;
    g.clearRect(0, 0, cv.width, cv.height);
    g.drawImage(ed.img, 0, 0, cv.width, cv.height);
    $('imged-zoom-row').hidden = ed.mode !== 'crop';
    $('imged-help').hidden = ed.mode !== 'crop';
    if (ed.mode === 'crop') {
      var r = frameRect();
      g.fillStyle = 'rgba(0,0,0,.5)';
      g.beginPath(); g.rect(0, 0, cv.width, cv.height); g.rect(r.x * s, r.y * s, r.w * s, r.h * s); g.fill('evenodd');
      g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(r.x * s + 1, r.y * s + 1, r.w * s - 2, r.h * s - 2);
      if (IMG[ed.kind].round) { g.beginPath(); g.arc((r.x + r.w / 2) * s, (r.y + r.h / 2) * s, r.w * s / 2, 0, Math.PI * 2); g.setLineDash([4, 4]); g.stroke(); g.setLineDash([]); }
    }
    var out = renderOutput();
    var oc = $('imged-out');
    var k = Math.min(1, 200 / out.width);     // 결과 미리보기는 너무 크지 않게
    oc.width = Math.round(out.width * k); oc.height = Math.round(out.height * k);
    oc.getContext('2d').drawImage(out, 0, 0, oc.width, oc.height);
  }
  // 최종 이미지 (정해진 크기의 캔버스). px = 3-16 큰 그림용 정사각 크기 (없으면 정해진 크기)
  function renderOutput(px) {
    var c = IMG[ed.kind], img = ed.img, W = img.naturalWidth, H = img.naturalHeight;
    if (px) c = { w: px, h: px };
    var cv = document.createElement('canvas'), g;
    if (ed.mode === 'crop') {
      var r = frameRect();
      cv.width = Math.min(c.w, Math.round(r.w)) || 1; cv.height = Math.round(cv.width * c.h / c.w) || 1;
      if (!c.free) { cv.width = c.w; cv.height = c.h; }                 // 곡·앨범·프로필은 항상 정해진 크기
      g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, cv.width, cv.height);
    } else if (c.free) {
      var k = Math.min(1, c.w / W, c.h / H);                            // 배너: 비율 그대로 1600×400 안에
      cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(H * k));
      g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, cv.width, cv.height);
    } else {
      cv.width = c.w; cv.height = c.h;                                  // 정사각형 안에 전체를 줄여 넣고 남는 곳은 평균 색
      g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, 1, 1);
      var p = g.getImageData(0, 0, 1, 1).data;
      g.fillStyle = 'rgb(' + p[0] + ',' + p[1] + ',' + p[2] + ')'; g.fillRect(0, 0, c.w, c.h);
      var s2 = Math.min(c.w / W, c.h / H), dw = W * s2, dh = H * s2;
      g.drawImage(img, (c.w - dw) / 2, (c.h - dh) / 2, dw, dh);
    }
    return cv;
  }
  // WebP로 만들기: 서버 한도보다 작아질 때까지 화질을 낮춘다. 브라우저가 WebP를 못 만들면 오류.
  function toWebp(cv, maxKb) {
    var qs = [0.88, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3];
    function tryQ(i) {
      return new Promise(function (ok) { cv.toBlob(ok, 'image/webp', qs[i]); }).then(function (b) {
        if (!b || b.type !== 'image/webp') throw { text: t('img.no_webp') };
        if (b.size <= maxKb * 1024) return b;
        if (i + 1 < qs.length) return tryQ(i + 1);
        throw { text: t('img.still_big', { kb: maxKb }) };
      });
    }
    return tryQ(0);
  }
  function bindFrameDrag(cv) {
    var drag = null;
    cv.addEventListener('pointerdown', function (e) {
      if (!ed || ed.mode !== 'crop') return;
      var r = frameRect(), s = ed.scale, b = cv.getBoundingClientRect();
      var px = (e.clientX - b.left) / s * (cv.width / b.width), py = (e.clientY - b.top) / s * (cv.height / b.height);
      // 틀 밖을 누르면 그 자리로 틀을 옮긴다
      if (px < r.x || px > r.x + r.w || py < r.y || py > r.y + r.h) moveFrameTo(px - r.w / 2, py - r.h / 2);
      drag = { x: e.clientX, y: e.clientY, r: frameRect() };
      cv.setPointerCapture(e.pointerId); e.preventDefault();
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drag || !ed) return;
      var b = cv.getBoundingClientRect(), k = (cv.width / b.width) / ed.scale;
      moveFrameTo(drag.r.x + (e.clientX - drag.x) * k, drag.r.y + (e.clientY - drag.y) * k);
    });
    var end = function () { drag = null; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    // 키보드: 화살표로 틀 옮기기
    cv.tabIndex = 0;
    cv.addEventListener('keydown', function (e) {
      var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d || !ed || ed.mode !== 'crop') return;
      var r = frameRect(), step = Math.max(2, r.w / 20);
      moveFrameTo(r.x + d[0] * step, r.y + d[1] * step); e.preventDefault();
    });
  }
  function moveFrameTo(x, y) {
    var r = frameRect(), W = ed.img.naturalWidth, H = ed.img.naturalHeight;
    ed.fx = W - r.w > 0.5 ? Math.min(1, Math.max(0, x / (W - r.w))) : 0.5;
    ed.fy = H - r.h > 0.5 ? Math.min(1, Math.max(0, y / (H - r.h))) : 0.5;
    drawEditor();
  }
  // 3-16 큰 그림 크기: 자르기 틀(또는 전체 줄이기면 긴 변)이 원본에서 몇 px 인지 → 최대 800(IMG-800). lg.min 보다 작으면 0(만들지 않음 — 억지로 늘리지 않는다)
  function lgSize() {
    var L = IMG[ed.kind].lg; if (!L) return 0;
    var src = ed.mode === 'crop' ? frameRect().w : Math.max(ed.img.naturalWidth, ed.img.naturalHeight);
    var px = Math.min(L.max, Math.floor(src));
    return px >= L.min ? px : 0;
  }
  function saveImgEditor(btn) {
    var c = IMG[ed.kind], cur = ed, msg = $('imged-msg'), big = lgSize();
    var bigCv = big ? renderOutput(big) : null;
    btn.disabled = true; msg.className = 'msg'; msg.textContent = t('admin.loading');
    toWebp(renderOutput(), c.kb).then(function (blob) {
      if (!bigCv) return cur.onDone(blob, null);
      // 큰 그림을 못 만들면(브라우저·크기) 작은 그림만 — 저장은 그대로 된다
      return toWebp(bigCv, c.lg.kb).then(function (lb) { return lb; }, function () { return null; }).then(function (lb) { return cur.onDone(blob, lb); });
    })
      .then(function () { if (ed === cur) closeImgEditor(); })
      .catch(function (e) { if ($('imged-msg')) { $('imged-msg').className = 'msg err'; $('imged-msg').textContent = e && e.text ? e.text : AML.errText(e); } })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }
  document.addEventListener('change', function (e) {
    if (e.target.name === 'imged-mode' && ed) { ed.mode = e.target.value; drawEditor(); }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'imged-zoom' && ed) { ed.fs = +e.target.value / 100; drawEditor(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && (ed || cr)) closeImgEditor(); });


  // ── 3-9 프로필 사진 자르기 (유튜브 방식) ───────────────────────────────────────
  // 가운데 고정된 동그라미 틀 + 바깥은 어둡게. 사진을 끌어서 옮기고, 막대·마우스 휠·두 손가락으로 확대(틀을 꽉 채우는 크기 ~ 4배),
  // 90° 돌리기. 아래에 실제 크기 미리보기(160px·40px). 저장은 동그라미를 감싸는 정사각 800×800 WebP (IMG-800, 3.31 400×400, 전 200×200) (투명 원 아님 — CSS가 동그랗게 보여 준다).
  // 같은 계산(stage 좌표 → 원본)을 미리보기와 저장에 그대로 쓰므로, 저장된 그림 = 동그라미 안에 보이던 그림.
  var cr = null, lastOpener = null;
  var CR_MAX = 4;
  function openCropper(img, url, onDone) {
    lastOpener = document.activeElement;
    cr = { img: img, url: url, onDone: onDone, rot: 0, z: 1, ox: 0, oy: 0, ptr: {}, raf: 0 };
    var box = $('img-editor');
    box.innerHTML = '<div class="imged-box crop-box" role="dialog" aria-modal="true" aria-labelledby="imged-title">' +
      '<h2 id="imged-title" data-help="help.img.crop">' + esc(t('crop.title')) + '</h2>' +
      '<p class="muted" style="margin:0 0 10px">' + esc(t('crop.help')) + '</p>' +
      '<div class="crop-stage" id="crop-stage" tabindex="0" role="img" aria-label="' + esc(t('crop.area')) + '"><canvas id="crop-canvas"></canvas></div>' +
      '<div class="crop-tools"><button type="button" class="icon-btn" data-act="crop-zoom" data-d="-1" aria-label="' + esc(t('crop.zoom_out')) + '">' + sIcon('minus') + '</button>' +
      '<input id="crop-zoom" type="range" min="0" max="1000" value="0" data-help="help.img.crop_zoom" aria-label="' + esc(t('crop.zoom')) + '">' +
      '<button type="button" class="icon-btn" data-act="crop-zoom" data-d="1" aria-label="' + esc(t('crop.zoom_in')) + '">' + sIcon('plus') + '</button>' +
      '<button type="button" class="small" data-act="crop-rotate" data-help="help.img.crop_rotate">' + sIcon('rotate') + ' ' + esc(t('crop.rotate')) + '</button></div>' +
      '<div class="crop-prev"><span class="muted" data-help="help.img.crop_preview">' + esc(t('crop.preview')) + '</span><canvas id="crop-p160" class="round" width="160" height="160"></canvas>' +
      '<canvas id="crop-p40" class="round" width="40" height="40"></canvas></div>' +
      '<p class="row" style="margin-top:14px"><button type="button" class="primary" data-act="crop-apply" data-help="help.img.crop_apply">' + esc(t('crop.apply')) + '</button>' +
      '<button type="button" data-act="imged-cancel">' + esc(t('track.cancel')) + '</button><span id="imged-msg" class="msg"></span></p></div>';
    box.hidden = false;
    var stage = $('crop-stage'), cv = $('crop-canvas');
    var S = Math.max(200, Math.min(320, stage.clientWidth || 320));
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    cr.S = S; cr.D = S - 40; cr.dpr = dpr;
    cv.width = Math.round(S * dpr); cv.height = Math.round(S * dpr);
    cv.style.width = S + 'px'; cv.style.height = S + 'px';
    bindCropper(stage);
    cropDraw();
    stage.focus();
  }
  function sIcon(n) { return '<svg class="sic" aria-hidden="true"><use href="/_app/icons.svg?v=1#' + n + '"></use></svg>'; }
  // 돌린 뒤의 가로·세로, 동그라미를 꽉 채우는 배율(최소) × z
  function crDims() {
    var w = cr.img.naturalWidth, h = cr.img.naturalHeight, odd = cr.rot % 2 === 1;
    var W = odd ? h : w, H = odd ? w : h, base = Math.max(cr.D / W, cr.D / H);
    return { w: w, h: h, W: W, H: H, k: base * cr.z };
  }
  function crClamp() {
    var d = crDims(), mx = Math.max(0, (d.W * d.k - cr.D) / 2), my = Math.max(0, (d.H * d.k - cr.D) / 2);
    cr.ox = Math.max(-mx, Math.min(mx, cr.ox)); cr.oy = Math.max(-my, Math.min(my, cr.oy));
  }
  // g 위에 사진을 그린다. c = 동그라미 중심 좌표, f = stage 1px 의 크기 배율
  function crPaint(g, cx, cy, f) {
    var d = crDims();
    g.save();
    g.translate(cx + cr.ox * f, cy + cr.oy * f);
    g.rotate(cr.rot * Math.PI / 2);
    g.imageSmoothingQuality = 'high';
    g.drawImage(cr.img, -d.w * d.k * f / 2, -d.h * d.k * f / 2, d.w * d.k * f, d.h * d.k * f);
    g.restore();
  }
  function cropOutput() {
    var N = IMG.profile.w;                                // IMG-800: 800 (3.31 400, 전 200)
    var o = document.createElement('canvas'); o.width = N; o.height = N;
    var g = o.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, N, N);       // 투명 PNG 바탕 → 흰색 (WebP 손실 압축에서 검게 보이지 않게)
    crPaint(g, N / 2, N / 2, N / cr.D);
    return o;
  }
  function cropDraw() {
    if (!cr) return;
    cr.raf = 0;
    crClamp();
    var cv = $('crop-canvas'); if (!cv) return;
    var g = cv.getContext('2d'), S = cr.S;
    g.setTransform(cr.dpr, 0, 0, cr.dpr, 0, 0);
    g.clearRect(0, 0, S, S);
    crPaint(g, S / 2, S / 2, 1);
    g.fillStyle = 'rgba(0,0,0,.6)';
    g.beginPath(); g.rect(0, 0, S, S); g.arc(S / 2, S / 2, cr.D / 2, 0, Math.PI * 2); g.fill('evenodd');
    g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(S / 2, S / 2, cr.D / 2, 0, Math.PI * 2); g.stroke();
    var out = cropOutput();
    ['crop-p160', 'crop-p40'].forEach(function (id) {
      var p = $(id); if (!p) return;
      var pg = p.getContext('2d'); pg.imageSmoothingQuality = 'high';
      pg.clearRect(0, 0, p.width, p.height); pg.drawImage(out, 0, 0, p.width, p.height);
    });
    var zr = $('crop-zoom'); if (zr && document.activeElement !== zr) zr.value = Math.round(Math.log(cr.z) / Math.log(CR_MAX) * 1000);
  }
  function crSoon() { if (cr && !cr.raf) cr.raf = requestAnimationFrame(cropDraw); }
  // 확대: 동그라미 가운데를 기준으로 (가운데에 보이던 곳이 그대로 가운데에 남게)
  function crZoom(z) {
    z = Math.max(1, Math.min(CR_MAX, z));
    var r = z / cr.z; cr.ox *= r; cr.oy *= r; cr.z = z; crSoon();
  }
  function bindCropper(stage) {
    stage.addEventListener('pointerdown', function (e) {
      cr.ptr[e.pointerId] = { x: e.clientX, y: e.clientY };
      stage.setPointerCapture(e.pointerId); e.preventDefault();
    });
    stage.addEventListener('pointermove', function (e) {
      var p = cr && cr.ptr[e.pointerId]; if (!p) return;
      var ids = Object.keys(cr.ptr);
      if (ids.length === 1) { cr.ox += e.clientX - p.x; cr.oy += e.clientY - p.y; }
      else if (ids.length >= 2) {                           // 두 손가락: 거리 비율만큼 확대 + 가운데 점 이동만큼 옮기기
        var o = cr.ptr[ids[0] === String(e.pointerId) ? ids[1] : ids[0]];
        var d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
        cr.ox += (e.clientX - p.x) / 2; cr.oy += (e.clientY - p.y) / 2;
        if (d0 > 4) crZoom(cr.z * d1 / d0);
      }
      p.x = e.clientX; p.y = e.clientY;
      crSoon();
    });
    var end = function (e) { if (cr) delete cr.ptr[e.pointerId]; };
    stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
    stage.addEventListener('wheel', function (e) { e.preventDefault(); crZoom(cr.z * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    stage.addEventListener('keydown', function (e) {
      var st = e.shiftKey ? 30 : 8, d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
      if (d) { cr.ox += d[0]; cr.oy += d[1]; crSoon(); e.preventDefault(); }
      else if (e.key === '+' || e.key === '=') { crZoom(cr.z * 1.1); e.preventDefault(); }
      else if (e.key === '-' || e.key === '_') { crZoom(cr.z / 1.1); e.preventDefault(); }
    });
  }
  document.addEventListener('input', function (e) {
    if (e.target.id === 'crop-zoom' && cr) crZoom(Math.pow(CR_MAX, +e.target.value / 1000));
  });
  // 평균 색 (머리 영역 바탕용): 800×800 결과의 모든 점 평균 → "#rrggbb"
  function avgColor(cv) {
    try {
      var d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, r = 0, g = 0, b = 0, n = 0;
      for (var i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      if (!n) return '';
      return '#' + [r, g, b].map(function (v) { return ('0' + Math.round(v / n).toString(16)).slice(-2); }).join('');
    } catch (e) { return ''; }
  }
  function cropApply(btn) {
    var cur = cr, out = cropOutput(), color = avgColor(out), msg = $('imged-msg');
    btn.disabled = true; msg.className = 'msg'; msg.textContent = t('admin.loading');
    toWebp(out, IMG.profile.kb).then(function (blob) { return cur.onDone(blob, color); })
      .then(function () { if (cr === cur) closeImgEditor(); })
      .catch(function (e) { var m = $('imged-msg'); if (m) { m.className = 'msg err'; m.textContent = e && e.text ? e.text : AML.errText(e); } })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }
  // 3-9 이전에 올린 프로필: 평균 색이 없으면 한 번 계산해 저장 (방문자 머리 영역 바탕)
  var colorTried = false;
  function backfillProfileColor() {
    var s = S.state && S.state.site;
    if (colorTried || !s || !s.profile_v || s.profile_color) return;
    colorTried = true;
    var im = new Image();
    im.onload = function () {
      var c = document.createElement('canvas'); c.width = 40; c.height = 40;
      c.getContext('2d').drawImage(im, 0, 0, 40, 40);
      var col = avgColor(c);
      if (col) api('PUT', '/api/admin/site', { profile_color: col }).then(function (r) { if (r && r.site) S.state.site.profile_color = r.site.profile_color; }).catch(function () { /* 다음에 다시 */ });
    };
    im.src = '/p?v=' + encodeURIComponent(s.profile_v);
  }
  // 관리 화면 맨 위: 곡이 있는데 프로필이 없으면 한 줄 안내 + 바로가기
  function renderProfileNote() {
    var el = $('profile-note'); if (!el || !S.state) return;
    var show = !S.state.site.profile_v && S.state.tracks.length > 0;
    el.hidden = !show;
    el.innerHTML = show ? '<span class="grow">' + esc(t('profile.note')) + '</span> <button type="button" class="small primary" data-act="profile-go" data-help="help.top.profile_go">' + esc(t('profile.note.go')) + '</button>' : '';
  }

  // ── 탭 ──────────────────────────────────────────────────────────────────────
  // (STUDIO-WEB 3.68.0, 형 12-02) 탭 = 피씨판 아티스트 스튜디오와 같게: [사이트] [곡] [앨범] [사용량]. 분석·통계 탭은 지움(형 12-02 10:33).
  //   [사이트] 안의 칸(group 'site') = 기본 정보 · 메뉴 · 꾸미기 · 방명록 · 광고 · 도메인 (피씨판 차례) — 칸 제목 줄로 나눔, 칸마다 바로 저장
  //   [곡] [앨범] 화면 = /_app/studio.js (AML.studio). 옛 주소(#tracks·#upload·#stats·#analysis)는 새 탭으로
  var TABS = [
    { id: 'site', group: 'site', label: 'studio.sec.basic', render: renderSite, help: 'help.tab.site' },
    { id: 'skins', group: 'site', label: 'studio.sec.skin', render: renderSkins, help: 'help.tab.skins' },
    { id: 'guestbook', group: 'site', label: 'studio.sec.gb', render: renderGuestbook, help: 'help.tab.guestbook', after: function () { loadGb(S.gbPage || 1); } },   // 3-6
    { id: 'ads', group: 'site', label: 'studio.sec.ads', render: function () { return '<div id="ads-root"><section class="card"><p class="muted">' + esc(t('admin.loading')) + '</p></section></div>'; }, after: adsTab },   // (ADS-2)
    { id: 'domain', group: 'site', label: 'studio.sec.domain', render: renderDomain, help: 'help.tab.domain' },                                                          // 3-6
    { id: 'songs', label: 'studio.tab.songs', render: function () { return AML.studio.songs(); }, after: function () { AML.studio.afterSongs(); } },
    { id: 'albums', label: 'studio.tab.albums', render: function () { return AML.studio.albums(); } },
    { id: 'usage', label: 'studio.tab.usage', render: function () { return '<section id="usage" class="card usage"></section>'; }, after: function () { if (S.usage) renderUsage(); else loadUsage(); } },
  ];
  var TAB_OLD = { tracks: 'songs', upload: 'songs', stats: 'site', analysis: 'site', token: 'token', menu: 'menus' };
  var TOP_TABS = [['site', 'studio.tab.site'], ['songs', 'studio.tab.songs'], ['albums', 'studio.tab.albums'], ['usage', 'studio.tab.usage']];
  // (ADS-2) 광고 탭: 화면 코드(/_app/admin-ads.js)와 나라별 프로그램 목록(ad-programs.json)은 이 탭을 처음 열 때만 받는다
  var adsJs = null;
  function adsTab() {
    adsJs = adsJs || new Promise(function (ok, no) {
      var sc = document.createElement('script'); sc.src = '/_app/admin-ads.js?v=' + GV;
      sc.onload = ok; sc.onerror = function () { adsJs = null; no(); }; document.head.appendChild(sc);
    });
    adsJs.then(function () { if (S.tab === 'ads' && AML.adminAds) AML.adminAds.open(); })
      .catch(function () { var r = $('ads-root'); if (r) r.innerHTML = '<section class="card"><p class="msg err">' + esc(AML.errText({ code: 'err.network' })) + '</p></section>'; });
  }
  // MS-1 여러 사이트 Worker: '내 사이트들' 탭 (사이트 목록·바꾸기·새 사이트·무료 한도) — state.multi 가 있을 때만
  TABS.push({ id: 'sites', group: 'site', label: 'ms.tab', multi: true, render: function () { return '<div id="ms-root"><section class="card"><p class="muted">' + esc(t('admin.loading')) + '</p></section></div>'; }, after: msTab });
  // (SKIN-BULK 3.77.0, 형 12-16) 엔진이 새 템플릿 묶음을 가져오면 예약 작업이 채널 5곳씩 새 판으로 바꾼다 — 어디까지 했는지 한 줄
  function msSkinsLine(m) {
    var k = m && m.skins; if (!k || !k.total) return '';
    var txt = k.done < k.total ? t('ms.skins_run', { done: k.done, total: k.total }) : t('ms.skins_done', { n: k.changed });
    if (k.failed) txt += ' ' + t('ms.skins_failed', { n: k.failed });
    return '<p id="ms-skins" class="muted" style="margin:0 0 10px">' + esc(txt) + '</p>';
  }
  function msTab() {
    Promise.all([api('GET', '/api/admin/multi'), api('GET', '/api/admin/multi/limits').catch(function (e) { return { workers: { error: (e && e.code) || 'err.network' } }; })]).then(function (rr) {
      var m = rr[0], lim = rr[1], root = $('ms-root'); if (!root) return;
      var origin = ''; try { origin = new URL(m.sites[0].base).origin; } catch (e) { /* 없음 */ }
      var made = S.msMade || null;   // (11-20 형) 방금 만든 사이트 — 이 자리에서 목록에 바로 보여 줌
      var rows = m.sites.map(function (x) {
        var cur = x.name === m.current, isNew = made && x.name === made.site;
        var u = isNew && made.url && !/\.aimusiclist\.com/.test(x.url || '') ? made.url : (x.url || x.base);   // 아이디 주소가 아직 안 붙었으면 고른 주소 + 「1~2분 뒤」
        return '<tr' + (isNew ? ' class="ms-new-row" style="background:color-mix(in srgb, var(--ok, #16a34a) 10%, transparent)"' : '') + '><td><b>' + esc(x.title || x.name) + '</b>' + (cur ? ' <span class="tag main">' + esc(t('ms.current')) + '</span>' : '') + (isNew ? ' <span class="tag">' + esc(t('ms.just_made')) + '</span>' : '') + '<br><span class="muted">' + esc(x.name) + '</span></td>' +
          '<td class="hide-sm"><a href="' + esc(u + '/') + '" target="_blank" rel="noopener" class="muted">' + esc(u.replace(/^https:\/\//, '')) + '</a>' + (u !== (x.url || x.base) ? '<br><span class="muted">' + esc(t('ms.soon_url')) + '</span>' : '') + '</td>' +   // (11-18) {아이디}.aimusiclist.com
          '<td><p class="row" style="margin:0;flex-wrap:nowrap">' + (cur ? '' : '<a class="btn small" href="' + esc(origin + '/_site/' + encodeURIComponent(x.name)) + '">' + esc(t('ms.manage')) + '</a>') +
          '<button type="button" class="small danger" data-msdel="' + esc(x.name) + '">' + esc(t('ms.del')) + '</button></p></td></tr>' +   // (CH-DEL, 형 11-20)
          (S.msDel === x.name ? '<tr><td colspan="3">' + msDelBox(x, m) + '</td></tr>' : '');
      }).join('');
      var w = lim.workers || {}, fr = (lim.plan_limits && lim.plan_limits.free) || { workers: 100, crons: 5 };
      var lmt = w.error ? '<p class="muted">' + esc(t('ms.lim.err', { reason: AML.errText({ code: w.error }) })) + '</p>'
        : '<div class="bars">' + limRow(t('ms.lim.workers'), w.count, fr.workers) + limRow(t('ms.lim.crons') + (w.crons_checked < w.count ? ' *' : ''), w.crons, fr.crons) + '</div>' +
          (w.crons_checked < w.count ? '<p class="muted" style="margin:6px 0 0">* ' + esc(t('ms.lim.partial', { n: w.crons_checked })) + '</p>' : '');
      S.msList = m;
      root.innerHTML = (S.msDone ? '<section class="card"><p class="msg ok" role="status">' + esc(S.msDone) + '</p></section>' : '') +
        '<section class="card"><h2>' + esc(t('ms.title', { n: m.count })) + '</h2><p class="muted">' + esc(t('ms.desc')) + '</p>' +
        msSkinsLine(m) +   // (SKIN-BULK 3.77.0) 템플릿 새 판 일괄 적용 진행
        '<table><tbody>' + rows + '</tbody></table>' +
        // (CH-SUB, 형 11-20) 새 사이트 = 이름 → 주소 영어(예: wind) → 「쓸 수 있어요」 → [만들기] → 1~2분 뒤 wind.aimusiclist.com
        '<h3 id="ms-new-h" style="margin:18px 0 6px">' + esc(t('ms.new')) + '</h3>' +
        '<form id="ms-new" novalidate><label for="ms-title">' + esc(t('ms.f_name')) + '</label><input id="ms-title" type="text" maxlength="100" placeholder="' + esc(t('ms.new_ph')) + '" autocomplete="off">' +
        '<label for="ms-handle" style="margin-top:10px">' + esc(t('ms.f_handle')) + '</label>' +
        '<div class="row hd-row"><input id="ms-handle" class="grow" type="text" spellcheck="false" autocomplete="off" autocapitalize="none" maxlength="30" placeholder="wind"><span class="muted">.aimusiclist.com</span></div>' +
        '<p id="ms-hmsg" class="msg" role="status">' + esc(t('ms.f_handle_help')) + '</p>' +
        '<p class="row" style="margin:8px 0 0"><button class="primary" id="ms-new-btn" disabled>' + esc(t('ms.new')) + '</button></p></form>' +
        '<p class="muted" style="margin:6px 0 0">ⓘ ' + esc(t('rights.short')) + '</p><p id="ms-msg" class="msg' + (made ? ' ok' : '') + '" role="status">' + (made ? esc(t('ms.made_stay', { name: made.title, url: (made.url || '').replace(/^https:\/\//, '') })) : '') + '</p></section>' +   // (RIGHTS-1)
        '<section class="card"><h2>' + esc(t('ms.lim.title')) + '</h2>' + lmt +
        '<p class="muted" style="margin:10px 0 0">' + esc(t('ms.lim.note', { sites: lim.sites || m.count })) + '</p></section>';
      S.msDone = '';
      if (S.msDel) { var di = $('ms-del-in'); if (di) { try { di.scrollIntoView({ block: 'center' }); } catch (e) { /* */ } di.focus(); } }
      if (made) { var nr = root.querySelector('.ms-new-row'); if (nr) { try { nr.scrollIntoView({ block: 'center' }); } catch (e) { /* */ } } }
      if (S.msGoNew) { S.msGoNew = false; var nh = $('ms-new-h'); if (nh) { try { nh.scrollIntoView({ block: 'start' }); } catch (e) { /* */ } } var ti = $('ms-title'); if (ti) ti.focus(); }   // aimusiclist [새 아티스트채널 만들기] 로 왔을 때
    }).catch(function (e) { var r = $('ms-root'); if (r) r.innerHTML = '<section class="card"><p class="msg err">' + esc(AML.errText(e)) + '</p></section>'; });
  }
  // (CH-DEL, 형 11-20) [채널 삭제] — 경고 → 채널 이름을 그대로 적기 → 한 번 더 묻기 → 지우기.
  //   채널이 2개 이상: 그 채널의 음악 파일·그림·가사가 모두 지워진다(먼저 [곡] 탭 「내 다른 사이트로 보내기」로 옮긴 곡은 남는다).
  //   마지막 1개: 채널만 지우고 음악 파일·그림은 내 Cloudflare 저장소에 남는다. 몇 분 뒤 모든 곡 서비스가 멈춘다.
  function msDelBox(x, m) {
    var name = x.title || x.name, last = m.count <= 1;
    var li = function (k, pr) { return '<li>' + esc(t(k, pr || {})) + '</li>'; };
    var mv = { tab: t('admin.tab.tracks'), move: String(t('move.title')).split(' — ')[0] };   // [곡] 탭 「내 다른 사이트로 보내기」 (MV-1)
    return '<form id="ms-del-form" novalidate class="card" style="margin:6px 0;border:2px solid var(--err, #dc2626)">' +
      '<h3 style="margin:0 0 8px">' + esc(t('ms.del.title', { name: name })) + '</h3>' +
      (last
        ? '<p class="notice"><b>' + esc(t('ms.del.last')) + '</b></p><ul>' + li('ms.del.last_keep') + li('ms.del.last_stop') + li('ms.del.cost') + '</ul>'
        : '<p class="notice"><b>' + esc(t('ms.del.warn')) + '</b></p><ul>' + li('ms.del.move', mv) + li('ms.del.aml') + li('ms.del.undo') + '</ul>') +
      '<label for="ms-del-in">' + esc(t('ms.del.type', { name: name })) + '</label>' +
      '<input id="ms-del-in" type="text" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="100" placeholder="' + esc(name) + '">' +
      '<p class="row" style="margin:10px 0 0"><button class="danger" id="ms-del-btn">' + esc(t('ms.del.btn')) + '</button>' +
      '<button type="button" data-msdel-cancel="1">' + esc(t('track.cancel')) + '</button><span id="ms-del-msg" class="msg" role="status"></span></p></form>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-msdel],[data-msdel-cancel]'); if (!b) return;
    e.preventDefault();
    S.msDel = b.hasAttribute('data-msdel') && S.msDel !== b.getAttribute('data-msdel') ? b.getAttribute('data-msdel') : '';
    msTab();
  });
  document.addEventListener('submit', function (e) {
    if (!e.target || e.target.id !== 'ms-del-form') return;
    e.preventDefault();
    var m = S.msList || { sites: [], count: 0 }, x = m.sites.filter(function (y) { return y.name === S.msDel; })[0];
    var msg = $('ms-del-msg'), btn = $('ms-del-btn'); if (!x || !msg) return;
    var name = x.title || x.name, typed = String(val('ms-del-in') || '').trim(), last = m.count <= 1;
    if (typed !== name && typed !== x.name) { msg.className = 'msg err'; msg.textContent = t('err.mm.confirm_name', { name: name }); $('ms-del-in').focus(); return; }
    if (!confirm(t(last ? 'ms.del.confirm_last' : 'ms.del.confirm', { name: name }))) return;
    btn.disabled = true; msg.className = 'msg'; msg.textContent = t('ms.del.working');
    api('POST', '/api/admin/multi/delete', { site: x.name, confirm: typed }).then(function (r) {
      S.msDel = '';
      var origin = ''; try { origin = new URL(x.base).origin; } catch (er) { /* */ }
      if (r.last) {
        // 마지막 채널: 이 화면에서 다른 요청을 보내지 않는다(빈 Worker 를 열면 새 채널이 생기므로) — 안내만
        var root = $('ms-root'); if (root) root.innerHTML = '<section class="card"><h2>' + esc(t('ms.del.done_last_h')) + '</h2>' +
          '<p class="msg ok">' + esc(t('ms.del.done', { name: name })) + '</p><ul>' + ['ms.del.last_keep', 'ms.del.last_stop', 'ms.del.cost'].map(function (k) { return '<li>' + esc(t(k)) + '</li>'; }).join('') + '</ul>' +
          (origin ? '<p class="row"><a class="btn small" href="' + esc(origin + '/admin/') + '">' + esc(t('ms.del.new')) + '</a></p>' : '') + '</section>';
        return;
      }
      if (r.deleted === m.current && r.next) { location.href = origin + '/_site/' + encodeURIComponent(r.next.name); return; }   // 지금 관리 중인 채널 → 남은 채널 관리 화면으로
      S.msDone = t('ms.del.done', { name: name });
      msTab();
    }).catch(function (er) { if ($('ms-del-msg')) { $('ms-del-msg').className = 'msg err'; $('ms-del-msg').textContent = AML.errText(er); } if (btn.isConnected) btn.disabled = false; });
  });
  // (CH-SUB) 주소 영어: 모양은 바로, 쓸 수 있는지는 0.35초 쉬고 aimusiclist 에 (지금 채널의 열쇠로 — /api/admin/multi/check)
  var msH = { timer: 0, ok: '', touched: false };
  var MS_HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
  function msSlug(v) { return String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 30).replace(/-+$/, ''); }
  function msHandleErr(code, params) {
    var k = String(code || '').replace(/^handle\.err\.|^err\.name\./, '');
    return AML.strings.en['handle.err.' + k] != null ? t('handle.err.' + k, params || {}) : AML.errText({ code: code, params: params });
  }
  function msCheck() {
    clearTimeout(msH.timer);
    var inp = $('ms-handle'), m = $('ms-hmsg'), btn = $('ms-new-btn'); if (!inp || !m) return;
    var v = String(inp.value || '').trim().toLowerCase();
    msH.ok = ''; if (btn) btn.disabled = true;
    if (!v) { m.className = 'msg'; m.textContent = t('ms.f_handle_help'); return; }
    if (!MS_HANDLE_RE.test(v) || v.indexOf('--') >= 0) { m.className = 'msg err'; m.textContent = msHandleErr('handle.err.format'); return; }
    m.className = 'msg'; m.textContent = t('ms.checking');
    msH.timer = setTimeout(function () {
      api('GET', '/api/admin/multi/check?h=' + encodeURIComponent(v)).then(function (r) {
        var cur = String(($('ms-handle') || {}).value || '').trim().toLowerCase(), mm = $('ms-hmsg'); if (!mm || !r.check || r.check.handle !== cur) return;
        if (r.check.free) { msH.ok = cur; mm.className = 'msg ok'; mm.textContent = t('handle.free', { url: cur + '.aimusiclist.com' }); if ($('ms-new-btn')) $('ms-new-btn').disabled = false; }
        else { mm.className = 'msg err'; mm.textContent = msHandleErr(r.check.code); }
      }).catch(function (e) { var mm = $('ms-hmsg'); if (mm) { mm.className = 'msg err'; mm.textContent = AML.errText(e); } });
    }, 350);
  }
  document.addEventListener('input', function (e) {
    if (!e.target) return;
    if (e.target.id === 'ms-handle') { msH.touched = !!e.target.value; msCheck(); return; }
    if (e.target.id === 'ms-title' && !msH.touched) { var hi = $('ms-handle'); if (hi) { hi.value = msSlug(e.target.value); msCheck(); } }   // 이름에서 영어 주소를 먼저 채워 줌(고칠 수 있음)
  });
  // 한도 줄: 쓴 수 / 무료 한도 (넘으면 유료 요금제 안내 — 빨간색 없이)
  function limRow(label, used, limit) {
    used = used || 0;
    var pct = limit ? Math.min(100, used / limit * 100) : 0;
    return '<div class="ubar"><div class="lbl"><span>' + esc(label) + '</span><b>' + esc(fmtNum(used) + ' / ' + fmtNum(limit)) + '</b></div>' +
      '<div class="track"><div class="fill" style="width:' + pct.toFixed(1) + '%"></div></div>' +
      (used > limit ? '<span class="num">' + esc(t('ms.lim.over')) + '</span>' : '') + '</div>';
  }
  document.addEventListener('submit', function (e) {
    if (!e.target || e.target.id !== 'ms-new') return;
    e.preventDefault();
    var btn = $('ms-new-btn'), msg = $('ms-msg'), title = val('ms-title'), handle = String(val('ms-handle') || '').trim().toLowerCase();
    if (!title) { $('ms-title').focus(); return; }
    if (!handle || handle !== msH.ok) { msg.className = 'msg err'; msg.textContent = t('ms.need_handle'); $('ms-handle').focus(); return; }
    btn.disabled = true; msg.className = 'msg'; msg.textContent = '…'; S.msMade = null;
    api('POST', '/api/admin/multi/new', { title: title, handle: handle, stay: true }).then(function (r) {
      // (11-20 형) 다른 화면으로 가지 않고 이 자리에서 목록을 다시 그려 새 사이트를 보여 준다([관리]로 바로 갈 수 있음)
      S.msMade = { site: r.site, title: title, url: r.url || ('https://' + (r.handle || handle) + '.aimusiclist.com') };
      msH.ok = ''; msH.touched = false;
      msTab();
    }).catch(function (er) {
      msg.className = 'msg err'; msg.textContent = /^handle\.err\.|^err\.name\./.test(String(er && er.code)) ? msHandleErr(er.code, er.params) : AML.errText(er);
      if (er && /^handle\.err\.|^err\.name\./.test(String(er.code))) { msH.ok = ''; } else btn.disabled = false;
    });
  });
  AML.adminTabs = TABS; // C(메뉴)가 여기에 탭을 끼워 넣는다

  // (11-18 형) [사이트 보기] = 지금 보고 있는 사이트의 방문자 주소로 바로.
  //   내 도메인 → {아이디}.aimusiclist.com → 공식 주소. 아이디 주소를 아직 모르면(새 사이트) aimusiclist 에 한 번 물어본다.
  //   workers.dev/ 같은 공용 주소로는 보내지 않는다(쿠키로 고른 사이트라 다른 사이트로 갈 수 있음).
  function viewSiteLink() {
    var vs = $('view-site'); if (!vs || !S.state) return;
    var dm = S.state.domain || {}, pu = String(dm.public || dm.origin || '').replace(/\/+$/, ''), h = S.handle;
    if (!dm.domain && h && h.handle && h.live) pu = 'https://' + h.handle + '.aimusiclist.com';
    vs.href = pu ? pu + '/' : '/';
    if (!dm.domain && /\.workers\.dev(\/|$)/i.test(pu) && h === undefined && S.state.aml && S.state.aml.site_id) {
      S.handle = null;
      api('GET', '/api/admin/handle').then(function (r) { S.handle = r; viewSiteLink(); if (S.tab === 'domain') render(); })
        .catch(function () { S.handle = { ok: false }; });
    }
  }
  function render() {
    if (!S.state) return;
    if (S.tab !== (location.hash.slice(1) || S.tab)) S.pubMinErr = '';   // 3-21 다른 탭으로 가면 막힘 안내는 지운다
    $('site-name').textContent = S.state.site.name || t('admin.title');
    // (11-18 형) [사이트 보기] = 방문자가 보는 주소로 바로 ({아이디}.aimusiclist.com → 내 도메인 → 공식 주소). 옛 workers.dev 주소를 거쳐 301 되지 않게
    viewSiteLink();
    // (CH-SWITCH 3.66.0) 여러 채널이면 「지금: ○○ ▾」
    var sw = $('sw-wrap'); if (sw) { sw.hidden = !S.state.multi; $('sw-btn').textContent = t('sw.now', { name: S.state.site.name || '' }) + ' ▾'; }
    // (11-18 형) 지금 로그인한 아이디(이메일)를 위쪽에 — meshmelo 는 자기 계정 링크(mm-acct)가 따로 있음
    var ae = $('acct-email'), em = S.state.account && S.state.account.email;
    if (ae) { ae.textContent = em || ''; ae.hidden = !em || isMm(); }
    S.tab = (location.hash.slice(1) || S.tab);
    if (TAB_OLD[S.tab] && S.tab !== 'token') { S.tab = TAB_OLD[S.tab]; history.replaceState(null, '', '#' + S.tab); }   // (STUDIO-WEB) 옛 탭 주소
    if (S.tab === 'token') { S.tab = 'site'; history.replaceState(null, '', '#site'); setTimeout(goToken, 0); }   // M-5 포털에서 #token
    var tab = TABS.filter(function (x) { return x.id === S.tab && (!x.multi || S.state.multi); })[0] || TABS[0];
    drawTabs(tab);
    stopPreview();
    if (lastTab && lastTab !== tab.id && AML.studio) AML.studio.leave();
    lastTab = tab.id;
    var y = scrollY, same = panel.getAttribute('data-tab') === tab.id;
    panel.setAttribute('data-tab', tab.id);
    panel.innerHTML = tab.render();
    if (same) scrollTo(0, y);   // (STUDIO-WEB) 칸 하나를 고쳐 다시 그려도 보던 자리 그대로
    if (tab.after) tab.after();
    renderLangNote();
    renderPubNote();   // 3-21
    renderVis2Note();  // (VIS-2)
    renderProfileNote();   // 3-9
    renderVerNote();
    renderAmlLine();
    renderUsageNote();   // (USAGE-WARN 3.76.0) 첫 화면 맨 위 주황 한 줄 — 사용량은 처음 한 번 조용히 받는다(서버 10분 캐시)
    if (!S.usage && !S.usageAsked && !isMm()) {
      S.usageAsked = true; loadUsage();
      // 관리 화면을 오래 열어 두어도 줄이 맞게 — 화면이 보일 때만 10분마다(서버도 10분 캐시라 Cloudflare 에 더 묻지 않음)
      setInterval(function () { if (!document.hidden && S.state) loadUsage(); }, 10 * 60 * 1000);
    }
    renderMmUse();   // M-6 (meshmelo 만)
    renderMmTop();   // 2-F (meshmelo 만)
  }

  // ── 2-F meshmelo 만: 맨 위 "내 meshmelo 계정 ↗" 링크 + "?" → 두 관리 화면 안내 (새 요청 없음 — 받은 값·언어 파일만) ──
  function renderMmTop() {
    var a = $('mm-acct'), q = $('mm-help-btn'), box = $('mm-help');
    if (!a || !q || !box) return;
    var on = isMm(), m = mmInfo();
    a.hidden = q.hidden = !on;
    if (!on) { box.hidden = true; return; }
    var portal = String(m.portal || '').replace(/\/+$/, '');
    a.href = portal + '/';
    a.textContent = t('mm.portal') + ' ↗';
    q.title = t('mm.help.q');
    q.setAttribute('aria-label', t('mm.help.q'));
    var host = function (u) { return String(u || '').replace(/^https?:\/\//, ''); };
    box.innerHTML = '<h2 data-help="help.top.mm_two_screens">' + esc(t('mm.help.title')) + '</h2><p class="muted">' + esc(t('mm.help.lead')) + '</p><div class="two">' +
      '<div><h3>' + esc(t('mm.help.here.t')) + '</h3><p class="addr muted">' + esc(host(location.origin) + '/admin') + '</p><p>' + esc(t('mm.help.here.d')) + '</p></div>' +
      '<div><h3>' + esc(t('mm.portal')) + '</h3><p class="addr muted">' + esc(host(portal)) + '</p><p>' + esc(t('mm.help.acct.d')) + '</p>' +
      '<p><a class="btn small primary" href="' + esc(portal + '/') + '" target="_blank" rel="noopener">' + esc(t('mm.portal')) + ' ↗</a></p></div></div>' +
      '<p>' + esc(t('mm.help.like')) + '</p>';
  }
  function mmHelp(btn) {
    var box = $('mm-help'); if (!box) return;
    box.hidden = !box.hidden;
    btn.setAttribute('aria-expanded', box.hidden ? 'false' : 'true');
    if (!box.hidden) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // 탭 줄. 3-10: 스킨 새 버전이 있으면 Skins 탭에 점 (사이트 업데이트 안내 — 위 ver-note — 와 따로)
  function drawTabs(tab) {
    tab = tab || TABS.filter(function (x) { return x.id === S.tab; })[0] || TABS[0];
    var top = tab.group || tab.id;
    var sub = top === 'site' ? '<div class="subtabs">' + TABS.filter(function (x) { return x.group === 'site' && (!x.multi || (S.state && S.state.multi)); }).map(function (x) {
      var dot = x.id === 'skins' && galUpdCount() ? ' <span class="dot" title="' + esc(t('gal.dot')) + '" aria-label="' + esc(t('gal.dot')) + '"></span>' : '';
      return '<a href="#' + x.id + '"' + (x === tab ? ' class="on" aria-current="page"' : '') + (x.help ? ' data-help="' + x.help + '" data-help-after' : '') + '>' + esc(t(x.label)) + dot + '</a>';
    }).join('') + '</div>' : '';
    $('tabs').innerHTML = '<div class="maintabs">' + TOP_TABS.map(function (x) {
      return '<a href="#' + x[0] + '"' + (x[0] === top ? ' class="on" aria-current="page"' : '') + '>' + esc(t(x[1])) + '</a>';
    }).join('') + '</div>' + sub;
  }
  var lastTab = '';

  // ── 3-8 맨 위: 새 버전 안내 한 줄 (우리사이트 versions.json, 하루 1번 서버가 받아 둔 값. 강제 아님) ──
  function renderVerNote() {
    var el = $('ver-note'); if (!el || !S.state) return;
    var a = S.state.app || {};
    var show = a.newer || a.required;
    el.hidden = !show;
    el.classList.toggle('danger', !!a.required);   // min_supported 보다 낮으면 경고색 (강제 아님)
    if (!show) { el.innerHTML = ''; return; }
    var link = function (u, key) { return '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(t(key)) + ' ↗</a>'; };
    // (SITE-UPD) PC 앱으로 만든 채널은 PC 앱 [내 채널]에서 업데이트 (GitHub 안내는 GitHub 에 연결한 채널만)
    var how = a.via === 'pc' ? '<span class="muted">' + esc(t('ver.how_pc')) + '</span>'
      : a.url && /^https?:\/\//.test(a.url) ? link(a.url, 'ver.how') : '<span class="muted">' + esc(t('ver.how_doc')) + '</span>';
    var notes = a.notes_url && /^https?:\/\//.test(a.notes_url) ? ' ' + link(a.notes_url, 'ver.notes') : '';
    var text = a.required ? t('ver.required', { min: a.min_supported || '', latest: a.latest || '', version: a.version || '' })
      : t('ver.new', { latest: a.latest || '', version: a.version || '' });
    var upd = isPhp() && S.ui && S.ui.update && S.ui.update.ready
      ? ' <button type="button" class="small primary" data-act="php-update" data-help="help.top.php_update">' + esc(t('php.update.button', { latest: S.ui.update.latest || a.latest || '' })) + '</button>' : '';
    el.innerHTML = '<b>' + esc(text) + '</b> ' + (upd || how) + notes;
  }
  // P-1 PHP판 [지금 업데이트]: 서버가 릴리스 zip 을 받아 sha256 확인 → 코드 폴더만 교체 → DB 고치기, 실패하면 되돌린다
  function phpUpdate(btn) {
    if (!confirm(t('php.update.confirm'))) return;
    btn.disabled = true; btn.textContent = t('php.update.working');
    api('POST', '/api/admin/update').then(function (r) {
      toast(t('php.update.done', { version: r.to || '' }));
      setTimeout(function () { location.reload(); }, 1200);
    }).catch(function (e) {
      toast(AML.errText(e) + (e && e.params && e.params.rolled_back ? ' ' + t('php.update.rolled_back') : ''), true);
      btn.disabled = false; btn.textContent = t('php.update.button', { latest: '' });
    });
  }


  // ── 맨 위 1: Cloudflare 사용량 ───────────────────────────────────────────────
  var USAGE_ITEMS = [
    // PS-2: R2 는 무료를 넘어도 쓴 만큼만 아주 적게 내므로 '끝없는' 막대 (price = 무료를 넘은 1단위당 달러)
    { key: 'r2_storage', label: 'usage.r2_storage', bytes: true, help: 'help.top.usage_r2_storage', price: 0.015 / 1e9, per: 'usage.per_month' },   // GB·월 $0.015
    { key: 'r2_class_a', label: 'usage.r2_class_a', help: 'help.top.usage_class_a', price: 4.5 / 1e6 },   // 100만 번 $4.50
    { key: 'r2_class_b', label: 'usage.r2_class_b', help: 'help.top.usage_class_b', price: 0.36 / 1e6 },   // 100만 번 $0.36
    { key: 'workers_requests', label: 'usage.workers', help: 'help.top.usage_workers' },
  ];
  // (USAGE-WARN 3.76.0, 형 12-16) 오늘 Workers 요청이 80%·100% — 방문이 많은 건 좋은 일이라 주황 글씨 한 줄만(빨강·깜빡임·창 없음). 금액은 쓰지 않고 Cloudflare 요금 화면 링크만
  var PLANS_URL = 'https://dash.cloudflare.com/?to=/:account/workers/plans';
  function usageLevel(u) {
    if (!u || isMm()) return null;
    var today = new Date().toISOString().slice(0, 10);
    var items = u.ok ? u.items : (u.last && String(u.last.at || '').slice(0, 10) === today ? u.last.items : null);   // 못 읽으면 오늘 값만
    var w = items && items.workers_requests;
    if (w && w.limit) { var pct = Math.floor(w.used / w.limit * 100); return { pct: pct, level: pct >= 100 ? 100 : pct >= 80 ? 80 : 0 }; }
    if (u.flag && u.flag.day === today && (u.flag.level === 80 || u.flag.level === 100)) return { pct: u.flag.pct, level: u.flag.level };   // cron 이 남긴 표시
    return null;
  }
  function usageNoteHtml(lv) {
    var text = lv.level >= 100 ? t('usage.wk100') : t('usage.wk80', { pct: lv.pct });
    return esc(text) + ' → <a href="' + PLANS_URL + '" target="_blank" rel="noopener">' + esc(t('usage.cf_plans')) + ' ↗</a>';
  }
  function renderUsageNote() {
    var el = $('usage-note'); if (!el) return;
    var lv = usageLevel(S.usage);
    el.hidden = !(lv && lv.level >= 80);
    el.innerHTML = el.hidden ? '' : usageNoteHtml(lv);
  }
  function loadUsage(force) {
    var box = $('usage');
    if (!S.usage && box) box.innerHTML = '<h2>' + esc(t('usage.title')) + '</h2><p class="muted">' + esc(t('admin.loading')) + '</p>';
    return api('GET', '/api/admin/usage' + (force ? '?refresh=1' : '')).then(function (u) { S.usage = u; renderUsage(); })
      .catch(function (e) { S.usage = e && e.body && e.body.ok === false ? e.body : { ok: false, error: e }; renderUsage(); });   // 못 읽어도 마지막 값·오늘 표시는 쓴다
  }
  // P-1 PHP판 내 호스팅: 이 사이트 파일 용량·파일 수(inodes)·곡 수 (한도는 config 에 적었을 때만 막대)
  var PHP_USAGE_ITEMS = [
    { key: 'disk', label: 'php.usage.disk', bytes: true, help: 'help.top.usage_disk_space' },
    { key: 'files', label: 'php.usage.files', help: 'help.top.usage_files' },
    { key: 'tracks', label: 'php.usage.tracks', help: 'help.top.usage_tracks' },
  ];
  // PS-2 끝없는 막대: 가운데(50%) = 지금 사용량, 무료 한도 눈금(넘으면 왼쪽으로 밀려남), 오른쪽 끝 ∞
  //   무료 구간 = 진한 같은 색, 무료를 넘은 구간 = 연한 같은 색. 빨간색·경고색 없음
  function money(v) { return v < 0.01 ? '<$0.01' : '$' + (v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString()); }
  function openBar(item, used, limit) {
    var over = used > limit;
    var mark = over ? 50 * limit / used : 50, fill = over ? 50 : 50 * used / limit;
    var fmt = function (v) { return item.bytes ? fmtBytes(v) : fmtNum(v); };
    var cost = over ? money((used - limit) * item.price) : '';
    var right = over ? t('usage.over_cost', { cost: cost }) + (item.per ? ' ' + t(item.per) : '') : t('usage.free_pct', { pct: (used / limit * 100 < 0.1 && used ? '<0.1' : (used / limit * 100).toFixed(used / limit < 0.1 ? 1 : 0)) });
    return '<div class="ubar open"><div class="lbl"><span' + (item.help ? ' data-help="' + item.help + '"' : '') + '>' + esc(t(item.label)) + '</span><b>' + esc(right) + '</b></div>' +
      '<div class="track"><div class="fill free" style="width:' + Math.min(mark, fill).toFixed(2) + '%"></div>' + (over ? '<div class="fill paid" style="left:' + mark.toFixed(2) + '%;width:' + (fill - mark).toFixed(2) + '%"></div>' : '') +
        '<i class="mark" style="left:' + mark.toFixed(2) + '%" title="' + esc(t('usage.free_line', { free: fmt(limit) })) + '"></i><span class="inf">∞</span></div>' +
      '<span class="num">' + esc(fmt(used) + ' · ' + t('usage.free_line', { free: fmt(limit) })) + '</span></div>';
  }
  function bar(item, data) {
    var used = data ? data.used : 0, limit = data ? data.limit : 0;
    if (limit && item.price) return openBar(item, used, limit);
    if (!limit) return '<div class="ubar"><div class="lbl"><span' + (item.help ? ' data-help="' + item.help + '"' : '') + '>' + esc(t(item.label)) + '</span><b>' + esc(item.bytes ? fmtBytes(used) : fmtNum(used)) + '</b></div></div>';
    var pct = limit ? used / limit * 100 : 0;
    var cls = pct >= 80 ? ' warn' : '';   // (USAGE-WARN 3.76.0 형) 빨강 없음 — 80% 부터 주황 막대만
    var num = item.bytes ? fmtBytes(used) + ' / ' + fmtBytes(limit) : fmtNum(used) + ' / ' + fmtNum(limit);
    return '<div class="ubar' + cls + '"><div class="lbl"><span' + (item.help ? ' data-help="' + item.help + '"' : '') + '>' + esc(t(item.label)) + '</span><b>' + (pct < 0.1 && used ? '<0.1' : pct.toFixed(pct < 10 ? 1 : 0)) + '%</b></div>' +
      '<div class="track"><div class="fill" style="width:' + Math.min(100, pct).toFixed(1) + '%"></div></div>' +
      '<span class="num">' + esc(num) + '</span></div>';
  }
  function renderUsage() {
    var u = S.usage, box = $('usage');
    if (S.state) renderUsageNote();   // 맨 위 주황 한 줄 (어느 탭이든)
    if (!u || !S.state || !box) return;   // (STUDIO-WEB) [사용량] 탭을 열었을 때만 그린다
    var items = u.ok ? u.items : (u.last && u.last.items);
    var disk = u.server === 'php' && u.storage === 'disk';
    var head = '<div class="row"><h2 class="grow" style="margin:0" data-help="' + (disk ? 'help.top.usage_disk' : 'help.top.usage') + '">' + esc(t(disk ? 'php.usage.title' : 'usage.title')) + '</h2>' +
      (u.at ? '<span class="muted">' + esc(t('usage.updated', { time: fmtClock(u.ok ? u.at : (u.last && u.last.at) || u.at) })) + '</span>' : '') +
      '<button type="button" class="small" data-act="usage-refresh" data-help="help.top.usage_refresh">' + esc(t('usage.refresh')) + '</button></div>';
    // M-5: 키를 아직 안 넣었으면 오류가 아니라 차분한 안내 + [연결하기]. 넣었는데 못 읽을 때만 무엇을 확인할지
    var noTok = !u.ok && u.error && u.error.code === 'err.cf.no_token';
    var err = u.ok ? '' : noTok ? '<div class="notice row" style="margin-top:12px"><span class="grow">⚠ ' + esc(t('usage.off_strong')) + '</span><button type="button" class="small primary" data-act="token-go" data-help="help.top.usage_connect">' + esc(t('usage.connect')) + '</button></div>'
      : '<div class="usage-fail"><p class="msg err">' + esc(t('usage.fail2', { reason: AML.errText(u.error) })) + '</p><p class="muted" style="margin:4px 0 0">' + esc(t('usage.check')) + '</p>' +
        '<p style="margin:8px 0 0"><button type="button" class="small" data-act="token-go" data-help="help.top.usage_retoken">' + esc(t('usage.retoken')) + '</button></p></div>';
    var bars = items ? '<div class="bars" style="margin-top:12px">' + (disk ? PHP_USAGE_ITEMS : USAGE_ITEMS).filter(function (it) { return !isMm() || it.key !== 'workers_requests'; }).map(function (it) { return bar(it, items[it.key]); }).join('') + '</div>' : '';
    var cfw = disk && S.ui && S.ui.cf_front ? '<p class="notice" style="margin:10px 0 0">' + esc(t('php.cf_front')) + '</p>' : '';   // 3-14
    // M-8: 무료 한도는 Cloudflare 계정 전체가 나눠 쓴다 (meshmelo = 사이트 n개 합계) · 80% 넘으면 "유료로 늘리는 법" (계정을 더 만들지 말라는 말과 함께)
    var scope = !disk && isMm() && u.mm_sites ? '<p class="muted" style="margin:10px 0 0">' + esc(t('usage.scope_mm', { n: u.mm_sites })) + '</p>' : '';
    // (USAGE-WARN 3.76.0) PS-2: R2 는 넘어도 괜찮음 → 하루 요청(넘으면 멈춤)만. 맨 위와 같은 주황 글씨 한 줄(옛 상자·R2 요금 링크 대신)
    var lvU = disk ? null : usageLevel(u);
    var paid = lvU && lvU.level >= 80 ? '<p class="usage-note" style="margin:12px 0 0">' + usageNoteHtml(lvU) + '</p>' : '';
    box.innerHTML = head + err + cfw + scope + bars + paid +
      '<p class="muted" style="margin:10px 0 0">' + (disk ? esc(t('php.usage.note')) : esc(t('usage.note_r2')) + ' ' + esc(tp('usage.note_workers'))) + '</p>' +
      '<p class="muted" style="margin:4px 0 0" data-help="help.top.usage_uploaded">' + esc(t('usage.uploaded', { size: fmtBytes(S.state.config.uploaded_bytes) })) + '</p>';
  }

  // ── M-6 meshmelo 오늘 사용량 (meshmelo 사이트만 — Workers판·혼자 설치는 아무것도 그리지 않는다) ─────────
  // 숫자·항목은 보여 주지 않고 %만. 80% 이상 = 맨 위 알림 + [더 넉넉하게 쓰기], 100% = 안내 화면이 보이는 중
  function loadMmUse() {
    if (!isMm()) return;
    api('GET', '/api/admin/mm/use').then(function (u) { S.mmUse = u; renderMmUse(); }).catch(function () { /* 조용히 (관리 화면은 그대로) */ });
  }
  function mmUseBoxes() {
    var note = $('mm-use-note'), card = $('mm-use');
    if (!note) { note = document.createElement('p'); note.id = 'mm-use-note'; note.hidden = true; $('usage').parentNode.insertBefore(note, $('usage')); }
    if (!card) { card = document.createElement('section'); card.id = 'mm-use'; card.className = 'card usage'; card.hidden = true; $('usage').insertAdjacentElement('afterend', card); }
    return { note: note, card: card };
  }
  function renderMmUse() {
    var u = S.mmUse;
    if (!u || !isMm() || !S.state) return;
    var b = mmUseBoxes();
    if (!u.on) { b.note.hidden = true; b.card.hidden = true; return; }
    var up = /^(https:|mailto:)/.test(u.upgrade || '') ? '<a class="btn small primary" href="' + esc(u.upgrade) + '" target="_blank" rel="noopener" data-help="help.top.mm_upgrade">' + esc(t('mmuse.upgrade')) + '</a>' : '';
    var at = fmtClock(u.reset_at);
    if (u.limited || u.pct >= 80) {
      b.note.className = 'notice row' + (u.limited ? ' danger' : '');
      b.note.style.cssText = 'margin:0 0 12px' + (u.limited ? ';background:color-mix(in srgb, var(--err) 10%, var(--card));box-shadow:inset 3px 0 0 var(--err)' : '');
      b.note.innerHTML = '<b class="grow">' + esc(u.limited ? t('mmuse.limited', { time: at }) : t('mmuse.warn', { pct: u.pct })) + '</b>' + up;
      b.note.hidden = false;
    } else b.note.hidden = true;
    var pct = Math.min(100, u.pct), cls = u.limited || u.pct >= 100 ? ' danger' : u.pct >= 80 ? ' warn' : '';
    var day = function (d) { try { return new Date(d + 'T12:00:00Z').toLocaleDateString(AML.lang, { weekday: 'short' }); } catch (e) { return d.slice(5); } };
    var bars = u.days.map(function (x, i) {
      var h = Math.max(x.pct > 0 ? 3 : 0, Math.round(Math.min(100, x.pct) * 0.56));
      var col = x.pct >= 100 ? 'var(--err)' : x.pct >= 80 ? 'var(--warn)' : 'var(--accent)';
      return '<div style="flex:1;min-width:0;text-align:center" title="' + esc(x.d + ' · ' + x.pct + '%') + '">' +
        '<div style="font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums">' + x.pct + '%</div>' +
        '<div style="height:56px;display:flex;align-items:flex-end"><div style="width:100%;height:' + h + 'px;background:' + col + ';border-radius:4px 4px 0 0;opacity:' + (i === 6 ? 1 : .55) + '"></div></div>' +
        '<div style="font-size:11px;color:var(--muted);border-top:1px solid var(--line);padding-top:2px">' + esc(i === 6 ? t('mmuse.today') : day(x.d)) + '</div></div>';
    }).join('');
    b.card.innerHTML = '<div class="row"><h2 class="grow" style="margin:0" data-help="help.top.mm_use">' + esc(t('mmuse.title')) + '</h2>' +
      '<b style="font-size:26px;font-variant-numeric:tabular-nums">' + esc(String(u.pct)) + '%</b></div>' +
      '<div class="ubar' + cls + '" style="margin-top:6px"><div class="track"><div class="fill" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
      '<p class="muted" style="margin:8px 0 0">' + esc(t(u.reset === 'kst' ? 'mmuse.help.kst' : 'mmuse.help.utc')) + '</p>' +
      '<p class="muted" style="margin:14px 0 4px;font-size:13px">' + esc(t('mmuse.days')) + '</p>' +
      '<div style="display:flex;gap:6px;align-items:flex-end">' + bars + '</div>' +
      '<p class="muted" style="margin:12px 0 0">' + esc(t('mmuse.calm')) + ' <small>(' + esc(t('free.one')) + ')</small></p>' +   // M-8
      (u.mail ? '<label class="row" style="margin:10px 0 0;gap:8px;font-weight:400" data-help="help.top.mm_use_notify"><input type="checkbox" id="mmuse-notify"' + (u.notify ? ' checked' : '') + '> ' + esc(t('mmuse.notify')) + '</label>' : '');   // [더 넉넉하게 쓰기]는 80% 이상일 때 맨 위 알림에만
    b.card.hidden = false;
  }
  function mmUseNotify(el) {
    el.disabled = true;
    api('POST', '/api/admin/mm/use', { notify: el.checked }).then(function (u) { S.mmUse = u; renderMmUse(); }).catch(function (e) { el.checked = !el.checked; el.disabled = false; toast(AML.errText(e), true); });
  }

  // ── 맨 위 2: aimusiclist 연결 상태 한 줄 ─────────────────────────────────────
  var amlPoll = null;
  function renderAmlLine() {
    var a = S.state.aml || {}, el = $('aml-line'), html;
    var retry = '<button type="button" class="small" data-act="aml-retry" data-help="help.top.aml_retry">' + esc(t('aml.retry')) + '</button>';
    if (a.state === 'ok') {
      html = '<span class="ok">✓ ' + esc(t('aml.ok', { site_id: a.site_id || '' })) + '</span>' + (a.source === 'env' ? '<span class="muted">' + esc(t('aml.env')) + '</span>' : '');
    } else if (a.state === 'pending') {
      html = '<span class="wait">… ' + esc(t('aml.pending')) + '</span>';
    } else if (a.state === 'fail' || a.state === 'stopped') {
      html = '<span class="bad">✗ ' + esc(t('aml.fail', { reason: AML.errText(a.error) })) + '</span>' +
        '<span class="muted">' + esc(a.state === 'fail' && a.next_try_at ? t('aml.next', { time: fmtClock(a.next_try_at) }) : t('aml.stopped')) + '</span>' + retry;
    } else {
      html = '<span class="muted">' + esc(t('aml.none')) + '</span>' + retry;
    }
    if (isMm() && mmInfo().status === 'suspended') html = '<span class="bad">' + esc(t('mm.suspended')) + '</span>';   // M-2
    el.innerHTML = html;
    clearTimeout(amlPoll);
    if (a.state === 'pending') amlPoll = setTimeout(refreshAml, 8000); // 연결 중이면 잠시 뒤 다시 확인
  }
  function refreshAml() {
    api('GET', '/api/admin/state').then(function (r) { S.state.aml = r.aml || {}; renderAmlLine(); }).catch(function () {});
  }
  function amlRetry(btn) {
    btn.disabled = true; btn.textContent = t('aml.pending');
    api('POST', '/api/admin/register').then(function (r) { S.state.aml = r.aml; renderAmlLine(); })
      .catch(fail).then(function () { btn.disabled = false; });
  }

  // ── B-1. 곡: 업로드(최대 20곡) + 수정 + 목록(검색) ────────────────────────────
  function renderTracks() {
    var ed = S.editTrack && trackById(S.editTrack);
    var top = ed ? renderEdit(ed) : '<p><a class="btn primary" href="#upload">' + esc(t('track.go_upload')) + '</a></p>';   // PS-1 올리기는 '곡 올리기' 탭
    var rows = S.state.tracks.map(function (x) {
      var forced = inAmlAlbum(x.id);
      return '<tr data-title="' + esc(x.title.toLowerCase()) + '" data-id="' + esc(x.id) + '"' + (x.langs ? '' : ' data-nolang="1"') + '>' +
        '<td><input type="checkbox" class="sel" data-act="sel-track" data-id="' + esc(x.id) + '"' + (S.sel[x.id] ? ' checked' : '') + ' aria-label="' + esc(t('track.col.select')) + '"></td>' +
        '<td>' + visSel('track', x.id, visOf(x), albumVisMin(x.id), x.title) + '</td>' +
        '<td><span class="trow"><span class="tcov">' + (trackImgUrl(x) ? '<img class="tthumb" src="' + esc(trackImgUrl(x)) + '" alt="" loading="lazy" width="40" height="40">' : '<span class="tthumb"></span>') +
          (x.has_audio ? playBtn(x) : '') + '</span>' +   // (PLAY-BTN, 형 11-26) 「미리듣기」 글자 단추 → 곡 그림 위 ▶ (재생 중 ⏸)
          '<span><b>' + esc(x.title) + '</b><br><span class="muted">' + esc(artistName(x)) +
          (x.langs ? ' · <span class="lang-tx">' + esc(langsText(x.langs)) + '</span>' : '') +
          '<span class="pl-sm" data-pl-sm="' + esc(x.id) + '">' + plSm(x) + '</span></span>' +
          (x.lyrics_v ? ' <span class="tag">SRT</span>' : '') + aiTag(x) +   // 3-20
          (x.has_audio ? '' : ' <span class="tag warn">' + esc(t('track.no_audio')) + '</span>') +
          (albPending(x) ? ' <span class="tag sched">' + esc(t('album.pub.sched', { when: fmtWhen(x.pub_at) })) + '</span>' : '') +   // (RSV) 예약 앨범의 곡
          (forced ? ' <span class="tag">' + esc(t('track.in_album')) + '</span>' : '') + '</span></span></td>' +
        '<td class="hide-sm">' + genreTags(x.genres) + '</td>' +
        '<td class="num hide-sm">' + fmtTime(x.duration) + '</td>' +
        '<td class="num pl-col hide-sm" data-pl="' + esc(x.id) + '"' + (plOn() ? '' : ' hidden') + '>' + plCell(x) + '</td>' +   // 3-14 내 사이트 재생 (휴대폰은 제목 아래 한 줄)
        '<td><span class="row">' +
          '<button type="button" class="small" data-act="track-edit" data-id="' + esc(x.id) + '">' + esc(t('track.edit')) + '</button>' +
          '<button type="button" class="small danger" data-act="track-del" data-id="' + esc(x.id) + '">' + esc(t('track.delete')) + '</button></span></td></tr>';
    }).join('');
    var table = '<section class="card"><h2 data-help="help.tracks.list">' + esc(t('track.list.title')) + ' (' + S.state.tracks.length + ')</h2>' +
      '<div id="pub-min">' + pubMinHtml() + '</div>' +   // 3-21 공개 n곡 · 최소 10곡
      (rows ? '<input id="t-search" class="search" type="search" data-help="help.tracks.search" placeholder="' + esc(t('track.search')) + '" aria-label="' + esc(t('track.search')) + '" value="' + esc(S.q) + '">' +
        '<label class="check" style="margin:0 0 8px" data-help="help.tracks.nolang"><input type="checkbox" id="t-nolang"' + (S.onlyNoLang ? ' checked' : '') + '> ' + esc(t('track.filter.nolang')) + '</label>' +
        // 3-7 여러 곡 한꺼번에: 왼쪽 체크로 고른 곡의 곡 언어를 한 번에
        '<div id="bulk" class="bulk"><b id="bulk-n" data-help="help.tracks.bulk"></b><div id="bulk-listen" class="bulk-listen"></div><div class="bulk-body">' +   // (BULK-LANG) 고른 곡 바로 듣기
        bulkExtBox() +   // 3-24 분위기 바꾸기를 맨 위로 (가장 많이 쓰는 칸 — 무엇이 바뀌고 어디에 보이는지 한 줄)
        '<div class="grow"><span class="muted" data-help="help.tracks.bulk_lang">' + esc(t('bulk.lang')) + '</span><p id="bl-now" class="bl-now"></p>' + langFields([], 'bl', true, false) + '</div>' +   // (BULK-LANG) 사이트 기본값이 아니라 고른 곡의 지금 언어로 채움 (bulkLangSync)
        '<p class="row" style="margin:6px 0 0"><button type="button" class="primary small" data-act="bulk-apply" data-help="help.tracks.bulk_lang_apply">' + esc(t('bulk.apply')) + '</button><span id="bulk-msg" class="msg"></span></p>' +
        bulkAiBox() + '<div id="bulk-plays">' + bulkPlaysBox() + '</div>' + bulkMoveBox() + '</div></div>' + aiFillBox() +   // 3-20
        '<p class="muted" style="margin:0 0 6px">' + esc(t('pub.help')) + '</p>' + rightsLine() + pubTipHtml() +   // (RIGHTS-1)
        '<table id="t-table"><thead><tr><th data-help="help.tracks.select"><input type="checkbox" data-act="sel-all" aria-label="' + esc(t('bulk.select_all')) + '" title="' + esc(t('bulk.select_all')) + '"></th><th class="pub-th" data-help="help.tracks.pub">' + esc(t('vis.label')) + '<small id="pub-rule">' + esc(pubColRule()) + '</small></th><th data-help="help.tracks.col_title">' + esc(t('track.col.title')) + '</th><th class="hide-sm" data-help="help.tracks.col_genres">' +
        esc(t('track.col.genres')) + '</th><th class="hide-sm" data-help="help.tracks.col_length">' + esc(t('track.col.length')) + '</th>' +
        '<th class="num pl-col hide-sm" data-help="help.tracks.col_plays" title="' + esc(t('plays.col_help')) + '"' + (plOn() ? '' : ' hidden') + '>' + esc(t('plays.col')) + ' <span class="muted">ⓘ</span></th><th data-help="help.tracks.row_buttons" data-help-name="' + esc(t('track.edit')) + '"></th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p id="t-nomatch" class="muted" hidden>' + esc(t('track.search_empty')) + '</p><div id="t-pager" class="row pager"></div>'
        : '<p class="muted">' + esc(t('track.list.empty')) + '</p>') + '</section>';
    return top + table;
  }

  // 제목 검색: 입력 즉시 줄을 숨긴다 (다시 그리지 않음)
  function filterTracks() {
    var q = S.q.trim().toLowerCase(), tb = $('t-table');
    if (!tb) return;
    var rows = tb.tBodies[0].rows, shown = 0;
    // PS-1 페이지: 검색에 맞는 곡을 T_PAGE 곡씩
    var pages = 1, page = S.tPage || 1;
    for (var k = 0; k < 2; k++) {
      shown = 0;
      for (var i = 0; i < rows.length; i++) {
        var on = (!q || rows[i].getAttribute('data-title').indexOf(q) >= 0) && (!S.onlyNoLang || rows[i].hasAttribute('data-nolang'));
        var p = on ? Math.floor(shown / T_PAGE) + 1 : 0;
        rows[i].hidden = !on || p !== page; if (on) shown++;
      }
      pages = Math.max(1, Math.ceil(shown / T_PAGE));
      if (page <= pages) break;
      page = S.tPage = pages;
    }
    $('t-nomatch').hidden = shown > 0;
    var pg = $('t-pager');
    if (pg) pg.innerHTML = pages > 1 ? '<button type="button" class="small" data-act="t-page" data-i="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>' + esc(t('gb.prev')) + '</button>' +
      '<span class="muted">' + page + ' / ' + pages + '</span>' +
      '<button type="button" class="small" data-act="t-page" data-i="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + '>' + esc(t('gb.next')) + '</button>' : '';
  }

  // ── 3-14 곡별 내 사이트 재생 횟수 (GET /api/admin/plays) · 방문자에게 보이기 ─────────────
  // S.plays = { on, pub, at, plays: { id: [전체 누적, 지난 7일(어제까지), 오늘] } }. 곡 목록·곡 편집·사이트 설정·통계 탭이 같이 쓴다.
  function plOn() { return !!(S.plays && S.plays.on); }
  function plOf(id) { var a = S.plays && S.plays.plays && S.plays.plays[id]; return Array.isArray(a) ? a : [0, 0, 0]; }
  function plCell(x) {
    if (!plOn()) return '';
    var a = plOf(x.id);
    var hid = S.state.site.plays_pub === true && x.plays_hide === true;
    return '<span title="' + esc(t('plays.tip_admin', { w: fmtNum(a[1]), d: fmtNum(a[2]) })) + '">' + esc(fmtNum(a[0])) + '</span>' +
      (hid ? '<br><span class="muted" style="font-size:12px;white-space:nowrap">' + esc(t('plays.hidden_tag')) + '</span>' : '');
  }
  function plSm(x) { return plOn() ? ' · ' + esc(t('plays.col')) + ' ' + esc(fmtNum(plOf(x.id)[0])) : ''; }   // 휴대폰: 제목 아래 "재생 1,234"
  function bulkPlaysBox() {
    if (!plOn()) return '';
    return '<div class="bulk-ext"><span class="muted" data-help="help.tracks.bulk_plays">' + esc(t('bulk.plays')) + '</span>' +
      '<p class="row" style="margin:6px 0 0"><button type="button" class="small" data-act="bulk-plays" data-v="1" data-help="help.tracks.bulk_plays_show">' + esc(t('bulk.plays_show')) + '</button>' +
      '<button type="button" class="small" data-act="bulk-plays" data-v="0" data-help="help.tracks.bulk_plays_hide">' + esc(t('bulk.plays_hide')) + '</button><span id="bulk-plays-msg" class="msg"></span></p>' +
      (S.state.site.plays_pub === true ? '' : '<p class="muted xhelp">' + esc(t('plays.track.note_off')) + '</p>') + '</div>';
  }
  // 11-16 meshmelo · (MV-1 11-18) 여러 사이트 Worker: 고른 곡을 같은 계정의 다른 사이트(아티스트)로 보내기 — 파일도 그 사이트로 옮긴다
  function bulkMoveBox() {
    if (!isMm() && !(S.state && S.state.multi)) return '';   // (MV-1) 여러 사이트 Worker 도 같은 API(/api/admin/mm/move)
    return '<div class="bulk-ext"><span class="muted">' + esc(t('move.title')) + '</span>' +
      '<div class="grid3"><div><label for="mv-to">' + esc(t('move.to')) + '</label><select id="mv-to"><option value="">' + esc(t('move.pick')) + '</option></select></div>' +
      '<div><label for="mv-album">' + esc(t('move.album')) + '</label><select id="mv-album" disabled><option value="">' + esc(t('move.album_none')) + '</option></select></div><div></div></div>' +
      langFields([], 'mv', true, false).replace(esc(t('track.lang.unset')), esc(t('move.lang_keep'))) +   // (BULK-LANG) 빈 칸 = 곡마다 지금 언어 그대로
      '<p class="muted xhelp">' + esc(t('move.help')) + '</p>' +
      '<p class="row" style="margin:6px 0 0"><button type="button" class="small" data-act="bulk-move">' + esc(t('move.btn')) + '</button><span id="bulk-move-msg" class="msg"></span></p></div>';
  }
  function moveOpt(v, label, sel) { return '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  function moveSites() {
    var s = $('mv-to'); if (!s || S.mvLoading) return;
    if (S.mvSites) return fill(S.mvSites);
    S.mvLoading = true;
    api('GET', '/api/admin/mm/move').then(function (r) { S.mvSites = r.sites || []; fill(S.mvSites); })
      .catch(function (e) { var m = $('bulk-move-msg'); if (m) { m.className = 'msg err'; m.textContent = AML.errText(e); } })
      .then(function () { S.mvLoading = false; });
    function fill(list) {
      var cur = s.value;
      s.innerHTML = moveOpt('', t(list.length ? 'move.pick' : 'move.no_sites'), !cur) + list.map(function (x) { return moveOpt(x.name, x.title + ' (' + x.name + ')', x.name === cur); }).join('');
    }
  }
  function moveAlbums() {
    var s = $('mv-to'), a = $('mv-album'); if (!s || !a) return;
    a.innerHTML = moveOpt('', t('move.album_none'), true); a.disabled = true;
    if (!s.value) return;
    var to = s.value;
    api('GET', '/api/admin/mm/move?to=' + encodeURIComponent(to)).then(function (r) {
      if (!$('mv-to') || $('mv-to').value !== to) return;
      a.innerHTML = moveOpt('', t('move.album_none'), true) + (r.albums || []).map(function (x) { return moveOpt(x.id, t('move.album_item', { title: x.title || x.id, n: x.n }), false); }).join('');
      a.disabled = false;
    }).catch(function () { /* 앨범 없이 보내기는 그대로 된다 */ });
  }
  document.addEventListener('focusin', function (e) { if (e.target && e.target.id === 'mv-to') moveSites(); });
  document.addEventListener('mousedown', function (e) { if (e.target && e.target.id === 'mv-to') moveSites(); });
  document.addEventListener('change', function (e) { if (e.target && e.target.id === 'mv-to') moveAlbums(); });
  function bulkMove(btn) {
    var ids = selIds(), msg = $('bulk-move-msg'), to = val('mv-to'), album = val('mv-album') || null, langs = readLangs('mv');
    msg.className = 'msg'; msg.textContent = '';
    if (!ids.length) { msg.className = 'msg err'; msg.textContent = t('bulk.none'); return; }
    if (!to) { msg.className = 'msg err'; msg.textContent = t('move.pick'); return; }
    if (ids.length > 20) { msg.className = 'msg err'; msg.textContent = t('move.max', { n: 20 }); return; }
    var site = (S.mvSites || []).filter(function (x) { return x.name === to; })[0];
    if (!confirm(t('move.confirm', { n: ids.length, name: site ? site.title : to }))) return;
    btn.disabled = true; msg.textContent = t('move.working');
    api('POST', '/api/admin/mm/move', { track_ids: ids, to: to, album_id: album, langs: langs }).then(function (r) {
      S.sel = {};
      toast(t('move.done', { n: (r.moved || []).length, name: site ? site.title : to }));
      return reload();
    }).catch(function (e) { if ($('bulk-move-msg')) { $('bulk-move-msg').className = 'msg err'; $('bulk-move-msg').textContent = AML.errText(e); } })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }
  function loadPlays() {
    return api('GET', '/api/admin/plays').then(function (r) { S.plays = r; fillPlays(); return r; }).catch(function () { /* 숫자만 안 보일 뿐 */ });
  }
  // 이미 그린 화면에 숫자만 채운다 (쓰던 입력 칸은 그대로)
  function fillPlays() {
    var on = plOn();
    Array.prototype.forEach.call(document.querySelectorAll('.pl-col'), function (el) {
      el.hidden = !on;
      var id = el.getAttribute('data-pl'), x = id && trackById(id);
      if (x) el.innerHTML = plCell(x);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-pl-sm]'), function (el) { var x = trackById(el.getAttribute('data-pl-sm')); if (x) el.innerHTML = plSm(x); });
    var bp = $('bulk-plays'); if (bp) bp.innerHTML = bulkPlaysBox();
    var pc = $('plays-card'); if (pc) pc.innerHTML = playsCardInner();
    var lc = $('likes-card'); if (lc) lc.innerHTML = likesCardInner();   // 3-18
    var tb = $('t-plays-box'); if (tb && S.editTrack) { var ed = trackById(S.editTrack); if (ed && !$('t-plays')) tb.innerHTML = trackPlaysBox(ed); }
  }
  function bulkPlays(btn) {
    var ids = selIds(), msg = $('bulk-plays-msg'), show = btn.getAttribute('data-v') === '1';
    msg.className = 'msg'; msg.textContent = '';
    if (!ids.length) { msg.className = 'msg err'; msg.textContent = t('bulk.none'); return; }
    btn.disabled = true;
    api('POST', '/api/admin/plays', { track_ids: ids, show: show }).then(function (r) {
      S.sel = {};
      toast(t(show ? 'bulk.plays_done_show' : 'bulk.plays_done_hide', { n: r.count }));
      return reload();
    }).catch(function (e) { if ($('bulk-plays-msg')) { $('bulk-plays-msg').className = 'msg err'; $('bulk-plays-msg').textContent = AML.errText(e); } })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }
  function trackPlaysBox(ed) {
    if (!plOn()) return '';
    return '<label class="check" data-help="help.tracks.plays_show"><input type="checkbox" id="t-plays"' + (ed.plays_hide === true ? '' : ' checked') + '> ' + esc(t('plays.track.show')) + '</label>' +
      (S.state.site.plays_pub === true ? '' : '<p class="muted" style="margin:-4px 0 8px">' + esc(t('plays.track.note_off')) + '</p>');
  }
  // 사이트 설정 "재생 횟수" 칸
  function playsCardInner() {
    var h = '<h2 data-help="help.site.plays">' + esc(t('plays.card.title')) + '</h2>';
    if (!S.plays) return h + '<p class="muted">' + esc(t('admin.loading')) + '</p>';
    if (!S.plays.on) return h + '<p class="muted">' + esc(t('plays.card.off')) + '</p>';
    var on = S.state.site.plays_pub === true;
    return h + '<label class="check" data-help="help.site.plays_switch"><input type="checkbox" data-act="plays-pub"' + (on ? ' checked' : '') + '> <b>' + esc(t('plays.card.switch')) + '</b></label>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('plays.card.help')) + '</p>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('plays.card.when')) + '</p>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('plays.card.admin_view')) + '</p>';
  }
  // 3-18 사이트 설정 "좋아요" 칸: 방문자 ♥ 버튼 보이기 (방명록 켜기/끄기와 같은 방식, 기본 켬). 숫자는 하루 한 번 바뀐다.
  function likesCardInner() {
    var on = S.state.site.likes_off !== true;
    return '<h2 data-help="help.site.likes">' + esc(t('likes.card.title')) + '</h2>' +
      '<label class="check" data-help="help.site.likes_switch"><input type="checkbox" data-act="likes-toggle"' + (on ? ' checked' : '') + '> <b>' + esc(t('likes.card.switch')) + '</b></label>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('likes.card.help')) + '</p>' +
      (S.plays && S.plays.likes === false ? '<p class="muted" style="margin:4px 0 0">' + esc(t('likes.card.need_stats')) + '</p>' : '');
  }
  function toggleLikes(el) {
    el.disabled = true;
    api('PUT', '/api/admin/site', { likes: el.checked }).then(function (r) {
      S.state.site.likes_off = r.site.likes_off === true;
      toast(t(S.state.site.likes_off ? 'likes.saved_off' : 'likes.saved_on'));
    }).catch(function (e) { el.checked = !el.checked; fail(e); }).then(function () { el.disabled = false; });
  }
  // 3-25 사이트 설정 "aimusiclist에 담기" 칸: 곡 줄·재생 바의 + aimusiclist 버튼 보이기 (좋아요 칸과 같은 방식, 기본 켬)
  function addCardInner() {
    var on = S.state.site.add_off !== true, hasAml = !!(S.state.aml && S.state.aml.site_id);
    return '<h2 data-help="help.site.add">' + esc(t('add.card.title')) + '</h2>' +
      '<label class="check" data-help="help.site.add_switch"><input type="checkbox" data-act="add-toggle"' + (on ? ' checked' : '') + '> <b>' + esc(t('add.card.switch')) + '</b></label>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('add.card.help')) + '</p>' +
      (hasAml ? '' : '<p class="muted" style="margin:4px 0 0">' + esc(t('add.card.need_aml')) + '</p>');
  }
  function toggleAdd(el) {
    el.disabled = true;
    api('PUT', '/api/admin/site', { add: el.checked }).then(function (r) {
      S.state.site.add_off = r.site.add_off === true;
      toast(t(S.state.site.add_off ? 'add.saved_off' : 'add.saved_on'));
    }).catch(function (e) { el.checked = !el.checked; fail(e); }).then(function () { el.disabled = false; });
  }
  // (GAME-1) 사이트 설정 "게임" 칸: 큰 재생 화면 🎮 게임 보이기 (기본 켬). 게임 서버 주소는 aimusiclist 가 하루 한 번 알려 준다.
  function gamesCardInner() {
    var on = S.state.site.games_off !== true;
    return '<h2 data-help="help.site.games">🎮 ' + esc(t('games.card.title')) + '</h2>' +
      '<label class="check" data-help="help.site.games_switch"><input type="checkbox" data-act="games-toggle"' + (on ? ' checked' : '') + '> <b>' + esc(t('games.card.switch')) + '</b></label>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('games.card.help')) + '</p>' +
      (S.state.games ? '' : '<p class="muted" style="margin:4px 0 0">' + esc(t('games.card.no_server')) + '</p>');
  }
  // (BGM-SEARCH 3.78.0, 형 12-17) 영상 배경음악 사용 허락 (채널 전체, 기본 끔) — 켜면 catalog site.bgm_ok → aimusiclist 배경음악 검색에 나옴
  function bgmCardInner() {
    var on = S.state.site.bgm_ok === true;
    return '<h2 data-help="help.site.bgm">' + esc(t('bgm.card.title')) + '</h2>' +
      '<label class="check" data-help="help.site.bgm_switch"><input type="checkbox" data-act="bgm-toggle"' + (on ? ' checked' : '') + '> <b>' + esc(t('bgm.card.switch')) + '</b></label>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('bgm.card.help')) + '</p>' +
      (on ? '<p class="muted" style="margin:4px 0 0">' + esc(t('bgm.card.track_note')) + '</p>' : '');
  }
  function toggleBgm(el) {
    el.disabled = true;
    api('PUT', '/api/admin/site', { bgm_ok: el.checked }).then(function (r) {
      S.state.site.bgm_ok = r.site.bgm_ok === true;
      toast(t(S.state.site.bgm_ok ? 'bgm.saved_on' : 'bgm.saved_off'));
      var c = $('bgm-card'); if (c) c.innerHTML = bgmCardInner();
    }).catch(function (e) { el.checked = !el.checked; fail(e); }).then(function () { el.disabled = false; });
  }
  function toggleGames(el) {
    el.disabled = true;
    api('PUT', '/api/admin/site', { games: el.checked }).then(function (r) {
      S.state.site.games_off = r.site.games_off === true;
      toast(t(S.state.site.games_off ? 'games.saved_off' : 'games.saved_on'));
    }).catch(function (e) { el.checked = !el.checked; fail(e); }).then(function () { el.disabled = false; });
  }
  // 3-27 사이트 설정 "검색에 보이기 (구글)" 칸: 스위치(기본 켬) + Google Search Console 등록 안내(소유 확인 태그 칸 하나)
  var GSC_URL = 'https://search.google.com/search-console';
  function seoOrigin() { var d = S.state.domain; return String((d && (d.public || d.origin)) || location.origin).replace(/\/+$/, ''); }   // (SEO-1) {아이디}.aimusiclist.com 이 있으면 그 주소
  function seoCardInner() {
    var s = S.state.site, on = s.search_off !== true, o = seoOrigin();
    var rich = function (k, p) { return esc(t(k, p)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[\[(.+?)\]\]/g, '<b class="ui">$1</b>'); };
    var copy = function (v) { return '<span class="row" style="margin:6px 0 2px"><code class="grow" style="overflow-wrap:anywhere">' + esc(v) + '</code><button type="button" class="small" data-act="seo-copy" data-v="' + esc(v) + '" data-help="help.site.gsc_copy">' + esc(t('seo.copy')) + '</button></span>'; };
    return '<h2 data-help="help.site.seo">' + esc(t('seo.card.title')) + '</h2>' +
      '<label class="check" data-help="help.site.seo_switch"><input type="checkbox" data-act="seo-toggle"' + (on ? ' checked' : '') + '> <b>' + esc(t('seo.card.switch')) + '</b></label>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('seo.card.help')) + '</p>' +
      '<details class="guide" id="gsc-guide"' + (s.gsv ? '' : ' open') + '><summary data-help="help.site.gsc">' + esc(t('seo.gsc.title')) + '</summary>' +
      '<p class="muted" style="margin:6px 0">' + esc(t(isMm() ? 'seo.gsc.lead_mm' : 'seo.gsc.lead')) + '</p>' +
      (on ? '' : '<p class="msg err" style="margin:0 0 6px">' + esc(t('seo.gsc.off')) + '</p>') +
      '<ol><li>' + rich('seo.gsc.s1') + ' <a class="btn small primary" target="_blank" rel="noopener noreferrer" href="' + GSC_URL + '" data-help="help.site.gsc_open">' + esc(t('seo.gsc.open')) + ' ↗</a></li>' +
      '<li>' + rich('seo.gsc.s2') + copy(o) + '</li>' +
      '<li>' + rich('seo.gsc.s3') + '</li>' +
      '<li>' + rich('seo.gsc.s4', { save: t('seo.gsc.save') }) +
        '<form id="gsv-form" class="row" style="margin:6px 0 2px" novalidate autocomplete="off"><input id="gsv-in" class="grow" type="text" maxlength="300" spellcheck="false" autocomplete="off" aria-label="' + esc(t('seo.gsc.label')) + '" placeholder="' + esc(t('seo.gsc.ph')) + '" value="' + esc(s.gsv ? '<meta name="google-site-verification" content="' + s.gsv + '">' : '') + '" data-help="help.site.gsc_input">' +
        '<button class="primary" data-help="help.site.gsc_save">' + esc(t('seo.gsc.save')) + '</button></form><p id="gsv-msg" class="msg" role="status">' + (s.gsv ? '✓ ' + esc(t('seo.gsc.set')) : '') + '</p></li>' +
      '<li>' + rich('seo.gsc.s5') + copy(o + '/sitemap.xml') + '</li></ol></details>';
  }
  function toggleSeo(el) {
    el.disabled = true;
    api('PUT', '/api/admin/site', { search: el.checked }).then(function (r) {
      S.state.site.search_off = r.site.search_off === true;
      toast(t(S.state.site.search_off ? 'seo.saved_off' : 'seo.saved_on'));
      var c = $('seo-card'); if (c) c.innerHTML = seoCardInner();
    }).catch(function (e) { el.checked = !el.checked; fail(e); }).then(function () { el.disabled = false; });
  }
  function submitGsv() {
    var inp = $('gsv-in'), msg = $('gsv-msg'), v = inp.value.trim();
    msg.className = 'msg'; msg.textContent = '';
    api('PUT', '/api/admin/site', { gsv: v }).then(function (r) {
      S.state.site.gsv = r.site.gsv || '';
      msg.className = 'msg ok'; msg.textContent = '✓ ' + t(S.state.site.gsv ? 'seo.gsc.saved' : 'seo.gsc.cleared');
      inp.value = S.state.site.gsv ? '<meta name="google-site-verification" content="' + S.state.site.gsv + '">' : '';
    }).catch(function (e) { msg.className = 'msg err'; msg.textContent = AML.errText(e && e.code ? e : null); });
  }
  function seoCopy(el) {
    var v = el.getAttribute('data-v') || '';
    var done = function () { var x = el.textContent; el.textContent = '✓ ' + t('seo.copied'); setTimeout(function () { el.textContent = x; }, 1500); };
    try { navigator.clipboard.writeText(v).then(done, function () { window.prompt('', v); }); } catch (e) { window.prompt('', v); }
  }
  function togglePlaysPub(el) {
    el.disabled = true;
    api('PUT', '/api/admin/site', { plays_pub: el.checked }).then(function (r) {
      S.state.site.plays_pub = r.site.plays_pub === true;
      toast(t(S.state.site.plays_pub ? 'plays.saved_on' : 'plays.saved_off'));
    }).catch(function (e) { el.checked = !el.checked; fail(e); }).then(function () { el.disabled = false; });
  }
  // 관리자 본인 표시: 이 브라우저로 내 사이트(방문자 화면)를 보면 곡 줄에 숫자를 덧붙이게 (비밀 없음 — 실제 확인은 관리 API 의 세션 쿠키)
  function admFlag(on) { try { if (on) localStorage.setItem('aml_adm', '1'); else localStorage.removeItem('aml_adm'); } catch (e) { /* 저장 불가 = 숫자만 안 보임 */ } }

  // ── 3-7 여러 곡 한꺼번에 곡 언어 바꾸기 ─────────────────────────────────────
  function selIds() { return Object.keys(S.sel).filter(function (id) { return S.sel[id] && trackById(id); }); }
  function updateBulk() {
    var box = $('bulk'); if (!box) return;
    var n = selIds().length;
    $('bulk-n').textContent = n ? t('bulk.selected', { n: n }) : t('bulk.hint');
    box.classList.toggle('on', n > 0);
    bulkLangSync(box);
    var all = document.querySelector('[data-act="sel-all"]');
    if (all) {
      var vis = visibleIds();
      all.checked = vis.length > 0 && vis.every(function (id) { return S.sel[id]; });
    }
  }
  // (BULK-LANG, 형 11-26) 곡을 고르면: ① 곡 언어 칸·보내기 칸을 그 곡의 「지금 언어」로 채운다(예전엔 사이트 기본 언어 = 연주곡도 English 로 보였음)
  //   ② 고른 곡이 서로 다른 언어면 비워 두고 알려 준다(보내기는 빈 칸 = 곡마다 그대로) ③ 고른 곡을 바로 들어 볼 수 있게(5곡까지).
  //   고른 곡이 바뀔 때만 다시 채운다(같은 선택에서 형이 고른 값은 그대로).
  function langsKey(l) { return (l || []).join('+'); }
  function langsLabel(l) { return l && l.length ? l.map(langName).join(' + ') : t('track.lang.unset').replace(/^[\s—-]+|[\s—-]+$/g, ''); }
  function setLangs(p, l) {
    var a = $(p + '0'), b = $(p + '1'); if (!a) return;
    var v = l && l[0] || ''; a.value = v; if (a.value !== v) a.value = '';
    if (b) { b.value = l && l[0] !== 'zxx' && l[1] || ''; b.disabled = !a.value || a.value === 'zxx'; }
  }
  function bulkLangSync(box) {
    var ids = selIds(), sig = ids.join(',');
    if (box.getAttribute('data-sig') === sig) return;
    box.setAttribute('data-sig', sig);
    var bm = $('bulk-msg'); if (bm) { bm.className = 'msg'; bm.textContent = ''; }   // 고른 곡이 바뀌면 지난 안내는 지움
    var trs = ids.map(trackById).filter(Boolean), now = $('bl-now'), list = $('bulk-listen');
    if (list) {
      list.innerHTML = trs.slice(0, 5).map(function (x) {
        return x.has_audio ? '<div class="bl-song"><span>' + esc(x.title) + ' · <span class="muted">' + esc(langsLabel(x.langs)) + '</span></span>' +
          '<audio controls preload="none" src="/a/' + encodeURIComponent(x.id) + '" aria-label="' + esc(t('bulk.listen', { title: x.title })) + '"></audio></div>' : '';
      }).join('') + (trs.length > 5 ? '<p class="muted">' + esc(t('bulk.listen_more', { n: trs.length - 5 })) + '</p>' : '');
    }
    if (!trs.length) { if (now) now.textContent = ''; return; }
    var k0 = langsKey(trs[0].langs), same = trs.every(function (x) { return langsKey(x.langs) === k0; });
    setLangs('bl', same ? trs[0].langs : null);
    setLangs('mv', same ? trs[0].langs : null);
    if (now) {
      var names = []; trs.forEach(function (x) { var n = langsLabel(x.langs); if (names.indexOf(n) < 0) names.push(n); });
      now.textContent = same ? t('bulk.lang_now', { lang: names[0] }) : t('bulk.lang_mixed', { list: names.slice(0, 4).join(', ') + (names.length > 4 ? ' …' : '') });
      now.classList.toggle('warn', !same);
    }
  }
  function visibleIds() {
    var tb = $('t-table'); if (!tb) return [];
    return Array.prototype.filter.call(tb.tBodies[0].rows, function (r) { return !r.hidden; }).map(function (r) { return r.getAttribute('data-id'); });
  }
  function bulkApply(btn) {
    var ids = selIds(), msg = $('bulk-msg'), langs = readLangs('bl');
    msg.className = 'msg'; msg.textContent = '';
    if (!ids.length) { msg.className = 'msg err'; msg.textContent = t('bulk.none'); return; }
    if (!langs) { msg.className = 'msg err'; msg.textContent = t('bulk.lang_pick'); return; }   // (BULK-LANG) 빈 칸(여러 언어·지정 안 함)은 바꾸지 않음
    btn.disabled = true;
    api('POST', '/api/admin/langs', { track_ids: ids, langs: langs }).then(function (r) {
      S.sel = {};
      toast(t('bulk.done', { n: r.count }));
      return reload();
    }).catch(function (e) { if ($('bulk-msg')) { $('bulk-msg').className = 'msg err'; $('bulk-msg').textContent = AML.errText(e); } })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }
  // 3-8 여러 곡 한꺼번에 확장 항목(select·multiselect, 곡 단위, 사용 중인 것만)
  function bulkFields() { return extFields('track').filter(function (f) { return f.known && (f.type === 'select' || f.type === 'multiselect'); }); }
  function bulkExtBox() {
    var list = bulkFields();
    if (!list.length) return '';
    // 3-24 처음 고른 항목 = 분위기(있으면). 제목·설명 한 줄로 "무엇이 바뀌고 어디에 보이는지"
    if (!list.some(function (f) { return f.key === S.bulkKey; })) S.bulkKey = (list.filter(function (f) { return f.key === 'mood'; })[0] || list[0]).key;
    var hasMood = list.some(function (f) { return f.key === 'mood'; });
    return '<div class="bulk-ext bulk-mood" style="border-top:0;padding-top:0;margin-top:0"><b class="bulk-ttl" data-help="help.tracks.bulk_mood">' + esc(t(hasMood ? 'bulk.mood.title' : 'bulk.ext')) + '</b>' +
      '<p class="muted" id="bx-what" style="margin:2px 0 6px">' + esc(bulkWhat()) + '</p>' +
      '<div class="grid3"><div><label for="bx-key" data-help="help.tracks.bulk_mood_field">' + esc(t('bulk.mood.field')) + '</label><select id="bx-key">' + list.map(function (f) {
        return '<option value="' + esc(f.key) + '"' + (f.key === S.bulkKey ? ' selected' : '') + '>' + esc(fLabel(f.label, f.key)) + '</option>';
      }).join('') + '</select></div><div style="grid-column:span 2" id="bx-val">' + bulkExtValue() + '</div></div>' +
      '<p class="row" style="margin:6px 0 0"><button type="button" class="primary small" data-act="bulk-ext-apply" data-help="help.tracks.bulk_mood_apply">' + esc(t('bulk.apply')) + '</button><span id="bulk-ext-msg" class="msg"></span></p></div>';
  }
  function bulkWhat() {   // 고른 항목이 무엇을 바꾸고 어디에 보이는지
    var f = extField(S.bulkKey);
    return f && f.key === 'mood' ? t('bulk.mood.what') : t('bulk.ext_what', { name: f ? fLabel(f.label, f.key) : '' });
  }
  function bulkExtValue() {
    var f = extField(S.bulkKey);
    if (!f) return '';
    // 값 칸: 업로드 칸과 같은 모양(prefix 'bx'). 아무것도 고르지 않고 적용 = 그 항목 지우기
    return extInput(f, f.type === 'multiselect' ? [] : '', 'bx').replace('<option value="">' + esc(t('ext.none')) + '</option>', '<option value="">' + esc(t('bulk.ext_clear')) + '</option>') +
      (f.type === 'multiselect' ? '<p class="muted xhelp">' + esc(t('bulk.ext_multi_note')) + '</p>' : '');
  }
  function bulkExtApply(btn) {
    var ids = selIds(), msg = $('bulk-ext-msg'), f = extField(S.bulkKey);
    msg.className = 'msg'; msg.textContent = '';
    if (!ids.length) { msg.className = 'msg err'; msg.textContent = t('bulk.none'); return; }
    if (!f) return;
    var v = readOne(f, 'bx');
    btn.disabled = true;
    api('POST', '/api/admin/ext', { track_ids: ids, key: f.key, value: v }).then(function (r) {
      S.sel = {};
      toast(t('bulk.ext_done', { name: fLabel(f.label, f.key), n: r.count }));
      return reload();
    }).catch(function (e) { if ($('bulk-ext-msg')) { $('bulk-ext-msg').className = 'msg err'; $('bulk-ext-msg').textContent = AML.errText(e); } })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }
  function readOne(f, prefix) {
    if (f.type === 'select') { var el = $(xid(prefix, f.key)); return el && el.value ? el.value : null; }
    var box = $(xid(prefix, f.key) + '-o');
    var v = box ? Array.prototype.filter.call(box.querySelectorAll('input[type=checkbox]'), function (c) { return c.checked; }).map(function (c) { return c.value; }) : [];
    return v.length ? v : null;
  }

  // 관리 화면 맨 위: 곡 언어가 없는 곡(3-6 이전에 올린 곡) 안내 한 줄. 강제하지 않는다.
  function renderLangNote() {
    var el = $('lang-note'); if (!el || !S.state) return;
    var miss = S.state.tracks.filter(function (x) { return !x.langs; });
    el.hidden = !miss.length;
    if (!miss.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<b>' + esc(AML.tn('lang.missing', miss.length)) + '</b> <span class="muted">' + esc(t('lang.missing.help')) + '</span> ' +
      '<button type="button" class="small primary" data-act="lang-fix" data-help="help.top.lang_fix">' + esc(t('lang.missing.fix')) + '</button>';
  }
  function langFix() {
    S.sel = {};
    S.state.tracks.forEach(function (x) { if (!x.langs) S.sel[x.id] = true; });
    S.onlyNoLang = true; S.editTrack = null;
    if (location.hash !== '#tracks') { S.tab = 'tracks'; location.hash = '#tracks'; } else render();
    setTimeout(function () { var b = $('bulk'); if (b) { b.scrollIntoView({ block: 'center' }); var s0 = $('bl0'); if (s0) s0.focus(); } }, 0);
  }

  function amlBox(id, checked) {
    return '<div class="amlbox"><label class="check" style="margin:0" data-help="help.tracks.aml_box"><input type="checkbox" id="' + id + '"' + (checked ? ' checked' : '') + '> <b>' + esc(t('upload.aml.label')) + '</b></label>' +
      '<p>' + esc(t('upload.aml.text')) + '</p><p>' + esc(t('upload.aml.off')) + '</p>' + rightsLine() + '</div>';   // (RIGHTS-1)
  }

  // (RULES, 형 11-19) 선정적·폭력적인 곡·욕설을 걸러 내는 기능이 없다 → 올리는 사람이 스스로 지키도록 [곡 올리기]에 늘 보인다 (PC 앱 앨범 공개 창과 같은 글)
  function upRulesHtml() {
    return '<div class="notice up-rules" role="note"><b>' + esc(t('uprules.h')) + '</b><p>' + esc(t('uprules.a')) + '</p><p>' + esc(t('uprules.b')) + '</p><p>' + esc(t('uprules.c')) + '</p></div>';
  }
  // (RIGHTS-1, 형 11-20) Suno 무료 플랜 곡은 상업적으로 쓸 수 없다 → 올리기 단추 위에 짧은 줄 + 꼭 체크할 칸 + 자세히.
  //   체크는 이 기기에서 한 번 하면(올리기 시작) 다음부터 체크된 채로 시작한다. 줄은 늘 보인다.
  var RIGHTS_KEY = 'aml_rights_ok';
  function rightsOk() { if (S.up.rights !== undefined) return S.up.rights; try { return localStorage.getItem(RIGHTS_KEY) === '1'; } catch (e) { return false; } }
  function rightsHtml() {
    return '<div class="notice up-rights" role="note"><p style="margin:0 0 6px"><b>' + esc(t('rights.short')) + '</b></p>' +
      '<label class="check" style="margin:0"><input type="checkbox" id="up-rights"' + (rightsOk() ? ' checked' : '') + '> ' + esc(t('rights.check')) + '</label>' +
      '<details style="margin-top:6px"><summary>? ' + esc(t('rights.more')) + '</summary><p style="margin:6px 0 0">' + esc(t('rights.detail')) + '</p></details></div>';
  }
  function rightsLine() { return '<p class="muted rights-line" style="margin:0 0 6px">ⓘ ' + esc(t('rights.short')) + '</p>'; }
  function renderUpload() {
    var running = S.up.running;
    return '<section class="card"><h2 data-help="help.tracks.upload">' + esc(t('track.upload.title')) + '</h2>' +
      upAlbumHtml() +   // (RSV, 형 11-19) ① 넣을 앨범 먼저
      upGuideHtml() +   // 3-23 장르·분위기 자동 입력 안내 (파일 고르기 칸 바로 위)
      '<div class="drop" id="drop"><p style="margin:0 0 8px">' + esc(t('upload.drop', { max: MAX_FILES })) + '</p>' +
      '<label class="btn" for="up-files" style="margin:0;display:inline-block;color:var(--text)" data-help="help.tracks.choose" data-help-after>' + esc(t('upload.choose')) + '</label>' +
      '<input id="up-files" type="file" accept="' + ACC + '" multiple>' +
      '<p class="muted" style="margin:8px 0 0">' + esc(t('track.upload.files')) + '</p><p class="muted" style="margin:2px 0 0">' + esc(t('wav.note')) + ' <small>(' + esc(t('free.one')) + ')</small></p>' +   // M-8 "약 1,000곡" 옆
      '<p class="muted" style="margin:2px 0 0">' + esc(t('upload.title_note')) + '</p>' +
      '<label class="check" style="margin:8px 0 0" data-help="help.tracks.name_tags"><input type="checkbox" id="up-tags"' + (upTagsOn() ? ' checked' : '') + '> ' + esc(t('upload.tags')) + '</label></div>' +   // 3-23
      '<div id="queue" class="queue"></div>' +
      aiPasteBox('up') +   // 3-22 (3-24: 붙여 넣은 값은 모든 파일 칸에)
      '<h3 data-help="help.tracks.common">' + esc(t('upload.common')) + '</h3>' +
      '<p class="muted" style="margin:0 0 6px">' + esc(t('upf.common_note')) + '</p>' +   // 3-24 장르·분위기·곡 언어는 파일마다 위 칸에서
      aiField('up-ai', S.up.ai || aiPick(), false, ['ai_tool.upload_help', 'ai_tool.missing']) +   // 3-20 이번에 올리는 모든 곡
      '<div class="grid3"><div><label for="up-artist" data-help="help.tracks.artist">' + esc(t('track.field.artist')) + '</label>' + artistSelect('up-artist', S.up.artist || '') + '</div><div></div><div></div></div>' +
      extBox('track', S.up.ext, 'up', 'mood') +   // 3-8 추가 정보 (올리는 곡 모두에 같은 값 — 3-24 분위기는 파일마다)
      upPubHtml() +   // (RSV) 마지막: 공개 단계 · 공개 시각 (새 앨범일 때)
      upRulesHtml() +   // (RULES, 형 11-19) 유해 곡 경고문 — 올리기 단추 바로 위에 늘
      rightsHtml() +   // (RIGHTS-1) Suno 유료 플랜 곡만 + 체크 칸
      '<div id="up-need" class="notice warn up-need" role="alert" hidden></div>' +   // 3-24 꼭 골라야 하는 칸이 빈 파일
      '<p class="row" style="margin-top:14px"><button type="button" class="primary" id="up-start" data-act="up-start" data-help="help.tracks.up_start"' + (running ? ' disabled' : '') + '></button>' +
      '<button type="button" id="up-retry" data-act="up-retry" hidden data-help="help.tracks.up_retry">' + esc(t('upload.retry')) + '</button>' +
      '<button type="button" id="up-clear" data-act="up-clear" data-help="help.tracks.up_clear"' + (running ? ' disabled' : '') + '>' + esc(t('upload.clear')) + '</button>' +
      '<span id="up-msg" class="msg"></span></p><div id="up-after" class="up-after" hidden></div></section>';
  }

  function renderEdit(ed) {
    return '<section class="card"><h2 data-help="help.tracks.edit">' + esc(t('track.edit')) + '</h2><form id="track-form">' +
      '<div class="grid3"><div><label for="t-title" data-help="help.tracks.title">' + esc(t('track.field.title')) + '</label>' +
        '<input id="t-title" type="text" maxlength="100" required value="' + esc(ed.title) + '"></div>' +
      '<div><label for="t-artist" data-help="help.tracks.artist">' + esc(t('track.field.artist')) + '</label>' + artistSelect('t-artist', ed.artist || '') + '</div><div></div></div>' +
      aiPasteBox('te') +   // 3-22
      genreFields(ed.genres, 'g') +
      langFields(ed.langs, 'tl', true, true) +
      aiField('t-ai', ed.ai_tool, true, ['ai_tool.missing']) +   // 3-20
      extBox('track', ed.ext, 'te') +   // 3-8 추가 정보
      amlBox('t-aml', ed.aml || inAmlAlbum(ed.id)) +
      '<div id="t-plays-box">' + trackPlaysBox(ed) + '</div>' +   // 3-14
      '<label for="t-replace" data-help="help.tracks.replace_audio">' + esc(t('track.field.replace_audio')) + '</label><input id="t-replace" type="file" accept="' + ACC + '">' +
      '<p class="row" style="margin-top:14px"><button class="primary" id="t-submit" data-help="help.tracks.save">' + esc(t('track.save')) + '</button>' +
      '<button type="button" data-act="track-cancel" data-help="help.tracks.cancel">' + esc(t('track.cancel')) + '</button>' +
      '<span id="t-msg" class="msg"></span></p></form>' +
      '<div id="t-media">' + trackMedia(ed) + '</div></section>';
  }
  // 3-6 곡 이미지·가사: 누르는 즉시 저장 (위 "곡 저장"과 따로). 저장하면 이 칸만 다시 그려 위에 쓰던 내용은 그대로.
  function trackMedia(x) {
    var src = trackImgUrl(x);
    return '<h3 data-help="help.tracks.image">' + esc(t('track.image.title')) + '</h3><div class="row">' +
      (src ? '<img class="tthumb big" src="' + esc(src) + '" alt="" width="100" height="100">' : '<span class="tthumb big"></span>') +
      '<span class="grow muted">' + esc(t(x.img_v ? 'track.image.custom' : 'track.image.default')) + '<br>' + esc(t('track.image.help')) + '</span></div>' +
      // 3-16: 옛날에 올린 그림(작은 그림만) → 다시 올리면 aimusiclist 큰 카드에서도 선명
      (x.img_v && !x.img_lg_v ? '<p class="notice info" id="timg-lg-hint" style="margin:8px 0 0" data-help="help.tracks.image_lg">' + esc(t('track.image.lg_hint')) + '</p>' : '') +
      '<p class="row"><button type="button" class="small" data-act="timg-pick" data-help="help.tracks.image_change">' + esc(t('track.image.change')) + '</button>' +
      (x.img_v ? '<button type="button" class="small" data-act="timg-reset" data-help="help.tracks.image_reset">' + esc(t('track.image.reset')) + '</button>' : '') + '</p>' +
      '<h3 data-help="help.tracks.lyrics">' + esc(t('track.lyrics.title')) + '</h3>' +
      '<p class="muted" style="margin:0">' + esc(t(x.lyrics_v ? 'track.lyrics.has' : 'track.lyrics.none')) + ' ' + esc(t('track.lyrics.help')) + '</p>' +
      '<p class="row"><label class="btn small" style="margin:0;color:var(--text)" data-help="help.tracks.lyrics_upload" data-help-after>' + esc(t(x.lyrics_v ? 'track.lyrics.replace' : 'track.lyrics.upload')) +
        '<input id="t-lyrics" type="file" accept=".srt,text/plain,application/x-subrip" hidden></label>' +
      (x.lyrics_v ? '<a class="btn small" href="/l/' + encodeURIComponent(x.id) + '?v=' + x.lyrics_v + '" target="_blank" rel="noopener" data-help="help.tracks.lyrics_view">' + esc(t('track.lyrics.view')) + '</a>' +
        '<button type="button" class="small danger" data-act="tly-del" data-help="help.tracks.lyrics_delete">' + esc(t('track.lyrics.delete')) + '</button>' : '') +
      '<span id="t-media-msg" class="msg"></span></p>';
  }
  // (PROMPT-1·2) 곡 프롬프트 — 「AI 결과 붙여넣기」 상자 안 「또는」 아래 한 칸 (형 11-24: 입력 칸은 하나). 곡 저장 때 함께 저장.
  //   글은 db 에 없어서 편집을 열 때 한 번 받아 온다 (S.prompts). [공개] 체크·「로그인한 사람만」 안내는 칸 바로 아래.
  function promptBox() {
    var x = trackById(S.editTrack) || {}, c = S.prompts && S.prompts[x.id], wait = !!x.prompt_v && !c;
    if (wait) setTimeout(function () { promptLoad(x.id); }, 0);
    var pub = c ? c.pub : !x.prompt_priv;
    return '<hr class="aip-or" aria-hidden="true"><div class="aip-pr">' +
      '<label for="t-prompt" data-help="help.tracks.prompt">' + esc(t('track.prompt.title')) + '</label>' +
      '<p class="muted" style="margin:0 0 6px">' + esc(t('prompt.or_help')) + '</p>' +
      '<textarea id="t-prompt" rows="3" maxlength="' + PROMPT_MAX + '" placeholder="' + esc(t('track.prompt.ph')) + '"' + (wait ? ' disabled' : '') + '>' + esc(c ? c.text : '') + '</textarea>' +
      '<label class="check" style="margin:6px 0 0" data-help="help.tracks.prompt_public"><input type="checkbox" id="t-prompt-pub"' + (pub ? ' checked' : '') + '> ' + esc(t('track.prompt.public')) + '</label>' +
      '<p class="row" style="margin:8px 0 0"><button type="button" data-act="pf-fill" data-p="te" data-help="help.tracks.prompt_fill">' + esc(t('prompt.fill')) + '</button>' +
      '<span id="te-pf-msg" class="msg" role="status"></span></p></div>';
  }
  var PROMPT_MAX = 3000;
  function promptLoad(id) {
    api('GET', '/api/admin/tracks/' + encodeURIComponent(id) + '/prompt').then(function (r) {
      S.prompts = S.prompts || {};
      S.prompts[id] = { text: r.text || '', pub: r.public !== false };
      var ta = $('t-prompt'), pb = $('t-prompt-pub'), fb = document.querySelector('[data-act="pf-fill"][data-p="te"]');
      if (S.editTrack !== id || !ta) return;
      if (!ta.value) ta.value = S.prompts[id].text;   // 받는 사이 아무것도 안 적었으면
      ta.disabled = false; if (fb) fb.disabled = false;
      if (pb) pb.checked = S.prompts[id].pub;
    }).catch(function (e) { var m = $('te-pf-msg'); if (m) { m.className = 'msg err'; m.textContent = AML.errText(e); } });
  }
  // 곡 저장 때: 프롬프트가 바뀌었으면 함께 (빈 칸 = 지우기). 아직 받는 중이면 건드리지 않음
  function promptSaveWith(id) {
    var ta = $('t-prompt'), pb = $('t-prompt-pub'), x = trackById(id);
    if (!ta || ta.disabled || !x) return Promise.resolve();
    var text = ta.value.replace(/\r\n?/g, '\n').trim(), pub = pb ? pb.checked : true;
    var was = (S.prompts && S.prompts[id]) || { text: '', pub: !x.prompt_priv };
    if (text === was.text && (pub === was.pub || !text)) return Promise.resolve();
    if (!text && !x.prompt_v) return Promise.resolve();
    return api(text ? 'PUT' : 'DELETE', '/api/admin/tracks/' + encodeURIComponent(id) + '/prompt', text ? { text: text, public: pub } : null).then(function (r) {
      S.prompts = S.prompts || {};
      S.prompts[id] = { text: r.track.prompt_v ? text : '', pub: r.track.prompt_public !== false };
    });
  }

  function mediaDone(r, okText) {
    var x = trackById(r.track.id);
    if (x) { x.img_v = r.track.img_v || ''; x.img_lg_v = r.track.img_lg_v || ''; x.lyrics_v = r.track.lyrics_v || ''; }
    if ($('t-media') && x) $('t-media').innerHTML = trackMedia(x);
    toast(okText || t('admin.saved'));
  }
  function mediaFail(e) {
    var m = $('t-media-msg');
    if (m) { m.className = 'msg err'; m.textContent = e && e.text ? e.text : AML.errText(e); } else fail(e);
  }
  function uploadLyrics(file) {
    var id = S.editTrack;
    if (!/\.srt$/i.test(file.name)) { mediaFail({ text: t('track.lyrics.bad_type') }); return; }
    if (file.size > 100 * 1024) { mediaFail({ text: t('track.lyrics.too_big') }); return; }
    var m = $('t-media-msg'); if (m) { m.className = 'msg'; m.textContent = t('admin.loading'); }
    api('PUT', '/api/admin/tracks/' + encodeURIComponent(id) + '/lyrics', file, 'text/plain; charset=utf-8')
      .then(function (r) { mediaDone(r); }).catch(mediaFail);
  }

  // 음원 파일 검사: 형식·크기·길이
  function audioType(file) {
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    if (file.type === 'audio/mpeg' || ext === 'mp3') return 'audio/mpeg';
    if (file.type === 'audio/mp4' || file.type === 'audio/x-m4a' || ext === 'm4a') return 'audio/mp4';
    return null;
  }
  function readDuration(file) {
    return new Promise(function (ok) {
      var a = new Audio(), url = URL.createObjectURL(file), done = function (v) { URL.revokeObjectURL(url); ok(v); };
      var tm = setTimeout(function () { done(0); }, 15000);
      a.preload = 'metadata';
      a.onloadedmetadata = function () { clearTimeout(tm); done(isFinite(a.duration) ? Math.round(a.duration) : 0); };
      a.onerror = function () { clearTimeout(tm); done(0); };
      a.src = url;
    });
  }
  // 3-11 WAV → 브라우저(Worker)가 320kbps MP3 로 바꿔 올림. 인코더는 WAV 일 때만 받는다
  var ACC = '.mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/x-wav';
  function isWav(f) { return /\.wave?$/i.test(f.name) || /wav/.test(f.type); }
  function okType(f) { return audioType(f) || isWav(f); }
  function toMp3(file, onP) {
    return new Promise(function (ok) {
      var w = new Worker('/_app/wav-mp3.js?v=' + GV), end = function (r) { w.terminate(); ok(r || {}); };
      w.onmessage = function (e) { if (e.data.p != null) onP(e.data.p); else end(e.data); };
      w.onerror = function () { end({ err: 'read' }); };
      w.postMessage({ file: file, max: 15728640 });
    }).then(function (r) {
      return r.blob ? { duration: r.duration, type: 'audio/mpeg', blob: r.blob }
        : { err: t(r.err === 'len' ? 'track.upload.bad_length' : 'wav.err.' + (r.err || 'read'), { file: file.name }) };
    });
  }
  function checkAudio(file, onP) {
    if (isWav(file)) return toMp3(file, onP);
    if (!audioType(file)) return Promise.resolve({ err: t('track.upload.bad_type', { file: file.name }) });
    if (file.size > 15 * 1024 * 1024) return Promise.resolve({ err: t('track.upload.too_big', { file: file.name }) });
    return readDuration(file).then(function (d) {
      if (!d) return { err: t('track.upload.no_length', { file: file.name }) };
      if (d < 30 || d > 900) return { err: t('track.upload.bad_length', { file: file.name }) };
      return { duration: d, type: audioType(file) };
    });
  }
  function titleOf(name) { return (name.replace(/\.[^.]+$/, '').trim() || name).slice(0, 100); }
  // ── 3-23 파일 이름의 ( ) 에서 그 곡만의 장르·분위기·언어 읽기 (곡마다 따로). 끄면 예전과 똑같이(제목 = 파일 이름)
  function upTagsOn() {
    if (S.up.tags == null) { try { S.up.tags = localStorage.getItem('aml_up_tags') !== '0'; } catch (e) { S.up.tags = true; } }
    return S.up.tags;
  }
  function upTag(it) {   // 목록(장르·분위기)이 늦게 와도 맞게: 그릴 때마다 다시 읽는다 (곡 20개 이하)
    if (!upTagsOn() || !S.gIdx) return null;
    var r = tagRead(it.file.name, tagCx(), 'file');
    return r && r.tag ? r : null;
  }
  function upTitle(it) { var r = upTag(it); return r && r.title ? r.title.slice(0, 100) : it.title; }
  function upTagText(r) {   // 예: "R&B · Neo Soul · Hip-hop / Sad · Romantic / English"
    var f = moodField(), parts = [];
    if (r.main) parts.push([r.main].concat(r.subs).map(gName).join(' · '));
    if (r.moods.length && f) parts.push(r.moods.map(function (k) { var o = f.options.filter(function (x) { return x.key === k; })[0]; return fLabel(o && o.label, k); }).join(' · '));
    if (r.langs.length) parts.push(langsText(r.langs));
    var bad = [].concat(r.badMain ? [r.badMain] : [], r.bad.genre, r.bad.mood, r.bad.lang);
    return '<br><span class="tagline">' + esc(parts.join(' / ')) + '</span>' +
      (bad.length ? '<br><span class="muted">' + esc(t('upload.tag.bad', { v: bad.join(', ') })) + '</span>' : '') +
      (r.noMood || (r.moods.length && !f) ? '<br><span class="muted">' + esc(t('aipaste.no_mood_field')) + '</span>' : '');
  }
  // 업로드 맨 위 안내 상자: 접기(✕) → 한 줄 버튼으로 다시 펼침 (브라우저 기억)
  var UP_GUIDE_EX = 'Midnight Rain(rb ns,ro lo,en)';
  function upGuideHtml() {
    var shut = false; try { shut = localStorage.getItem('aml_up_guide') === '0'; } catch (e) { /* 늘 펼침 */ }
    if (shut) return '<p id="up-guide" style="margin:0 0 10px"><button type="button" class="small" data-act="upguide-open" data-help="help.tracks.upguide">' + esc(t('upguide.open')) + '</button></p>';
    return '<div id="up-guide" class="notice info upguide">' +
      '<button type="button" class="small upguide-x" data-act="upguide-close" aria-label="' + esc(t('gal.close')) + '" title="' + esc(t('gal.close')) + '">✕</button>' +
      '<p style="margin:0 0 6px"><b data-help="help.tracks.upguide">' + esc(t('upguide.title')) + '</b></p>' +
      '<p style="margin:0 0 6px">' + esc(t('upguide.body')) + '</p>' +
      '<ol style="margin:0 0 6px;padding-left:20px"><li>' + esc(t('upguide.s1')) + '</li><li>' + esc(t('upguide.s2')) + '<br><span class="muted" style="font-size:12px">' + esc(t('upguide.s2_zip')) + '</span></li><li>' + esc(t('upguide.s3')) + '</li></ol>' +
      '<p style="margin:0 0 6px"><b>' + esc(t('upguide.multi')) + '</b></p>' +
      '<p class="muted" style="margin:0 0 6px;font-size:12px">' + esc(t('upguide.ex', { v: UP_GUIDE_EX })) + ' ' + esc(t('upguide.ex_note')) + '</p>' +
      '<p style="margin:0 0 8px">' + esc(t('upguide.not_music')) + '</p>' +
      '<p class="row" style="margin:0"><a class="btn small primary" href="' + esc(guideFile()) + '" target="_blank" rel="noopener" download data-help="help.tracks.upguide_dl">' + esc(t('upguide.dl')) + ' ↓</a>' +
      '<a class="muted" href="' + esc(guidePage()) + '" target="_blank" rel="noopener">' + esc(t('upguide.more')) + ' ↗</a></p></div>';
  }
  function upGuide(open) {
    try { localStorage.setItem('aml_up_guide', open ? '1' : '0'); } catch (e) { /* 이번만 */ }
    var el = $('up-guide'); if (el) el.outerHTML = upGuideHtml();
  }

  // 업로드 대기열 ─────────────────────────────────────────────────────────────
  function addFiles(list) {
    if (S.up.running) return;
    var files = Array.prototype.slice.call(list || []);
    var room = MAX_FILES - S.up.items.length, extra = 0;
    files.forEach(function (f) {
      if (room <= 0) { extra++; return; }
      room--;
      var it = { file: f, title: titleOf(f.name), status: okType(f) ? 'wait' : 'fail', err: okType(f) ? '' : t('track.upload.bad_type', { file: f.name }) };
      ufInit(it);   // 3-24 파일마다 칸 (이름 규칙대로면 채워진 채로, 아니면 빈 칸)
      S.up.items.push(it);
    });
    renderQueue();
    if (extra) { var m = $('up-msg'); m.className = 'msg err'; m.textContent = t('upload.too_many', { max: MAX_FILES, n: extra }); }
  }
  // ── 3-24 업로드: 파일마다 장르·보조 장르·분위기·곡 언어 칸 ─────────────────────────
  //   파일 이름이 규칙대로면(tagRead) 이미 골라진 채로, 아니면 빈 칸 + "골라 주세요". 꼭 고를 칸 = 메인 장르·곡 언어.
  //   빈 칸이 있으면 [업로드]가 눌리지 않고, 어느 파일의 무엇이 비었는지 위에 보인다(누르면 그 칸으로).
  function ufInit(it) {
    var r = upTag(it);
    it.v = { g: ['', '', ''], l: [], m: [], p: '', pp: true };   // (PROMPT-1) p = 프롬프트, pp = 공개
    if (r) {
      if (r.main) it.v.g = [r.main, r.subs[0] || '', r.subs[1] || ''];
      it.v.l = r.langs.slice(0, 2);
      if (moodField()) it.v.m = r.moods.slice();
    }
    it.touched = false;
  }
  function ufMissing(it) {   // 꼭 고를 칸 중 빈 것: 'g' 메인 장르 · 'l' 곡 언어
    var out = [];
    if (!(it.v && it.v.g[0] && S.gIdx && S.gIdx[it.v.g[0]] && S.gIdx[it.v.g[0]].is_main)) out.push('g');
    if (!(it.v && it.v.l.length)) out.push('l');
    return out;
  }
  function ufOpen(it) { return !S.up.running && it.status !== 'done' && !it.id && okType(it.file); }   // 칸을 고칠 수 있는 파일
  function ufLangOpts(sel, second) {
    return (second ? '<option value="">' + esc(t('track.field.none')) + '</option>' : '<option value="">' + esc(t('upf.pick')) + '</option>') +
      S.songLangs.filter(function (l) { return !second || l.code !== 'zxx'; }).map(function (l) {
        return '<option value="' + esc(l.code) + '"' + (l.code === sel ? ' selected' : '') + ' lang="' + esc(l.code) + '">' + esc(langName(l.code)) + '</option>';
      }).join('');
  }
  function ufFields(it, i) {
    var v = it.v, miss = ufMissing(it), f = moodField(), p = 'uf' + i;
    var allBtn = function (k) { return '<button type="button" class="small ufall" data-act="uf-all" data-i="' + i + '" data-k="' + k + '"' + (i === 0 ? ' data-help="help.tracks.uf_all"' : '') + '>' + esc(t('upf.all')) + '</button>'; };
    var need = function (k) { return miss.indexOf(k) >= 0 ? ' need' : ''; };
    var gsel = function (k, html, lab) { return '<div class="ufc"><label for="' + p + k + '">' + esc(t(lab)) + '</label><select id="' + p + k + '" data-uf="' + i + '" data-k="' + k + '">' + html + '</select></div>'; };
    var mood = '';
    if (f) {
      var max = f.max_select || 5, full = v.m.length >= max;
      mood = '<div class="ufg"><div class="ufh"><span class="xlabel" id="' + p + 'mt"' + (i === 0 ? ' data-help="help.tracks.uf_mood"' : '') + '>' + esc(fLabel(f.label, 'mood')) + ' <span class="muted">(' + esc(t('ext.max_select', { n: max })) + ')</span></span>' + allBtn('m') + '</div>' +
        '<div class="xopts" role="group" aria-labelledby="' + p + 'mt" data-max="' + max + '">' + f.options.map(function (o) {
          var on = v.m.indexOf(o.key) >= 0;
          return '<label class="xopt"><input type="checkbox" data-uf="' + i + '" data-k="m" value="' + esc(o.key) + '"' + (on ? ' checked' : '') + (!on && full ? ' disabled' : '') + '> ' + esc(fLabel(o.label, o.key)) + '</label>';
        }).join('') + '</div></div>';
    }
    return '<div class="upf" id="upf' + i + '">' +
      '<div class="ufg' + need('g') + '" id="' + p + 'gg"><div class="ufh"><b' + (i === 0 ? ' data-help="help.tracks.uf_genre"' : '') + '>' + esc(t('upf.genre')) + ' <span class="req" aria-hidden="true">*</span></b>' + allBtn('g') + '</div><div class="ufrow">' +
        gsel('g0', mainOptions(v.g[0]), 'track.field.genre_main') + gsel('g1', subOptions(v.g[1]), 'track.field.genre_sub1') + gsel('g2', subOptions(v.g[2]), 'track.field.genre_sub2') + '</div>' +
        '<p class="ufneed">' + esc(t('upf.need_g')) + '</p></div>' +
      mood +
      '<div class="ufg' + need('l') + '" id="' + p + 'lg"><div class="ufh"><b' + (i === 0 ? ' data-help="help.tracks.uf_lang"' : '') + '>' + esc(t('track.field.lang')) + ' <span class="req" aria-hidden="true">*</span></b>' + allBtn('l') + '</div><div class="ufrow">' +
        '<div class="ufc"><label for="' + p + 'l0">' + esc(t('track.field.lang')) + '</label><select id="' + p + 'l0" data-uf="' + i + '" data-k="l0">' + ufLangOpts(v.l[0] || '', false) + '</select></div>' +
        '<div class="ufc"><label for="' + p + 'l1">' + esc(t('track.field.lang2')) + '</label><select id="' + p + 'l1" data-uf="' + i + '" data-k="l1"' + (!v.l[0] || v.l[0] === 'zxx' ? ' disabled' : '') + '>' + ufLangOpts(v.l[1] || '', true) + '</select></div></div>' +
        '<p class="ufneed">' + esc(t('upf.need_l')) + '</p></div>' +
      '<div class="ufg"><div class="ufh"><label for="' + p + 'p"' + (i === 0 ? ' data-help="help.tracks.uf_prompt"' : '') + '><b>' + esc(t('track.prompt.title')) + '</b> <span class="muted">(' + esc(t('track.prompt.optional')) + ')</span></label></div>' +   // (PROMPT-1)
        '<textarea id="' + p + 'p" rows="2" maxlength="' + PROMPT_MAX + '" data-uf="' + i + '" data-k="p" placeholder="' + esc(t('track.prompt.ph')) + '">' + esc(v.p || '') + '</textarea>' +
        '<label class="check" style="margin:4px 0 0"><input type="checkbox" data-uf="' + i + '" data-k="pp"' + (v.pp !== false ? ' checked' : '') + '> ' + esc(t('track.prompt.public')) + '</label>' +
        '<p class="row" style="margin:6px 0 0"><button type="button" class="small" data-act="pf-fill" data-p="up" data-i="' + i + '"' + (i === 0 ? ' data-help="help.tracks.prompt_fill"' : '') + '>' + esc(t('prompt.fill')) + '</button>' +
        '<span id="uf' + i + 'pf-msg" class="msg" role="status"></span></p></div>' +
      '</div>';
  }
  function ufSummary(it) {   // 올리는 중·끝난 파일: 고른 값 한 줄
    var v = it.v || { g: [], l: [], m: [] }, f = moodField(), parts = [];
    var g = v.g.filter(Boolean); if (g.length) parts.push(g.map(gName).join(' · '));
    if (v.m.length && f) parts.push(v.m.map(function (k) { var o = f.options.filter(function (x) { return x.key === k; })[0]; return fLabel(o && o.label, k); }).join(' · '));
    if (v.l.length) parts.push(langsText(v.l));
    return parts.length ? '<br><span class="tagline">' + esc(parts.join(' / ')) + '</span>' : '';
  }
  function renderQueue() {
    var q = $('queue'); if (!q) return;
    var items = S.up.items;
    q.innerHTML = items.length ? '<p class="row upf-top" style="margin:0 0 6px"><b class="grow" data-help="help.tracks.queue">' + esc(t('upf.title', { n: items.length })) + '</b>' +
      '<a class="muted" href="' + esc(guidePage()) + '" target="_blank" rel="noopener">' + esc(t('upf.rule')) + ' ↗</a></p>' +
      '<p class="muted" style="margin:0 0 6px">' + esc(t('upf.lang_note')) + '</p>' +   // (ALBUM-LANG) 곡 언어 안내
      '<ol class="upq">' + items.map(function (it, i) {
      var tg = upTag(it), open = ufOpen(it);
      var bad = tg ? [].concat(tg.badMain ? [tg.badMain] : [], tg.bad.genre, tg.bad.mood, tg.bad.lang) : [];
      var auto = upTagsOn() && !tg && open ? '<span class="tag warn">' + esc(t('upf.no_rule')) + '</span>' : (tg && open && !it.touched ? '<span class="tag ok">' + esc(t('upf.from_name')) + '</span>' : '');
      return '<li class="upi' + (open && ufMissing(it).length ? ' need' : '') + '" id="upi' + i + '"><div class="upi-h"><span class="upi-n">' + (i + 1) + '</span>' +
        '<span class="grow"><b>' + esc(upTitle(it)) + '</b> ' + auto + '<br><span class="muted">' + esc(it.file.name) + ' · ' + esc(fmtBytes(it.file.size)) + '</span>' +
        (bad.length && open ? '<br><span class="muted">' + esc(t('upload.tag.bad', { v: bad.join(', ') })) + '</span>' : '') +
        (open ? '' : ufSummary(it)) +
        (it.err ? '<br><span class="st-fail">' + esc(it.err) + '</span>' : '') + '</span>' +
        '<span class="st-' + it.status + ' upst" id="up-st-' + i + '">' + stCell(it) + '</span>' +
        (!S.up.running && it.status !== 'done' ? '<button type="button" class="small" data-act="up-remove" data-i="' + i + '"' + (i === 0 ? ' data-help="help.tracks.up_remove"' : '') + '>' + esc(t('album.remove')) + '</button>' : '') + '</div>' +
        (open ? ufFields(it, i) : '') + '</li>';
    }).join('') + '</ol>' : '';
    ufNeed();
  }
  // 빈 칸 안내 + [업로드] 버튼 상태 (칸 하나를 바꿀 때마다 표 전체를 다시 그리지 않고 이것만)
  function ufNeed() {
    var items = S.up.items;
    var pending = items.filter(function (x) { return x.status === 'wait'; }).length;
    var failed = items.filter(function (x) { return x.status === 'fail'; }).length;
    var miss = [];
    items.forEach(function (it, i) { if (ufOpen(it) && it.status === 'wait') ufMissing(it).forEach(function (k) { miss.push({ i: i, k: k, it: it }); }); });
    var nb = $('up-need');
    if (nb) {
      nb.hidden = !miss.length || S.up.running;
      nb.innerHTML = miss.length ? '<b data-help="help.tracks.up_need">' + esc(t('upf.need_title', { n: miss.length })) + '</b><ul>' + miss.slice(0, 12).map(function (m) {
        return '<li><button type="button" class="linkish" data-act="uf-go" data-i="' + m.i + '" data-k="' + m.k + '">' +
          esc(t('upf.need_item', { no: m.i + 1, file: upTitle(m.it), what: t(m.k === 'g' ? 'track.field.genre_main' : 'track.field.lang') })) + '</button></li>';
      }).join('') + (miss.length > 12 ? '<li class="muted">' + esc(t('upf.need_more', { n: miss.length - 12 })) + '</li>' : '') + '</ul>' : '';
    }
    var start = $('up-start');
    if (start) { start.textContent = t('upload.start', { n: pending }); start.disabled = S.up.running || !pending || miss.length > 0; start.title = miss.length ? t('upf.need_title', { n: miss.length }) : ''; }
    var retry = $('up-retry');
    if (retry) { retry.hidden = !failed || S.up.running; }
    var clear = $('up-clear'); if (clear) clear.disabled = S.up.running || !items.length;
  }
  function ufRowState(i) {   // 칸 하나를 바꾼 뒤: 그 파일의 빨간 표시만 고친다
    var it = S.up.items[i]; if (!it) return;
    var miss = ufMissing(it), li = $('upi' + i), gg = $('uf' + i + 'gg'), lg = $('uf' + i + 'lg');
    if (li) li.classList.toggle('need', miss.length > 0);
    if (gg) gg.classList.toggle('need', miss.indexOf('g') >= 0);
    if (lg) lg.classList.toggle('need', miss.indexOf('l') >= 0);
    ufNeed();
  }
  function ufRead(el) {   // 칸 → it.v
    var i = +el.getAttribute('data-uf'), k = el.getAttribute('data-k'), it = S.up.items[i]; if (!it || !it.v) return;
    it.touched = true;
    if (k === 'g0' || k === 'g1' || k === 'g2') it.v.g[+k.charAt(1)] = el.value;
    else if (k === 'l0' || k === 'l1') {
      var a = $('uf' + i + 'l0'), b = $('uf' + i + 'l1');
      if (b) { b.disabled = !a.value || a.value === 'zxx'; if (b.disabled || b.value === a.value) b.value = ''; }
      it.v.l = a.value ? (a.value === 'zxx' ? ['zxx'] : [a.value].concat(b && b.value ? [b.value] : [])) : [];
    } else if (k === 'p') { it.v.p = el.value; return; }   // (PROMPT-1) 빈 칸 표시와 상관없음
    else if (k === 'pp') { it.v.pp = el.checked; return; }
    else if (k === 'm') {
      var box = el.closest('.xopts');
      it.v.m = Array.prototype.filter.call(box.querySelectorAll('input[type=checkbox]'), function (c) { return c.checked; }).map(function (c) { return c.value; });
    }
    ufRowState(i);
  }
  document.addEventListener('change', function (e) { if (e.target.hasAttribute && e.target.hasAttribute('data-uf')) ufRead(e.target); });
  function ufAll(i, k) {   // [모든 파일에 넣기]: 이 파일의 그 칸 값을 아직 안 올린 모든 파일에
    var src = S.up.items[i]; if (!src || !src.v) return;
    var n = 0;
    S.up.items.forEach(function (it) {
      if (it === src || !ufOpen(it)) return;
      if (k === 'g') it.v.g = src.v.g.slice(); else if (k === 'l') it.v.l = src.v.l.slice(); else it.v.m = src.v.m.slice();
      it.touched = true; n++;
    });
    var y = window.scrollY; renderQueue(); window.scrollTo(0, y);
    toast(t('upf.all_done', { n: n }));
  }
  function ufGo(i, k) {   // 빈 칸으로 이동
    var el = $('uf' + i + (k === 'g' ? 'g0' : 'l0')); if (!el) return;
    el.scrollIntoView({ block: 'center' }); try { el.focus({ preventScroll: true }); } catch (x) { el.focus(); }
  }
  // M-5 C: 곡마다 진행바 + 숫자 (WAV → MP3 바꾸는 중에도). <progress> = 화면 읽기 프로그램이 값을 읽는다
  function stCell(it) {
    var p;
    if (it.status === 'up' && it.total) {
      p = Math.min(100, Math.floor(it.loaded / it.total * 100));
      return '<progress max="100" value="' + p + '" aria-label="' + esc(t('upload.st.up')) + '"></progress><span class="upn">' + esc(t('upload.bytes', { done: fmtBytes(it.loaded), total: fmtBytes(it.total), pct: p })) + '</span>';
    }
    if (it.status === 'conv') return '<progress max="100" value="' + (it.pct || 0) + '" aria-label="' + esc(t('wav.conv', { p: it.pct || 0 })) + '"></progress><span class="upn">' + esc(t('wav.conv', { p: it.pct || 0 })) + '</span>';
    return esc(t('upload.st.' + it.status));
  }
  function upProg(it) {   // 표 전체를 다시 그리지 않고 그 칸만
    var i = S.up.items.indexOf(it), c = $('up-st-' + i);
    if (c) { c.className = 'st-' + it.status + ' upst'; c.innerHTML = stCell(it); }
    var run = S.up.run, m = $('up-msg');
    if (!run || !m) return;
    var all = 0, done = 0;
    run.todo.forEach(function (x) {
      var size = x.total || (x.mp3 && x.mp3.blob ? x.mp3.blob.size : x.file.size);
      all += size; done += x.status === 'done' ? size : x.status === 'up' ? (x.loaded || 0) : 0;
    });
    m.textContent = t('upload.overall', { i: run.n, n: run.todo.length, pct: all ? Math.min(100, Math.floor(done / all * 100)) : 0 });
  }
  // ── (RSV, 형 11-19) 업로드 = 앨범 먼저: [새 앨범 | 내 앨범] → 파일 → 마지막에 공개 단계·공개 시각 ─────────────
  //   새 앨범 이름을 비우고 한 곡만 올리면 곡 제목이 앨범(싱글) 이름. 내 앨범을 고르면 그 앨범 끝에 들어가고 앨범의 공개 상태를 따른다.
  function upAlbOpts() {
    var cur = S.up.album || '';
    return '<option value="">' + esc(t('upalb.new')) + '</option>' + S.state.albums.map(function (a) {
      return '<option value="' + esc(a.id) + '"' + (a.id === cur ? ' selected' : '') + '>' + esc(a.title + ' · ' + AML.tn('album.track_count', a.track_ids.length) + (albPending(a) ? ' · ' + t('album.pub.sched', { when: fmtWhen(a.pub_at) }) : '')) + '</option>';
    }).join('');
  }
  function upAlbumHtml() {
    var a = S.up.album ? albumById(S.up.album) : null;
    if (S.up.album && !a) S.up.album = '';
    return '<fieldset class="alb-pub up-alb"><legend data-help="help.tracks.up_album">' + esc(t('upalb.label')) + '</legend>' +
      '<select id="up-alb" aria-label="' + esc(t('upalb.label')) + '">' + upAlbOpts() + '</select>' +
      '<div id="up-alb-new"' + (a ? ' hidden' : '') + ' style="margin-top:8px"><label for="up-alb-title">' + esc(t('upalb.title')) + '</label>' +
        '<input id="up-alb-title" type="text" maxlength="100" value="' + esc(S.up.albTitle || '') + '" placeholder="' + esc(t('upalb.title_ph')) + '">' +
        // (RSV-2, 형 11-19) 새 앨범 소개글 200자 (앨범 만들기와 같은 칸)
        '<label for="up-alb-desc" style="margin-top:8px">' + esc(t('album.desc.label')) + '</label><textarea id="up-alb-desc" rows="3" placeholder="' + esc(t('album.desc.ph')) + '">' + esc(S.up.albDesc || '') + '</textarea>' +
        '<p class="muted alb-desc-n" id="up-alb-desc-n" aria-live="polite">' + esc(t('album.desc.left', { n: ALB_DESC - cpLen(S.up.albDesc || '') })) + '</p>' +
        // (ALBUM-LANG) 새 앨범 언어 — 처음 = 「곡 언어 중 가장 많은 것」(올릴 때 정함)
        '<label for="up-alb-lang" style="margin-top:8px">' + esc(t('album.lang.label')) + '</label>' + albLangSelect('up-alb-lang', S.up.albLang || '', t('album.lang.auto')) + '</div>' +
      '<p class="muted" id="up-alb-note" style="margin:6px 0 0">' + esc(a ? t('upalb.into', { album: a.title }) : t('upalb.new_note')) + '</p></fieldset>';
  }
  function upPubHtml() {
    var a = S.up.album ? albumById(S.up.album) : null, vis = S.up.vis === 'private' ? 'private' : 'all', mode = S.up.pubMode || 'now';
    if (a) return '<div class="notice up-pub" id="up-pub"><b>' + esc(t('album.pub.label')) + '</b> ' + esc(albPending(a) ? t('upalb.follow_sched', { when: fmtWhen(a.pub_at) }) : t('upalb.follow', { vis: t('vis.' + visOf(a)) })) + '</div>';
    return '<div id="up-pub"><fieldset class="alb-pub"><legend data-help="help.tracks.up_vis">' + esc(t('album.vis.label')) + '</legend>' +
        VIS.map(function (o) { return '<label class="check"><input type="radio" name="up-vis" value="' + o + '"' + (vis === o ? ' checked' : '') + '> ' + esc(t('vis.' + o)) + '</label>'; }).join('') + visDescHtml() + '</fieldset>' +
      '<fieldset class="alb-pub" id="up-pub-fs"' + (vis === 'private' ? ' hidden' : '') + '><legend data-help="help.tracks.up_pub">' + esc(t('album.pub.label')) + '</legend>' +
        '<label class="check"><input type="radio" name="up-pubm" value="now"' + (mode === 'now' ? ' checked' : '') + '> ' + esc(t('album.pub.now')) + '</label>' +
        '<label class="check"><input type="radio" name="up-pubm" value="at"' + (mode === 'at' ? ' checked' : '') + '> ' + esc(t('album.pub.at')) + '</label>' +
        '<div class="alb-pub-at" id="up-pub-box"' + (mode === 'at' ? '' : ' hidden') + '><input id="up-pub-at" type="datetime-local" value="' + esc(S.up.pubLocal || localInput(null)) + '" aria-label="' + esc(t('album.pub.at')) + '">' +
        '<p class="muted" style="margin:4px 0 0">' + esc(t('album.pub.tz', { tz: tzLabel() })) + '</p></div>' +
        '<p class="muted" style="margin:6px 0 0">' + esc(t('upalb.pub_help')) + '</p></fieldset></div>';
  }
  function albumById(id) { return S.state.albums.filter(function (a) { return a.id === id; })[0] || null; }
  function upAlbRedraw() {   // 앨범을 바꾸면 위 칸과 아래 공개 칸만 다시
    var nb = $('up-alb-new'), a = S.up.album ? albumById(S.up.album) : null;
    if (nb) nb.hidden = !!a;
    var note = $('up-alb-note'); if (note) note.textContent = a ? t('upalb.into', { album: a.title }) : t('upalb.new_note');
    var p = $('up-pub'); if (p) p.outerHTML = upPubHtml();
  }
  function upPubRead() {
    if ($('up-alb')) S.up.album = $('up-alb').value;
    if ($('up-alb-title')) S.up.albTitle = $('up-alb-title').value;
    if ($('up-alb-desc')) S.up.albDesc = $('up-alb-desc').value;
    if ($('up-alb-lang')) S.up.albLang = $('up-alb-lang').value;   // (ALBUM-LANG) '' = 곡 언어 중 가장 많은 것
    var v = document.querySelector('input[name="up-vis"]:checked'); if (v) S.up.vis = v.value;
    var m = document.querySelector('input[name="up-pubm"]:checked'); if (m) S.up.pubMode = m.value;
    if ($('up-pub-at')) S.up.pubLocal = $('up-pub-at').value;
  }
  document.addEventListener('change', function (e) {
    var id = e.target && e.target.id, nm = e.target && e.target.name;
    if (id === 'up-alb') { upPubRead(); upAlbRedraw(); }
    else if (nm === 'up-vis' || nm === 'up-pubm') {
      upPubRead();
      var fs = $('up-pub-fs'); if (fs) fs.hidden = S.up.vis === 'private';
      var bx = $('up-pub-box'); if (bx) bx.hidden = S.up.pubMode !== 'at';
    } else if (id === 'up-pub-at' || id === 'up-alb-title' || id === 'up-alb-lang') upPubRead();
  });
  // 올릴 곳 정하기 → { album_id } 또는 { new_album } 또는 { err }
  function upTarget(todo) {
    upPubRead();
    if (S.up.albumId && albumById(S.up.albumId)) return { album_id: S.up.albumId };   // 이번 업로드에서 이미 만든 앨범 (다시 시도 포함)
    if (S.up.album) { if (albumById(S.up.album)) return { album_id: S.up.album }; S.up.album = ''; }
    var title = String(S.up.albTitle || '').trim();
    if (!title) {
      if (todo.length === 1) title = todo[0].title;   // 한 곡이면 곡 제목 = 싱글 이름
      else return { err: t('upalb.need_title') };
    }
    var na = { title: Array.from(title).slice(0, 100).join(''), vis: S.up.vis === 'private' ? 'private' : 'all' };
    var ds = Array.from(String(S.up.albDesc || '').trim()).slice(0, ALB_DESC).join(''); if (ds) na.desc = ds;   // (RSV-2) 소개글
    var lg = S.up.albLang || albLangGuess(todo.map(function (x) { return x.v && x.v.l; })); if (lg) na.lang = lg;   // (ALBUM-LANG)
    if (na.vis !== 'private' && S.up.pubMode === 'at') {
      var w = S.up.pubLocal ? new Date(S.up.pubLocal) : null;
      if (!w || isNaN(w) || w.getTime() <= Date.now() + 60e3) return { err: t('album.pub.bad') };
      na.pub_at = w.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
    var ar = S.up.artist || null; if (ar) na.artist = ar;
    return { new_album: na };
  }
  function keepUploadInputs() {
    if (!$('up-ai')) return;   // 3-24 장르·곡 언어·분위기는 파일마다 (it.v — 바꿀 때 바로 기억)
    S.up.artist = val('up-artist');
    S.up.ai = val('up-ai');   // 3-20
    upPubRead();   // (RSV) 앨범·공개 칸
    S.up.ext = setOnly(readExt('track', 'up').ext);   // 3-8
  }
  // (UPLOAD-VERIFY) 「곡을 올리려면 이메일 인증이 한 번 필요해요」 + [인증 메일 보내기] [인증했어요, 올리기]
  function upVerifyBox(r, retryOnly) {
    var msg = $('up-msg');
    msg.className = 'msg upv';
    msg.innerHTML = '<b>' + esc(t('upv.h')) + '</b><span class="upv-p">' + esc(t('upv.p')) + '</span>'
      + '<span class="upv-btns"><button type="button" class="small" id="upv-send">' + esc(t('upv.send')) + '</button> '
      + '<button type="button" class="small primary" id="upv-again">' + esc(t('upv.again')) + '</button></span><span class="upv-say" id="upv-say" role="status"></span>';
    var say = function (k, p, bad) { var el = $('upv-say'); el.textContent = t(k, p || {}); el.className = 'upv-say' + (bad ? ' err' : ''); };
    $('upv-send').addEventListener('click', function () {
      var b = this; b.disabled = true;
      api('POST', '/api/admin/owner-verify', { send: true }).then(function (x) {
        b.disabled = false;
        if (!x.need) { S.up.ownerOk = true; msg.className = 'msg'; msg.textContent = ''; runUpload(retryOnly); return; }
        if (x.sent === false) say('upv.limit', null, true); else say('upv.sent', { email: x.email || '' });
      }, function (e) { b.disabled = false; say(e && e.code ? e.code : 'err.network', e && e.params, true); });
    });
    $('upv-again').addEventListener('click', function () {
      var b = this; b.disabled = true;
      api('POST', '/api/admin/owner-verify', {}).then(function (x) {
        b.disabled = false;
        if (x.need) { say('upv.still', null, true); return; }
        S.up.ownerOk = true; msg.className = 'msg'; msg.textContent = ''; runUpload(retryOnly);
      }, function () { b.disabled = false; say('err.network', null, true); });
    });
  }
  // 올리기: 파일마다 ① 길이 검사 ② POST /tracks?defer=1 ③ PUT /tracks/{id}/audio?defer=1 → 끝나면 POST /commit 1번
  // retryOnly = true 면 실패한 곡만 다시 (이미 등록된 곡은 음원만 다시 올림)
  function runUpload(retryOnly) {
    var msg = $('up-msg');
    var rc = $('up-rights');   // (RIGHTS-1) 체크 안 하면 올라가지 않음
    if (rc && !rc.checked) { msg.className = 'msg err'; msg.textContent = t('rights.need'); rc.focus(); return; }
    if (rc) { S.up.rights = true; try { localStorage.setItem(RIGHTS_KEY, '1'); } catch (e) { /* 이번만 */ } }
    keepUploadInputs();
    var todo0 = S.up.items.filter(function (x) { return retryOnly ? (x.status === 'fail' && okType(x.file)) : x.status === 'wait'; });
    // 3-24 파일마다 고른 장르·곡 언어·분위기 (꼭 고를 칸이 비면 시작하지 않는다 — 버튼도 막혀 있음)
    todo0.forEach(function (x) { if (!x.id) x.title = upTitle(x); });
    var gap = todo0.filter(function (x) { return !x.id && ufMissing(x).length; });
    if (gap.length) { msg.className = 'msg err'; msg.textContent = t('upf.need_title', { n: gap.length }); ufNeed(); ufGo(S.up.items.indexOf(gap[0]), ufMissing(gap[0])[0]); return; }
    var artist = S.up.artist || null, ai = S.up.ai || null;
    S.up.albumId = (retryOnly && S.up.albumId) || null;
    var tgt0 = upTarget(todo0);   // (RSV) 앨범 먼저
    if (tgt0.err) { msg.className = 'msg err'; msg.textContent = tgt0.err; var ti = $('up-alb-title'); if (ti) ti.focus(); return; }
    if (ai) { try { localStorage.setItem(AI_KEY, ai); } catch (e) { /* 이번만 */ } }   // 3-20 다음 업로드의 처음 값
    var xr = readExt('track', 'up');   // 3-8 추가 정보
    if (xr.err) { msg.className = 'msg err'; msg.textContent = xr.err; return; }
    var ext = setOnly(xr.ext);
    var todo = S.up.items.filter(function (x) { return retryOnly ? (x.status === 'fail' && okType(x.file)) : x.status === 'wait'; });
    if (!todo.length) return;
    // (UPLOAD-VERIFY, 형 11-26) 처음 곡을 올릴 때 한 번: aimusiclist 계정 이메일 인증을 했는지 (한 번 되면 다시 묻지 않음)
    if (!S.up.ownerOk) {
      msg.className = 'msg'; msg.textContent = t('upv.checking');
      api('POST', '/api/admin/owner-verify', {}).then(function (r) {
        if (r && r.need) { upVerifyBox(r, retryOnly); return; }
        S.up.ownerOk = true; msg.textContent = ''; runUpload(retryOnly);
      }, function () { S.up.ownerOk = true; msg.textContent = ''; runUpload(retryOnly); });   // 확인 못 하면 막지 않는다(서버가 다시 확인)
      return;
    }
    if (retryOnly) todo.forEach(function (x) { x.status = 'wait'; x.err = ''; });
    S.up.running = true; renderQueue();
    var total = todo.length, ok = 0, n = 0;
    S.up.run = { todo: todo, n: 0 };
    msg.className = 'msg'; msg.textContent = t('upload.overall', { i: 0, n: total, pct: 0 });
    var chain = Promise.resolve();
    todo.forEach(function (it) {
      chain = chain.then(function () {
        it.status = 'check'; renderQueue();
        var chk = it.mp3 ? Promise.resolve(it.mp3) : checkAudio(it.file, function (p) { if (p !== it.pct || it.status !== 'conv') { it.status = 'conv'; it.pct = p; upProg(it); } });
        return chk.then(function (c) {
          if (c.err) { it.status = 'fail'; it.err = c.err; return; }
          if (c.blob) it.mp3 = c;
          it.status = 'up'; it.loaded = 0; it.total = (c.blob || it.file).size; renderQueue();
          var v = it.v || { g: [], l: [], m: [] }, g2 = [], x2 = ext, l2 = v.l.length ? v.l.slice() : null;
          v.g.forEach(function (k) { if (k && g2.indexOf(k) < 0) g2.push(k); });
          if (v.m.length && moodField()) { x2 = Object.assign({}, ext); x2.mood = v.m.slice(); }   // 3-24 그 파일의 분위기
          var body = { title: it.title, artist: artist, genres: g2, duration: c.duration, langs: l2, ai_tool: ai };
          if (hasExt(x2)) body.ext = x2;
          if (v.p && v.p.trim()) { body.prompt = v.p; body.prompt_public = v.pp !== false; }   // (PROMPT-1)
          var tg = S.up.albumId ? { album_id: S.up.albumId } : tgt0;   // 첫 곡이 새 앨범을 만들고, 다음 곡부터 그 앨범에
          if (tg.album_id) body.album_id = tg.album_id; else body.new_album = tg.new_album;
          var created = it.id ? Promise.resolve() : api('POST', '/api/admin/tracks?defer=1', body)
            .then(function (res) { it.id = res.track.id; if (res.album) S.up.albumId = res.album.id; });
          return created
            .then(function () { return putAudio(it.id, c.blob || it.file, c.type, true, function (l) { it.loaded = l; upProg(it); }); })
            .then(function () { it.status = 'done'; it.err = ''; ok++; })
            .catch(function (e) { it.status = 'fail'; it.err = AML.errText(e); });
        });
      }).then(function () {
        n++; S.up.run.n = n;
        renderQueue(); upProg(it);
      });
    });
    return chain.then(function () {
      // 다 올린 뒤 1번만 반영 (catalog 갱신 + ping)
      return ok ? api('POST', '/api/admin/commit').catch(fail) : null;
    }).then(function () {
      S.up.running = false; S.up.run = null;
      var failed = S.up.items.filter(function (x) { return x.status === 'fail'; }).length;
      return reload().then(function () {
        if (!failed) { S.up.album = ''; S.up.albTitle = ''; S.up.albDesc = ''; S.up.albLang = ''; }   // (RSV) 다 올렸으면 다음 업로드는 다시 [새 앨범] (실패가 있으면 [다시 시도]가 같은 앨범으로)
        var ua = $('up-alb'); if (ua) { ua.innerHTML = upAlbOpts(); ua.value = S.up.album || ''; upAlbRedraw(); }
        var ut = $('up-alb-title'); if (ut) ut.value = S.up.albTitle || '';
        var ul = $('up-alb-lang'); if (ul) ul.value = S.up.albLang || '';
        var ud = $('up-alb-desc'); if (ud) { ud.value = S.up.albDesc || ''; var un = $('up-alb-desc-n'); if (un) un.textContent = t('album.desc.left', { n: ALB_DESC - cpLen(ud.value) }); }
        var m = $('up-msg'); if (!m) return;
        m.className = failed ? 'msg err' : 'msg ok';
        m.textContent = t('upload.done', { ok: ok, n: total }) + (failed ? ' ' + t('upload.failed_some', { n: failed }) : '');
        upAfter(todo);   // 3-24 aimusiclist 에 연결된 사이트 + 공개 곡을 올렸을 때만 안내 두 줄
      });
    });
  }

  // 3-24 업로드 뒤: "약 5분 뒤 New 에서 확인" + Global Top 100 응원. 연결 안 된 사이트·공개 곡이 없으면 아무것도 없음
  function upAfter(todo) {
    var box = $('up-after'); if (!box) return;
    var a = S.state.aml || {};
    var al = S.up.albumId ? albumById(S.up.albumId) : null;
    if (al && albPending(al)) {   // (RSV) 예약: 앨범과 곡이 그 시각에 함께
      box.innerHTML = '<p>' + esc(t('upalb.done_sched', { album: al.title, when: fmtWhen(al.pub_at) })) + '</p>';
      box.hidden = false; return;
    }
    var pub = (todo || []).some(function (it) { var x = it.status === 'done' && it.id && trackById(it.id); return x && (x.aml || inLiveAlbum(x.id)); });
    if (a.state !== 'ok' || !pub) { box.hidden = true; box.innerHTML = ''; return; }
    var s = S.state.site || {}, name = s.artist_name || s.name || '';
    var url = amlBase() + (AML.lang && AML.lang !== 'en' ? '/' + AML.lang : '') + '/new';
    box.innerHTML = '<p data-help="help.tracks.up_after">' + esc(t('upafter.new')) + ' <a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(t('upafter.new_link')) + ' ↗</a></p>' +
      '<p class="cheer">' + esc(t('upafter.cheer', { name: name })) + '</p>';
    box.hidden = false;
  }
  // 음원 올리기. Workers판·PHP판 작은 파일 = PUT 한 번. P-1 PHP판: 호스팅 한도보다 큰 파일은 조각(upload_chunk)으로,
  // 아티스트 R2 방식은 서버가 서명한 주소로 이 브라우저가 R2 에 바로 올린 뒤 서버가 확인(audio-done).
  // M-5: 진행률(onP(올린 바이트))을 받으려고 XMLHttpRequest (fetch 는 올리는 진행률을 주지 않는다). 오류 처리는 api() 와 같다
  function xhrPut(url, body, type, onP) {
    return new Promise(function (ok, no) {
      var x = new XMLHttpRequest();
      x.open('PUT', url, true);
      x.setRequestHeader('Content-Type', type);
      if (onP && x.upload) x.upload.onprogress = function (e) { if (e.lengthComputable) onP(e.loaded); };
      x.onload = function () { ok({ ok: x.status >= 200 && x.status < 300, status: x.status, text: x.responseText || '' }); };
      x.onerror = x.onabort = x.ontimeout = function () { no({ code: 'err.network' }); };
      x.send(body);
    });
  }
  function apiPut(path, blob, type, onP) {
    return xhrPut(path, blob, type || blob.type || 'application/octet-stream', onP).then(function (r) {
      var data = null; try { data = r.text ? JSON.parse(r.text) : {}; } catch (e) { data = {}; }
      if (r.ok && data.ok !== false) return data;
      var err = (data && data.error) || { code: r.status === 404 ? 'err.not_found' : 'err.server', params: {} };
      if (r.status === 401) toLogin(t('err.auth.required'));
      throw err;
    });
  }
  function putAudio(id, file, type, defer, onP) {
    var base = '/api/admin/tracks/' + encodeURIComponent(id);
    if (S.ui && S.ui.storage === 'r2') {
      return api('POST', base + '/upload-url', { type: type, size: file.size }).then(function (u) {
        return xhrPut(u.url, file, u.type, onP)
          .catch(function () { throw { code: 'err.upload.direct' }; })
          .then(function (r) {
            if (!r.ok) throw { code: 'err.upload.direct', params: { status: r.status } };
            return api('POST', base + '/audio-done' + (defer ? '?defer=1' : ''), { key: u.key, type: u.type });
          });
      });
    }
    var chunk = S.ui && S.ui.upload_chunk;
    if (!chunk || file.size <= chunk) return apiPut(base + '/audio' + (defer ? '?defer=1' : ''), file, type, onP);
    var parts = Math.ceil(file.size / chunk), tok = '';
    for (var k = 0; k < 16; k++) tok += 'abcdefghijklmnopqrstuvwxyz0123456789'.charAt(Math.floor(Math.random() * 36));
    var i = 0, last = null;
    var next = function () {
      if (i >= parts) return last;
      var q = '?' + (defer ? 'defer=1&' : '') + 'part=' + i + '&parts=' + parts + '&size=' + file.size + '&upload=' + tok;
      var piece = file.slice(i * chunk, Math.min(file.size, (i + 1) * chunk));
      i++;
      var at = (i - 1) * chunk;   // 조각마다 앞 조각 크기를 더해 파일 전체 진행률로
      return apiPut(base + '/audio' + q, piece, type, onP && function (l) { onP(at + l); }).then(function (r) { last = r; return next(); });
    };
    return next();
  }

  function submitTrackEdit() {
    var msg = $('t-msg'), btn = $('t-submit'), id = S.editTrack;
    var genres = readGenres('g');
    if (!genres) { msg.className = 'msg err'; msg.textContent = t('err.track.genre_invalid'); return; }
    var body = { title: val('t-title'), artist: val('t-artist') || null, genres: genres, langs: readLangs('tl') };   // 3-7: langs null = 지정 안 함
    var old = S.state.tracks.filter(function (x) { return x.id === id; })[0], renamed = !!(old && old.title !== body.title.trim());
    if ($('t-ai')) body.ai_tool = val('t-ai') || null;   // 3-20 '' = 선택 안 함
    var xr = readExt('track', 'te');   // 3-8: 그린 칸만 보낸다(빈 칸 = 지우기). 숨긴 deprecated·모르는 key는 서버가 그대로 보관
    if (xr.err) { msg.className = 'msg err'; msg.textContent = xr.err; return; }
    if (hasExt(xr.ext)) body.ext = xr.ext;
    if (!inAmlAlbum(id)) body.aml = $('t-aml').checked;
    if ($('t-plays')) body.plays_hide = !$('t-plays').checked;   // 3-14
    var file = $('t-replace') && $('t-replace').files[0];
    btn.disabled = true; msg.className = 'msg'; msg.textContent = '';
    var check = file ? checkAudio(file, function (p) { var m = $('t-msg'); if (m) m.textContent = t('wav.conv', { p: p }); }) : Promise.resolve({});
    check.then(function (c) {
      if (c.err) throw { text: c.err };
      if (c.duration) body.duration = c.duration;
      return api('PATCH', '/api/admin/tracks/' + encodeURIComponent(id), body)
        .then(function () {
          if (!file) return;
          var f = c.blob || file, m = $('t-msg');
          return putAudio(id, f, c.type, false, function (l) { var p = Math.min(100, Math.floor(l / f.size * 100)); if (m) m.textContent = t('upload.bytes', { done: fmtBytes(l), total: fmtBytes(f.size), pct: p }); });
        })
        .then(function () { return promptSaveWith(id); })   // (PROMPT-2) 프롬프트도 곡 저장과 함께
        .then(function () { S.editTrack = null; if (renamed) renameNote(); else toast(t('admin.saved')); return reload(); });
    }).catch(function (e) { if ($('t-msg')) { $('t-msg').className = 'msg err'; $('t-msg').textContent = e.text || AML.errText(e); } })
      .then(function () { if ($('t-submit')) $('t-submit').disabled = false; });
  }

  // 3-11 공개 스위치. 저장 동작은 그대로
  // 3-23: 줄마다 붙던 "aimusiclist 공개 중/비공개" 글자는 뺐다(열 제목이 있으므로). 화면 읽기 프로그램은 aria-label(곡 제목 + 상태)로 안다.
  //       lock = 흐린 스위치를 눌렀을 때 띄울 안내 키(휴대폰은 마우스 올림 title 이 안 보이므로)
  // ── VIS3: 3단계 공개 (비공개 / 내 사이트만 / 내 사이트 + aimusiclist) — 곡·앨범 모두. 앨범 단계 = 그 앨범의 곡 단계 ──
  // (VIS-2, 형 11-27) 두 단계: 비공개 / 공개(내 사이트 + aimusiclist.com + Player). 예전 「내 사이트만」은 없앰(서버가 비공개로 옮김)
  var VIS = ['private', 'all'];
  function visOf(x) { return x && x.aml && !x.hide ? 'all' : 'private'; }
  function visDescHtml() {   // 두 단계 뜻 한 줄씩
    return '<p class="muted vis-desc" style="margin:6px 0 0">' + esc(t('vis.desc.all')) + '<br>' + esc(t('vis.desc.private')) + '</p>';
  }
  // 곡은 그 곡이 든 앨범보다 낮게 못 내림 → 고를 수 있는 가장 낮은 단계
  function albumVisMin(id) {
    var m = 0;
    S.state.albums.forEach(function (a) { if (a.track_ids.indexOf(id) >= 0) m = Math.max(m, VIS.indexOf(visOf(a))); });
    return m;
  }
  function visSel(kind, id, v, min, name, noAll) {
    return '<select class="vis-sel vis-' + v + '" data-vis="' + kind + '" data-id="' + esc(id) + '" aria-label="' + esc((name ? name + ' — ' : '') + t('vis.label')) + '"' +
      (min ? ' title="' + esc(t('vis.locked_album')) + '"' : '') + '>' +
      VIS.map(function (o, i) { return '<option value="' + o + '"' + (o === v ? ' selected' : '') + (i < min || (noAll && o === 'all') ? ' disabled' : '') + '>' + esc(t('vis.' + o)) + '</option>'; }).join('') + '</select>';
  }
  function setVis(el) {
    var kind = el.getAttribute('data-vis'), id = el.getAttribute('data-id'), v = el.value;
    el.disabled = true;
    api('PATCH', '/api/admin/' + (kind === 'album' ? 'albums/' : 'tracks/') + encodeURIComponent(id), { vis: v })
      .then(function (r) {
        toast(t('vis.saved.' + v));
        if (kind === 'album') return reload();
        var tr = trackById(id); if (tr) { tr.aml = r.track.aml; tr.hide = r.track.hide; }
        el.className = 'vis-sel vis-' + v; el.disabled = false;
      })
      .catch(function (e) { var x = kind === 'album' ? S.state.albums.filter(function (a) { return a.id === id; })[0] : trackById(id); el.value = visOf(x); el.disabled = false; fail(e); });
  }
  document.addEventListener('change', function (e) { if (e.target.classList && e.target.classList.contains('vis-sel')) setVis(e.target); });

  function pubSw(act, id, on, dis, why, name, lock) {
    return '<label class="sw"' + (why ? ' title="' + esc(why) + '"' : '') + (lock ? ' data-lock="' + esc(lock) + '"' : '') + '><input type="checkbox" role="switch" data-act="' + act + '" data-id="' + esc(id) + '"' +
      ' data-name="' + esc(name || '') + '" aria-label="' + esc(pubLabel(name, on)) + '"' +
      (on ? ' checked' : '') + (dis ? ' disabled' : '') + '><span class="sw-ui" aria-hidden="true"></span></label>';
  }
  function pubLabel(name, on) { return (name ? name + ' — ' : '') + t(on ? 'pub.on' : 'pub.off'); }
  // 곡 목록 열 제목 아래 한 줄: 음원 있는 곡 10곡 이상 = "최소 10곡은 꼭 공개", 그보다 적으면 "모든 곡 공개" (셈은 pubState 와 같음)
  function pubColRule() { return ''; }   // VIS3
  // ── 3-21 "10곡은 꼭 공개": 공개 곡 수 ≥ min(10, 전체 곡 수). 서버(src/db.js pubCount)와 같은 셈 ──
  // 공개 = 음원 있음 + (곡 공개 켜짐 또는 공개 앨범에 들어 있음) / 전체 = 음원이 있는 곡
  var MIN_PUBLIC = 0;   // VIS3: "10곡은 꼭 공개" 없앰
  function pubState() {
    var pub = 0, total = 0;
    S.state.tracks.forEach(function (x) { if (!x.has_audio) return; total++; if (x.aml || inLiveAlbum(x.id)) pub++; });
    return { pub: pub, total: total, need: Math.min(MIN_PUBLIC, total) };
  }
  function pubMinHints() {
    return '<ul class="muted" style="margin:6px 0 0;padding-left:18px"><li>' + esc(t('pubmin.pick')) + '</li><li>' + esc(t('pubmin.delete')) + '</li><li>' + esc(t('pubmin.few')) + '</li></ul>';
  }
  function pubMinHtml() {
    var c = pubState();
    if (!c.total || !c.need) return S.pubMinErr ? '<div class="notice" role="alert" style="margin:0 0 10px"><b>' + esc(S.pubMinErr) + '</b></div>' : '';   // PS-1: 최소 곡 수 규칙 없음 → 숫자 줄 안 보임
    var html = '<p class="muted" style="margin:0 0 8px" data-help="help.tracks.pubmin">' + esc(t('pubmin.count', { n: c.pub, need: c.need })) + '</p>';
    if (S.pubMinErr) html += '<div class="notice" role="alert" style="margin:0 0 10px"><b>' + esc(S.pubMinErr) + '</b>' + pubMinHints() + '</div>';
    else if (c.pub < c.need) html += '<div class="notice" style="margin:0 0 10px"><b>' + esc(t('pubmin.fix', { need: c.need })) + '</b>' + pubMinHints() + '</div>';
    return html;
  }
  function renderPubMin() { var el = $('pub-min'); if (el) el.innerHTML = pubMinHtml(); var r = $('pub-rule'); if (r) r.textContent = pubColRule(); renderPubNote(); }
  // 관리 화면 맨 위: 공개 곡이 모자란 사이트(3-21 이전에 비공개로 둔 곳·곡을 지운 곳) 안내 한 줄. 강제로 바꾸지 않는다.
  // (VIS-2) 맨 위 한 번: 「내 사이트만」 곡·앨범이 비공개로 바뀜 · 약관 바뀜 (닫으면 서버에 적어 다시 안 나옴)
  var TERMS_V = '2026-11-27';
  function renderVis2Note() {
    var s = S.state && S.state.site, el = $('vis2-note'), tn = $('terms-note');
    if (el && s) {
      var m = s.vis2_moved, n = m ? (m.tracks || 0) : 0, na = m ? (m.albums || 0) : 0;
      el.hidden = !m || !(n || na);
      el.innerHTML = el.hidden ? '' : '<span class="grow">' + esc(t('vis2.moved', { n: n, a: na })) + '</span>' +
        '<button type="button" class="small" data-act="vis2-close">' + esc(t('gal.close')) + '</button>';
    }
    if (tn && s) {
      tn.hidden = s.terms_ack === TERMS_V;
      tn.innerHTML = tn.hidden ? '' : '<span class="grow"><b>' + esc(t('terms2.title')) + '</b> ' + esc(t('terms2.body')) +
        ' <a href="https://aimusiclist.com/legal/terms' + (AML.lang && AML.lang !== 'en' ? '.' + AML.lang : '') + '.html#vis2" target="_blank" rel="noopener">' + esc(t('terms2.read')) + ' ↗</a></span>' +
        '<button type="button" class="small" data-act="terms-close">' + esc(t('gal.close')) + '</button>';
    }
  }
  function vis2Close(which) {
    var body = which === 'terms' ? { terms_ack: TERMS_V } : { vis2_ack: true };
    if (which === 'terms') S.state.site.terms_ack = TERMS_V; else delete S.state.site.vis2_moved;
    renderVis2Note();
    api('PUT', '/api/admin/site', body).catch(function () { /* 다음에 다시 보임 */ });
  }
  function renderPubNote() {
    var el = $('pubmin-note'); if (!el || !S.state) return;
    var c = pubState();
    el.hidden = !(c.pub < c.need);
    el.innerHTML = el.hidden ? '' : '<b>' + esc(t('pubmin.fix', { need: c.need })) + '</b> <span class="muted">' + esc(t('pubmin.count', { n: c.pub, need: c.need })) + '</span> ' +
      '<button type="button" class="small primary" data-act="pubmin-go" data-help="help.top.pubmin_go">' + esc(t('pubmin.go')) + '</button>';
  }
  function pubMinGo() {
    S.editTrack = null;
    if (location.hash !== '#tracks') { S.tab = 'tracks'; location.hash = '#tracks'; } else render();
    setTimeout(function () { var b = $('pub-min'); if (b) b.scrollIntoView({ block: 'center' }); }, 0);
  }
  // 공개 곡이 모자라 막힌 경우: 목록 위에 안내를 띄운다 (그 밖의 오류는 지금처럼 알림)
  function pubFail(e) {
    if (e && e.code === 'err.track.min_public') { S.pubMinErr = AML.errText(e); renderPubMin(); var el = $('pub-min'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); }
    fail(e);
  }
  function pubTx(el) { el.setAttribute('aria-label', pubLabel(el.getAttribute('data-name'), el.checked)); }
  // 처음 한 번 안내 (다시 보지 않기 = localStorage)
  function pubTipHtml() {
    var b = function (a, k) { return '<button type="button" class="small" data-act="' + a + '">' + esc(t(k)) + '</button>'; };
    return S.pubTip === 1 ? '<p class="notice info row" id="pub-tip"><span class="grow" data-help="help.tracks.pub_tip">' + esc(t('pub.tip')) + '</span>' + b('pub-never', 'pub.tip_never') + b('pub-close', 'gal.close') + '</p>' : '';
  }
  function pubTip(el) {
    if (S.pubTip) return;
    try { S.pubTip = localStorage.getItem('aml_pub_tip') ? 2 : 1; } catch (e) { S.pubTip = 1; }
    if (S.pubTip === 1) el.closest('table').insertAdjacentHTML('beforebegin', pubTipHtml());
  }
  function toggleTrackAml(el, id) {
    el.disabled = true; pubTx(el); pubTip(el);
    api('PATCH', '/api/admin/tracks/' + encodeURIComponent(id), { aml: el.checked })
      .then(function (r) { var tr = trackById(id); if (tr) tr.aml = r.track.aml; S.pubMinErr = ''; renderPubMin(); toast(t(r.track.aml ? 'aml.saved_on' : 'aml.saved_off')); })
      .catch(function (e) { el.checked = !el.checked; pubTx(el); pubFail(e); })
      .then(function () { el.disabled = false; });
  }

  // 미리듣기 (같은 사이트 /a/{id} — 내 사이트 곡은 모두 재생 가능)
  // (PLAY-BTN, 형 11-26) 곡 그림 위 둥근 ▶ 단추(재생 중 ⏸). 화면 읽기 이름은 「{곡} 미리듣기」/「멈춤」
  var PLAY_SVG = '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg><svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
  function playBtn(x) {
    var nm = t('track.preview') + ': ' + x.title;
    return '<button type="button" class="tplay" data-act="preview" data-id="' + esc(x.id) + '" data-name="' + esc(nm) + '" aria-label="' + esc(nm) + '" title="' + esc(t('track.preview')) + '">' + PLAY_SVG + '</button>';
  }
  function playState(b, on) {
    if (!b) return;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', on ? t('track.stop') : (b.getAttribute('data-name') || t('track.preview')));
    b.title = on ? t('track.stop') : t('track.preview');
  }
  function stopPreview() {
    if (pv.audio) pv.audio.pause();
    playState(pv.id && document.querySelector('[data-act="preview"][data-id="' + pv.id + '"]'), false);
    pv = { audio: null, id: null };
  }
  var pv = { audio: null, id: null };
  function preview(id, btn) {
    if (pv.id === id) { stopPreview(); return; }
    stopPreview();
    pv = { audio: new Audio('/a/' + encodeURIComponent(id)), id: id };
    pv.audio.onended = stopPreview;
    pv.audio.onerror = function () { fail({ code: 'err.track.no_audio' }); stopPreview(); };
    pv.audio.play().catch(function () {});
    playState(btn, true);
  }

  // ── B-2. 앨범 ───────────────────────────────────────────────────────────────
  // 3-24: 6~35곡 · 만들면 바로 공개(조건을 채우면) · 예약 공개 · 소개글 200자 · 곡이 수백 개여도 쉬운 곡 고르기
  //   왼쪽(휴대폰은 위) = 내 곡 찾기·거르기·체크 → [고른 곡 담기], 오른쪽(휴대폰은 아래) = 담은 곡(끌기·▲▼·빼기)
  //   이 앨범에 담은 곡은 왼쪽 목록에서 숨긴다. 목록은 60곡씩 이어 보기(곡 1,000개도 화면 전체를 다시 그리지 않음)
  var T_PAGE = 30;   // PS-1 곡 목록 한 페이지
  var ALB_MIN = 1, ALB_MAX = 1000, ALB_DESC = 200, AP_STEP = 60;   // VIS3: 앨범 곡 수 제한 없음
  function cpLen(s) { return Array.from(String(s || '')).length; }
  function albPending(a) { return !!(a && a.pub_at && a.pub_at > new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')); }
  function albLive(a) { return !!(a && a.aml) && !albPending(a); }
  function fmtWhen(iso) {   // "11월 5일 20:00" (이 기기의 시간대)
    var d = new Date(iso); if (isNaN(d)) return '';
    try { return d.toLocaleString(AML.lang, { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }
  function localInput(iso) {   // UTC → <input type=datetime-local> 값 (이 기기의 시간대)
    var d = iso ? new Date(iso) : new Date(Date.now() + 864e5); if (isNaN(d)) return '';
    var p = function (n) { return ('0' + n).slice(-2); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function tzLabel() {
    var z = ''; try { z = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* 이름 없음 */ }
    var m = -new Date().getTimezoneOffset(), s = m < 0 ? '-' : '+'; m = Math.abs(m);
    return (z ? z + ', ' : '') + 'UTC' + s + Math.floor(m / 60) + (m % 60 ? ':' + ('0' + m % 60).slice(-2) : '');
  }
  function albDraftOf(a) {
    return { id: a ? a.id : null, title: a ? a.title : '', artist: a ? a.artist || '' : '', desc: a ? a.desc || '' : '',
      lang: a && a.lang ? a.lang : '', langSet: !!(a && a.lang),   // (ALBUM-LANG) 정한 앨범 언어가 없으면 곡 언어로 처음 값을 채움
      track_ids: a ? a.track_ids.slice() : [], vis: a ? visOf(a) : 'all', pubMode: a && albPending(a) ? 'at' : 'now', pubLocal: localInput(a && albPending(a) ? a.pub_at : null),
      q: '', g: '', sort: 'new', lim: AP_STEP, sel: {}, last: -1, rn: 10 };
  }
  function renderAlbums() {
    var d = S.albumDraft;
    var form;
    if (d) {
      var dl = ALB_DESC - cpLen(d.desc);
      if (!d.langSet) d.lang = albLangOfTracks(d.track_ids);
      form = '<section class="card"><h2 data-help="help.albums.form">' + esc(t(d.id ? 'album.form.edit' : 'album.form.new')) + '</h2><form id="album-form">' +
        '<div class="grid3"><div><label for="a-title" data-help="help.albums.title">' + esc(t('album.field.title')) + '</label><input id="a-title" type="text" maxlength="100" required value="' + esc(d.title) + '"></div>' +
        '<div><label for="a-artist" data-help="help.albums.artist">' + esc(t('track.field.artist')) + '</label>' + artistSelect('a-artist', d.artist || '') + '</div>' +
          // (ALBUM-LANG) 앨범 언어 — 비면 칸 아래 안내 한 줄
          '<div><label for="a-lang">' + esc(t('album.lang.label')) + '</label>' + albLangSelect('a-lang', d.lang, t('album.lang.unset')) +
          '<p class="muted" id="a-lang-empty" style="margin:4px 0 0"' + (d.lang ? ' hidden' : '') + '>' + esc(t('album.lang.empty')) + '</p></div></div>' +
        // 소개글 200자 (더 써지지 않음 + 남은 글자 수)
        '<label for="a-desc" data-help="help.albums.desc">' + esc(t('album.desc.label')) + '</label><textarea id="a-desc" rows="3" placeholder="' + esc(t('album.desc.ph')) + '">' + esc(d.desc) + '</textarea>' +
        '<p class="muted alb-desc-n" id="a-desc-n" aria-live="polite">' + esc(t('album.desc.left', { n: dl })) + '</p>' +
        // PS-1 공개 단계 (비공개 / 내 사이트만 / 둘 다) — 곡도 같은 단계
        '<fieldset class="alb-pub"><legend>' + esc(t('album.vis.label')) + '</legend>' +
          VIS.map(function (o) { return '<label class="check"><input type="radio" name="a-vis" value="' + o + '"' + (d.vis === o ? ' checked' : '') + '> ' + esc(t('vis.' + o)) + '</label>'; }).join('') + visDescHtml() +
          '<p class="muted" style="margin:6px 0 0">' + esc(t('album.vis.help')) + '</p></fieldset>' +
        // 공개 시각: 지금 | 날짜·시각 정해서
        '<fieldset class="alb-pub" id="a-pub-fs"' + (d.vis === 'all' ? '' : ' hidden') + '><legend data-help="help.albums.pub">' + esc(t('album.pub.label')) + '</legend>' +
          '<label class="check" data-help="help.albums.pub_now"><input type="radio" name="a-pub" value="now"' + (d.pubMode === 'now' ? ' checked' : '') + '> ' + esc(t('album.pub.now')) + '</label>' +
          '<label class="check" data-help="help.albums.pub_at"><input type="radio" name="a-pub" value="at"' + (d.pubMode === 'at' ? ' checked' : '') + '> ' + esc(t('album.pub.at')) + '</label>' +
          '<div class="alb-pub-at"' + (d.pubMode === 'at' ? '' : ' hidden') + ' id="a-pub-box"><input id="a-pub-at" type="datetime-local" value="' + esc(d.pubLocal) + '" aria-label="' + esc(t('album.pub.at')) + '">' +
          '<p class="muted" style="margin:4px 0 0">' + esc(t('album.pub.tz', { tz: tzLabel() })) + '</p></div>' +
          '<p class="muted" style="margin:6px 0 0">' + esc(t('album.pub.help', { min: ALB_MIN, max: ALB_MAX })) + '</p></fieldset>' +
        '<label data-help="help.albums.cover">' + esc(t('album.field.cover')) + '</label><div id="a-cover-box">' + albumCoverBox(d) + '</div>' +
        '<label data-help="help.albums.pick">' + esc(t('album.field.pick')) + '</label>' + apHtml(d) +
        '<p class="row" style="margin-top:14px"><button class="primary" id="a-submit" data-help="help.albums.save">' + esc(t('album.save')) + '</button>' +
        '<button type="button" data-act="alb-cancel" data-help="help.albums.cancel">' + esc(t('track.cancel')) + '</button><span id="a-msg" class="msg"></span></p></form></section>';
    } else {
      form = '<p><button class="primary" data-act="alb-new" data-help="help.albums.new">' + esc(t('album.form.new')) + '</button></p>';
    }
    var rows = S.state.albums.map(function (a) {
      var ok = albumOk(a), wait = albPending(a);
      return '<tr><td>' + visSel('album', a.id, visOf(a), 0, a.title, !(ok || a.aml)) + '</td>' +
        '<td><span class="trow">' + (a.has_cover ? '<img class="tthumb" src="/c/' + encodeURIComponent(a.id) + (a.cover_v ? '?v=' + esc(a.cover_v) : '') + '" alt="" loading="lazy" width="40" height="40">' : '<span class="tthumb"></span>') +
          '<span><b>' + esc(a.title) + '</b><br><span class="muted">' + esc(artistName(a)) + '</span>' +
          (wait ? ' <span class="tag sched">' + esc(t('album.pub.sched', { when: fmtWhen(a.pub_at) })) + '</span>' : '') +
          (ok ? '' : ' <span class="tag warn">' + esc(t('album.public_rule')) + '</span>') + '</span></span></td>' +
        '<td class="num">' + albLangChip(a) + esc(AML.tn('album.track_count', a.track_ids.length)) + '</td>' +
        '<td><span class="row"><button type="button" class="small" data-act="alb-edit" data-id="' + esc(a.id) + '">' + esc(t('track.edit')) + '</button>' +
        '<button type="button" class="small danger" data-act="alb-del" data-id="' + esc(a.id) + '">' + esc(t('track.delete')) + '</button></span></td></tr>';
    }).join('');
    return form + '<section class="card"><h2 data-help="help.albums.list">' + esc(t('album.list.title')) + '</h2>' +
      '<p class="muted" style="margin:0 0 6px">' + esc(t('pub.album_help')) + '</p>' + rightsLine() + (rows ? pubTipHtml() : '') +   // (RIGHTS-1)
      (rows ? '<div id="pub-min">' + pubMinHtml() + '</div>' : '') +   // 3-21 앨범을 비공개로 할 때도 같은 규칙
      (rows ? '<table><thead><tr><th data-help="help.albums.pub_switch">' + esc(t('vis.label')) + '</th><th data-help="help.albums.col_title" data-help-name="' + esc(t('album.field.title')) + '"></th><th data-help="help.albums.col_count" data-help-name="' + esc(AML.tn('album.track_count', 6)) + '"></th><th data-help="help.albums.row_buttons" data-help-name="' + esc(t('track.edit')) + '"></th></tr></thead><tbody>' + rows + '</tbody></table>' : '<p class="muted">' + esc(t('album.list.empty')) + '</p>') + '</section>';
  }

  // ── 3-24 곡 고르기 ──
  function apInOther(d) {   // 곡 id → 이 곡이 든 다른 앨범 제목들
    var m = {};
    S.state.albums.forEach(function (a) { if (a.id !== d.id) a.track_ids.forEach(function (id) { (m[id] = m[id] || []).push(a.title); }); });
    return m;
  }
  function apNorm(s) { s = String(s || ''); try { s = s.normalize('NFKC'); } catch (e) { /* 그대로 */ } return s.toLowerCase(); }
  function apRows(d) {   // 지금 조건에 맞는 곡 (이 앨범에 담은 곡은 뺌)
    var inAlb = {}; d.track_ids.forEach(function (id) { inAlb[id] = 1; });
    var q = apNorm(d.q).trim(), g = d.g;
    var list = S.state.tracks.filter(function (x) {
      if (inAlb[x.id]) return false;
      if (g && x.genres.indexOf(g) < 0 && !(S.gIdx && S.gIdx[g] && S.gIdx[g].is_main && x.genres.some(function (k) { return S.gIdx[k] && S.gIdx[k].main === g; }))) return false;
      return !q || apNorm(x.title).indexOf(q) >= 0;
    });
    var by = d.sort === 'old' ? function (a, b) { return (a.created_at || '').localeCompare(b.created_at || ''); }
      : d.sort === 'title' ? function (a, b) { return apNorm(a.title).localeCompare(apNorm(b.title)); }
      : function (a, b) { return (b.created_at || '').localeCompare(a.created_at || ''); };
    return list.sort(by);
  }
  function apGenreOpts(d) {   // 거르기: 내 곡에 쓰인 메인 장르만
    var used = {};
    S.state.tracks.forEach(function (x) { var k = x.genres[0]; if (k) used[(S.gIdx && S.gIdx[k] && S.gIdx[k].main) || k] = 1; });
    return '<option value="">' + esc(t('album.pick.all_genres')) + '</option>' + Object.keys(used).sort(function (a, b) { return gName(a).localeCompare(gName(b)); }).map(function (k) {
      return '<option value="' + esc(k) + '"' + (k === d.g ? ' selected' : '') + '>' + esc(gName(k)) + '</option>';
    }).join('');
  }
  function apHtml(d) {
    return '<div class="ap" id="ap"><div class="ap-left">' +
      '<div class="ap-tools"><input id="ap-q" type="search" autocomplete="off" data-help="help.albums.pick_search" placeholder="' + esc(t('album.pick.search')) + '" aria-label="' + esc(t('album.pick.search')) + '" value="' + esc(d.q) + '">' +
        '<select id="ap-g" data-help="help.albums.pick_genre" aria-label="' + esc(t('album.pick.genre')) + '">' + apGenreOpts(d) + '</select>' +
        '<select id="ap-sort" data-help="help.albums.pick_sort" aria-label="' + esc(t('album.pick.sort')) + '">' + ['new', 'old', 'title'].map(function (k) {
          return '<option value="' + k + '"' + (d.sort === k ? ' selected' : '') + '>' + esc(t('album.pick.sort_' + k)) + '</option>'; }).join('') + '</select></div>' +
      '<div class="ap-acts" id="ap-acts"></div>' +
      '<ul class="ap-list" id="ap-list" aria-label="' + esc(t('album.pick.mine')) + '"></ul>' +
      '<p class="muted ap-tip">' + esc(t('album.pick.shift')) + '</p></div>' +
      '<div class="ap-right"><div class="ap-head" id="ap-head"></div><ol class="ap-picked" id="ap-picked"></ol>' +
      '<p class="muted ap-tip">' + esc(t('album.pick.drag')) + '</p></div></div>';
  }
  function apRedraw(only) {
    var d = S.albumDraft; if (!d || !$('ap')) return;
    if (only !== 'right') apDrawLeft(d);
    if (only !== 'left') apDrawRight(d);
    albLangSync(d);
  }
  function albLangSync(d) {   // (ALBUM-LANG) 아직 고르지 않았으면 곡을 넣고 뺄 때 처음 값도 따라감
    if (!d.langSet) { d.lang = albLangOfTracks(d.track_ids); var sl = $('a-lang'); if (sl) sl.value = d.lang; }
    var h = $('a-lang-empty'); if (h) h.hidden = !!d.lang;
  }
  function apDrawLeft(d) {
    var rows = apRows(d), other = apInOther(d), nSel = 0, room = ALB_MAX - d.track_ids.length;
    rows.forEach(function (x) { if (d.sel[x.id]) nSel++; });
    var allOn = rows.length && rows.every(function (x) { return d.sel[x.id]; });
    $('ap-acts').innerHTML =
      '<button type="button" class="small" data-act="ap-all" data-help="help.albums.pick_all"' + (rows.length ? '' : ' disabled') + '>' + esc(t(allOn ? 'album.pick.none' : 'album.pick.all', { n: rows.length })) + '</button>' +
      '<button type="button" class="small primary" data-act="ap-add" data-help="help.albums.pick_add"' + (nSel && room > 0 ? '' : ' disabled') + '>' + esc(t('album.pick.add', { n: nSel })) + '</button>' +
      '<span class="ap-recent"><button type="button" class="small" data-act="ap-recent" data-help="help.albums.pick_recent"' + (room > 0 ? '' : ' disabled') + '>' + esc(t('album.pick.recent')) + '</button>' +
      '<input id="ap-rn" type="number" min="1" max="' + ALB_MAX + '" value="' + d.rn + '" aria-label="' + esc(t('album.pick.recent_n')) + '"><span class="muted">' + esc(t('album.pick.recent_unit')) + '</span></span>';
    var shown = rows.slice(0, d.lim);
    $('ap-list').innerHTML = shown.length ? shown.map(function (x, i) {
      var meta = [x.genres[0] ? gName(x.genres[0]) : '', x.created_at ? fmtDay(x.created_at) : ''].filter(Boolean).join(' · ');
      var oth = other[x.id];
      return '<li class="ap-row' + (d.sel[x.id] ? ' on' : '') + '"><label><input type="checkbox" data-act="ap-sel" data-i="' + i + '" data-id="' + esc(x.id) + '"' + (d.sel[x.id] ? ' checked' : '') + '>' +
        '<span class="ap-t"><b>' + esc(x.title) + '</b><span class="muted">' + esc(meta) + '</span>' +
        (x.has_audio ? '' : '<span class="tag warn">' + esc(t('track.no_audio')) + '</span>') +
        (oth ? '<span class="tag ap-oth" title="' + esc(oth.join(', ')) + '">' + esc(t('album.pick.in_other', { name: oth[0], n: oth.length })) + '</span>' : '') +
        '</span></label></li>';
    }).join('') + (rows.length > shown.length ? '<li class="ap-more" id="ap-more"><button type="button" class="small" data-act="ap-more">' + esc(t('album.pick.more', { n: rows.length - shown.length })) + '</button></li>' : '')
      : '<li class="muted ap-empty">' + esc(t(S.state.tracks.length > d.track_ids.length ? 'album.pick.no_match' : 'album.pick.all_in')) + '</li>';
    apWatchMore();
  }
  var apIO = null;
  function apWatchMore() {   // 목록 끝이 보이면 다음 60곡 (버튼도 그대로 — 스크롤이 안 되는 경우)
    if (apIO) { apIO.disconnect(); apIO = null; }
    var m = $('ap-more'); if (!m || !window.IntersectionObserver) return;
    apIO = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) apMore(); }, { root: $('ap-list'), rootMargin: '120px' });
    apIO.observe(m);
  }
  function apMore() { var d = S.albumDraft; if (!d) return; d.lim += AP_STEP; apDrawLeft(d); }
  function fmtDay(iso) { var d = new Date(iso); if (isNaN(d)) return ''; try { return d.toLocaleDateString(AML.lang, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (e) { return iso.slice(0, 10); } }
  function apDrawRight(d) {
    var n = d.track_ids.length, ok = n >= ALB_MIN && n <= ALB_MAX;
    $('ap-head').innerHTML = '<b data-help="help.albums.picked">' + esc(t('album.pick.picked')) + '</b> <span class="ap-n' + (ok ? '' : ' bad') + '">' + esc(t('album.pick.count', { n: n, min: ALB_MIN, max: ALB_MAX })) + '</span>' +
      (n ? '<button type="button" class="small" data-act="ap-clear" data-help="help.albums.pick_clear">' + esc(t('album.pick.clear')) + '</button>' : '');
    $('ap-picked').innerHTML = n ? d.track_ids.map(function (id, i) {
      var tr = trackById(id);
      return '<li class="ap-p" data-i="' + i + '"><button type="button" class="ap-drag" data-drag="' + i + '" aria-label="' + esc(t('album.pick.drag_one')) + '" title="' + esc(t('album.pick.drag_one')) + '">⠿</button>' +
        '<span class="ap-pt">' + esc(tr ? tr.title : id) + (tr && !tr.has_audio ? ' <span class="tag warn">' + esc(t('track.no_audio')) + '</span>' : '') + '</span>' +
        '<button type="button" class="small" data-act="alb-up" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="' + esc(t('album.up')) + '" title="' + esc(t('album.up')) + '">▲</button>' +
        '<button type="button" class="small" data-act="alb-down" data-i="' + i + '"' + (i === n - 1 ? ' disabled' : '') + ' aria-label="' + esc(t('album.down')) + '" title="' + esc(t('album.down')) + '">▼</button>' +
        '<button type="button" class="small" data-act="alb-rm" data-i="' + i + '" aria-label="' + esc(t('album.remove')) + '" title="' + esc(t('album.remove')) + '">✕</button></li>';
    }).join('') : '<li class="muted ap-empty">' + esc(t('album.pick.picked_empty')) + '</li>';
  }
  function apMsg(text) { var m = $('a-msg'); if (m) { m.className = text ? 'msg warn' : 'msg'; m.textContent = text || ''; } }
  function apAdd(ids) {   // 끝에 담기 (35곡까지)
    var d = S.albumDraft, room = ALB_MAX - d.track_ids.length, put = ids.slice(0, Math.max(0, room));
    put.forEach(function (id) { if (d.track_ids.indexOf(id) < 0) d.track_ids.push(id); delete d.sel[id]; });
    apMsg(ids.length > put.length ? t('album.pick.full', { max: ALB_MAX, n: ids.length - put.length }) : '');
    d.last = -1; apRedraw();
  }
  function apSel(el, shift) {   // 체크 · Shift+클릭 = 앞에 누른 곡부터 여기까지 같은 상태로
    var d = S.albumDraft, i = +el.getAttribute('data-i'), on = el.checked;
    if (shift && d.last >= 0 && d.last !== i) {
      var rows = apRows(d).slice(0, d.lim), a = Math.min(d.last, i), b = Math.max(d.last, i);
      for (var k = a; k <= b; k++) { if (rows[k]) { if (on) d.sel[rows[k].id] = 1; else delete d.sel[rows[k].id]; } }
    } else { if (on) d.sel[el.getAttribute('data-id')] = 1; else delete d.sel[el.getAttribute('data-id')]; }
    d.last = i;
    var sc = $('ap-list').scrollTop; apDrawLeft(d); $('ap-list').scrollTop = sc;
  }
  function apAct(act, el) {
    var d = S.albumDraft; if (!d) return;
    if (act === 'ap-sel') return;   // 클릭 처리는 아래 apSel (Shift 를 알아야 해서)
    if (act === 'ap-more') return apMore();
    if (act === 'ap-all') {
      var rows = apRows(d), allOn = rows.every(function (x) { return d.sel[x.id]; });
      rows.forEach(function (x) { if (allOn) delete d.sel[x.id]; else d.sel[x.id] = 1; });
      return apDrawLeft(d);
    }
    if (act === 'ap-add') return apAdd(apRows(d).filter(function (x) { return d.sel[x.id]; }).map(function (x) { return x.id; }));
    if (act === 'ap-recent') {   // 최근 올린 n곡 (음원 있는 곡, 아직 안 담은 곡)
      var n = Math.max(1, Math.min(ALB_MAX, parseInt(val('ap-rn'), 10) || 10)); d.rn = n;
      var recent = S.state.tracks.filter(function (x) { return x.has_audio && d.track_ids.indexOf(x.id) < 0; })
        .sort(function (a, b) { return (b.created_at || '').localeCompare(a.created_at || ''); }).slice(0, n).map(function (x) { return x.id; });
      return apAdd(recent);
    }
    if (act === 'ap-clear') { if (confirm(t('album.pick.clear_confirm'))) { d.track_ids = []; apMsg(''); apRedraw(); } return; }
  }
  // 담은 곡 끌어서 순서 바꾸기 (마우스·손가락 모두 — 손잡이 ⠿ 를 누른 채 위아래로)
  var apDrag = null;
  document.addEventListener('pointerdown', function (e) {
    var h = e.target.closest && e.target.closest('.ap-drag');
    if (!h && e.pointerType === 'mouse' && e.button === 0 && e.target.closest && !e.target.closest('button,input,a')) { var row = e.target.closest('#ap-picked .ap-p'); h = row && row.querySelector('.ap-drag'); }   // (PC-10) 마우스는 줄 어디를 잡아도
    if (!h || !S.albumDraft) return;
    e.preventDefault();
    apDrag = { from: +h.getAttribute('data-drag'), to: +h.getAttribute('data-drag'), id: e.pointerId };
    var li = h.closest('.ap-p'); if (li) li.classList.add('dragging');
    try { h.setPointerCapture(e.pointerId); } catch (x) { /* 오래된 브라우저 */ }
  });
  document.addEventListener('pointermove', function (e) {
    if (!apDrag || e.pointerId !== apDrag.id) return;
    var list = $('ap-picked'); if (!list) return;
    var items = list.querySelectorAll('.ap-p'), to = apDrag.to;
    for (var i = 0; i < items.length; i++) { var r = items[i].getBoundingClientRect(); if (e.clientY >= r.top && e.clientY <= r.bottom) { to = i; break; } }
    if (items.length) { var f = items[0].getBoundingClientRect(), l = items[items.length - 1].getBoundingClientRect(); if (e.clientY < f.top) to = 0; if (e.clientY > l.bottom) to = items.length - 1; }
    if (to !== apDrag.to) {
      Array.prototype.forEach.call(items, function (x, k) { x.classList.toggle('drop-before', k === to && to < apDrag.from); x.classList.toggle('drop-after', k === to && to > apDrag.from); });
      apDrag.to = to;
    }
    var lr = list.getBoundingClientRect();   // 가장자리에서 목록 스크롤
    if (e.clientY < lr.top + 24) list.scrollTop -= 12; else if (e.clientY > lr.bottom - 24) list.scrollTop += 12;
  });
  function apDrop(e) {
    if (!apDrag || (e && e.pointerId !== apDrag.id)) return;
    var d = S.albumDraft, g = apDrag; apDrag = null;
    if (d && g.to !== g.from && e && e.type === 'pointerup') { var id = d.track_ids.splice(g.from, 1)[0]; d.track_ids.splice(g.to, 0, id); }
    var sc = $('ap-picked') ? $('ap-picked').scrollTop : 0; apDrawRight(d); if ($('ap-picked')) $('ap-picked').scrollTop = sc;
  }
  document.addEventListener('pointerup', apDrop);
  document.addEventListener('pointercancel', apDrop);
  document.addEventListener('input', function (e) {   // (RSV-2) 곡 올리기 새 앨범 소개글: 200자에서 더 안 써짐
    if (e.target.id !== 'up-alb-desc') return;
    var a = Array.from(e.target.value);
    if (a.length > ALB_DESC) e.target.value = a.slice(0, ALB_DESC).join('');
    S.up.albDesc = e.target.value;
    var n = $('up-alb-desc-n'); if (n) { var left = ALB_DESC - cpLen(S.up.albDesc); n.textContent = t('album.desc.left', { n: left }); n.classList.toggle('low', left <= 20); }
  });
  document.addEventListener('input', function (e) {
    var d = S.albumDraft; if (!d) return;
    var id = e.target.id;
    if (id === 'ap-q') { d.q = e.target.value; d.lim = AP_STEP; d.last = -1; apDrawLeft(d); }
    else if (id === 'a-desc') {   // 200자에서 더 안 써짐 (코드 포인트 — 이모지도 1자)
      var v = e.target.value, a = Array.from(v);
      if (a.length > ALB_DESC) { var pos = e.target.selectionStart; e.target.value = a.slice(0, ALB_DESC).join(''); try { e.target.setSelectionRange(Math.min(pos, e.target.value.length), Math.min(pos, e.target.value.length)); } catch (x) { /* 그대로 */ } }
      d.desc = e.target.value;
      var n = $('a-desc-n'); if (n) { var left = ALB_DESC - cpLen(d.desc); n.textContent = t('album.desc.left', { n: left }); n.classList.toggle('low', left <= 20); }
    } else if (id === 'ap-rn') d.rn = parseInt(e.target.value, 10) || 10;
    else if (id === 'a-title') d.title = e.target.value;
    else if (id === 'a-pub-at') d.pubLocal = e.target.value;
  });
  document.addEventListener('change', function (e) {
    var d = S.albumDraft; if (!d) return;
    var tg = e.target;
    if (tg.id === 'ap-g') { d.g = tg.value; d.lim = AP_STEP; d.last = -1; apDrawLeft(d); }
    else if (tg.id === 'a-artist') d.artist = tg.value;
    else if (tg.id === 'a-lang') { d.lang = tg.value; d.langSet = true; albLangSync(d); }
    else if (tg.id === 'ap-sort') { d.sort = tg.value; d.lim = AP_STEP; d.last = -1; apDrawLeft(d); }
    else if (tg.name === 'a-vis') { d.vis = tg.value; var fs = $('a-pub-fs'); if (fs) fs.hidden = d.vis !== 'all'; }
    else if (tg.name === 'a-pub') { d.pubMode = tg.value; var b = $('a-pub-box'); if (b) b.hidden = d.pubMode !== 'at'; if (d.pubMode === 'at' && $('a-pub-at')) $('a-pub-at').focus(); }
  });
  // 3-6 앨범 커버: 200×200 (자르기 또는 전체 줄이기). 고른 이미지는 "앨범 저장" 때 함께 올라간다.
  function albumCoverBox(d) {
    var a = d.id && S.state.albums.filter(function (x) { return x.id === d.id; })[0];
    var src = d.coverUrl || (a && a.has_cover ? '/c/' + encodeURIComponent(a.id) + (a.cover_v ? '?v=' + a.cover_v : '') : '');
    return '<div class="row">' + (src ? '<img class="cover-prev" src="' + esc(src) + '" alt="" width="100" height="100">' : '<span class="cover-prev"></span>') +
      '<button type="button" class="small" data-act="cover-pick" data-help="help.albums.cover_pick">' + esc(t('album.cover.choose')) + '</button>' +
      (d.coverBlob ? '<span class="muted">' + esc(t('album.cover.pending')) + '</span><button type="button" class="small" data-act="cover-undo">' + esc(t('track.cancel')) + '</button>' : '') +
      (!d.coverBlob && a && a.has_cover ? '<button type="button" class="small danger" data-act="cover-del" data-help="help.albums.cover_delete">' + esc(t('album.cover.delete')) + '</button>' : '') +
      '</div><p class="muted" style="margin:4px 0 0">' + esc(t('album.cover.help')) + '</p>';
  }
  function setCoverDraft(blob, big) {
    var d = S.albumDraft; if (!d) return;
    if (d.coverUrl) URL.revokeObjectURL(d.coverUrl);
    d.coverBlob = blob || null; d.coverBig = (blob && big) || null; d.coverUrl = blob ? URL.createObjectURL(blob) : '';   // IMG-800 큰 표지(있으면)
    if ($('a-cover-box')) $('a-cover-box').innerHTML = albumCoverBox(d);
  }
  function keepAlbumInputs() {
    if (!S.albumDraft || !$('a-title')) return;
    S.albumDraft.title = $('a-title').value; S.albumDraft.artist = $('a-artist').value;
    if ($('a-desc')) S.albumDraft.desc = $('a-desc').value;
    if ($('a-pub-at')) S.albumDraft.pubLocal = $('a-pub-at').value;
  }
  function submitAlbum() {
    var d = S.albumDraft, msg = $('a-msg'), btn = $('a-submit');
    keepAlbumInputs();
    var cover = d.coverBlob, coverBig = d.coverBig;
    // 3-24 예약: 이 기기의 시간대로 고른 시각 → UTC. 지금보다 앞이어야 한다
    var pubAt = null;
    if (d.pubMode === 'at' && d.vis === 'all') {
      var w = d.pubLocal ? new Date(d.pubLocal) : null;
      if (!w || isNaN(w) || w.getTime() <= Date.now() + 30e3) { msg.className = 'msg err'; msg.textContent = t('album.pub.bad'); if ($('a-pub-at')) $('a-pub-at').focus(); return; }
      pubAt = w.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
    btn.disabled = true;
    var body = { title: d.title.trim(), artist: d.artist || null, track_ids: d.track_ids.slice(0, ALB_MAX), desc: Array.from(d.desc || '').slice(0, 200).join(''), pub_at: pubAt, vis: d.vis || 'all', lang: d.lang || null };
    var made = null;
    var save = d.id ? api('PATCH', '/api/admin/albums/' + encodeURIComponent(d.id), body).then(function (r) { made = r.album; return d.id; })
                    : api('POST', '/api/admin/albums', body).then(function (r) { made = r.album; return r.album.id; });   // 3-24 aml 을 보내지 않으면 조건을 채웠을 때 바로 공개
    save.then(function (id) {
      d.id = id; if (!cover) return;
      // IMG-800: 큰 표지(있으면)를 먼저 올리고 → 작은 표지에 그 표시(X-Aml-Large)를 붙여 한 번에 반영. 큰 표지가 실패해도 작은 표지는 저장된다 (곡 그림 3-16 과 같음)
      var base = '/api/admin/albums/' + encodeURIComponent(id) + '/cover';
      var first = coverBig ? api('PUT', base + '?s=l', coverBig, 'image/webp').then(function (r) { return (r.large && r.large.v) || ''; }, function () { return ''; }) : Promise.resolve('');
      return first.then(function (v) { return api('PUT', base, cover, { type: 'image/webp', headers: { 'X-Aml-Large': v } }); });
    })
      .then(function () {
        setCoverDraft(null); S.albumDraft = null;
        toast(!made ? t('admin.saved') : made.pub_at ? t('album.saved_sched', { when: fmtWhen(made.pub_at) }) : made.aml ? t('album.saved_pub') : t('album.saved_priv', { min: ALB_MIN, max: ALB_MAX }));
        return reload();
      })
      .catch(function (e) { if ($('a-msg')) { $('a-msg').className = 'msg err'; $('a-msg').textContent = AML.errText(e); } })
      .then(function () { if ($('a-submit')) $('a-submit').disabled = false; });
  }
  function toggleAlbumAml(el, id) {
    el.disabled = true; pubTx(el); pubTip(el);
    api('PATCH', '/api/admin/albums/' + encodeURIComponent(id), { aml: el.checked })
      .then(function (r) { S.pubMinErr = ''; toast(t(r.album.aml ? 'aml.saved_on' : 'aml.saved_off')); return reload(); })
      .catch(function (e) { el.checked = !el.checked; pubTx(el); el.disabled = false; pubFail(e); });
  }

  // ── B-3. 스킨 ───────────────────────────────────────────────────────────────
  // 3-10: [설치된 스킨 | 둘러보기]. 둘러보기 목록(meshmelo skins/index.json)은 이 브라우저가 직접 읽는다(Worker 요청 0, 10분 캐시).
  //       미리보기·설치만 서버(POST /api/admin/skins/preview·install)가 받아서 검사한다. 받은 글자는 모두 esc().
  // VIZ-PICK: style IDs and palette come from /api/admin/ui, not a client colour list.
  var vizSaving = false;
  var VIZ_ICONS = {"auto":"<rect x=\"7\" y=\"6\" width=\"50\" height=\"22\" rx=\"3\" fill=\"none\"/><path d=\"M12 24l8-9 8 6 8-12 8 8 8-5\"/>","wave":"<path d=\"M3 28Q11 28 17 13T32 13T47 10T61 28Z\" fill=\"currentColor\" fill-opacity=\".24\"/><path d=\"M3 28Q11 28 17 13T32 13T47 10T61 28\"/>","ribbon":"<path d=\"M3 19Q15 2 32 18T61 12M3 23Q17 34 32 17T61 21M3 12Q18 28 32 13T61 24\" stroke-width=\"3\" opacity=\".8\"/>","dots":"<path d=\"M7 23h.1M15 17h.1M23 9h.1M31 20h.1M39 13h.1M47 8h.1M55 24h.1\" stroke-width=\"5\" stroke-linecap=\"round\"/>","pulse":"<ellipse cx=\"9\" cy=\"17\" rx=\"8\" ry=\"7\"/><ellipse cx=\"9\" cy=\"17\" rx=\"17\" ry=\"11\"/><ellipse cx=\"9\" cy=\"17\" rx=\"30\" ry=\"15\"/><ellipse cx=\"9\" cy=\"17\" rx=\"49\" ry=\"20\"/>","bars":"<path d=\"M8 28V16M18 28V7M28 28V12M38 28V4M48 28V20M58 28V13\" stroke-width=\"6\" stroke-linecap=\"round\"/>"};
  function vizPanel(ui) {
    if (!Array.isArray(ui.viz_styles) || !Array.isArray(ui.viz_palette)) return '';
    var current = ui.viz || { style: 'auto', color: '' };
    var disabled = vizSaving ? ' disabled' : '';
    var styles = ui.viz_styles.filter(function (id) { return Object.prototype.hasOwnProperty.call(VIZ_ICONS, id); }).map(function (id) {
      var on = current.style === id;
      return '<button type="button" class="viz-shape'+(on?' on':'')+'" aria-pressed="'+on+'" data-act="viz-style" data-v="'+esc(id)+'"'+disabled+'><svg viewBox="0 0 64 34" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6">'+VIZ_ICONS[id]+'</svg><span>'+esc(t('viz.style.'+id))+'</span></button>';
    }).join('');
    var palette = [{id:'auto',hex:''}].concat(ui.viz_palette.filter(function (x) { return x && typeof x.id === 'string' && /^#[0-9a-f]{6}$/.test(x.hex); }));
    var colors = palette.map(function (x) {
      var on = current.color === x.hex, label = esc(t('viz.color.'+x.id));
      return '<button type="button" class="viz-swatch'+(x.hex?'':' auto')+(on?' on':'')+'" aria-pressed="'+on+'" title="'+label+'" aria-label="'+label+'" data-act="viz-color" data-v="'+esc(x.hex)+'"'+(x.hex?' style="--viz-swatch:'+esc(x.hex)+'"':'')+disabled+'>'+(on?'<span aria-hidden="true">✓</span>':'')+'</button>';
    }).join('');
    return '<section class="card viz-pick"><h2>'+esc(t('viz.title'))+'</h2><h3>'+esc(t('viz.shape'))+'</h3><div class="viz-shapes" role="group" aria-label="'+esc(t('viz.shape'))+'">'+styles+'</div><h3>'+esc(t('viz.color'))+'</h3><div class="viz-colors" role="group" aria-label="'+esc(t('viz.color'))+'">'+colors+'</div><p class="muted">'+esc(t('viz.color_hint'))+'</p></section>';
  }
  function saveViz(kind, value) {
    if (vizSaving || !S.ui || !S.ui.viz) return;
    if (kind === 'style' && S.ui.viz_styles.indexOf(value) < 0) return;
    if (kind === 'color' && value !== '' && !S.ui.viz_palette.some(function (x) { return x.hex === value; })) return;
    if (S.ui.viz[kind] === value) return;
    vizSaving = true; render();
    api('PUT', '/api/admin/viz', function () {
      var v = S.ui.viz;
      return { style: kind === 'style' ? value : v.style, color: kind === 'color' ? value : v.color, etag: S.ui.etag };
    }).then(function (ui) { S.ui = ui; toast(t('viz.saved')); }).catch(fail).then(function () {
      vizSaving = false; if (S.tab === 'skins') render();
    });
  }
  function renderSkins() {
    var ui = S.ui, meta = ui.skins_meta || {};
    var all = ui.builtin_skins.map(function (n) { return { name: n, builtin: true }; })
      .concat(ui.skins.map(function (n) { return { name: n, builtin: false }; }));
    var cards = all.map(function (s) {
      var on = s.name === ui.skin, m = meta[s.name], up = G.upd[s.name];
      return '<div class="skin' + (on ? ' on' : '') + '"><b>' + esc(galName(s.name)) + '</b> ' +
        (s.builtin ? '<span class="tag">' + esc(t('skin.builtin')) + '</span>' : '') +
        (m ? '<span class="tag">v' + esc(m.version) + '</span>' : '') +
        (on ? ' <span class="tag main">' + esc(t('skin.current')) + '</span>' : '') +
        (up ? ' <span class="tag new">' + esc(t('gal.new_ver')) + '</span>' : '') +
        '<p class="row">' + (on ? '' : '<button type="button" class="small primary" data-act="skin-use" data-name="' + esc(s.name) + '" data-help="help.skins.use">' + esc(t('skin.use')) + '</button>') +
        (up ? '<button type="button" class="small" data-act="gal-up" data-id="' + esc(s.name) + '" data-help="help.skins.update">' + esc(t('gal.update')) + ' v' + esc(up) + '</button>' : '') +
        (s.builtin ? '<a class="muted" href="/_skins/' + esc(s.name) + '.html" download="' + esc(s.name) + '.html" data-help="help.skins.download">' + esc(t('skin.download')) + '</a>'
          : '<button type="button" class="small danger" data-act="skin-del" data-name="' + esc(s.name) + '" data-help="help.skins.delete">' + esc(t('skin.delete')) + '</button>') +
        '</p></div>';
    }).join('');
    var gal = S.skinView === 'gal';
    var seg = function (v, k) { var on = (v === 'gal') === gal; return '<button type="button" role="tab" aria-selected="' + on + '"' + (on ? ' class="on"' : '') + ' data-act="skin-view" data-v="' + v + '">' + esc(t(k)) + '</button>'; };
    var n = galUpdCount();
    var prev = ui.prev_skin ? '<p class="row"><button type="button" class="small" data-act="skin-revert" data-help="help.skins.revert">↩ ' + esc(t('gal.revert', { name: galName(ui.prev_skin) })) + '</button></p>' : '';
    var note = n ? '<p class="notice info row">' + esc(AML.tn('gal.upd_note', n)) + '</p>' : '';
    var head = '<section class="card"><div class="skin-head"><h2 data-help="help.skins.title">' + esc(t('admin.tab.skins')) + '</h2>' +
      '<span class="seg" role="tablist" data-help="help.skins.view">' + seg('inst', 'skin.installed') + seg('gal', 'gal.browse') + '</span></div>' + note + prev;
    if (gal) return head + galHtml() + '</section>' + vizPanel(ui);
    return head + '<div class="skins">' + cards + '</div></section>' + vizPanel(ui) +
      '<section class="card"><h2 data-help="help.skins.upload">' + esc(t('skin.upload.title')) + '</h2><p class="muted">' + esc(t('skin.upload.help')) + '</p>' +
      '<form id="skin-form"><div class="grid3"><div><label for="s-name" data-help="help.skins.upload_name">' + esc(t('skin.upload.name')) + '</label>' +
      '<input id="s-name" type="text" required maxlength="32" pattern="[a-z0-9_\\-]{1,32}"></div>' +
      '<div style="grid-column: span 2"><label for="s-file" data-help="help.skins.upload_file">' + esc(t('skin.upload.file', { max_kb: ui.limits.skin_kb })) + '</label>' +
      '<input id="s-file" type="file" accept=".html,.htm,text/html" required></div></div>' +
      '<p class="row"><button class="primary" id="s-submit" data-help="help.skins.upload_btn">' + esc(t('skin.upload.button')) + '</button><span id="s-msg" class="msg"></span></p></form></section>';
  }
  function useSkin(name, key) {
    api('PUT', '/api/admin/skin', function () { return { name: name, etag: S.ui.etag }; })
      .then(function (ui) { S.ui = ui; galCalc(); toast(t(key || 'skin.applied', { name: galName(name) })); render(); }).catch(fail);
  }

  // ── 3-10 스킨 둘러보기 ─────────────────────────────────────────────────────
  var G = { items: null, err: false, busy: '', f: 'all', upd: {}, pv: null };
  var GV = '45';   // (12-20 45 곡 이름 알림 rename.spread·관리 번역 채움·AIMusicList 표기) (12-17 44 BGM-SEARCH 배경음악 허락·보컬) (12-16 43 사용량 주황 줄·템플릿 일괄 적용 줄) (12-02 42 업로드 전체 진행 막대·삭제 문구) (12-02 41 STUDIO-WEB 스튜디오 탭·분석·통계 지움) (11-26 40 광고 다른 채널에도 복사) (11-21 39 GAME-1 게임 칸) (11-20 38 그림 칸 누르면 파일 창 안 열림) (11-20 37 태그 뒤 글 → 짧은 글) (11-20 36 빠른 광고 만들기) (11-20 35 채널 삭제) (11-20 34 새 사이트 만든 뒤 그 자리에서 목록) (11-20 33 CH-SUB 새 사이트 주소 고르기) (11-20 32 ADS-4 📱 앱 광고 칸) (11-20 31 쿠팡 앱 보내기) (11-20 30 ADS-3 내 홍보·영상·나라) (11-20 29 그림 10MB·800 도움말) (11-19 28 닫힌 사이트) (11-19 27 사이트 지우기 확인 칸) (11-19 26 광고 하위 메뉴 순서) (11-19 25 광고 탭·유해 곡 경고) (11-18 24 그림 6MB 도움말) (11-18 23 그림 4MB 도움말) (MS-1 22 내 사이트들) (PS-2 21 끝없는 막대) (PS-1 20 곡 올리기 탭) (SUB 19 내 주소)   // (11-16 18 곡 보내기) (3.31 17 프로필 도움말) (3-27 16) 관리 화면이 따로 부르는 파일(lang-admin·분석·통계·WAV 변환) 주소 뒤 버전. 그 파일들을 고치면 올린다
  var ID_RE = /^[a-z0-9-]{1,32}$/, VER_RE = /^\d{1,6}(\.\d{1,6}){0,3}$/;
  function cmpVer(a, b) {
    var x = String(a).split('.'), y = String(b).split('.');
    for (var i = 0; i < Math.max(x.length, y.length); i++) { var d = (+x[i] || 0) - (+y[i] || 0); if (d) return d > 0 ? 1 : -1; }
    return 0;
  }
  function pick(o) { return o && typeof o === 'object' ? String(o[AML.lang] || o.en || '') : ''; }
  function galItem(id) { return (G.items || []).filter(function (x) { return x.id === id; })[0]; }
  function galName(id) { var it = galItem(id); return (it && pick(it.name)) || id; }
  // 관리 전용 문장(public/_app/lang-admin/) — 방문자 화면이 받는 strings.js·lang/ 는 늘리지 않는다
  var galLangDone = {};
  function galLang() {
    var one = function (c) {
      if (galLangDone[c]) return galLangDone[c];
      return (galLangDone[c] = new Promise(function (ok) {
        var s = document.createElement('script'); s.src = '/_app/lang-admin/' + c + '.js?v=' + GV;
        s.onload = ok; s.onerror = function () { delete galLangDone[c]; ok(); }; document.head.appendChild(s);
      }));
    };
    return one('en').then(function () { return AML.lang !== 'en' && AML.LANGS[AML.lang] ? one(AML.lang) : null; })
      .then(function (r) { if (window.AMLHelp && AMLHelp.relabel) AMLHelp.relabel(); return r; });   // 3-26 ? 의 읽는 이름도 이 언어로
  }
  // (12-14 총괄) 목록의 preview 는 「tidal-atlas/preview.webp」 같은 짧은 주소(PC판처럼 목록 주소 기준으로 붙임) — 예전엔 https 만 받아서 그림이 안 나왔다
  function galAbs(u, base) { try { var a = new URL(String(u || ''), base || location.href).href; return /^https?:\/\//.test(a) ? a : ''; } catch (e) { return ''; } }
  function galSet(d, base) {
    G.items = d.skins.filter(function (x) { return x && ID_RE.test(x.id) && VER_RE.test(String(x.version)) && x.id !== 'light' && x.id !== 'dark'; }).map(function (x) {
      return { id: x.id, version: String(x.version), spec: String(x.spec || ''), name: x.name, description: x.description,
        mode: x.mode === 'dark' ? 'dark' : 'light', author: String(x.author || '').slice(0, 40), updated: String(x.updated || ''),
        tags: (Array.isArray(x.tags) ? x.tags : []).filter(function (g) { return /^[a-z0-9-]{1,20}$/.test(g); }).slice(0, 5),
        preview: x.preview ? galAbs(x.preview, base) : '' };
    }).sort(function (a, b) { return a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0; });   // 최신 순
    G.err = false; galCalc();
  }
  // 설치한 갤러리 스킨 중 목록의 version 이 더 높은 것 → 새 버전
  function galCalc() {
    G.upd = {};
    var meta = (S.ui && S.ui.skins_meta) || {};
    (G.items || []).forEach(function (x) { var m = meta[x.id]; if (m && m.source === 'gallery' && cmpVer(x.version, m.version) > 0 && !galTooNew(x)) G.upd[x.id] = x.version; });
  }
  function galUpdCount() { return Object.keys(G.upd).length; }
  function galTooNew(x) { var sp = (S.ui && S.ui.gallery && S.ui.gallery.spec) || '1.5'; return !VER_RE.test(x.spec) || cmpVer(x.spec, sp) > 0; }
  // 3-11: 열 때·[새로 고침]·"갤러리에 없음" 때 늘 다시 확인(no-cache = ETag, 그대로면 304). 탭 전환은 메모리(G.items)
  function galLoad() {
    var url = S.ui && S.ui.gallery && S.ui.gallery.index_url;
    if (!url) { G.err = true; return Promise.resolve(); }
    G.items = null; G.err = false;
    // no-store: 브라우저에 남은 옛 목록(잘못된 Last-Modified 로 304 가 나던 경우 포함)을 아예 쓰지 않는다. 관리자만 열므로 부담 없음
    return fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) {
        if (!d || d.schema !== 'skin-index-1' || !Array.isArray(d.skins)) throw 0;
        galSet(d, url);
      }).catch(function () { G.err = true; G.items = null; });
  }
  function galGone(e) { if (e && e.code === 'err.gallery.not_found') galLoad().then(galRefresh); }
  function galRefresh() { if (S.tab === 'skins') render(); else drawTabs(); }
  function galHtml() {
    var intro = '<div class="gintro row"><div class="grow"><h3 data-help="help.skins.gallery">' + esc(t('gal.title')) + '</h3><p class="muted">' + esc(t('gal.sub')) + '</p></div>' +
      (G.items || G.err ? '<button type="button" class="small" data-act="gal-retry" data-help="help.skins.gal_reload">↻ ' + esc(t('gal.reload')) + '</button>' : '') + '</div>';
    if (G.err) return intro + '<p class="msg err row">' + esc(t('gal.error')) + ' <button type="button" class="small" data-act="gal-retry">' + esc(t('gal.retry')) + '</button></p>';
    if (!G.items) return intro + '<p class="muted">' + esc(t('gal.loading')) + '</p>';
    if (!G.items.length) return intro + '<p class="muted">' + esc(t('gal.empty')) + '</p>';
    // 3-11 칩: 모드와 같은 태그 빼고, 2개 이상 스킨이 쓰는 것만
    var cnt = {}, tags;
    G.items.forEach(function (x) { x.tags.forEach(function (g) { if (g !== 'all' && g !== 'light' && g !== 'dark') cnt[g] = (cnt[g] || 0) + 1; }); });
    tags = Object.keys(cnt).filter(function (g) { return cnt[g] > 1; }).sort(function (a, b) { return cnt[b] - cnt[a] || (a < b ? -1 : 1); });
    tags = ['all', 'light', 'dark'].concat(tags.slice(0, 20));
    if (tags.indexOf(G.f) < 0) G.f = 'all';
    var chips = tags.map(function (f) {
      var lab = f === 'all' || f === 'light' || f === 'dark' ? t('gal.f.' + f) : '#' + f;
      return '<button type="button" class="chip' + (G.f === f ? ' on' : '') + '" aria-pressed="' + (G.f === f) + '" data-act="gal-f" data-f="' + esc(f) + '">' + esc(lab) + '</button>';
    }).join('');
    var list = G.items.filter(function (x) { return G.f === 'all' || x.mode === G.f || x.tags.indexOf(G.f) >= 0; });
    var cards = list.map(galCard).join('');
    return intro + '<div class="chips" role="group" data-help="help.skins.gal_filter">' + chips + '</div>' + (cards ? '<div class="gal">' + cards + '</div>' : '<p class="muted">' + esc(t('gal.none_match')) + '</p>');
  }
  function galCard(x, i) {
    var ui = S.ui, inst = ui.skins.indexOf(x.id) >= 0, on = ui.skin === x.id, up = G.upd[x.id], tooNew = galTooNew(x), busy = G.busy === x.id;
    var m = (ui.skins_meta || {})[x.id], same = inst && m && m.source === 'gallery' && !up;
    var b = function (act, key, cls, hk) { return '<button type="button" class="small' + (cls ? ' ' + cls : '') + '" data-act="' + act + '" data-id="' + esc(x.id) + '"' + (G.busy ? ' disabled' : '') + (i === 0 && hk ? ' data-help="' + hk + '"' : '') + '>' + esc(t(busy && cls ? 'gal.working' : key)) + '</button>'; };
    var btns = tooNew ? '<span class="muted">' + esc(t('gal.spec_newer')) + '</span>'
      : b('gal-pv', 'gal.preview', '', 'help.skins.gal_preview') + (up ? b('gal-up', 'gal.update', 'primary', 'help.skins.update') : on ? '' : same ? b('gal-use', 'gal.apply', 'primary', 'help.skins.gal_apply') : b('gal-add', 'gal.apply', 'primary', 'help.skins.gal_apply'));
    var badge = function (k, c) { return '<span class="tag' + (c ? ' ' + c : '') + '">' + esc(t(k)) + '</span>'; };
    var img = x.preview ? '<img src="' + esc(x.preview) + '" alt="" loading="lazy" decoding="async" width="1200" height="750">' : '';
    return '<div class="gcard' + (on ? ' on' : '') + '">' +
      (tooNew ? '<div class="gshot">' + img + '</div>' : '<button type="button" class="gshot" data-act="gal-pv" data-id="' + esc(x.id) + '" aria-label="' + esc(t('gal.preview')) + '">' + img + '</button>') +
      '<div class="gbody"><p class="gname"><b>' + esc(pick(x.name) || x.id) + '</b> ' +
      (on ? badge('skin.current', 'main') : inst ? badge('gal.installed') : '') + (up ? badge('gal.new_ver', 'new') : '') + '</p>' +
      '<p class="g1">' + esc(pick(x.description)) + '</p>' +
      '<p class="muted g1">' + esc(t('gal.f.' + x.mode)) + (x.author ? ' · ' + esc(t('gal.by', { author: x.author })) : '') + ' · v' + esc(x.version) + '</p>' +
      '<p class="row">' + btns + '</p></div></div>';
  }
  // 설치(+ 바로 적용). apply=false 는 업데이트(쓰는 스킨은 그대로)
  function galInstall(id, apply) {
    var inst = S.ui.skins.indexOf(id) >= 0, m = (S.ui.skins_meta || {})[id], over = inst && !(m && m.source === 'gallery');
    if (over && !confirm(t('gal.overwrite', { name: id }))) return;
    G.busy = id; galRefresh(); pvBusy(true);
    var body = { id: id, apply: apply }; if (over) body.overwrite = true;
    api('POST', '/api/admin/skins/install', body).then(function (ui) {
      S.ui = ui; galCalc(); pvClose();
      var v = ui.installed && ui.installed.version;
      toast(apply ? t('gal.applied', { name: galName(id) }) : t('gal.updated', { name: galName(id), version: v || '' }));
    }).catch(function (e) { fail(e); if (e && e.code === 'err.gallery.not_found') pvClose(); galGone(e); }).then(function () { G.busy = ''; pvBusy(false); render(); });
  }
  // 미리보기 창: 저장하지 않고 서버가 그린 HTML 을 sandbox iframe 에 (스크립트만 허용, 같은 출처·쿠키 접근 없음)
  function pvOpen(id) {
    var x = galItem(id); if (!x) return;
    var box = $('gpv');
    if (!box) { box = document.createElement('div'); box.id = 'gpv'; box.className = 'gpv'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); document.body.appendChild(box); }
    G.pv = { id: id, m: G.pv ? G.pv.m : 'd' };
    var seg = function (v, k) { return '<button type="button" class="' + (G.pv.m === v ? 'on' : '') + '" data-act="gal-pvm" data-v="' + v + '">' + esc(t(k)) + '</button>'; };
    box.innerHTML = '<div class="gpv-in"><div class="row gpv-top"><b class="grow">' + esc(pick(x.name) || x.id) + '</b><span class="seg" data-help="help.skins.pv_mode">' + seg('d', 'gal.desktop') + seg('m', 'gal.phone') + '</span></div>' +
      '<div class="gpv-frame' + (G.pv.m === 'm' ? ' m' : '') + '" id="gpv-frame"><p class="muted">' + esc(t('gal.pv_loading')) + '</p></div>' +
      '<p class="muted">' + esc(t('gal.pv_note')) + '</p><p class="row gpv-act">' +
      (G.upd[id] ? '<button type="button" class="primary" data-act="gal-up" data-id="' + esc(id) + '" data-help="help.skins.update">' + esc(t('gal.update')) + '</button>'
        : S.ui.skin === id ? '' : '<button type="button" class="primary" data-act="gal-pv-apply" data-id="' + esc(id) + '" data-help="help.skins.gal_apply">' + esc(t('gal.apply_this')) + '</button>') +
      '<button type="button" data-act="gal-pv-close">' + esc(t('gal.close')) + '</button></p></div>';
    box.hidden = false;
    api('POST', '/api/admin/skins/preview', { id: id }).then(function (r) {
      var fr = $('gpv-frame'); if (!fr || !G.pv || G.pv.id !== id) return;
      var f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');   // allow-same-origin 없음 → 관리 화면 쿠키·저장소에 닿지 않음
      f.setAttribute('referrerpolicy', 'no-referrer');
      f.title = t('gal.preview');
      f.srcdoc = r.html;
      fr.innerHTML = ''; fr.appendChild(f);
    }).catch(function (e) { var fr = $('gpv-frame'); if (fr) fr.innerHTML = '<p class="msg err">' + esc(AML.errText(e)) + '</p>'; galGone(e); });
  }
  function pvMode(v) { if (!G.pv) return; G.pv.m = v; var fr = $('gpv-frame'); if (fr) fr.classList.toggle('m', v === 'm');
    Array.prototype.forEach.call(document.querySelectorAll('#gpv .seg button'), function (b) { b.className = b.getAttribute('data-v') === v ? 'on' : ''; }); }
  function pvBusy(on) { Array.prototype.forEach.call(document.querySelectorAll('#gpv .gpv-act button'), function (b) { b.disabled = on; }); }
  function pvClose() { var box = $('gpv'); if (box) { box.hidden = true; box.innerHTML = ''; } G.pv = null; }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && G.pv) pvClose(); });
  function submitSkin() {
    var name = val('s-name'), file = $('s-file').files[0], msg = $('s-msg');
    if (!/^[a-z0-9_-]{1,32}$/.test(name)) { msg.className = 'msg err'; msg.textContent = t('err.skin.name_invalid'); return; }
    if (!file) return;
    $('s-submit').disabled = true;
    file.text().then(function (html) { return api('PUT', '/api/admin/skins/' + encodeURIComponent(name), html, 'text/html; charset=utf-8'); })
      .then(function (ui) { S.ui = ui; toast(t('admin.saved')); render(); })
      .catch(function (e) { if ($('s-msg')) { $('s-msg').className = 'msg err'; $('s-msg').textContent = AML.errText(e); } })
      .then(function () { if ($('s-submit')) $('s-submit').disabled = false; });
  }

  // ── B-4. 사이트 정보 + 가상 아티스트 + 관리자 계정 + 도움말 ────────────────────
  function renderSite() {
    var s = S.state.site, acc = S.state.account || {};
    var langs = Object.keys(AML.LANGS);
    if (s.default_lang && langs.indexOf(s.default_lang) < 0) langs.push(s.default_lang);
    var artists = s.artists.map(function (n, i) {
      return '<li class="row"><span class="grow">' + esc(n) + '</span><button type="button" class="small danger" data-act="artist-del" data-i="' + i + '"' + (i === 0 ? ' data-help="help.site.artist_del"' : '') + '>' + esc(t('track.delete')) + '</button></li>';
    }).join('');
    var max = S.state.config.max_artists || 20;
    return siteImagesCard() +   // (11-18 형) 배너·프로필 그림을 맨 위에
      '<section class="card"><h2 data-help="help.site.info">' + esc(t('admin.tab.site')) + '</h2><form id="site-form">' +
      '<div class="grid3"><div><label for="si-name" data-help="help.site.name">' + esc(t('site.field.name')) + '</label><input id="si-name" type="text" maxlength="40" required value="' + esc(s.name || '') + '"></div>' +
      '<div><label for="si-artist" data-help="help.site.artist">' + esc(t('site.field.artist')) + '</label><input id="si-artist" type="text" maxlength="40" required value="' + esc(s.artist_name || '') + '"></div>' +
      '<div><label for="si-lang" data-help="help.site.lang">' + esc(t('site.field.lang')) + '</label><select id="si-lang">' + langs.map(function (l) {
        return '<option value="' + esc(l) + '"' + (l === (s.default_lang || 'en') ? ' selected' : '') + '>' + esc(AML.LANGS[l] || l) + ' (' + esc(l) + ')</option>';
      }).join('') + '</select></div></div>' +
      '<p class="notice" role="note" style="margin:8px 0 4px">⚠ ' + esc(t('name.warn')) + '</p>' +   // M-7 유명인 이름 경고
      '<label for="si-desc" data-help="help.site.desc">' + esc(t('site.field.description')) + '</label><textarea id="si-desc" rows="2" maxlength="200">' + esc(s.description || '') + '</textarea>' +
      countryField(s.country || '') +   // 3-24 활동하는 나라 (aimusiclist Artists 나라별 순위)
      '<label for="si-footer" data-help="help.site.footer">' + esc(t('site.field.footer')) + '</label><input id="si-footer" type="text" maxlength="200" value="' + esc(s.footer || '') + '" placeholder="' + esc('© {year} ' + (s.name || '')) + '">' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('site.footer.help')) + '</p>' +
      extBox('site', s.ext, 'se') +   // 3-8 사이트 단위 추가 정보
      '<p class="row"><button class="primary" data-help="help.site.save">' + esc(t('site.save')) + '</button><span id="si-msg" class="msg"></span></p></form></section>' +
      '<section class="card" id="sns-card">' + snsCard() + '</section>' +
      '<section class="card" id="plays-card">' + playsCardInner() + '</section>' +   // 3-14 재생 횟수
      '<section class="card" id="likes-card">' + likesCardInner() + '</section>' +   // 3-18 좋아요 버튼
      '<section class="card" id="add-card">' + addCardInner() + '</section>' +   // 3-25 + aimusiclist 담기 버튼
      '<section class="card" id="games-card">' + gamesCardInner() + '</section>' +   // (GAME-1) 🎮 게임 보이기
      '<section class="card" id="bgm-card">' + bgmCardInner() + '</section>' +   // (BGM-SEARCH 3.78.0) 영상 배경음악 사용 허락
      '<section class="card" id="seo-card">' + seoCardInner() + '</section>' +   // 3-27 검색에 보이기 · Google Search Console
      '<section class="card"><p class="muted" style="margin:0">' + esc(t('ads2.moved')) + ' <a href="#ads">' + esc(t('admin.tab.ads')) + ' →</a></p></section>' +   // (ADS-2) 애드센스는 [광고] 탭으로
      '<section class="card" id="fields-card">' + fieldsCard() + '</section>' +   // 3-8 [Update fields]

      '<section class="card"><h2 data-help="help.site.artists">' + esc(t('artist.title')) + ' (' + s.artists.length + '/' + max + ')</h2><p class="muted">' + esc(t('artist.help', { name: s.name || '' })) + '</p>' +
      (artists ? '<ul style="list-style:none;padding:0;margin:0 0 8px">' + artists + '</ul>' : '') +
      '<form id="artist-form" class="row"><input id="ar-name" class="grow" type="text" maxlength="60" placeholder="' + esc(t('artist.placeholder')) + '"' + (s.artists.length >= max ? ' disabled' : '') + '>' +
      '<button class="primary" data-help="help.site.artist_add"' + (s.artists.length >= max ? ' disabled' : '') + '>' + esc(t('artist.add')) + '</button></form><p id="ar-msg" class="msg err"></p></section>' +

      '<section class="card"><h2 data-help="help.site.account">' + esc(t('account.title')) + '</h2>' +
      '<p class="muted">' + esc(t('php.account.current', { email: acc.email || '-' })) + '</p>' +   // M-5: Cloudflare 계정·사용량 키는 아래 [사용량 보기] 카드로
      '<form id="account-form" novalidate><div class="grid3">' +
      (isMm() ? '' : '<div><label for="ac-email" data-help="help.site.account_email">' + esc(t('account.new_email')) + '</label><input id="ac-email" type="email" maxlength="254" placeholder="' + esc(acc.email || '') + '"></div>') +
      '<div><label for="ac-pw" data-help="help.site.account_pw">' + esc(t('account.new_password')) + '</label><input id="ac-pw" type="password" autocomplete="new-password" maxlength="200"></div>' +
      '<div><label for="ac-pw2" data-help="help.site.account_pw2">' + esc(t('account.new_password2')) + '</label><input id="ac-pw2" type="password" autocomplete="new-password" maxlength="200"></div>' +   // M-7
      '</div>' +
      '<label for="ac-cur" data-help="help.site.account_cur">' + esc(t('account.current_password')) + '</label><input id="ac-cur" type="password" autocomplete="current-password" maxlength="200" required>' +
      '<p class="row" style="margin-top:12px"><button class="primary" data-help="help.site.account_save">' + esc(t('account.save')) + '</button><span id="ac-msg" class="msg"></span></p></form>' +
      (isMm() ? '<p class="muted">' + esc(t('mm.account.email_note', { portal: mmInfo().portal || '' })) + '</p>' : '') +
      '<details class="guide"><summary data-help="help.site.forgot">' + esc(t('help.forgot.title')) + '</summary><ol>' + forgotHtml() + '</ol></details></section>' +
      (isMm() ? storageCard() : '') + (phpDisk() ? '' : tokenCard()) + (isMm() ? mmCard() : '');
  }
  // M-5 B: 사용량 키 카드 (비밀번호 칸과 따로). 넣어 둔 키는 가려서 보여 주고 [바꾸기]. 저장해도 로그아웃되지 않는다.
  var USAGE_SVG = '<svg class="shot" viewBox="0 0 460 188" role="img" aria-label="Create Token: aml-usage, Account · Account Analytics · Read, Account · Account Settings · Read">' +
    '<rect class="fr" x="1" y="1" width="458" height="186" rx="10"/><text class="tb big" x="16" y="30">Create Token</text>' +
    '<rect class="row" x="16" y="42" width="428" height="18" rx="5"/><text class="tb" x="24" y="55">Token name</text><rect class="box" x="24" y="66" width="170" height="20" rx="5"/><text class="t" x="32" y="80">aml-usage</text>' +
    '<rect class="ring" x="18" y="62" width="182" height="28" rx="8"/><circle class="nb" cx="18" cy="62" r="9"/><text class="nbt" x="18" y="65.6" text-anchor="middle">1</text>' +
    '<rect class="row" x="16" y="100" width="428" height="18" rx="5"/><text class="tb" x="24" y="113">Permissions</text>' +
    [0, 1].map(function (i) { var y = 126 + i * 26; return '<rect class="box" x="24" y="' + y + '" width="62" height="20" rx="5"/><text class="t" x="30" y="' + (y + 14) + '">Account ⇕</text><rect class="box" x="92" y="' + y + '" width="200" height="20" rx="5"/><text class="tb" x="98" y="' + (y + 14) + '">' + (i ? 'Account Settings' : 'Account Analytics') + '</text><rect class="box" x="298" y="' + y + '" width="110" height="20" rx="5"/><text class="tb" x="304" y="' + (y + 14) + '">Read ⇕</text>'; }).join('') +
    '<rect class="ring" x="18" y="121" width="396" height="56" rx="8"/><circle class="nb" cx="18" cy="121" r="9"/><text class="nbt" x="18" y="124.6" text-anchor="middle">2</text></svg>';
  function tokenCard() {
    var acc = S.state.account || {}, set = acc.cf_set && !S.tokEdit;
    // 안내 글은 포털 [사용량 키 만드는 방법]과 같은 문장 (**굵게**·[[Cloudflare 화면 이름]])
    var rich = function (k, p) { return esc(t(k, p)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[\[(.+?)\]\]/g, '<b class="ui">$1</b>'); };
    var steps = '<li>' + rich('tok.g1') + ' <a class="btn small primary" target="_blank" rel="noopener noreferrer" href="' + esc(TOKEN_URL) + '" data-help="help.site.token_open">' + esc(t('tok.open')) + ' ↗</a></li>' +
      '<li>' + rich('tok.g2') + USAGE_SVG + '<span class="muted">' + rich('tok.g2b') + '</span></li><li>' + rich('tok.g3') + '</li><li>' + rich('tok.g4', { save: t('tok.save') }) + '</li><li class="muted">' + rich('tok.g5') + '</li>';
    return '<section class="card" id="token-card"><h2 data-help="help.site.token">' + esc(t('tok.title')) + '</h2><p class="muted">' + esc(t('tok.lead')) + '</p>' +
      (acc.r2_account ? '<p style="margin:8px 0 2px">' + esc(t('tok.acct', { id: acc.r2_account })) + '</p>' : acc.cf_account ? '<p style="margin:8px 0 2px">' + esc(t('tok.acct_name', { account: acc.cf_account })) + '</p>' : '') +
      '<p class="muted" style="margin:2px 0 10px">' + esc(t('tok.same')) + '</p>' +
      (acc.cf_other ? '<p class="msg err" style="margin:0 0 10px">' + esc(t('tok.other')) + '</p>' : '') +
      (set ? '<p class="row"><span class="tok-set">✓ ' + esc(t('tok.set', { hint: acc.cf_hint || '••••••••' })) + '</span><button type="button" class="small" data-act="tok-change" data-help="help.site.token_change">' + esc(t('tok.change')) + '</button></p>'
        : '<form id="token-form" novalidate autocomplete="off"><label for="tk-in" data-help="help.site.token_input">' + esc(t('tok.label')) + '</label><div class="row"><input id="tk-in" name="aml-usage-key" class="grow masked" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" data-lpignore="true" data-1p-ignore maxlength="200">' +
          '<button class="primary" data-help="help.site.token_save">' + esc(t('tok.save')) + '</button>' + (acc.cf_set ? '<button type="button" data-act="tok-cancel">' + esc(t('tok.cancel')) + '</button>' : '') + '</div>' +
          '<div id="tk-accid-box" hidden><label for="tk-accid" data-help="help.site.token_account_id">' + esc(t('account.account_id')) + '</label><input id="tk-accid" type="text" maxlength="32" spellcheck="false" autocomplete="off" placeholder="0123456789abcdef0123456789abcdef">' +
          '<p class="muted" style="margin:4px 0 0">' + esc(t('setup.account_id_help')) + '</p></div><p id="tk-msg" class="msg" role="status"></p></form>') +
      '<details class="guide"' + (acc.cf_set ? '' : ' open') + '><summary data-help="help.site.token_howto">' + esc(t('tok.howto')) + '</summary><ol>' + steps + '</ol></details></section>';
  }
  function submitToken() {
    var tok = val('tk-in'), msg = $('tk-msg');
    if (!tok) { $('tk-in').focus(); return; }
    var body = { cf_token: tok };
    if ($('tk-accid-box') && !$('tk-accid-box').hidden && val('tk-accid')) body.account_id = val('tk-accid').toLowerCase();
    msg.className = 'msg'; msg.textContent = t('admin.loading');
    api('POST', '/api/admin/account', body).then(function () {
      S.tokEdit = false; toast(t('tok.saved'));
      return reload().then(function () { S.usage = null; loadUsage(true); });
    }).catch(function (e) {
      if (e && /^err\.cf\.(no_account|account_id_)/.test(e.code || '') && $('tk-accid-box')) $('tk-accid-box').hidden = false;
      if ($('tk-msg')) { $('tk-msg').className = 'msg err'; $('tk-msg').textContent = AML.errText(e); }
    });
  }
  // [연결하기]·포털의 [사용량 키 칸 열기](#token): 사이트 정보 탭의 사용량 키 칸으로
  function goToken() {
    S.tab = 'site'; S.tokEdit = !(S.state.account && S.state.account.cf_set) ? false : S.tokEdit;
    if (location.hash !== '#site') { history.replaceState(null, '', '#site'); }
    render();
    var c = $('token-card'); if (!c) return;
    c.scrollIntoView({ block: 'start', behavior: 'smooth' });
    var i = $('tk-in'); if (i) setTimeout(function () { i.focus({ preventScroll: true }); }, 300);
  }
  // 조율11 meshmelo: 곡 저장소(R2) 보기 + [저장소 바꾸기] → 포털의 저장소 바꾸기 화면(#r2). 바꾸는 안내·시험은 포털 한 곳에서
  function storageCard() {
    var acc = S.state.account || {}, m = mmInfo();
    return '<section class="card" id="r2-card"><h2 data-help="help.site.mm_r2">' + esc(t('mm.r2.title')) + '</h2><p class="muted">' + esc(t('mm.r2.help')) + '</p>' +
      (acc.r2_bucket || acc.r2_account ? '<p>' + esc(t('mm.r2.where', { bucket: acc.r2_bucket || '—', id: acc.r2_account || '—' })) + '</p>' : '') +
      '<p class="row"><a class="btn small primary" href="' + esc((m.portal || '') + '/#r2') + '" target="_blank" rel="noopener" data-help="help.site.mm_r2_change">' + esc(t('mm.r2.change')) + ' ↗</a></p>' +
      '<p class="muted">' + esc(t('mm.r2.note')) + '</p></section>';
  }
  // M-2 meshmelo: 내보내기·사이트 지우기 (떠날 수 있게). 파일은 아티스트 R2 에 그대로 남는다.
  function mmCard() {
    var m = mmInfo();
    return '<section class="card" id="mm-card"><h2 data-help="help.site.mm_card">' + esc(t('mm.card.title')) + '</h2><p class="muted">' + esc(t('mm.card.help')) + '</p>' +
      '<p class="row"><button type="button" class="primary" data-act="mm-export" data-help="help.site.mm_export">' + esc(t('mm.export')) + '</button>' +
      '<a class="btn small" href="' + esc(m.portal || '') + '/" target="_blank" rel="noopener">' + esc(t('mm.portal')) + ' ↗</a></p>' +
      '<p class="muted">' + esc(t('mm.export_note')) + '</p>' +
      '<details class="guide"><summary data-help="help.site.mm_delete">' + esc(t('mm.delete')) + '</summary><p>' + esc(t('mm.delete_help', { name: m.name || '' })) + '</p>' +
      '<form id="mm-delete-form" novalidate><label for="mm-del-name" data-help="help.site.mm_delete_name">' + esc(t('mm.delete_name', { name: m.name || '' })) + '</label>' +
      '<input id="mm-del-name" type="text" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="40" placeholder="' + esc(m.name || '') + '">' +   // (11-19) 크롬이 아래 비밀번호 칸 때문에 이 칸을 아이디로 보고 이메일을 채우던 문제 → 저장된 아이디를 넣지 않는 칸으로
      '<label for="mm-del-pw">' + esc(t('account.current_password')) + '</label><input id="mm-del-pw" type="password" autocomplete="current-password" maxlength="200">' +
      '<p class="row"><button class="danger" data-help="help.site.mm_delete_btn">' + esc(t('mm.delete_button')) + '</button><span id="mm-del-msg" class="msg"></span></p></form></details></section>';
  }
  function mmExport(btn) {
    btn.disabled = true;
    fetch('/api/admin/mm/export', { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw (j && j.error) || {}; });
      var name = ((r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'aml-export.zip';
      return r.blob().then(function (b) {
        var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        toast(t('mm.exported'));
      });
    }).catch(fail).then(function () { btn.disabled = false; });
  }
  function mmDelete() {
    var m = mmInfo(), msg = $('mm-del-msg');
    if (val('mm-del-name') !== m.name) { msg.className = 'msg err'; msg.textContent = t('err.mm.confirm_name', { name: m.name }); return; }
    if (!confirm(t('mm.delete_confirm', { name: m.name }))) return;
    msg.className = 'msg'; msg.textContent = t('admin.loading');
    api('POST', '/api/admin/mm/delete', { password: $('mm-del-pw').value, confirm: val('mm-del-name') }).then(function (r) {
      location.href = (r.portal || m.portal || '/') + '/';
    }).catch(function (e) { msg.className = 'msg err'; msg.textContent = AML.errText(e); });
  }
  // 3-6 상단 배너·프로필 이미지 (누르면 바로 저장)
  function siteImagesCard() {
    var s = S.state.site, b = s.banner;
    return '<section class="card"><h2 data-help="help.site.images">' + esc(t('site.images.title')) + '</h2>' +
      '<h3 data-help="help.site.banner">' + esc(t('site.banner.title')) + '</h3><p class="muted" style="margin:0 0 6px">' + esc(t('site.banner.help')) + '</p>' +
      (b && b.v ? '<img class="banner-prev" src="/b?v=' + esc(b.v) + '" alt="" width="' + (b.w | 0) + '" height="' + (b.h | 0) + '">' : '<p class="muted">' + esc(t('site.image.none')) + '</p>') +
      '<p class="row"><button type="button" class="small" data-act="site-img" data-kind="banner" data-help="help.site.image_choose">' + esc(t('site.image.choose')) + '</button>' +
      (b && b.v ? '<button type="button" class="small danger" data-act="site-img-del" data-kind="banner" data-help="help.site.image_delete">' + esc(t('site.image.delete')) + '</button>' : '') + '</p>' +
      '<h3 data-help="help.site.profile">' + esc(t('site.profile.title')) + '</h3><div class="row">' +
      (s.profile_v ? '<img class="profile-prev" src="/p?v=' + esc(s.profile_v) + '" alt="" width="96" height="96">' : '<span class="profile-prev"></span>') +
      '<span class="grow muted">' + esc(t('site.profile.help')) + '</span></div>' +
      '<p class="row"><button type="button" class="small" data-act="site-img" data-kind="profile" data-help="help.site.image_choose">' + esc(t('site.image.choose')) + '</button>' +
      (s.profile_v ? '<button type="button" class="small danger" data-act="site-img-del" data-kind="profile" data-help="help.site.image_delete">' + esc(t('site.image.delete')) + '</button>' : '') + '</p></section>';
  }
  // 3-6 구글 애드센스: 코드 붙여넣기 없이 ID만. 광고 코드·ads.txt 는 사이트가 만든다. 관리 화면에는 광고가 나오지 않는다.
  function adsCard() {
    var a = S.state.site.ads || {}, dm = S.state.domain || {};
    var base = String(dm.public || dm.origin || location.origin).replace(/\/+$/, '');   // (11-18) ads.txt 도 방문자 주소({아이디}.aimusiclist.com·내 도메인)로
    return '<section class="card"><h2 data-help="help.site.ads">' + esc(t('ads.title')) + '</h2>' +
      (dm.workers_dev ? '<p class="notice">' + esc(t('ads.need_domain')) + ' <a href="#domain">' + esc(t('admin.tab.domain')) + ' →</a></p>' : '') +
      '<p class="muted">' + esc(t('ads.help')) + '</p>' +
      '<form id="ads-form" novalidate><div class="grid3">' +
      '<div><label for="ad-client" data-help="help.site.ads_client">' + esc(t('ads.client')) + '</label><input id="ad-client" type="text" maxlength="23" spellcheck="false" placeholder="ca-pub-0000000000000000" value="' + esc(a.client || '') + '"></div>' +
      '<div><label for="ad-top" data-help="help.site.ads_top">' + esc(t('ads.slot_top')) + '</label><input id="ad-top" type="text" inputmode="numeric" maxlength="20" placeholder="1234567890" value="' + esc(a.top || '') + '"></div>' +
      '<div><label for="ad-left" data-help="help.site.ads_left">' + esc(t('ads.slot_left')) + '</label><input id="ad-left" type="text" inputmode="numeric" maxlength="20" placeholder="1234567890" value="' + esc(a.left || '') + '"></div></div>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('ads.left_note')) + '</p>' +
      '<label class="check" data-help="help.site.ads_on"><input type="checkbox" id="ad-on"' + (a.on ? ' checked' : '') + '> <b>' + esc(t('ads.on')) + '</b></label>' +
      '<p class="row" style="margin-top:10px"><button class="primary" data-help="help.site.ads_save">' + esc(t('ads.save')) + '</button><span id="ad-msg" class="msg"></span></p></form>' +
      '<p class="muted" data-help="help.site.ads_txt">' + esc(t('ads.adstxt')) + ' <a href="' + esc(base + '/ads.txt') + '" target="_blank" rel="noopener">' + esc(base + '/ads.txt') + '</a></p></section>';
  }
  function submitAds() {
    var msg = $('ad-msg');
    var body = { client: val('ad-client'), top: val('ad-top'), left: val('ad-left'), on: $('ad-on').checked };
    if (body.client && !/^ca-pub-\d{16}$/.test(body.client)) { msg.className = 'msg err'; msg.textContent = t('err.ads.client'); return; }
    if ((body.top && !/^\d{6,20}$/.test(body.top)) || (body.left && !/^\d{6,20}$/.test(body.left))) { msg.className = 'msg err'; msg.textContent = t('err.ads.slot'); return; }
    if (body.on && !body.client) { msg.className = 'msg err'; msg.textContent = t('err.ads.client'); return; }
    var geo = AML.adminAds && AML.adminAds.geoValue ? AML.adminAds.geoValue() : null;   // (ADS-3) 보여 줄 나라
    if (geo === false) { msg.className = 'msg err'; msg.textContent = t('ads3.geo.need'); return; }
    if (geo) body.geo = geo;
    api('PUT', '/api/admin/site', { ads: body }).then(function () { toast(t(body.on ? 'ads.saved_on' : 'ads.saved_off')); return reload(); }).catch(fail);
  }
  function uploadSiteImage(kind, blob, color) {
    return api('PUT', '/api/admin/site/' + kind, blob, { type: 'image/webp', headers: { 'X-Aml-Color': color || '' } }).then(function () { toast(t('admin.saved')); return reload(); });
  }
  // 3-24 활동하는 나라: 나라 이름은 이 브라우저가 화면 언어로 (Intl.DisplayNames), 목록 = /_app/countries.json. 기본 비움
  function countryName(code) {
    try { var dn = new Intl.DisplayNames([AML.lang, 'en'], { type: 'region' }); return dn.of(code) || code; } catch (e) { return code; }
  }
  function countryField(cur) {
    var list = (S.countries || []).map(function (c) { return { c: c, n: countryName(c) }; });
    if (cur && !list.some(function (x) { return x.c === cur; })) list.push({ c: cur, n: cur });
    list.sort(function (a, b) { return a.n.localeCompare(b.n, AML.lang); });
    return '<div class="grid3"><div><label for="si-country" data-help="help.site.country">' + esc(t('site.country.label')) + '</label><select id="si-country"><option value="">' + esc(t('site.country.none')) + '</option>' +
      list.map(function (x) { return '<option value="' + esc(x.c) + '"' + (x.c === cur ? ' selected' : '') + '>' + esc(x.n) + '</option>'; }).join('') + '</select></div><div></div><div></div></div>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('site.country.help')) + '</p>';
  }
  function submitSite() {
    var body = { name: val('si-name'), artist_name: val('si-artist'), description: val('si-desc'), default_lang: val('si-lang'), footer: val('si-footer') };
    if ($('si-country')) body.country = val('si-country') || null;   // 3-24
    var xr = readExt('site', 'se');   // 3-8
    if (xr.err) { var m = $('si-msg'); m.className = 'msg err'; m.textContent = xr.err; return; }
    if (hasExt(xr.ext)) body.ext = xr.ext;
    api('PUT', '/api/admin/site', body)
      .then(function () { toast(t('admin.saved')); return reload(); }).catch(function (e) { var m = $('si-msg'); if (m) { m.className = 'msg err'; m.textContent = AML.errText(e); } else fail(e); });
  }
  // 3-8 확장 항목 목록 상태 + [Update fields] (바로 받기, 1분에 1번)
  function fieldsCard() {
    var f = S.state.fields || {}, doc = f.doc;
    var n = doc ? doc.fields.filter(function (x) { return x.status !== 'deprecated'; }).length : 0;
    var line = doc ? t('fields.version', { v: doc.version, n: n, time: f.ok_at ? fmtClock(f.ok_at) : '-' })
      : (f.error && f.error.code === 'err.fields.none' ? t('fields.none') : t('fields.never'));
    var err = f.error && f.error.code !== 'err.fields.none' ? '<p class="msg err">' + esc(t('fields.failed', { reason: AML.errText(f.error) })) + '</p>' : '';
    return '<h2 data-help="help.site.fields">' + esc(t('fields.title')) + '</h2><p class="muted">' + esc(t('fields.help')) + '</p>' +
      '<p>' + esc(line) + '</p>' + err +
      '<p class="row"><button type="button" class="small" data-act="fields-update" data-help="help.site.fields_update">' + esc(t('fields.update')) + '</button><span id="fields-msg" class="msg"></span></p>';
  }
  function fieldsUpdate(btn) {
    btn.disabled = true;
    var msg = $('fields-msg'); msg.className = 'msg'; msg.textContent = t('admin.loading');
    var show = function (cls, text) { var m = $('fields-msg'); if (m) { m.className = 'msg ' + cls; m.textContent = text; } };
    api('POST', '/api/admin/fields').then(function (r) {
      var e = r.result && r.result.error;
      // 목록이 바뀌었으면 화면 전체를 다시 그린다(업로드·사이트 정보의 "추가 정보" 칸이 바뀜)
      var done = r.result && r.result.changed ? reload() : Promise.resolve().then(function () {
        S.state.fields = normFields(r.fields); S.state.app = r.app || S.state.app;
        var c = $('fields-card'); if (c) c.innerHTML = fieldsCard();
        renderVerNote();
      });
      return done.then(function () {
        if (e && e.code !== 'err.fields.none') show('err', t('fields.failed', { reason: AML.errText(e) }));
        else show('ok', r.result && r.result.changed ? t('fields.updated', { v: r.result.version }) : (S.state.fields.doc ? t('fields.same') : t('fields.none')));
      });
    }).catch(function (e) { show('err', AML.errText(e)); })
      .then(function () { if (btn.isConnected) btn.disabled = false; });
  }

  function saveArtists(list) {
    return api('PUT', '/api/admin/site', { artists: list }).then(function () { toast(t('admin.saved')); return reload(); });
  }
  function submitArtist() {
    var name = val('ar-name'), msg = $('ar-msg'), list = S.state.site.artists.slice();
    if (!name) return;
    if (name === S.state.site.name || list.indexOf(name) >= 0) { msg.textContent = t('artist.duplicate'); return; }
    list.push(name);
    saveArtists(list).catch(function (e) { if ($('ar-msg')) $('ar-msg').textContent = AML.errText(e); });
  }
  function submitAccount() {
    var body = { current_password: $('ac-cur').value };
    var email = val('ac-email'), pw = $('ac-pw').value, msg = $('ac-msg');
    if (email) body.email = email;
    if (pw) {
      if (pw.length < 6) { msg.className = 'msg err'; msg.textContent = t('err.setup.password_short', { min: 6 }); return; }
      if (pw !== $('ac-pw2').value) { msg.className = 'msg err'; msg.textContent = t('err.setup.password_mismatch'); return; }   // M-7 다시 입력
      body.new_password = pw; body.new_password2 = $('ac-pw2').value;
    }
    if (!email && !pw) return;   // M-5: 사용량 키는 [사용량 보기] 카드에서 따로 저장
    msg.className = 'msg'; msg.textContent = t('admin.loading');
    api('POST', '/api/admin/account', body).then(function () {
      toast(t('admin.saved'));
      return reload();
    }).catch(function (e) {
      if ($('ac-msg')) { $('ac-msg').className = 'msg err'; $('ac-msg').textContent = AML.errText(e); }
    });
  }

  // ── 3-7 SNS: 1~5번 큰 5개 고정 칸(주소만) + 다른 SNS 최대 5칸(종류 고르기·순서·삭제). 칸을 벗어나면 바로 저장. ──
  // 저장 값: PUT /api/admin/site {socials:[{key,url}]} — 빈 칸은 보내지 않는다. 서버가 큰 5개 → 다른 SNS 순서로 정리.
  function socialOf(key) { return S.socials.filter(function (x) { return x.key === key; })[0]; }
  function socialName(key) { var k = 'social.' + key, v = t(k); var x = socialOf(key); return v !== k ? v : (x ? x.name : key); }
  function socialUrlOk(key, url) {
    var x = socialOf(key), u;
    url = String(url || '').trim();
    if (!x || !url || Array.from(url).length > S.socialMaxUrl || /[\s<>"'`\\]/.test(url)) return '';
    try { u = new URL(url); } catch (e) { return ''; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
    var h = u.hostname.toLowerCase();
    return x.hosts.some(function (p) { return p.indexOf('*.') === 0 ? (h.length > p.length - 1 && h.slice(-(p.length - 1)) === p.slice(1)) : h === p; }) ? u.href : '';
  }
  function snsErrText(key, url) {
    var x = socialOf(key) || { name: key, hosts: [''] };
    if (Array.from(String(url)).length > S.socialMaxUrl) return t('err.social.too_long', { name: socialName(key), max: S.socialMaxUrl });
    return t('err.social.url', { name: socialName(key), example: 'https://' + x.hosts[0].replace(/^\*\./, 'name.') + '/…' });
  }
  function snsDraft() {
    if (S.sns) return S.sns;
    var saved = {}, more = [];
    (S.state.site.socials || []).forEach(function (x) {
      var so = socialOf(x.key); if (!so) return;
      if (so.big) saved[x.key] = x.url; else more.push({ key: x.key, url: x.url, saved: x.url, err: '' });
    });
    var big = S.socials.filter(function (x) { return x.big; }).map(function (x) { return { key: x.key, url: saved[x.key] || '', saved: saved[x.key] || '', err: '' }; });
    S.sns = { big: big, more: more };
    return S.sns;
  }
  function icon(key) {
    var x = socialOf(key);
    return '<svg class="sicon" aria-hidden="true" focusable="false"><use href="' + SPRITE + '#' + esc((x && x.icon) || 'link') + '"></use></svg>';
  }
  function snsCard() {
    if (!S.socials.length) return '<h2 data-help="help.site.sns">' + esc(t('sns.title')) + '</h2><p class="muted">' + esc(t('err.network')) + '</p>';
    var d = snsDraft(), used = {};
    d.big.forEach(function (r) { used[r.key] = true; });
    d.more.forEach(function (r) { if (r.key) used[r.key] = true; });
    var row = function (r, i, big) {
      var id = big ? 'snsb-' + r.key : 'snsm-' + i;
      var head = big
        ? '<span class="sns-name">' + icon(r.key) + '<b>' + esc(socialName(r.key)) + '</b></span>'
        : '<span class="sns-name">' + icon(r.key) + '<select id="' + id + '-k" data-sns-key="' + i + '" aria-label="SNS">' +
            '<option value="">' + esc(t('sns.choose')) + '</option>' +
            S.socials.filter(function (x) { return !x.big && (x.key === r.key || !used[x.key]); }).map(function (x) {
              return '<option value="' + esc(x.key) + '"' + (x.key === r.key ? ' selected' : '') + '>' + esc(socialName(x.key)) + '</option>';
            }).join('') + '</select></span>';
      var tools = big ? '' : '<span class="row sns-tools"' + (i === 0 ? ' data-help="help.site.sns_tools"' : '') + '>' +
        '<button type="button" class="small" data-act="sns-up" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + '>' + esc(t('album.up')) + '</button>' +
        '<button type="button" class="small" data-act="sns-down" data-i="' + i + '"' + (i === d.more.length - 1 ? ' disabled' : '') + '>' + esc(t('album.down')) + '</button>' +
        '<button type="button" class="small danger" data-act="sns-del" data-i="' + i + '">' + esc(t('album.remove')) + '</button></span>';
      return '<li class="sns-row' + (r.err ? ' bad' : '') + '">' + head +
        '<input id="' + id + '" type="url" inputmode="url" spellcheck="false" autocomplete="off" maxlength="' + S.socialMaxUrl + '" placeholder="https://…" value="' + esc(r.url) + '" ' +
          (big ? 'data-sns-big="' + esc(r.key) + '"' : 'data-sns-more="' + i + '"') + (big || r.key ? '' : ' disabled') + ' aria-label="' + esc(socialName(r.key || '')) + '">' + tools +
        '<p class="msg err sns-err" role="alert"' + (r.err ? '' : ' hidden') + '>' + esc(r.err) + '</p></li>';
    };
    var any = (S.state.site.socials || []).length;
    return '<h2 data-help="help.site.sns">' + esc(t('sns.title')) + '</h2><p class="muted">' + esc(t('sns.help')) + '</p>' +
      '<ol class="sns">' + d.big.map(function (r) { return row(r, 0, true); }).join('') + '</ol>' +
      '<h3 data-help="help.site.sns_more">' + esc(t('sns.more', { max: S.socialMax })) + '</h3>' +
      (d.more.length ? '<ol class="sns" start="6">' + d.more.map(function (r, i) { return row(r, i, false); }).join('') + '</ol>' : '') +
      '<p class="row"><button type="button" class="small" data-act="sns-add" data-help="help.site.sns_add"' + (d.more.length >= S.socialMax ? ' disabled' : '') + '>' + esc(t('sns.add')) + '</button>' +
      (any ? '<a class="small" href="/#/links" target="_blank" rel="noopener" data-help="help.site.sns_view">' + esc(t('sns.view')) + ' ↗</a>' : '') +
      '<span id="sns-msg" class="msg"></span></p>';
  }
  function snsRedraw() { var c = $('sns-card'); if (c) c.innerHTML = snsCard(); }
  // 저장할 목록: 각 칸의 "마지막으로 맞았던 주소"(틀린 칸은 이전 값 그대로)
  function snsSave() {
    var d = snsDraft();
    var list = d.big.filter(function (r) { return r.saved; }).map(function (r) { return { key: r.key, url: r.saved }; })
      .concat(d.more.filter(function (r) { return r.key && r.saved; }).map(function (r) { return { key: r.key, url: r.saved }; }));
    return api('PUT', '/api/admin/site', { socials: list }).then(function (res) {
      S.state.site.socials = (res.site && res.site.socials) || [];
      toast(t('sns.saved'));
    }).catch(function (e) {
      var key = e && e.params && e.params.key;
      var r = key && (d.big.concat(d.more)).filter(function (x) { return x.key === key; })[0];
      if (r) { r.err = AML.errText(e); snsRedraw(); } else fail(e);
    });
  }
  // 칸 하나가 바뀌었을 때: 검사 → 맞으면 저장, 틀리면 그 칸에 오류 문구(저장 안 함)
  function snsChanged(r) {
    var url = String(r.url || '').trim();
    r.url = url;
    if (!url) { r.err = ''; if (r.saved) { r.saved = ''; snsRedraw(); return snsSave(); } snsRedraw(); return; }
    if (!r.key) { snsRedraw(); return; }
    var ok = socialUrlOk(r.key, url);
    if (!ok) { r.err = snsErrText(r.key, url); snsRedraw(); return; }
    r.err = ''; r.url = ok;
    var changed = ok !== r.saved; r.saved = ok;
    snsRedraw();
    if (changed) return snsSave();
  }

  // ── 3-6 방명록 관리: 켜기/끄기, 글 지우기 (꺼져 있어도 지난 글을 볼 수 있다) ─────────────────────
  function renderGuestbook() {
    // (GB-MODE 3.66.0) 누구나 / 회원만 / 비공개 — 비공개 = 예전 「끄기」(guestbook false), 회원만 = gb_mode 'members'
    var on = S.state.site.guestbook !== false, mode = !on ? 'off' : (S.state.site.gb_mode === 'members' ? 'members' : 'open');
    var opt = function (v, key) {
      return '<label class="check" style="display:block;margin:4px 0"><input type="radio" name="gb-mode" value="' + v + '" data-act="gb-mode"' + (mode === v ? ' checked' : '') + '> ' + esc(t(key)) + '</label>';
    };
    return '<section class="card"><h2 data-help="help.guestbook.title">' + esc(t('admin.tab.guestbook')) + '</h2>' +
      (S.state.gb_remote ? '<p class="msg warn" role="status">' + esc(t('gbadmin.remote')) + '</p>' : '') +
      '<fieldset style="border:0;padding:0;margin:0" data-help="help.guestbook.on"><legend><b>' + esc(t('gbadmin.mode')) + '</b></legend>' +
      opt('open', 'gbadmin.mode_open') + opt('members', 'gbadmin.mode_members') + opt('off', 'gbadmin.mode_off') + '</fieldset>' +
      '<p class="muted">' + esc(t('gbadmin.help')) + '</p></section>' +
      '<section class="card"><h2 id="gb-head" data-help="help.guestbook.list">' + esc(t('gbadmin.list')) + '</h2><div id="gb-list"><p class="muted">' + esc(t('admin.loading')) + '</p></div>' +
      '<p class="row" id="gb-pager"></p></section>';
  }
  function loadGb(page) {
    api('GET', '/api/admin/gb?page=' + (page | 0 || 1)).then(function (d) {
      S.gbPage = d.page;
      var box = $('gb-list'); if (!box) return;
      $('gb-head').textContent = t('gbadmin.list') + ' (' + d.total + ')';
      box.innerHTML = d.posts.length ? '<table><tbody>' + d.posts.map(function (p, i) {
        var tr = p.track ? trackById(p.track) : null;
        // (GB-PASS 3.63.0) 회원 글(사진·「회원」) · 비밀글 표시(주인은 내용까지) · 주인 답글 칸
        var av = p.mv ? (p.a ? '<img src="' + esc(p.a) + '" alt="" width="24" height="24" loading="lazy" referrerpolicy="no-referrer" style="width:24px;height:24px;border-radius:50%;object-fit:cover;vertical-align:-7px;margin-right:6px">' : '') : '';
        return '<tr><td>' + av + '<b>' + esc(p.name) + '</b>' + (p.mv ? ' <span class="tag"' + (i === 0 ? ' data-help="help.guestbook.member"' : '') + '>' + esc(t(p.ar ? 'gb.artist' : 'gbadmin.member')) + '</span>' : '') +
          (p.secret ? ' <span class="tag">🔒 ' + esc(t('gbadmin.secret')) + '</span>' : '') + ' <span class="muted">' + esc(fmtClock(p.at)) + (p.edited_at ? ' · <span title="' + esc(fmtClock(p.edited_at)) + '">' + esc(t('gb.edited')) + '</span>' : '') + '</span>' +
          (p.track ? ' <span class="tag">♪ ' + esc(tr ? tr.title : t('gb.deleted_song')) + '</span>' : '') +
          '<div class="gb-text">' + esc(p.text) + '</div>' +
          '<div class="gb-reply" style="margin-top:8px;padding-left:12px;border-left:2px solid var(--line, #ddd)">' +
            '<textarea rows="2" maxlength="500" data-gb-reply="' + esc(p.id) + '" placeholder="' + esc(t('gbadmin.reply_ph')) + '" aria-label="' + esc(t('gbadmin.reply')) + '" style="width:100%;box-sizing:border-box">' + esc(p.reply && p.reply.text ? p.reply.text : '') + '</textarea>' +
            '<div class="row" style="margin-top:4px;gap:8px"><button type="button" class="small" data-act="gb-reply" data-id="' + esc(p.id) + '"' + (i === 0 ? ' data-help="help.guestbook.reply"' : '') + '>' + esc(t(p.reply && p.reply.text ? 'gbadmin.reply_save' : 'gbadmin.reply')) + '</button>' +
            (p.reply && p.reply.text ? '<span class="muted">' + esc(t('gbadmin.reply_at', { at: fmtClock(p.reply.at) })) + '</span>' : '') + '</div></div></td>' +
          '<td style="width:1%;white-space:nowrap;vertical-align:top"><button type="button" class="small danger" data-act="gb-del" data-id="' + esc(p.id) + '"' + (i === 0 ? ' data-help="help.guestbook.delete"' : '') + '>' + esc(t('track.delete')) + '</button></td></tr>';
      }).join('') + '</tbody></table>' : '<p class="muted">' + esc(t('gb.empty')) + '</p>';
      Array.prototype.forEach.call(box.querySelectorAll('img[src]'), function (im) { im.addEventListener('error', function () { im.remove(); }, { once: true }); });   // (GB-PASS) 못 읽는 프로필 사진은 빼기
      $('gb-pager').innerHTML = d.pages > 1 ? '<button type="button" class="small" data-act="gb-page" data-i="' + (d.page - 1) + '"' + (d.page <= 1 ? ' disabled' : '') + '>' + esc(t('gb.prev')) + '</button>' +
        '<span class="muted">' + d.page + ' / ' + d.pages + '</span>' +
        '<button type="button" class="small" data-act="gb-page" data-i="' + (d.page + 1) + '"' + (d.page >= d.pages ? ' disabled' : '') + '>' + esc(t('gb.next')) + '</button>' : '';
    }).catch(fail);
  }

  // ── 3-6 내 도메인: 단계별 안내 → 입력 → 그 주소로 이 사이트가 열리는지 확인 → aimusiclist 주소 변경 ──────
  var DOMAIN_STEPS = ['domain.step.1', 'domain.step.2', 'domain.step.3', 'domain.step.4', 'domain.step.5', 'domain.step.6'];
  var PHP_DOMAIN_STEPS = ['php.domain.step.1', 'php.domain.step.2', 'php.domain.step.3', 'php.domain.step.4', 'php.domain.step.5'];   // P-1
  // (SUB) 내 주소 {아이디}.aimusiclist.com — 처음엔 무작위, 30일에 한 번 바꿀 수 있음
  function renderHandle() {
    var h = S.handle;
    if (h === undefined) { S.handle = null; api('GET', '/api/admin/handle').then(function (r) { S.handle = r; if (S.tab === 'domain') render(); }).catch(function () { S.handle = { ok: false }; if (S.tab === 'domain') render(); }); }
    if (!h) return '<section class="card" id="handle-card"><h2>' + esc(t('handle.title')) + '</h2><p class="muted">…</p></section>';
    if (!h.handle) return '<section class="card" id="handle-card"><h2>' + esc(t('handle.title')) + '</h2><p class="muted">' + esc(t('handle.not_yet')) + '</p></section>';
    var u = 'https://' + h.handle + '.aimusiclist.com';
    return '<section class="card" id="handle-card"><h2>' + esc(t('handle.title')) + '</h2>' +
      '<p class="big-url"><a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(u.replace('https://', '')) + '</a></p>' +
      '<p class="muted">' + esc(t('handle.desc')) + '</p>' + (h.live ? '' : '<p class="notice">' + esc(t('handle.soon')) + '</p>') +
      '<form id="handle-form" novalidate><label for="hd-input">' + esc(t('handle.new')) + '</label>' +
      '<div class="row hd-row"><input id="hd-input" class="grow" type="text" spellcheck="false" autocomplete="off" autocapitalize="none" maxlength="30" value="' + esc(h.handle) + '"' + (h.next_change ? ' disabled' : '') + '><span class="muted">.aimusiclist.com</span>' +
      '<button class="primary" id="hd-submit"' + (h.next_change ? ' disabled' : '') + '>' + esc(t('handle.change')) + '</button></div>' +
      '<p id="hd-msg" class="msg" role="status">' + esc(h.next_change ? t('handle.next', { time: new Date(h.next_change).toLocaleString() }) : t('handle.rule')) + '</p></form></section>';
  }
  var hdTimer = 0;
  function checkHandle(v) {
    clearTimeout(hdTimer);
    var msg = $('hd-msg'); if (!msg) return;
    v = String(v || '').trim().toLowerCase();
    if (!v || (S.handle && v === S.handle.handle)) { msg.className = 'msg'; msg.textContent = t('handle.rule'); return; }
    hdTimer = setTimeout(function () {
      api('GET', '/api/admin/handle?h=' + encodeURIComponent(v)).then(function (r) {
        var m = $('hd-msg'); if (!m || !r.check || r.check.handle !== String(($('hd-input') || {}).value || '').trim().toLowerCase()) return;
        m.className = 'msg ' + (r.check.free ? 'ok' : 'err');
        m.textContent = r.check.free ? t('handle.free', { url: r.check.handle + '.aimusiclist.com' }) : t('handle.err.' + String(r.check.code || '').replace(/^handle\.err\.|^err\.name\./, ''));
      }).catch(function () {});
    }, 350);
  }
  function submitHandle() {
    var msg = $('hd-msg'), btn = $('hd-submit'), v = String(val('hd-input') || '').trim().toLowerCase();
    if (!v || !S.handle || v === S.handle.handle) return;
    if (!confirm(t('handle.confirm', { url: v + '.aimusiclist.com' }))) return;
    btn.disabled = true; msg.className = 'msg'; msg.textContent = '…';
    api('POST', '/api/admin/handle', { handle: v }).then(function (r) {
      S.handle = r; render();
      var m = $('hd-msg'); if (m) { m.className = 'msg ok'; m.textContent = t('handle.done', { url: r.handle + '.aimusiclist.com' }); }
    }).catch(function (e) {
      var code = e && e.code ? String(e.code).replace(/^handle\.err\.|^err\.name\./, '') : '';
      var m = $('hd-msg'); if (m) { m.className = 'msg err'; m.textContent = code && AML.strings.en['handle.err.' + code] != null ? t('handle.err.' + code, e.params || {}) : AML.errText(e); }
      if ($('hd-submit')) $('hd-submit').disabled = false;
    });
  }

  // PS-1 지금 내 사이트 주소: {아이디}.aimusiclist.com 이 열려 있으면 그 주소
  function myUrl(dm) {
    var h = S.handle;
    if (h && h.handle && h.live) return 'https://' + h.handle + '.aimusiclist.com';
    return dm.public || dm.origin || location.origin;   // (11-18) 아이디 주소를 이미 알면 그 주소
  }
  function renderDomain() {
    var dm = S.state.domain || {};
    if (isMm()) return renderHandle() + '<section class="card"><h2 data-help="help.domain.mm">' + esc(t('admin.tab.domain')) + '</h2><p>' + esc(t('domain.current', { url: myUrl(dm) })) + '</p>' +   // M-2
      '<p class="notice">' + esc(t('mm.domain.later')) + '</p></section>';
    var now = dm.domain
      ? '<p class="ok-line">✓ ' + esc(t('domain.connected', { domain: dm.domain })) + '</p><p class="muted">' + esc(tp('domain.redirect_note')) + '</p>'
      : '<p>' + esc(t('domain.current', { url: myUrl(dm) })) + '</p>' + (dm.workers_dev ? '<p class="muted">' + esc(t('domain.why')) + '</p>' : '');
    return renderHandle() + '<section class="card"><h2 data-help="help.domain.title">' + esc(t('admin.tab.domain')) + '</h2>' + now +
      (dm.from_env ? '<p class="notice">' + esc(t('domain.env')) + '</p>' : '') +
      '<details class="guide"' + (dm.domain ? '' : ' open') + '><summary data-help="help.domain.guide">' + esc(t('domain.guide.title')) + '</summary><ol>' +
        (isPhp() ? PHP_DOMAIN_STEPS : DOMAIN_STEPS).map(function (k) { return '<li>' + esc(t(k, { worker: workerLabel() })) + '</li>'; }).join('') +
        '</ol><p class="muted">' + esc(tp('domain.guide.note')) + '</p></details>' +
      '<form id="domain-form" novalidate><label for="dm-input" data-help="help.domain.input">' + esc(t('domain.input')) + '</label>' +
      '<div class="row"><input id="dm-input" class="grow" type="text" inputmode="url" spellcheck="false" autocomplete="off" placeholder="mymusic.com" value="' + esc(dm.domain ? dm.domain.replace(/^https:\/\//, '') : '') + '"' + (dm.from_env ? ' disabled' : '') + '>' +
      '<button class="primary" id="dm-submit" data-help="help.domain.connect"' + (dm.from_env ? ' disabled' : '') + '>' + esc(t('domain.connect')) + '</button></div>' +
      '<p id="dm-msg" class="msg" role="status"></p></form></section>';
  }
  // 3-7: 실제 Worker 이름 (접속 주소 이름.계정.workers.dev 의 첫 부분). 모르면 "내 Worker(사이트 이름)"
  function workerLabel() { var w = S.state && S.state.domain && S.state.domain.worker; return w || t('domain.worker_unknown'); }
  function submitDomain() {
    var msg = $('dm-msg'), btn = $('dm-submit'), v = val('dm-input');
    if (!v) return;
    btn.disabled = true; msg.className = 'msg'; msg.textContent = t('domain.checking');
    api('POST', '/api/admin/domain', { domain: v }).then(function (r) {
      S.state.domain = r.domain;
      render();
      var m = $('dm-msg'); if (!m) return;
      m.className = 'msg ok';
      m.textContent = r.unchanged ? t('domain.unchanged') : t(r.aimusiclist === 'changed' ? 'domain.done' : 'domain.done_local', { domain: r.domain.domain });
    }).catch(function (e) {
      if (e && e.code) e = { code: e.code, params: Object.assign({ worker: workerLabel() }, e.params || {}) };
      if (e && e.code && isPhp() && AML.strings.en['php.' + e.code] != null) e = { code: 'php.' + e.code, params: e.params };   // P-1 호스팅 안내 문장
      var m = $('dm-msg'); if (m) { m.className = 'msg err'; m.textContent = AML.errText(e); }
    }).then(function () { if ($('dm-submit')) $('dm-submit').disabled = false; });
  }

  // ── 이벤트 (한 곳에서 처리) ──────────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    // 3-23 흐린(막힌) 공개 스위치를 누르면 이유를 알려 준다 (휴대폰 포함)
    var lk = e.target.closest('label.sw[data-lock]');
    if (lk && lk.querySelector('input:disabled')) { e.preventDefault(); toast(t(lk.getAttribute('data-lock'))); return; }
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act'), id = el.getAttribute('data-id');
    var d = S.albumDraft;
    switch (act) {
      case 'logout': api('POST', '/api/auth/logout').catch(function () {}).then(function () { toLogin(''); }); break;
      case 'usage-refresh': el.disabled = true; loadUsage(true); break;
      case 'token-go': goToken(); break;   // M-5
      case 'tok-change': S.tokEdit = true; render(); goToken(); break;
      case 'tok-cancel': S.tokEdit = false; render(); goToken(); break;
      case 'php-update': phpUpdate(el); break;   // P-1
      case 'mm-export': mmExport(el); break;     // M-2
      case 'mm-help': mmHelp(el); break;         // 2-F
      case 'aml-retry': amlRetry(el); break;
      case 'upguide-close': upGuide(false); break;   // 3-23
      case 'upguide-open': upGuide(true); break;
      case 'aml-track': toggleTrackAml(el, id); break;
      case 'plays-pub': togglePlaysPub(el); break;   // 3-14
      case 'likes-toggle': toggleLikes(el); break;   // 3-18
      case 'add-toggle': toggleAdd(el); break;   // 3-25
      case 'games-toggle': toggleGames(el); break;   // (GAME-1)
      case 'bgm-toggle': toggleBgm(el); break;   // (BGM-SEARCH)
      case 'seo-toggle': toggleSeo(el); break;   // 3-27
      case 'seo-copy': seoCopy(el); break;   // 3-27
      case 'bulk-plays': bulkPlays(el); break;       // 3-14
      case 'bulk-move': bulkMove(el); break;         // 11-16 meshmelo 곡 보내기
      case 'aml-album': toggleAlbumAml(el, id); break;
      case 'pub-never': try { localStorage.setItem('aml_pub_tip', '1'); } catch (e) { /* 이번만 */ }   // 3-11 (아래로 이어짐)
      case 'pub-close': S.pubTip = 2; $('pub-tip').remove(); break;
      case 'vis2-close': vis2Close('vis2'); break;   // (VIS-2)
      case 'terms-close': vis2Close('terms'); break;
      case 'preview': preview(id, el); break;
      case 'track-edit': keepUploadInputs(); S.editTrack = id; render(); window.scrollTo(0, 0); break;
      case 'track-cancel': S.editTrack = null; render(); break;
      case 'track-del': {
        var tr = trackById(id);
        var last = S.state.albums.filter(function (a) { return a.track_ids.length === 1 && a.track_ids[0] === id; });   // (RSV) 마지막 곡이면 앨범도 함께 지워짐
        if (confirm(t('track.delete.confirm', { title: tr.title }) + (last.length ? '\n\n' + t('track.delete.last_album', { album: last.map(function (a) { return a.title; }).join(', ') }) : ''))) {
          api('DELETE', '/api/admin/tracks/' + encodeURIComponent(id)).then(function () { toast(t('admin.saved')); return reload(); }).catch(fail);
        }
        break;
      }
      case 'ai-paste': aiPaste(el.getAttribute('data-p')); break;   // 3-22
      case 'up-start': if ($('up-after')) $('up-after').hidden = true; runUpload(false); break;
      case 'up-retry': runUpload(true); break;
      case 'up-clear': S.up.items = []; $('up-msg').textContent = ''; renderQueue(); break;
      case 'up-remove': S.up.items.splice(+el.getAttribute('data-i'), 1); renderQueue(); break;
      case 'uf-all': ufAll(+el.getAttribute('data-i'), el.getAttribute('data-k')); break;   // 3-24
      case 'uf-go': ufGo(+el.getAttribute('data-i'), el.getAttribute('data-k')); break;
      case 't-page': S.tPage = +el.getAttribute('data-i') || 1; filterTracks(); { var tt = $('t-table'); if (tt) tt.scrollIntoView({ block: 'start' }); } break;
      case 'alb-new': S.albumDraft = albDraftOf(null); render(); break;
      case 'alb-edit': {
        var a = S.state.albums.filter(function (x) { return x.id === id; })[0];
        S.albumDraft = albDraftOf(a); render(); window.scrollTo(0, 0); break;
      }
      case 'alb-cancel': S.albumDraft = null; render(); break;
      case 'ap-sel': apSel(el, e.shiftKey); break;   // 3-24 곡 고르기 (Shift+클릭 = 범위)
      case 'ap-more': case 'ap-all': case 'ap-add': case 'ap-recent': case 'ap-clear': apAct(act, el); break;
      case 'alb-up': case 'alb-down': case 'alb-rm': {
        var i = +el.getAttribute('data-i'), ids = d.track_ids;
        if (act === 'alb-rm') ids.splice(i, 1);
        else { var j = act === 'alb-up' ? i - 1 : i + 1; var tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp; }
        apMsg(''); apRedraw(act === 'alb-rm' ? null : 'right');
        var nb = document.querySelector('#ap-picked [data-act="' + act + '"][data-i="' + (act === 'alb-up' ? i - 1 : act === 'alb-down' ? i + 1 : Math.min(i, ids.length - 1)) + '"]');
        if (nb && !nb.disabled) nb.focus();   // 키보드로 계속 옮길 수 있게
        break;
      }
      case 'alb-del': {
        var al = S.state.albums.filter(function (x) { return x.id === id; })[0];
        if (confirm(t('album.delete.confirm', { title: al.title }))) {
          api('DELETE', '/api/admin/albums/' + encodeURIComponent(id)).then(reload).catch(fail);
        }
        break;
      }
      case 'artist-del': {
        var list = S.state.site.artists.slice(), k = +el.getAttribute('data-i');
        if (confirm(t('artist.delete.confirm', { name: list[k] }))) { list.splice(k, 1); saveArtists(list).catch(fail); }
        break;
      }
      // 3-6
      case 'imged-save': if (ed) saveImgEditor(el); break;
      case 'imged-cancel': closeImgEditor(); break;
      case 'crop-apply': if (cr) cropApply(el); break;                                              // 3-9 프로필 자르기
      case 'crop-rotate': if (cr) { cr.rot = (cr.rot + 1) % 4; cr.ox = 0; cr.oy = 0; crSoon(); } break;
      case 'crop-zoom': if (cr) crZoom(cr.z * (+el.getAttribute('data-d') > 0 ? 1.15 : 1 / 1.15)); break;
      case 'profile-go':
        S.tab = 'site'; if (location.hash !== '#site') location.hash = '#site'; else render();
        pickImage('profile', function (blob, color) { return uploadSiteImage('profile', blob, color); });
        break;
      case 'timg-pick': {
        var tid = S.editTrack;
        pickImage('track', function (blob, big) {
          // 3-16: 큰 그림(있으면)을 먼저 올리고 → 작은 그림에 그 표시(X-Aml-Large)를 붙여 한 번에 반영. 큰 그림이 실패해도 작은 그림은 저장된다.
          var base = '/api/admin/tracks/' + encodeURIComponent(tid) + '/image';
          var first = big ? api('PUT', base + '?s=l', big, 'image/webp').then(function (r) { return (r.large && r.large.v) || ''; }, function () { return ''; }) : Promise.resolve('');
          return first.then(function (v) { return api('PUT', base, blob, { type: 'image/webp', headers: { 'X-Aml-Large': v } }); }).then(function (r) { mediaDone(r); });
        });
        break;
      }
      case 'timg-reset':
        api('DELETE', '/api/admin/tracks/' + encodeURIComponent(S.editTrack) + '/image').then(function (r) { mediaDone(r, t('track.image.reset_done')); }).catch(mediaFail);
        break;
      case 'pf-fill': promptFill(el); break;   // (PROMPT-2) 프롬프트로 채우기 (곡 편집 te · 업로드 파일마다 up)
      case 'tly-del':
        if (confirm(t('track.lyrics.delete_confirm'))) api('DELETE', '/api/admin/tracks/' + encodeURIComponent(S.editTrack) + '/lyrics').then(function (r) { mediaDone(r); }).catch(mediaFail);
        break;
      case 'cover-pick': keepAlbumInputs(); pickImage('cover', function (blob, big) { setCoverDraft(blob, big); }); break;
      case 'cover-undo': setCoverDraft(null); break;
      case 'cover-del':
        if (d && d.id && confirm(t('album.cover.delete_confirm'))) {
          api('DELETE', '/api/admin/albums/' + encodeURIComponent(d.id) + '/cover').then(function (r) {
            var al2 = S.state.albums.filter(function (x) { return x.id === d.id; })[0];
            if (al2) { al2.has_cover = false; al2.cover_v = ''; }
            if ($('a-cover-box')) $('a-cover-box').innerHTML = albumCoverBox(d);
            toast(t('admin.saved'));
          }).catch(fail);
        }
        break;
      case 'site-img': { var kind = el.getAttribute('data-kind'); pickImage(kind, function (blob, color) { return uploadSiteImage(kind, blob, color); }); break; }
      case 'site-img-del': {
        var k2 = el.getAttribute('data-kind');
        if (confirm(t('site.image.delete_confirm'))) api('DELETE', '/api/admin/site/' + k2).then(function () { toast(t('admin.saved')); return reload(); }).catch(fail);
        break;
      }
      case 'sw-open': {   // (CH-SWITCH) 아티스트 바꾸기 목록 — 처음 열 때만 /_app/switch.js
        var pop = $('sw-pop'); pop.hidden = !pop.hidden; el.setAttribute('aria-expanded', String(!pop.hidden));
        if (!pop.hidden) {
          var go = function () { if (!pop.firstChild) S.swCtl = AML.switcher.mount(pop, { tab: function () { return location.hash.slice(1) || S.tab; }, onSame: function () { pop.hidden = true; } }); if (S.swCtl) S.swCtl.focus(); };
          if (AML.switcher) go(); else { var sc = document.createElement('script'); sc.src = '/_app/switch.js?v=1'; sc.onload = go; document.head.appendChild(sc); }
        }
        break;
      }
      case 'gb-toggle':
        el.disabled = true;
        api('PUT', '/api/admin/site', { guestbook: el.checked }).then(function (r) { S.state.site.guestbook = r.site.guestbook; toast(t(el.checked ? 'gbadmin.saved_on' : 'gbadmin.saved_off')); })
          .catch(function (e) { el.checked = !el.checked; fail(e); }).then(function () { el.disabled = false; });
        break;
      case 'gb-mode': {   // (GB-MODE 3.66.0)
        var gv = el.value, prev = S.state.site.guestbook === false ? 'off' : (S.state.site.gb_mode === 'members' ? 'members' : 'open');
        var body = gv === 'off' ? { guestbook: false } : { guestbook: true, gb_mode: gv };
        var radios = document.querySelectorAll('input[name="gb-mode"]');
        Array.prototype.forEach.call(radios, function (x) { x.disabled = true; });
        api('PUT', '/api/admin/site', body).then(function (r) {
          S.state.site.guestbook = r.site.guestbook; S.state.site.gb_mode = r.site.gb_mode;
          toast(t(gv === 'off' ? 'gbadmin.saved_off' : gv === 'members' ? 'gbadmin.saved_members' : 'gbadmin.saved_on'));
        }).catch(function (e) { Array.prototype.forEach.call(radios, function (x) { x.checked = x.value === prev; }); fail(e); })
          .then(function () { Array.prototype.forEach.call(radios, function (x) { x.disabled = false; }); });
        break;
      }
      case 'gb-del':
        if (confirm(t('gbadmin.delete_confirm'))) api('DELETE', '/api/admin/gb/' + encodeURIComponent(id)).then(function () { toast(t('admin.saved')); loadGb(S.gbPage); }).catch(fail);
        break;
      case 'gb-page': loadGb(+el.getAttribute('data-i')); break;
      case 'gb-reply': {   // (GB-PASS) 주인 답글 (빈칸으로 저장 = 지우기)
        var ta = document.querySelector('textarea[data-gb-reply="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
        el.disabled = true;
        api('PUT', '/api/admin/gb/' + encodeURIComponent(id) + '/reply', { text: ta ? ta.value : '' })
          .then(function (r) { toast(t(r.post && r.post.reply ? 'gbadmin.reply_saved' : 'gbadmin.reply_removed')); loadGb(S.gbPage); }).catch(fail).then(function () { el.disabled = false; });
        break;
      }
      // 3-7 곡 언어 여러 곡
      case 'sel-track': if (el.checked) S.sel[id] = true; else delete S.sel[id]; updateBulk(); break;
      case 'sel-all': visibleIds().forEach(function (x) { if (el.checked) S.sel[x] = true; else delete S.sel[x]; });
        Array.prototype.forEach.call(document.querySelectorAll('#t-table input.sel'), function (c) { c.checked = !!S.sel[c.getAttribute('data-id')]; });
        updateBulk(); break;
      case 'bulk-apply': bulkApply(el); break;
      case 'bulk-ext-apply': bulkExtApply(el); break;   // 3-8
      case 'bulk-ai-apply': bulkAiApply(el); break;     // 3-20
      case 'ai-fill': aiFill(el); break;                // 3-20
      case 'fields-update': fieldsUpdate(el); break;    // 3-8
      case 'lang-fix': langFix(); break;
      case 'pubmin-go': pubMinGo(); break;   // 3-21
      // 3-7 SNS
      case 'sns-add': { var dd = snsDraft(); if (dd.more.length < S.socialMax) { dd.more.push({ key: '', url: '', saved: '', err: '' }); snsRedraw(); var k1 = $('snsm-' + (dd.more.length - 1) + '-k'); if (k1) k1.focus(); } break; }
      case 'sns-up': case 'sns-down': {
        var m = snsDraft().more, si = +el.getAttribute('data-i'), sj = act === 'sns-up' ? si - 1 : si + 1;
        if (sj < 0 || sj >= m.length) break;
        var tmp2 = m[si]; m[si] = m[sj]; m[sj] = tmp2; snsRedraw();
        if (m[si].saved || m[sj].saved) snsSave();
        break;
      }
      case 'sns-del': {
        var m2 = snsDraft().more, di = +el.getAttribute('data-i'), gone = m2.splice(di, 1)[0];
        snsRedraw(); if (gone && gone.saved) snsSave();
        break;
      }
      case 'viz-style': saveViz('style', el.getAttribute('data-v')); break;
      case 'viz-color': saveViz('color', el.getAttribute('data-v')); break;
      case 'skin-use': if (!vizSaving) useSkin(el.getAttribute('data-name')); break;
      // 3-10 스킨 둘러보기
      case 'skin-view': S.skinView = el.getAttribute('data-v'); if (S.skinView === 'gal' && !G.items && !G.err) galLoad().then(galRefresh); render(); break;
      case 'skin-revert': useSkin(S.ui.prev_skin, 'gal.reverted'); break;
      case 'gal-retry': G.err = false; G.items = null; render(); galLoad().then(galRefresh); break;   // 3-11: [새로 고침]도
      case 'gal-f': G.f = el.getAttribute('data-f'); render(); break;
      case 'gal-pv': pvOpen(el.getAttribute('data-id')); break;
      case 'gal-pvm': pvMode(el.getAttribute('data-v')); break;
      case 'gal-pv-close': pvClose(); break;
      case 'gal-add': case 'gal-pv-apply': {
        var gi = el.getAttribute('data-id'), gm = (S.ui.skins_meta || {})[gi];
        if (gm && gm.source === 'gallery' && !G.upd[gi]) { pvClose(); useSkin(gi, 'gal.applied'); } else galInstall(gi, true);
        break;
      }
      case 'gal-use': useSkin(el.getAttribute('data-id'), 'gal.applied'); break;
      case 'gal-up': galInstall(el.getAttribute('data-id'), false); break;
      case 'skin-del': {
        var n = el.getAttribute('data-name');
        if (confirm(t('skin.delete.confirm', { name: n }))) {
          api('DELETE', '/api/admin/skins/' + encodeURIComponent(n)).then(function (ui) { S.ui = ui; render(); }).catch(fail);
        }
        break;
      }
      default: if (AML.adminAct) AML.adminAct(act, el, S, api, render); // C(메뉴)의 버튼
    }
  });
  document.addEventListener('submit', function (e) {
    var id = e.target.id;
    if (id === 'setup-form' || id === 'login-form') return; // 아래에서 따로 처리
    e.preventDefault();
    if (id === 'track-form') submitTrackEdit();
    else if (id === 'album-form') submitAlbum();
    else if (id === 'skin-form') submitSkin();
    else if (id === 'site-form') submitSite();
    else if (id === 'artist-form') submitArtist();
    else if (id === 'account-form') submitAccount();
    else if (id === 'token-form') submitToken();   // M-5
    else if (id === 'gsv-form') submitGsv();   // 3-27
    else if (id === 'ads-form') submitAds();
    else if (id === 'domain-form') submitDomain();
    else if (id === 'handle-form') submitHandle();   // (SUB)
    else if (id === 'mm-delete-form') mmDelete();   // M-2
    else if (AML.adminSubmit) AML.adminSubmit(id, S, api, render);
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'hd-input') checkHandle(e.target.value);   // (SUB)
    if (e.target.id === 't-search') { S.q = e.target.value; S.tPage = 1; filterTracks(); }
  });
  document.addEventListener('change', function (e) {
    var tg = e.target;
    if (tg.id === 't-nolang') { S.onlyNoLang = tg.checked; S.tPage = 1; filterTracks(); updateBulk(); }
    if (tg.id === 'mmuse-notify') mmUseNotify(tg);   // M-6
    if (tg.id === 'bx-key') { S.bulkKey = tg.value; var bv = $('bx-val'); if (bv) bv.innerHTML = bulkExtValue(); var bw = $('bx-what'); if (bw) bw.textContent = bulkWhat(); }   // 3-8 · 3-24 설명 한 줄
    // 3-7 SNS 칸
    if (tg.hasAttribute && tg.hasAttribute('data-sns-big')) { var rb = snsDraft().big.filter(function (r) { return r.key === tg.getAttribute('data-sns-big'); })[0]; if (rb) { rb.url = tg.value; snsChanged(rb); } }
    if (tg.hasAttribute && tg.hasAttribute('data-sns-more')) { var rm = snsDraft().more[+tg.getAttribute('data-sns-more')]; if (rm) { rm.url = tg.value; snsChanged(rm); } }
    if (tg.hasAttribute && tg.hasAttribute('data-sns-key')) {
      var rk = snsDraft().more[+tg.getAttribute('data-sns-key')];
      if (rk) {
        var dup = tg.value && snsDraft().more.some(function (x) { return x !== rk && x.key === tg.value; });
        if (dup) { rk.err = t('err.social.duplicate', { name: socialName(tg.value) }); snsRedraw(); }
        else { var had = rk.saved; rk.key = tg.value; rk.saved = ''; rk.err = ''; if (rk.key && rk.url) snsChanged(rk); else { snsRedraw(); if (had) snsSave(); } }
      }
    }
    if (e.target.id === 'up-files') { addFiles(e.target.files); e.target.value = ''; }
    if (e.target.id === 'up-tags') {   // 3-23
      S.up.tags = e.target.checked;
      try { localStorage.setItem('aml_up_tags', S.up.tags ? '1' : '0'); } catch (x) { /* 이번만 */ }
      S.up.items.forEach(function (it) { if (!it.touched && ufOpen(it)) ufInit(it); });   // 3-24 손대지 않은 파일 칸만 다시 읽기
      keepUploadInputs(); render();
    }
    if (e.target.id === 't-lyrics' && e.target.files[0]) { uploadLyrics(e.target.files[0]); e.target.value = ''; }
  });
  // 드래그 앤 드롭 (#drop 칸에 파일을 끌어다 놓기)
  ['dragenter', 'dragover'].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      var drop = e.target.closest && e.target.closest('#drop');
      if (!drop) return;
      e.preventDefault(); drop.classList.add('over');
    });
  });
  document.addEventListener('dragleave', function (e) { var drop = e.target.closest && e.target.closest('#drop'); if (drop) drop.classList.remove('over'); });
  document.addEventListener('drop', function (e) {
    var drop = e.target.closest && e.target.closest('#drop');
    if (!drop) return;
    e.preventDefault(); drop.classList.remove('over');
    addFiles(e.dataTransfer && e.dataTransfer.files);
  });
  // 업로드 칸이 아닌 곳에 떨어뜨려 파일이 열리는 것을 막는다
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); });
  window.addEventListener('hashchange', function () { keepUploadInputs(); S.tab = location.hash.slice(1); render(); });

  // ── 관리자 만들기 (첫 설치) ──────────────────────────────────────────────────
  var tokenTimer = null, tokenOk = false, tokenSeq = 0;
  function tokenState(text, cls) { var el = $('su-token-state'); el.className = 'msg ' + (cls || ''); el.textContent = text; }
  // 토큰 입력 즉시 검사 (입력을 멈추고 0.6초 뒤)
  function checkSetupToken() {
    var token = val('su-token'), seq = ++tokenSeq;
    tokenOk = false;
    if (!token) { tokenState(''); return Promise.resolve(false); }
    tokenState(t('setup.token_checking'));
    var manual = !$('su-accid-box').hidden ? val('su-accid').toLowerCase() : '';
    return api('POST', '/api/setup/token-check', { token: token, account_id: S.setupAccount || manual || undefined }).then(function (r) {
      if (seq !== tokenSeq) return false;
      if (r.need_choice || (r.accounts && r.accounts.length > 1)) {
        var sel = $('su-acc');
        sel.innerHTML = (r.need_choice ? '<option value="">' + esc(t('track.field.choose')) + '</option>' : '') + r.accounts.map(function (a) {
          return '<option value="' + esc(a.id) + '"' + (r.account && r.account.id === a.id ? ' selected' : '') + '>' + esc(a.name || a.id) + '</option>';
        }).join('');
        $('su-acc-box').hidden = false;
        if (r.need_choice) { tokenState(t('setup.token_choose'), 'err'); return false; }
      }
      S.setupAccount = r.account.id;
      tokenOk = true;
      tokenState('✓ ' + t('setup.token_ok', { account: r.account.name || r.account.id }), 'ok');
      return true;
    }).catch(function (e) {
      if (seq !== tokenSeq) return false;
      // 3-7: 토큰이 계정 목록을 못 보면(Account Settings: Read 없음) 계정 ID 직접 입력 칸을 보여 준다
      if (e && /^err\.cf\.(no_account|account_id_)/.test(e.code || '')) $('su-accid-box').hidden = false;
      tokenState('✗ ' + AML.errText(e), 'err');
      return false;
    });
  }
  $('su-token').addEventListener('input', function () { clearTimeout(tokenTimer); S.setupAccount = ''; $('su-acc-box').hidden = true; tokenTimer = setTimeout(checkSetupToken, 600); });
  $('su-acc').addEventListener('change', function () { S.setupAccount = $('su-acc').value; checkSetupToken(); });
  $('su-accid').addEventListener('input', function () {
    clearTimeout(tokenTimer); tokenOk = false;
    var v = val('su-accid');
    if (/^[0-9a-fA-F]{32}$/.test(v)) tokenTimer = setTimeout(checkSetupToken, 300);
    else if (v) tokenState(t('err.cf.account_id_format'), 'err');
  });

  $('setup-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('su-msg'), btn = $('su-submit');
    var email = val('su-email'), pw = $('su-pw').value, pw2 = $('su-pw2').value;
    msg.textContent = '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = t('err.setup.email_invalid'); return; }
    if (pw.length < 6) { msg.textContent = t('err.setup.password_short', { min: 6 }); return; }
    if (pw !== pw2) { msg.textContent = t('err.setup.password_mismatch'); return; }
    if (!val('su-token')) { msg.textContent = t('err.cf.no_token'); return; }
    if (!$('su-age').checked) { msg.textContent = t('err.setup.age'); $('su-age').focus(); return; }   // (LAW, 형 11-19) 만 18세 이상 + 약관 동의
    btn.disabled = true;
    (tokenOk ? Promise.resolve(true) : checkSetupToken()).then(function (ok) {
      if (!ok) { msg.textContent = t('setup.token_needed'); return; }
      return api('POST', '/api/setup', {
        email: email, password: pw, password2: pw2, cf_token: val('su-token'),
        account_id: S.setupAccount || (!$('su-accid-box').hidden && val('su-accid').toLowerCase()) || undefined, legacy_token: $('su-legacy-box').hidden ? undefined : val('su-legacy'),
      }).then(function () {
        // 만든 뒤: 로그인된 상태로 관리 화면. 사이트 주소(/)는 이제 메인 화면이 보인다.
        if (location.pathname !== '/admin/') { location.replace('/admin/'); return; }
        start();
      });
    }).catch(function (err) { msg.textContent = AML.errText(err); })
      .then(function () { btn.disabled = false; });
  });

  // ── 로그인 ──────────────────────────────────────────────────────────────────
  function toLogin(message) {
    S.state = null; S.plays = null; clearTimeout(amlPoll); admFlag(false);
    if (location.pathname !== '/admin/') { location.replace('/admin/'); return; }
    show('login');
    $('login-msg').textContent = message || '';
  }
  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('login-submit'); btn.disabled = true; $('login-msg').textContent = '';
    api('POST', '/api/auth/login', { email: val('login-email'), password: $('login-pw').value, keep: !!($('login-keep') && $('login-keep').checked) })   // (CH-2a) 고르지 않으면 브라우저를 닫으면 로그아웃
      .then(function () { $('login-pw').value = ''; start(); })
      .catch(function (err) {
        var m = AML.errText(err);
        if (err && err.code === 'err.auth.wrong_login' && err.params && err.params.left != null) m += ' ' + t('auth.left', { n: err.params.left });
        $('login-msg').textContent = m;
      })
      .then(function () { btn.disabled = false; });
  });

  function start() {
    show('app');
    panel.innerHTML = '<p class="muted">' + esc(t('admin.loading')) + '</p>';
    Promise.all([api('GET', '/api/admin/state'), api('GET', '/api/admin/ui')])
      .then(function (r) { S.ui = r[1]; return Promise.all([loadGenres(), loadLists(), loadAiTools(), galLang()]).then(function () { return r; }); })
      .then(function (r) { S.state = normalizeState(r[0]); render(); admFlag(true); loadPlays(); loadMmUse();   // 3-14 · M-6
        galLoad().then(galRefresh); })   // 3-10: 스킨 새 버전 확인 — 목록은 이 브라우저가 직접, 실패해도 조용히
      .catch(function (e) { if (S.status && S.status.logged_in !== false) fail(e); });
  }

  // (CH-2a) 피씨판 [관리] → /admin/#pass=확인표 : 비밀번호 없이 관리 세션 (확인표는 주소에서 바로 지운다 — 기록·뒤로 가기에 남지 않게)
  function passFirst() {
    var m = /^#pass=([A-Za-z0-9_.-]{20,900})(&go=new)?$/.exec(location.hash || '');
    if (!m) return Promise.resolve(null);
    // (CH-SUB) aimusiclist [My sites] → [새 아티스트채널 만들기] = #pass=…&go=new → 들어가자마자 「내 사이트들」 탭의 새 사이트 칸
    var go = m[2] ? '#sites' : '';
    if (m[2]) S.msGoNew = true;
    try { history.replaceState(null, '', location.pathname + location.search + go); } catch (e) { location.hash = go.slice(1); }
    show('login'); $('login-msg').textContent = t('admin.pass.working');
    return api('POST', '/api/auth/pass', { token: m[1] }).then(function () { $('login-msg').textContent = ''; return null; },
      function (err) { return AML.errText(err); });
  }
  window.addEventListener('hashchange', function () { if (/^#pass=/.test(location.hash)) boot(); });   // 이미 열린 탭에서 같은 주소로 열 때
  // 시작: 관리자 있음/없음, 로그인 여부
  function boot() {
    var passErr = null;
    return passFirst().then(function (e) { passErr = e; return api('GET', '/api/auth/status'); }).then(function (st) {
      if (passErr) setTimeout(function () { if (!st.logged_in) $('login-msg').textContent = passErr; }, 0);
      S.status = st;
      if (st.server === 'php') {   // P-1
        if (!st.admin_exists) { location.replace('/install/'); return; }
        return galLang().then(function () { applyTexts(); return st; });
      }
      return st;
    }).then(function (st) {
      if (!st) return;
      if (!st.admin_exists) {
        $('su-legacy-box').hidden = !st.legacy_token_required;
        show('setup');
        galLang().then(function () { applyTexts($('setup')); });   // M-7 처음 설정 안내 두 줄(1분 기다리기·이름 경고)은 관리 전용 문장
      } else if (!st.logged_in) {
        if (location.pathname !== '/admin/') { location.replace('/admin/'); return; }
        show('login');
      } else {
        if (location.pathname !== '/admin/') { location.replace('/admin/'); return; }
        start();
      }
    }).catch(function (e) {
      show('login'); $('login-msg').textContent = AML.errText(e);
      if (e && e.code === 'err.site.closed') $('login-form').hidden = true;   // (WD-1) 닫힌 사이트: 로그인 칸 대신 안내만 (음악 파일은 남아 있음)
    });
  }

  AML.admin = { GV: GV, S: S, api: api, render: render, reload: reload, esc: esc, gName: gName, mainOptions: mainOptions, toast: toast, renameNote: renameNote, fail: fail, adsCard: function () { return adsCard(); },   // (ADS-2)
    fmtNum: fmtNum, fmtBytes: fmtBytes, fmtClock: fmtClock, isPhp: isPhp, isMm: isMm, tp: tp, loadUsage: loadUsage, artistName: artistName, loadPlays: loadPlays, drawTabs: function () { drawTabs(); } };   // 3-15 drawTabs   // 3-14 loadPlays   // 3-12 통계 탭이 쓴다

  // (STUDIO-WEB 3.68.0) [곡] [앨범] 화면(/_app/studio.js)이 쓰는 도우미
  //   처음 곡을 올릴 때 한 번: aimusiclist 계정 메일 인증 (UPLOAD-VERIFY — 확인 못 하면 막지 않음, 서버가 다시 확인)
  function ownerVerify() {
    if (S.up.ownerOk) return Promise.resolve(true);
    return api('POST', '/api/admin/owner-verify', {}).then(function (r) {
      if (!r || !r.need) { S.up.ownerOk = true; return true; }
      if (!confirm(t('upv.h') + '\n' + t('upv.p') + '\n\n' + t('upv.send') + '?')) return false;
      return api('POST', '/api/admin/owner-verify', { send: true }).then(function (x) {
        if (!x.need) { S.up.ownerOk = true; return true; }
        toast(x.sent === false ? t('upv.limit') : t('upv.sent', { email: x.email || '' }), x.sent === false);
        return false;
      }, function (e) { fail(e); return false; });
    }, function () { S.up.ownerOk = true; return true; });
  }
  if (AML.studio) AML.studio.init({ S: S, api: api, esc: esc, toast: toast, renameNote: renameNote, render: render, reload: reload, gName: gName, langName: langName, langLabel: langLabel,
    moodField: moodField, fLabel: fLabel, tagRead: tagRead, tagCx: tagCx, checkAudio: checkAudio, putAudio: putAudio, trackImgUrl: trackImgUrl,
    pickImage: pickImage, editImage: editImage, toWebp: toWebp, sIcon: sIcon, RIGHTS_KEY: RIGHTS_KEY, guideFile: guideFile, guidePage: guidePage, aiPick: aiPick,
    ownerVerify: ownerVerify, mergeTrack: function (dst, raw) { return mergeInto(dst, normTrack(raw)); }, mergeAlbum: function (dst, raw) { return mergeInto(dst, normAlbum(raw)); } });

  // ── 언어 (3-3): 저장값 → 브라우저 언어 → en ──────────────────────────────────
  AML.setLang(AML.pickLang('en')).then(function () {
    // 3-26 ? 도움말: 표시(data-help) 옆에 ? → 누르면 설명 창. 설명 글은 처음 누를 때 /_app/lang-help/{언어}.js 를 받는다 (docs/도움말_만들기.md)
    if (window.AMLHelp) AMLHelp.init({ base: '/_app/lang-help/', v: GV, lang: function () { return AML.lang; }, label: function () { var q = t('help.q'); return q === 'help.q' ? '?' : q; } });
    AML.langSelect($('lang-pick'), function () { keepUploadInputs(); applyTexts(); render(); if (S.state) renderUsage(); galLang().then(function () { if (S.state) render(); }); });
    applyTexts();
    boot();
  });
})();

/* ── C. 메뉴 만들기 ──────────────────────────────────────────────────────────────
 * 순서: ① 메인 장르(genres[].key) → ② 그 메인의 subs 중 세부 장르(선택) → ③ 메뉴 이름(선택)
 * 저장: 추가·수정·삭제·순서 변경마다 PUT /api/admin/menus {menus, etag} 로 전체를 바로 저장한다.
 * 방문자 화면: 곡의 장르 3개 중 하나라도 메뉴 키(세부를 골랐으면 세부, 아니면 메인)와 같으면 그 메뉴에 나온다.
 */
(function () {
  'use strict';
  var AML = window.AML, t = AML.t, A = AML.admin;
  var esc = A.esc, gName = A.gName, S = A.S;
  var edit = null; // 고치는 중인 메뉴 id (null = 새 메뉴)

  function $(id) { return document.getElementById(id); }
  function menus() { return (S.ui && S.ui.menus) || []; }
  function keyOf(m) { return m.sub || m.main; }
  function menuName(m) { return m.label || gName(keyOf(m)); }
  function newMenuId() { return 'm_' + Math.random().toString(36).slice(2, 10); }

  // 내 사이트에 보이는 곡 수 (음원이 있는 곡 모두 — 방문자 화면과 같은 규칙, 3-5)
  function publicCount(key) {
    return S.state.tracks.filter(function (x) { return x.has_audio && x.genres.indexOf(key) >= 0; }).length;
  }

  // 세부 장르 select: 고른 메인의 subs 만
  function subOptions(main, sel) {
    if (!main || !S.gIdx[main]) return '<option value="">' + esc(t('menu.choose_main_first')) + '</option>';
    return '<option value="">' + esc(t('menu.sub_all', { genre: gName(main) })) + '</option>' +
      S.gIdx[main].subs.map(function (k) {
        return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(gName(k)) + '</option>';
      }).join('');
  }

  function renderMenus() {
    var m = edit && menus().filter(function (x) { return x.id === edit; })[0];
    var main = m ? m.main : '', sub = m ? m.sub : '';
    var form = '<section class="card"><h2 data-help="help.menus.form">' + esc(t(m ? 'menu.edit' : 'menu.add')) + '</h2>' +
      '<p class="muted">' + esc(t('menu.help')) + '</p><form id="menu-form"><div class="grid3">' +
      '<div><label for="m-main" data-help="help.menus.main">' + esc(t('menu.step1')) + '</label><select id="m-main" required>' + A.mainOptions(main) + '</select></div>' +
      '<div><label for="m-sub" data-help="help.menus.sub">' + esc(t('menu.step2')) + '</label><select id="m-sub"' + (main ? '' : ' disabled') + '>' + subOptions(main, sub) + '</select></div>' +
      '<div><label for="m-label" data-help="help.menus.label">' + esc(t('menu.label')) + '</label><input id="m-label" type="text" maxlength="30" value="' + esc(m ? m.label : '') + '"' +
        ' placeholder="' + esc(main ? t('menu.label_hint', { genre: gName(sub || main) }) : '') + '"></div></div>' +
      '<p class="row"><button class="primary" id="m-submit" data-help="help.menus.save">' + esc(t('menu.save')) + '</button>' +
      (m ? '<button type="button" data-act="menu-cancel">' + esc(t('track.cancel')) + '</button>' : '') +
      '<span id="m-count" class="muted">' + (main ? esc(AML.tn('menu.count', publicCount(sub || main))) : '') + '</span>' +
      '<span id="m-msg" class="msg err"></span></p></form></section>';

    var list = menus();
    var rows = list.map(function (x, i) {
      var known = S.gIdx[x.main] && S.gIdx[x.main].is_main && (!x.sub || S.gIdx[x.main].subs.indexOf(x.sub) >= 0);
      return '<tr><td><b>' + esc(menuName(x)) + '</b><br><span class="muted">' + esc(gName(x.main)) + (x.sub ? ' › ' + esc(gName(x.sub)) : '') + '</span>' +
          (known ? '' : ' <span class="tag warn">' + esc(t('menu.unknown_genre')) + '</span>') + '</td>' +
        '<td class="num">' + esc(AML.tn('menu.count', publicCount(keyOf(x)))) + '</td>' +
        '<td><span class="row">' +
          '<button type="button" class="small" data-act="menu-up" data-i="' + i + '"' + (i === 0 ? ' data-help="help.menus.order"' : '') + (i === 0 ? ' disabled' : '') + '>' + esc(t('album.up')) + '</button>' +
          '<button type="button" class="small" data-act="menu-down" data-i="' + i + '"' + (i === list.length - 1 ? ' disabled' : '') + '>' + esc(t('album.down')) + '</button>' +
          '<button type="button" class="small" data-act="menu-edit" data-id="' + esc(x.id) + '"' + (i === 0 ? ' data-help="help.menus.edit"' : '') + '>' + esc(t('track.edit')) + '</button>' +
          '<button type="button" class="small danger" data-act="menu-del" data-i="' + i + '"' + (i === 0 ? ' data-help="help.menus.delete"' : '') + '>' + esc(t('track.delete')) + '</button></span></td></tr>';
    }).join('');
    return form + '<section class="card"><h2 data-help="help.menus.list">' + esc(t('menu.title')) + ' (' + list.length + '/30)</h2>' +
      (rows ? '<table><tbody>' + rows + '</tbody></table>' : '<p class="muted">' + esc(t('menu.list_empty')) + '</p>') + '</section>';
  }

  // 메뉴 전체 저장 (409면 api()가 최신 ui를 다시 불러온 뒤 make()로 다시 만들어 보낸다)
  function saveMenus(make) {
    return A.api('PUT', '/api/admin/menus', function () { return { menus: make(menus().slice()), etag: S.ui.etag }; })
      .then(function (ui) { S.ui = ui; edit = null; A.toast(t('menu.saved')); A.render(); })
      .catch(A.fail);
  }

  // 메인을 바꾸면 세부 장르 목록·이름 안내·곡 수를 그 자리에서 바꾼다 (다시 그리지 않아 입력이 유지됨)
  document.addEventListener('change', function (e) {
    if (e.target.id !== 'm-main' && e.target.id !== 'm-sub') return;
    var main = $('m-main').value, subSel = $('m-sub');
    if (e.target.id === 'm-main') { subSel.innerHTML = subOptions(main, ''); subSel.disabled = !main; }
    var key = subSel.value || main;
    $('m-label').placeholder = key ? t('menu.label_hint', { genre: gName(key) }) : '';
    $('m-count').textContent = key ? AML.tn('menu.count', publicCount(key)) : '';
  });

  AML.adminSubmit = function (formId) {
    if (formId !== 'menu-form') return;
    var main = $('m-main').value, sub = $('m-sub').value, label = $('m-label').value.trim(), msg = $('m-msg');
    if (!main || !S.gIdx[main] || !S.gIdx[main].is_main) return;
    if (sub && S.gIdx[main].subs.indexOf(sub) < 0) sub = '';
    var dup = menus().some(function (x) { return x.id !== edit && x.main === main && (x.sub || '') === sub; });
    if (dup) { msg.textContent = t('menu.duplicate'); return; }
    if (!edit && menus().length >= 30) { msg.textContent = t('menu.limit', { max: 30 }); return; }
    var id = edit;
    $('m-submit').disabled = true;
    saveMenus(function (list) {
      var item = { id: id || newMenuId(), label: label, main: main, sub: sub };
      var i = list.findIndex(function (x) { return x.id === id; });
      if (i >= 0) list[i] = item; else list.push(item);
      return list;
    });
  };

  AML.adminAct = function (act, el) {
    var i = +el.getAttribute('data-i');
    if (act === 'menu-edit') { edit = el.getAttribute('data-id'); A.render(); window.scrollTo(0, 0); }
    else if (act === 'menu-cancel') { edit = null; A.render(); }
    else if (act === 'menu-up' || act === 'menu-down') {
      var id = menus()[i].id, dir = act === 'menu-up' ? -1 : 1;
      saveMenus(function (list) {
        var a = list.findIndex(function (x) { return x.id === id; }), b = a + dir;
        if (a < 0 || b < 0 || b >= list.length) return list;
        var tmp = list[a]; list[a] = list[b]; list[b] = tmp; return list;
      });
    } else if (act === 'menu-del') {
      var m = menus()[i];
      if (confirm(t('menu.delete.confirm', { name: menuName(m) }))) {
        saveMenus(function (list) { return list.filter(function (x) { return x.id !== m.id; }); });
      }
    }
  };

  // 탭 등록: Tracks, Albums 다음에 Menus
  AML.adminTabs.splice(AML.adminTabs.map(function (x) { return x.id; }).indexOf('site') + 1, 0, { id: 'menus', group: 'site', label: 'studio.sec.menu', render: renderMenus, help: 'help.tab.menus' });   // (STUDIO-WEB) [사이트] › 메뉴 (피씨판 차례)
})();
