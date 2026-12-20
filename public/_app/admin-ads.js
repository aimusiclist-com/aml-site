/* public/_app/admin-ads.js — 관리 화면 [광고] 탭 (ADS-2, 형 11-19). 탭을 처음 열 때만 받는다(admin.js adsTab).
 * -----------------------------------------------------------------------------
 * 맨 위: 불법·유해 사이트 홍보 금지 경고. 하위 메뉴: 구글 애드센스 · 나라별 제휴 프로그램(ad-programs.json) · 기타(내 배너) · 내 광고 목록.
 * 저장: PUT /api/admin/site { promos: [...] } (목록 전체, 최대 20개 — 서버 src/promos.js · php/app/lib/promos.php 가 다시 검사)
 * 보안: 광고 회사의 코드(스크립트)는 저장하지 않는다. [배너 코드 붙여넣기]는 이 브라우저에서 글자만 읽어(DOMParser — 실행 안 함)
 *       링크·그림 주소만 꺼내 칸에 채운다. 화면에 넣는 글자는 모두 esc().
 * (ADS-3, 형 11-20) 「기타(내 배너)」 → 「내 홍보·내 광고」: 그림 올리기 · 소리 없는 영상(+ 대표 그림 뽑기·직접 올리기) · 글만 · (예전) 그림 주소.
 *   광고마다 보여 줄 나라(전 세계 / 이 나라들만 / 이 나라들 빼고) · 「앱과 AIMusicList Player 에도 보내기」(내 홍보만, 5개까지).
 *   파일은 PUT /api/admin/promo/{광고id}/{i|v|p} 로 먼저 올리고(WebP·MP4), 그다음 promos 목록을 저장한다. 옛 파일은 서버가 지운다.
 *   제휴 프로그램·애드센스는 웹 전용(앱 보내기 잠금 + 이유).
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var AML = window.AML, t = AML.t, A = AML.admin, S = A.S, esc = A.esc;
  var MAX = 20, APP_MAX = 5;
  var P = { cat: null, loading: null, edit: null, err: '', up: null, geo: null, cc: null };   // edit = { prog, id?(고칠 때) } · up = 이번에 고른 파일 · geo = 고르는 중인 나라
  // 나라 고르기 묶음 (나라 목록 순서 규칙: 언어권(영어권 → 스페인어권) 먼저, 그다음 ISO 두 글자 ABC 순)
  var EN_CC = ['AU', 'CA', 'GB', 'IE', 'NZ', 'US'];
  var ES_CC = ['AR', 'BO', 'CL', 'CO', 'CR', 'CU', 'DO', 'EC', 'ES', 'GT', 'HN', 'MX', 'NI', 'PA', 'PE', 'PR', 'PY', 'SV', 'UY', 'VE'];
  // (ADS-4) 아마존은 승인받은 앱만 링크를 허용 → 앱 광고에서 막는다 (승인받으면 이 줄과 서버 APP_BLOCK_HOSTS 에서 지운다)
  var AMAZON_RE = /(^|\.)(amazon\.[a-z]{2,3}(\.[a-z]{2})?|amzn\.(to|eu|asia|com)|a\.co)$/i, COUPANG_RE = /(^|\.)(coupang\.com|coupa\.ng)$/i;
  function hostOf(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }
  function isApp() { return !!(P.edit && P.edit.prog === 'app'); }
  // 앱 광고 목록 (app_promos — 없으면 예전 「앱에도 보내기」를 켠 내 홍보에서. 서버 legacyApp 과 같음)
  function appPromos() {
    var s = S.state && S.state.site; if (!s) return [];
    if (Array.isArray(s.app_promos)) return s.app_promos;
    return (Array.isArray(s.promos) ? s.promos : []).filter(function (p) { return p.app === true && p.type === 'mine' && ['img', 'vid', 'txt'].indexOf(p.k) >= 0; }).slice(0, APP_MAX)
      .map(function (p) { var a = { id: p.id, k: p.k, on: p.on !== false, link: p.link }; ['t', 'f', 'disc', 'name', 'geo'].forEach(function (k) { if (p[k] !== undefined) a[k] = p[k]; }); return a; });
  }

  function $(id) { return document.getElementById(id); }
  function val(id) { var el = $(id); return el ? String(el.value || '').trim() : ''; }
  function promos() { return (S.state && S.state.site && Array.isArray(S.state.site.promos)) ? S.state.site.promos : []; }
  function groups() { return (P.cat && P.cat.groups) || []; }
  function progById(id) {
    var gs = groups();
    for (var i = 0; i < gs.length; i++) for (var j = 0; j < gs[i].progs.length; j++) if (gs[i].progs[j].id === id) return { g: gs[i], p: gs[i].progs[j] };
    return null;
  }
  function regionName(cc) { try { return new Intl.DisplayNames([AML.lang], { type: 'region' }).of(cc) || cc; } catch (e) { return cc; } }
  function groupLabel(g) {
    if (g.id === 'en') return t('ads2.sub.en');
    if (g.id === 'es') return t('ads2.sub.es');
    if (g.id === 'other') return t('ads3.sub.mine');
    return regionName(g.region);
  }
  function progName(id, p) {
    var x = progById(id);
    if (id === 'custom') return (p && p.name) || t('ads3.sub.mine');
    return x ? x.p.name : id;
  }
  function loadCountries() {
    if (P.cc) return Promise.resolve(P.cc);
    return fetch('/_app/countries.json?v=' + encodeURIComponent(A.GV || AML.V || ''), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : { codes: [] }; }).then(function (j) { P.cc = j.codes || []; return P.cc; }, function () { P.cc = []; return P.cc; });
  }
  function load() {
    if (P.cat) return Promise.resolve(P.cat);
    P.loading = P.loading || fetch('/_app/ad-programs.json?v=' + encodeURIComponent(A.GV || AML.V || ''), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('http'); return r.json(); })
      .then(function (j) { P.cat = j; return j; });
    return P.loading;
  }

  // ── 그리기 ──────────────────────────────────────────────────────────────────
  function open() {
    var root = $('ads-root'); if (!root) return;
    load().then(loadCountries).then(draw).catch(function () { P.loading = null; root.innerHTML = '<section class="card"><p class="msg err">' + esc(AML.errText({ code: 'err.network' })) + '</p></section>'; });
  }
  function draw() {
    var root = $('ads-root'); if (!root) return;
    var sub = S.adsSub || 'quick';   // (AQ, 형 11-20) 처음엔 「⚡ 광고 빨리 만들기」
    S.adsSub = sub;
    var tabs = [['quick', '⚡ ' + t('aq.sub')], ['google', t('ads2.sub.google')]].concat(groups().map(function (g) { return [g.id, groupLabel(g)]; }))
      .concat([['app', '📱 ' + t('ads4.sub.app', { n: appPromos().length })], ['list', t('ads2.sub.list', { n: promos().length })]]);
    var h = '<section class="card ads-warn" role="alert"><h2>⚠ ' + esc(t('ads2.warn.h')) + '</h2><p>' + esc(t('ads2.warn.b')) + '</p></section>' +
      '<section class="card"><h2>' + esc(t('admin.tab.ads')) + '</h2><p class="muted">' + esc(t('ads2.intro')) + '</p>' + statusLine() + noteSwitch() +
      '<nav class="ads-sub" aria-label="' + esc(t('admin.tab.ads')) + '">' + tabs.map(function (x) {
        return '<button type="button" class="chip' + (x[0] === sub ? ' on' : '') + '" data-ads-sub="' + esc(x[0]) + '"' + (x[0] === sub ? ' aria-current="page"' : '') + '>' + esc(x[1]) + '</button>';
      }).join('') + '</nav></section>';
    if (sub === 'google') {
      // (ADS-3) 애드센스도 보여 줄 나라 (예: 한국은 쿠팡, 다른 나라는 애드센스 → 애드센스를 「이 나라들 빼고: 대한민국」)
      if (P.geo === null) { var ag = (S.state.site.ads || {}).geo; P.geo = ag && ag.cc ? { m: ag.m, cc: ag.cc.slice() } : { m: 'all', cc: [] }; }
      h += A.adsCard().replace('<label class="check" data-help="help.site.ads_on">', function (m) { return geoField() + m; }) +
        '<section class="card"><p class="notice">' + esc(t('ads3.web_only.adsense')) + '</p></section>';
    }
    else if (sub === 'list') h += listCard();
    else if (sub === 'app') h += appCard();
    else if (sub === 'quick') h += quickCard();
    else {
      var g = groups().filter(function (x) { return x.id === sub; })[0];
      h += g ? groupCard(g) : '';
    }
    root.innerHTML = h;
    if (sub === 'quick') aqAfter();
    if (P.edit) afterForm();
    if (P.edit) { var f = $('pf-link') || $('pf-cpid'); if (f) try { f.focus({ preventScroll: true }); } catch (e) { /* */ } }
  }

  function noteFor(gid) {
    var k = { kr: 'ads2.kr.note', jp: 'ads2.jp.note', ru: 'ads2.ru.note' }[gid];
    return k ? '<p class="notice">' + esc(t(k)) + '</p>' : '';
  }
  function groupCard(g) {
    if (g.id === 'other') return '<section class="card"><h2>' + esc(t('ads3.sub.mine')) + '</h2><p class="muted">' + esc(t('ads3.mine.b')) + '</p>' +
      '<p class="notice">' + esc(t('ads4.to_app')) + '</p><p class="muted">' + esc(t('ads3.mine.no_aff')) + '</p>' +
      mineList('custom') + (P.edit && P.edit.prog === 'custom' ? form('custom') : addBtn('custom')) + '</section>';
    var h = '<section class="card"><h2>' + esc(groupLabel(g)) + '</h2>' + noteFor(g.id) +
      '<ol class="ads-how muted">' + ['ads2.how.1', 'ads2.how.2', 'ads2.how.3', 'ads2.how.4'].map(function (k) { return '<li>' + esc(t(k)) + '</li>'; }).join('') + '</ol>' +
      '<p class="muted">📱 ' + esc(t('ads4.to_app')) + '</p></section>';
    g.progs.forEach(function (p) {
      h += '<section class="card ads-prog"><h3>' + esc(p.name) + '</h3>' +
        (p.url ? '<p><a class="btn small" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(t('ads2.join')) + ' ↗</a> <span class="muted">' + esc(p.url.replace(/^https:\/\//, '')) + '</span></p>' : '') +
        (p.kind === 'coupang' ? '<p class="muted">' + esc(t('ads2.cp.how')) + '</p>' : '') +
        (/^amazon/.test(p.id) ? '<p class="muted ads-webonly">🔒 ' + esc(t('ads4.app.amazon')) + '</p>' : '') +
        mineList(p.id) + (P.edit && P.edit.prog === p.id ? form(p.id) : addBtn(p.id)) + '</section>';
    });
    return h;
  }
  function addBtn(prog) {
    var full = promos().length >= MAX;
    return '<p class="row"><button type="button" class="primary" data-ads-add="' + esc(prog) + '"' + (full ? ' disabled' : '') + '>' + esc(t('ads2.add')) + '</button>' +
      (full ? ' <span class="muted">' + esc(t('ads2.max', { max: MAX })) + '</span>' : '') + '</p>';
  }
  function slotName(s) { return t('ads2.slot.' + (s || 'top')); }
  function row(p, withProg) {
    var what = p.type === 'coupang' ? 'ID ' + p.cp.id + ' · ' + p.cp.tc : (p.link || '');
    var kind = p.type === 'mine' ? t('ads3.k.' + p.k) + (p.t ? ' · ' + p.t : '') + ' — ' : '';
    return '<tr><td>' + (withProg ? '<b>' + esc(progName(p.prog, p)) + '</b><br>' : '') + '<span class="muted ads-what">' + esc(kind + what) + '</span><br>' + badges(p) + '</td>' +
      '<td>' + esc(slotName(p.slot)) + '</td>' +
      '<td><label class="check" style="margin:0"><input type="checkbox" data-ads-on="' + esc(p.id) + '"' + (p.on !== false ? ' checked' : '') + '> ' + esc(t('ads2.on')) + '</label></td>' +
      '<td class="row" style="flex-wrap:nowrap"><button type="button" class="small" data-ads-edit="' + esc(p.id) + '">' + esc(t('ads2.edit')) + '</button>' +
      '<button type="button" class="small danger" data-ads-del="' + esc(p.id) + '">' + esc(t('ads2.del')) + '</button>' +
      (canCopy(p) ? '<button type="button" class="small" data-ads-copy="' + esc(p.id) + '">📋 ' + esc(t('acp.btn')) + '</button>' : '') + '</td></tr>' +
      (P.copy && P.copy.id === p.id ? '<tr><td colspan="4">' + copyBox(p) + '</td></tr>' : '');
  }
  // (형 11-26) 이 광고를 내 다른 채널에도 똑같이 — 여러 채널(내 사이트들)일 때만. 그림·영상 파일·Player 광고도 함께
  function canCopy(p) { return !!(S.state && S.state.multi); }
  function copyBox(p) {
    var my = (S.state.site && S.state.site.country) || '', g = p.geo && p.geo.m === 'o' && p.geo.cc && p.geo.cc.length === 1 ? p.geo.cc[0] : '';
    var def = P.copy.cc !== undefined ? P.copy.cc : (g || my);
    var list = (P.cc || []).slice().sort(function (a, b) { return regionName(a).localeCompare(regionName(b), AML.lang); });
    var opts = '<option value=""' + (def === '' ? ' selected' : '') + '>' + esc(t('acp.all')) + '</option>' + list.map(function (c) {
      return '<option value="' + c + '"' + (c === def ? ' selected' : '') + '>' + esc(t('acp.country', { c: regionName(c) })) + '</option>';
    }).join('');
    var run = P.copy.run;
    return '<div class="ads-copy"><p><b>' + esc(t('acp.title')) + '</b></p><p class="muted">' + esc(t('acp.help')) + '</p>' +
      '<p class="row" style="gap:8px;flex-wrap:wrap"><select id="acp-cc"' + (run ? ' disabled' : '') + '>' + opts + '</select>' +
      '<button type="button" class="small" data-ads-copygo="' + esc(p.id) + '"' + (run ? ' disabled' : '') + '>' + esc(t('acp.go')) + '</button>' +
      '<button type="button" class="small" data-ads-copyclose' + (run ? ' disabled' : '') + '>' + esc(t('ads2.cancel')) + '</button></p>' +
      '<p class="msg' + (P.copy.err ? ' err' : P.copy.done ? ' ok' : '') + '" id="acp-msg" role="status">' + esc(P.copy.msg || '') + '</p></div>';
  }
  function copyGo(id) {
    var cc = val('acp-cc');
    P.copy = { id: id, cc: cc, run: true, msg: t('acp.working', { n: 0, m: '…' }) };
    draw();
    var sum = { added: 0, same: 0, other: 0, full: 0, failed: 0, app: 0 };
    function step(from) {
      return A.api('POST', '/api/admin/multi/copy-promo', { id: id, country: cc, from: from }).then(function (r) {
        ['added', 'same', 'other', 'full', 'failed', 'app'].forEach(function (k) { sum[k] += r[k] || 0; });
        var m = $('acp-msg'); if (m) m.textContent = t('acp.working', { n: r.next == null ? r.total : r.next, m: r.total });
        return r.next == null ? r : step(r.next);
      });
    }
    step(0).then(function () {
      P.copy = { id: id, cc: cc, done: true, msg: t('acp.done', sum) + (sum.app ? ' ' + t('acp.app', sum) : '') + (sum.failed ? ' ' + t('acp.failed', sum) : '') };
      draw();
    }).catch(function (e) {
      P.copy = { id: id, cc: cc, err: true, msg: (e && e.code === 'err.ads.copy_files') ? t('acp.files') : AML.errText(e) + (sum.added ? ' ' + t('acp.done', sum) : '') };
      draw();
    });
  }
  function geoText(g) {
    if (!g || !g.cc || !g.cc.length) return t('ads3.badge.world');
    var names = g.cc.slice(0, 3).map(regionName).join(', ') + (g.cc.length > 3 ? ' +' + (g.cc.length - 3) : '');
    return t(g.m === 'x' ? 'ads3.badge.except' : 'ads3.badge.only', { cc: names });
  }
  function badges(p) {
    // (ADS-SYNC) 이 광고가 PC·휴대폰 AIMusicList Player 에도 나오는지 — 같은 id 의 앱 광고가 있으면 「Player 에도」
    var inApp = appIds()[p.id], bt = '';
    if (!inApp && p.type === 'mine' && ['img', 'vid', 'txt'].indexOf(p.k) >= 0) bt = ' <button type="button" class="small" data-app-copy="' + esc(p.id) + '">📱 ' + esc(t('aq.to_app')) + '</button>';
    else if (!inApp && p.type === 'link') bt = ' <button type="button" class="small" data-aq-from="' + esc(p.id) + '">⚡ ' + esc(t('aq.make_for_app')) + '</button>';
    return '<span class="chip ads-badge">🌐 ' + esc(geoText(p.geo)) + '</span> ' +
      (inApp ? '<span class="chip ads-badge">📱 ' + esc(t('aq.in_app')) + '</span>' : '<span class="chip ads-badge">' + esc(t('aq.site_only')) + '</span>' + bt);
  }
  function appIds() { var o = {}; appPromos().forEach(function (a) { o[a.id] = true; if (a.from) o[a.from] = true; }); return o; }
  // (ADS-SYNC) 광고 탭 맨 위: 사이트 광고 N개 · Player 광고 M개 (M=0 이면 주황)
  function statusLine() {
    var n = promos().length, m = appPromos().filter(function (a) { return a.on !== false; }).length;
    return '<p class="row" style="margin:6px 0 10px;gap:8px"><b>' + esc(t('aq.count', { n: n, m: m })) + '</b>' +
      (m ? '' : ' <span style="color:#c2410c;font-weight:600">⚠ ' + esc(t('aq.no_app')) + '</span>') + '</p>';
  }
  // (ADS-EMPTY-OFF, 형 11-26) 광고가 없을 때 방문자 화면 위 광고 자리의 「아티스트 광고 자리」 안내 — 기본 켬, 끄면 안내 칸을 아예 넣지 않음
  function noteSwitch() {
    var on = !(S.state && S.state.site && S.state.site.promo_note_off === true);
    return '<div class="ads-note" style="display:flex;gap:12px;align-items:flex-start;margin:4px 0 12px">' +
      '<label class="sw"><input type="checkbox" role="switch" id="ads-note" aria-describedby="ads-note-h"' + (on ? ' checked' : '') + '><span class="sw-ui" aria-hidden="true"></span></label>' +
      '<div><label for="ads-note" style="margin:0;font-weight:600;cursor:pointer">' + esc(t('ads.note.switch')) + '</label>' +
      '<p class="muted" id="ads-note-h" style="margin:2px 0 0">' + esc(t('ads.note.help')) + '</p></div></div>';
  }
  function saveNote(el) {
    el.disabled = true;
    A.api('PUT', '/api/admin/site', { promo_note: el.checked }).then(function (r) {
      S.state.site.promo_note_off = !!(r && r.site && r.site.promo_note_off === true);
      A.toast(t(S.state.site.promo_note_off ? 'ads.note.saved_off' : 'ads.note.saved_on'));
    }).catch(function (e) { el.checked = !el.checked; A.fail(e); }).then(function () { el.disabled = false; });
  }
  function mineList(prog) {
    var mine = promos().filter(function (p) { return p.prog === prog; });
    if (!mine.length) return '';
    return '<p class="muted" style="margin:10px 0 4px">' + esc(t('ads2.mine')) + '</p><table class="ads-table"><tbody>' + mine.map(function (p) { return row(p, prog === 'custom'); }).join('') + '</tbody></table>';
  }
  function listCard() {
    var ps = promos();
    return '<section class="card"><h2>' + esc(t('ads2.sub.list', { n: ps.length })) + '</h2>' +
      (ps.length ? '<table class="ads-table"><tbody>' + ps.map(function (p) { return row(p, true); }).join('') + '</tbody></table>'
        : '<p class="muted">' + esc(t('ads2.list.empty')) + '</p>') + '</section>' +
      (P.edit ? '<section class="card"><h2>' + esc(progName(P.edit.prog, editing())) + '</h2>' + form(P.edit.prog) + '</section>' : '');
  }
  function editing() { return P.edit && P.edit.id ? (isApp() ? appPromos() : promos()).filter(function (p) { return p.id === P.edit.id; })[0] || null : null; }

  // ── (ADS-4) 📱 앱 광고 칸 — 앱(안드로이드)·AIMusicList Player(PC)에만 나가는 광고. 그림·영상은 3:1 (960×300) ──
  function appCard() {
    var ps = appPromos(), full = ps.length >= APP_MAX;
    var h = '<section class="card"><h2>📱 ' + esc(t('ads4.app.h')) + '</h2><p class="muted">' + esc(t('ads4.app.b', { max: APP_MAX })) + '</p>' +
      '<p class="notice">📱 ' + esc(t('aq.app_only')) + ' ⏱ ' + esc(t('ads4.app.when')) + '</p>' +   // (11-20 형) 넣은 뒤 언제 앱에 나오는지
      // (ADS-TERMS, 형 11-23) 앱 광고가 없으면 운영자 광고가 나온다는 것 · 내 광고가 먼저 · 웹사이트는 애드센스 자유 — 약관 8장
      '<p class="notice">ℹ️ ' + esc(t('ads5.owner')) + ' <a href="https://aimusiclist.com/legal/terms' + (AML.lang && AML.lang !== 'en' ? '.' + AML.lang : '') + '.html#ads" target="_blank" rel="noopener">' + esc(t('ads5.terms')) + '</a></p>' +
      '<p class="notice">🔒 ' + esc(t('ads4.app.amazon')) + '</p><p class="muted">' + esc(t('ads4.app.aff')) + '</p>';
    h += ps.length ? '<table class="ads-table"><tbody>' + ps.map(appRow).join('') + '</tbody></table>' : '<p class="muted">' + esc(t('ads4.empty')) + '</p>';
    if (isApp()) h += appForm();
    else h += '<p class="row"><button type="button" class="primary" data-ads-add="app"' + (full ? ' disabled' : '') + '>' + esc(t('ads4.add')) + '</button>' +
      (full ? ' <span class="muted">' + esc(t('err.ads.app_max', { max: APP_MAX })) + '</span>' : '') + '</p>';
    return h + '</section>';
  }
  function appRow(p) {
    var what = t('ads3.k.' + p.k) + (p.t ? ' · ' + p.t : '') + ' — ' + (p.link || '');
    return '<tr><td>' + (p.name ? '<b>' + esc(p.name) + '</b><br>' : '') + '<span class="muted ads-what">' + esc(what) + '</span><br>' + badges(p) + '</td>' +
      '<td><label class="check" style="margin:0"><input type="checkbox" data-app-on="' + esc(p.id) + '"' + (p.on !== false ? ' checked' : '') + '> ' + esc(t('ads2.on')) + '</label></td>' +
      '<td class="row" style="flex-wrap:nowrap"><button type="button" class="small" data-app-edit="' + esc(p.id) + '">' + esc(t('ads2.edit')) + '</button>' +
      '<button type="button" class="small danger" data-app-del="' + esc(p.id) + '">' + esc(t('ads2.del')) + '</button></td></tr>';
  }
  function appForm() {
    var p = editing() || {}, k = p.k || 'img';
    if (P.geo === null) P.geo = p.geo ? { m: p.geo.m, cc: p.geo.cc.slice() } : { m: 'all', cc: [] };
    if (!P.up) P.up = {};
    var h = '<form id="ads-pform" class="ads-form" novalidate data-prog="app"><h3>' + esc(t(p.id ? 'ads2.edit' : 'ads4.add')) + '</h3>' +
      '<fieldset><legend>' + esc(t('ads3.k.legend')) + '</legend>' + ['img', 'vid', 'txt'].map(function (x) {
        return '<label class="check"><input type="radio" name="pf-k" value="' + x + '"' + (k === x ? ' checked' : '') + '> ' + esc(t('ads3.k.' + x)) + '</label>';
      }).join('') + '</fieldset>' +
      '<label for="pf-name">' + esc(t('ads2.f.name')) + '</label><input id="pf-name" type="text" maxlength="60" value="' + esc(p.name || '') + '">' +
      mineFields(p, k) + geoField() +
      '<label for="pf-disc">' + esc(t('ads2.f.disc')) + '</label><textarea id="pf-disc" rows="2" maxlength="300">' + esc(p.disc || '') + '</textarea>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('ads4.disc_help')) + '</p>' +
      '<p class="row" style="margin-top:12px"><button class="primary">' + esc(t('ads2.save')) + '</button><button type="button" data-ads-cancel>' + esc(t('ads2.cancel')) + '</button><span id="pf-msg" class="msg"></span></p></form>';
    return h;
  }
  function coupangDisc() { var x = progById('coupang'); return (x && x.p && x.p.disc) || ''; }
  // 링크를 넣으면: 쿠팡이면 대가성 문구를 채워 주고, 아마존이면 바로 알려 준다
  function appLinkCheck() {
    var host = hostOf(val('pf-link')), m = $('pf-msg');
    if (AMAZON_RE.test(host)) { setMsg('pf-msg', 'err', t('err.ads.amazon')); return; }
    if (COUPANG_RE.test(host) && $('pf-disc') && !val('pf-disc')) $('pf-disc').value = coupangDisc();
    if (m && m.textContent === t('err.ads.amazon')) setMsg('pf-msg', '', '');
  }
  function saveApp(list, okKey) {
    return A.api('PUT', '/api/admin/site', { app_promos: list }).then(function () { A.toast(t(okKey || 'ads2.saved')); return A.reload(); }).catch(A.fail);
  }

  // 광고 넣기·고치기 칸
  function form(prog) {
    var x = progById(prog), p = editing() || {}, isCp = prog === 'coupang';
    var type = p.type || (isCp ? 'coupang' : 'link');
    var disc = p.id ? (p.disc || '') : ((x && x.p.disc) || '');
    var cp = p.cp || { tpl: 'carousel', w: 680, h: 140 };
    var slot = p.slot || 'top';
    var isMine = prog === 'custom';
    var k = p.type === 'mine' ? p.k : (p.id && p.type === 'link' ? 'link' : 'img');
    if (P.geo === null) P.geo = p.geo ? { m: p.geo.m, cc: p.geo.cc.slice() } : { m: 'all', cc: [] };
    if (!P.up) P.up = {};
    var h = '<form id="ads-pform" class="ads-form" novalidate data-prog="' + esc(prog) + '">';
    if (isMine) h += '<fieldset><legend>' + esc(t('ads3.k.legend')) + '</legend>' + ['img', 'vid', 'txt', 'link'].map(function (x) {
      return '<label class="check"><input type="radio" name="pf-k" value="' + x + '"' + (k === x ? ' checked' : '') + '> ' + esc(t('ads3.k.' + x)) + '</label>';
    }).join('') + '</fieldset>';
    if (isCp) h += '<fieldset><legend>' + esc(t('ads2.cp.type')) + '</legend>' +
      '<label class="check"><input type="radio" name="pf-type" value="coupang"' + (type === 'coupang' ? ' checked' : '') + '> ' + esc(t('ads2.cp.dynamic')) + '</label>' +
      '<label class="check"><input type="radio" name="pf-type" value="link"' + (type === 'link' ? ' checked' : '') + '> ' + esc(t('ads2.cp.link')) + '</label></fieldset>';
    if (prog === 'custom') h += '<label for="pf-name">' + esc(t('ads2.f.name')) + '</label><input id="pf-name" type="text" maxlength="60" value="' + esc(p.name || '') + '">';
    if (isMine) h += mineFields(p, k);
    if (isMine) {   // (ADS-SYNC) 사이트 광고를 넣을 때 PC·휴대폰 Player 에도 (기본 켬, 앱 광고가 5개면 끔)
      var inA = p.id ? !!appIds()[p.id] : appPromos().length < APP_MAX;
      h += '<label class="check" style="margin-top:10px"><input type="checkbox" id="pf-toapp"' + (inA ? ' checked' : '') + '> <b>📱 ' + esc(t('aq.also_app')) + '</b></label>' +
        '<p class="muted" style="margin:0 0 6px">' + esc(t('ads4.app.when')) + '</p>';
    }
    h += '<div id="pf-pastebox"' + (isMine && k !== 'link' ? ' hidden' : '') + '><label for="pf-paste">' + esc(t('ads2.f.paste')) + '</label><textarea id="pf-paste" rows="3" spellcheck="false" placeholder="' + esc(t('ads2.f.paste_ph')) + '"></textarea>' +
      '<p class="row" style="margin:6px 0 0"><button type="button" class="small" data-ads-extract>' + esc(t('ads2.f.extract')) + '</button><span id="pf-xmsg" class="msg"></span></p></div>';
    // 쿠팡 다이나믹 배너 칸
    h += '<div id="pf-cp"' + (isCp && type === 'coupang' ? '' : ' hidden') + '><div class="grid3">' +
      '<div><label for="pf-cpid">' + esc(t('ads2.cp.id')) + '</label><input id="pf-cpid" type="text" inputmode="numeric" maxlength="10" placeholder="123456" value="' + esc(cp.id || '') + '"></div>' +
      '<div><label for="pf-cptc">' + esc(t('ads2.cp.tc')) + '</label><input id="pf-cptc" type="text" maxlength="12" spellcheck="false" placeholder="AF1234567" value="' + esc(cp.tc || '') + '"></div>' +
      '<div><label for="pf-cptpl">' + esc(t('ads2.cp.tpl')) + '</label><select id="pf-cptpl"><option value="carousel"' + (cp.tpl !== 'banner' ? ' selected' : '') + '>' + esc(t('ads2.cp.carousel')) + '</option><option value="banner"' + (cp.tpl === 'banner' ? ' selected' : '') + '>' + esc(t('ads2.cp.banner')) + '</option></select></div></div>' +
      '<label>' + esc(t('ads2.f.size')) + '</label><div class="row"><input id="pf-cpw" type="text" inputmode="numeric" maxlength="4" style="width:90px" value="' + esc(cp.w || 680) + '"> × <input id="pf-cph" type="text" inputmode="numeric" maxlength="4" style="width:90px" value="' + esc(cp.h || 140) + '"></div></div>';
    // 링크 + 배너 그림 칸
    if (!isMine) h += '<label for="pf-link">' + esc(t('ads2.f.link')) + '</label><input id="pf-link" type="url" maxlength="600" spellcheck="false" placeholder="https://" value="' + esc(p.link || '') + '">';
    h += '<div id="pf-lk"' + ((isCp && type === 'coupang') || (isMine && k !== 'link') ? ' hidden' : '') + '>' +
      '<label for="pf-img">' + esc(t('ads2.f.img')) + '</label><div class="row"><input id="pf-img" class="grow" type="url" maxlength="600" spellcheck="false" placeholder="https://…/banner.png" value="' + esc(p.img || '') + '">' +
      '<button type="button" class="small" data-ads-imgcheck>' + esc(t('ads2.f.img_check')) + ' ↗</button></div>' +
      '<label>' + esc(t('ads2.f.size')) + '</label><div class="row"><input id="pf-w" type="text" inputmode="numeric" maxlength="4" style="width:90px" value="' + esc(p.w || '') + '"> × <input id="pf-h" type="text" inputmode="numeric" maxlength="4" style="width:90px" value="' + esc(p.h || '') + '"></div>' +
      '<label for="pf-alt">' + esc(t('ads2.f.alt')) + '</label><input id="pf-alt" type="text" maxlength="100" value="' + esc(p.alt || '') + '"></div>';
    h += '<fieldset><legend>' + esc(t('ads2.f.slot')) + '</legend>' + ['top', 'left', 'bottom'].map(function (s) {
      return '<label class="check"><input type="radio" name="pf-slot" value="' + s + '"' + (slot === s ? ' checked' : '') + '> ' + esc(slotName(s)) + '</label>';
    }).join('') + '</fieldset>' +
      geoField() +
      '<label for="pf-disc">' + esc(t('ads2.f.disc')) + '</label><textarea id="pf-disc" rows="2" maxlength="300">' + esc(disc) + '</textarea>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('ads2.f.disc_help')) + '</p>' +
      '<p class="row" style="margin-top:12px"><button class="primary">' + esc(t('ads2.save')) + '</button><button type="button" data-ads-cancel>' + esc(t('ads2.cancel')) + '</button><span id="pf-msg" class="msg"></span></p></form>';
    return h;
  }

  // ── (ADS-3) 내 홍보 칸 ─────────────────────────────────────────────────────
  function fileUrl(id, f, o) { return '/x/' + id + '-' + f + '-' + o.v; }
  function mineFields(p, k) {
    var f = ((p.type === 'mine' || !p.type) && p.f) || {}, u = P.up;   // (ADS-4) 앱 광고는 type 이 없다
    var h = '<label for="pf-link">' + esc(t('ads2.f.link')) + '</label><input id="pf-link" type="url" maxlength="600" spellcheck="false" placeholder="https://" value="' + esc(p.link || '') + '">' +
      '<label for="pf-t">' + esc(t('ads3.f.t')) + '</label><input id="pf-t" type="text" maxlength="40" value="' + esc(p.t || '') + '">';
    // 그림
    h += '<div id="pf-k-img"' + (k === 'img' ? '' : ' hidden') + '><p class="muted">' + esc(t('ads3.img.help')) + '</p>' +
      '<p class="row"><label class="btn small" style="margin:0">' + esc(t('ads3.img.pick')) + '<input type="file" id="pf-imgfile" accept="image/png,image/jpeg,image/webp" hidden></label><span id="pf-imgmsg" class="msg"></span></p>' +
      '<div class="ads-box"><img id="pf-imgprev" alt=""' + (u.imgUrl ? ' src="' + esc(u.imgUrl) + '"' : (f.i ? ' src="' + esc(fileUrl(p.id, 'i', f.i)) + '"' : ' hidden')) + '></div></div>';
    // 영상
    h += '<div id="pf-k-vid"' + (k === 'vid' ? '' : ' hidden') + '><p class="muted">' + esc(t('ads3.vid.help')) + '</p><p class="muted">' + esc(t('ads3.vid.how')) + '</p>' +
      '<p class="row"><label class="btn small" style="margin:0">' + esc(t('ads3.vid.pick')) + '<input type="file" id="pf-vidfile" accept="video/mp4" hidden></label><span id="pf-vidmsg" class="msg"></span></p>' +
      '<p class="muted" style="margin:6px 0 2px">' + esc(t('ads3.vid.preview')) + '</p>' +
      '<div class="ads-box"><video id="pf-vidprev" muted loop playsinline autoplay' + (u.vidUrl ? ' src="' + esc(u.vidUrl) + '"' : (f.v ? ' src="' + esc(fileUrl(p.id, 'v', f.v)) + '"' : ' hidden')) + '></video></div>' +
      '<p id="pf-vidratio" class="notice" hidden>' + esc(t('ads3.vid.ratio')) + '</p>' +
      '<h3 style="margin:14px 0 4px">' + esc(t('ads3.p.h')) + '</h3><p class="muted">' + esc(t('ads3.p.help')) + '</p>' +
      '<div class="row"><label for="pf-scene">' + esc(t('ads3.p.scene')) + '</label><input id="pf-scene" type="range" min="0" max="15" step="0.1" value="1" class="grow"' + (u.vidUrl ? '' : ' disabled') + '><span id="pf-scenet" class="muted">1.0s</span></div>' +
      '<div class="ads-box"><img id="pf-postprev" alt=""' + (u.posterUrl ? ' src="' + esc(u.posterUrl) + '"' : (f.p ? ' src="' + esc(fileUrl(p.id, 'p', f.p)) + '"' : ' hidden')) + '></div>' +
      '<p id="pf-postown" class="muted"' + ((u.posterOwn || (!u.posterUrl && f.p && f.p.own)) ? '' : ' hidden') + '>' + esc(t('ads3.p.is_own')) + '</p>' +
      '<p class="row"><label class="btn small" style="margin:0">' + esc(t('ads3.p.own')) + '<input type="file" id="pf-postfile" accept="image/png,image/jpeg,image/webp" hidden></label>' +
      '<button type="button" class="small" data-ads-postreset' + (u.vidUrl ? '' : ' hidden') + '>' + esc(t('ads3.p.reset')) + '</button><span id="pf-postmsg" class="msg"></span></p></div>';
    return h;
  }
  function geoField() {
    var g = P.geo, cc = P.cc || [];
    var opt = function (c) { return g.cc.indexOf(c) < 0 ? '<option value="' + c + '">' + esc(regionName(c)) + ' (' + c + ')</option>' : ''; };
    var h = '<fieldset><legend>' + esc(t('ads3.geo.legend')) + '</legend>' + [['all', 'ads3.geo.all'], ['o', 'ads3.geo.only'], ['x', 'ads3.geo.except']].map(function (x) {
      return '<label class="check"><input type="radio" name="pf-geo" value="' + x[0] + '"' + (g.m === x[0] ? ' checked' : '') + '> ' + esc(t(x[1])) + '</label>';
    }).join('') + '<div id="pf-geobox"' + (g.m === 'all' ? ' hidden' : '') + '><p class="ads-chips">' + g.cc.map(function (c) {
      return '<button type="button" class="chip on" data-geo-rm="' + c + '" title="' + esc(t('ads3.geo.rm')) + '">' + esc(regionName(c)) + ' ×</button>';
    }).join(' ') + '</p><div class="row"><select id="pf-geoadd"><option value="">' + esc(t('ads3.geo.add')) + '</option>' +
      '<optgroup label="' + esc(t('ads3.geo.en')) + '">' + EN_CC.map(opt).join('') + '</optgroup>' +
      '<optgroup label="' + esc(t('ads3.geo.es')) + '">' + ES_CC.map(opt).join('') + '</optgroup>' +
      '<optgroup label="' + esc(t('ads3.geo.all_list')) + '">' + cc.map(opt).join('') + '</optgroup></select>' +
      '<button type="button" class="small" data-geo-group="en">+ ' + esc(t('ads3.geo.en')) + '</button><button type="button" class="small" data-geo-group="es">+ ' + esc(t('ads3.geo.es')) + '</button></div></div>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('ads3.geo.help')) + '</p></fieldset>';
    return h;
  }
  function redrawGeo() {
    var fs = $('pf-geobox'); if (!fs) return;
    var wrap = fs.closest('fieldset'), tmp = document.createElement('div');
    tmp.innerHTML = geoField();
    wrap.parentNode.replaceChild(tmp.firstChild, wrap);
  }
  function kindSwitch() {
    var r = document.querySelector('input[name="pf-k"]:checked'); if (!r) return;
    ['img', 'vid'].forEach(function (x) { var el = $('pf-k-' + x); if (el) el.hidden = r.value !== x; });
    if ($('pf-lk')) $('pf-lk').hidden = r.value !== 'link';
    if ($('pf-pastebox')) $('pf-pastebox').hidden = r.value !== 'link';
  }
  function afterForm() {
    if (document.querySelector('input[name="pf-type"]')) typeSwitch();
    var v = $('pf-vidprev'); if (v) { v.muted = true; try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) { /* */ } }
  }
  function setMsg(id, cls, txt) { var m = $(id); if (m) { m.className = 'msg' + (cls ? ' ' + cls : ''); m.textContent = txt || ''; } }
  function loadImg(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { ok({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); no({ text: t('img.bad') === 'img.bad' ? t('err.upload.type_invalid') : t('img.bad') }); };
      img.src = url;
    });
  }
  // 가운데를 잘라 W×H 로 (그림 광고 = 960×300, 대표 그림 = 영상과 같은 모양)
  function coverCanvas(src, sw, sh, W, H) {
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
    var s = Math.max(W / sw, H / sh), dw = sw * s, dh = sh * s;
    g.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
    return cv;
  }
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
  function posterSize(w, h) { var W = Math.min(960, w), H = Math.round(W * h / w); if (H > 960) { H = 960; W = Math.round(H * w / h); } return { w: Math.max(16, W), h: Math.max(16, H) }; }
  function pickImg(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setMsg('pf-imgmsg', 'err', t('ads3.img.big')); return; }
    setMsg('pf-imgmsg', '', '…');
    loadImg(file).then(function (r) {
      var cv = coverCanvas(r.img, r.img.naturalWidth, r.img.naturalHeight, 960, 300);
      URL.revokeObjectURL(r.url);
      return toWebp(cv, 200).then(function (b) {
        P.up.img = b; P.up.imgW = 960; P.up.imgH = 300; P.up.imgUrl = URL.createObjectURL(b);
        var pv = $('pf-imgprev'); pv.src = P.up.imgUrl; pv.hidden = false; setMsg('pf-imgmsg', 'ok', '960 × 300 · ' + Math.round(b.size / 1024) + ' KB');
      });
    }).catch(function (e) { setMsg('pf-imgmsg', 'err', (e && e.text) || t('err.server')); });
  }
  function pickVid(file) {
    if (!file) return;
    if (!/\.mp4$/i.test(file.name || '') && file.type !== 'video/mp4') { setMsg('pf-vidmsg', 'err', t('ads3.vid.not_mp4')); return; }
    var mb = (file.size / 1048576).toFixed(1);
    if (file.size > 3 * 1024 * 1024) { setMsg('pf-vidmsg', 'err', t('ads3.vid.too_big', { mb: mb })); return; }
    var url = URL.createObjectURL(file), v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.playsInline = true;
    v.onerror = function () { URL.revokeObjectURL(url); setMsg('pf-vidmsg', 'err', t('ads3.vid.cant_open')); };
    v.onloadedmetadata = function () {
      var d = v.duration, w = v.videoWidth, hh = v.videoHeight;
      if (!w || !hh || !isFinite(d)) { v.onerror(); return; }
      if (d > 15.5) { URL.revokeObjectURL(url); setMsg('pf-vidmsg', 'err', t('ads3.vid.too_long', { s: Math.round(d) })); return; }
      if (P.up.vidUrl) URL.revokeObjectURL(P.up.vidUrl);
      P.up.vid = file; P.up.vidW = w; P.up.vidH = hh; P.up.dur = d; P.up.vidUrl = url; P.up.vidEl = v; P.up.posterOwn = false;
      setMsg('pf-vidmsg', 'ok', t('ads3.vid.info', { s: d.toFixed(1), mb: mb, w: w, h: hh }));
      var pv = $('pf-vidprev'); pv.src = url; pv.hidden = false; afterForm();
      $('pf-vidratio').hidden = Math.abs(w / hh - 3) <= 0.15;
      var sc = $('pf-scene'); sc.disabled = false; sc.max = String(Math.max(0, d - 0.05).toFixed(2)); sc.value = String(Math.min(1, d / 2).toFixed(1));
      var rb = document.querySelector('[data-ads-postreset]'); if (rb) rb.hidden = false;
      grabScene(Number(sc.value));
    };
    v.src = url;
  }
  function grabScene(sec) {
    var v = P.up.vidEl; if (!v) return;
    $('pf-scenet').textContent = sec.toFixed(1) + 's';
    var done = function () {
      v.removeEventListener('seeked', done);
      if (!P.up || v !== P.up.vidEl) return;   // 그사이 다른 영상을 골랐으면 버린다
      var vw = v.videoWidth, vh = v.videoHeight, sz = posterSize(vw, vh);
      toWebp(coverCanvas(v, vw, vh, sz.w, sz.h), 200).then(function (b) {
        if (!P.up || v !== P.up.vidEl || P.up.posterOwn) return;
        setPoster(b, sz, false);
      }).catch(function (e) { setMsg('pf-postmsg', 'err', (e && e.text) || t('err.server')); });
    };
    v.addEventListener('seeked', done);
    try { v.currentTime = sec; } catch (e) { done(); }
  }
  function setPoster(b, sz, own) {
    if (P.up.posterUrl) URL.revokeObjectURL(P.up.posterUrl);
    P.up.poster = b; P.up.posterW = sz.w; P.up.posterH = sz.h; P.up.posterOwn = own; P.up.posterUrl = URL.createObjectURL(b);
    var pp = $('pf-postprev'); pp.src = P.up.posterUrl; pp.hidden = false;
    $('pf-postown').hidden = !own;
    setMsg('pf-postmsg', 'ok', sz.w + ' × ' + sz.h + ' · ' + Math.round(b.size / 1024) + ' KB');
  }
  function pickPoster(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setMsg('pf-postmsg', 'err', t('ads3.img.big')); return; }
    var cur = editing(), cf = cur && (cur.type === 'mine' || !cur.type) && cur.f ? cur.f : {};
    var vw = P.up.vidW || (cf.v && cf.v.w) || 960, vh = P.up.vidH || (cf.v && cf.v.h) || 320;
    loadImg(file).then(function (r) {
      var sz = posterSize(vw, vh), cv = coverCanvas(r.img, r.img.naturalWidth, r.img.naturalHeight, sz.w, sz.h);
      URL.revokeObjectURL(r.url);
      return toWebp(cv, 200).then(function (b) { setPoster(b, sz, true); var rb = document.querySelector('[data-ads-postreset]'); if (rb) rb.hidden = !P.up.vidEl; });
    }).catch(function (e) { setMsg('pf-postmsg', 'err', (e && e.text) || t('err.server')); });
  }
  function newPid() { var a = 'abcdefghijklmnopqrstuvwxyz0123456789', o = '', r = new Uint8Array(8); crypto.getRandomValues(r); for (var i = 0; i < 8; i++) o += a[r[i] % 36]; return o; }
  function upFile(pid, f, blob, type) { return A.api('PUT', '/api/admin/promo/' + pid + '/' + f, blob, type).then(function (r) { return r.file; }); }
  function readGeo(msg) {
    var g = P.geo || { m: 'all', cc: [] };
    if (g.m === 'all') return { ok: true, geo: undefined };
    if (!g.cc.length) { msg.className = 'msg err'; msg.textContent = t('ads3.geo.need'); return { ok: false }; }
    return { ok: true, geo: { m: g.m, cc: g.cc.slice() } };
  }
  function submitMine(f, cur, base) {
    var msg = $('pf-msg'), kr = document.querySelector('input[name="pf-k"]:checked'), k = kr ? kr.value : 'img';
    if (k === 'link') return false;   // 예전 방식(그림 주소) → 원래 저장 길
    var app = isApp();
    var cf = cur && (cur.type === 'mine' || !cur.type) && cur.k === k && cur.f ? cur.f : {}, u = P.up || {};
    var p = Object.assign(base, app ? { k: k, link: val('pf-link') } : { type: 'mine', k: k, link: val('pf-link') });
    if (val('pf-t')) p.t = val('pf-t');
    var err = function (key, el) { msg.className = 'msg err'; msg.textContent = t(key, { max: APP_MAX }); if (el && $(el)) $(el).focus(); };
    if (!/^https?:\/\/[^\s/"'<>\\`]+[^\s"'<>\\`]*$/i.test(p.link) || p.link.length > 600) { err('ads2.err.link', 'pf-link'); return true; }
    if (k === 'txt' && !p.t) { err('ads3.f.t_need', 'pf-t'); return true; }
    if (k === 'img' && !u.img && !cf.i) { err('ads3.img.need'); return true; }
    if (k === 'vid' && ((!u.vid && !cf.v) || (!u.poster && !cf.p))) { err('ads3.vid.need'); return true; }
    if (app && AMAZON_RE.test(hostOf(p.link))) { err('err.ads.amazon', 'pf-link'); return true; }
    if (app && !p.disc && COUPANG_RE.test(hostOf(p.link))) { err('err.ads.disc', 'pf-disc'); return true; }
    var pid = p.id || newPid(); p.id = pid;
    msg.className = 'msg'; msg.textContent = t('ads3.up.doing');
    var btn = f.querySelector('button.primary'); if (btn) btn.disabled = true;
    var chain = Promise.resolve(), nf = {};
    if (k === 'img') chain = u.img ? upFile(pid, 'i', u.img, 'image/webp').then(function (x) { nf.i = { v: x.v, w: x.w, h: x.h }; }) : Promise.resolve(nf.i = cf.i);
    if (k === 'vid') {
      chain = (u.vid ? upFile(pid, 'v', u.vid, 'video/mp4').then(function (x) { nf.v = { v: x.v, w: u.vidW, h: u.vidH, s: x.s }; }) : Promise.resolve(nf.v = cf.v))
        .then(function () { return u.poster ? upFile(pid, 'p', u.poster, 'image/webp').then(function (x) { nf.p = { v: x.v, w: x.w, h: x.h }; if (u.posterOwn) nf.p.own = true; }) : (nf.p = cf.p); });
    }
    chain.then(function () {
      if (k !== 'txt') p.f = nf;
      var list = (app ? appPromos() : promos()).slice(), lim = app ? APP_MAX : MAX;
      if (cur) list = list.map(function (x) { return x.id === cur.id ? p : x; });
      else { if (list.length >= lim) throw { text: t(app ? 'err.ads.app_max' : 'ads2.max', { max: lim }) }; list.push(p); }
      if (app) return A.api('PUT', '/api/admin/site', { app_promos: list });
      // (ADS-SYNC) 사이트 광고(내 홍보): 「📱 Player 에도」 체크 → 같은 id 로 앱 광고에도 / 이미 있으면 같이 고침 / 체크를 끄면 앱에서 뺌
      var ap = syncApp(list) || appPromos().slice(), want = !!($('pf-toapp') && $('pf-toapp').checked), has = ap.some(function (a) { return a.id === p.id; });
      if (want && !has) { if (ap.length < APP_MAX) ap.push(toApp(p)); else P.appFull = true; }
      if (!want && has) ap = ap.filter(function (a) { return a.id !== p.id; });
      return saveBoth(list, ap);
    }).then(function () { P.edit = null; P.up = null; P.geo = null; A.toast(t(P.appFull ? 'aq.app_full' : 'ads2.saved')); P.appFull = false; return A.reload(); })
      .catch(function (e) { if (btn) btn.disabled = false; if (e && e.text) { msg.className = 'msg err'; msg.textContent = e.text; } else { msg.textContent = ''; A.fail(e); } });
    return true;
  }

  // 배너 코드에서 링크·그림 주소 꺼내기 (실행하지 않고 글자만 읽는다)
  function extract() {
    var code = $('pf-paste') ? $('pf-paste').value : '', msg = $('pf-xmsg');
    if (!code.trim()) return;
    var got = false;
    // 쿠팡 다이나믹 배너: new PartnersCoupang.G({"id":123,"template":"carousel","trackingCode":"AF…","width":"680","height":"140"})
    var cid = code.match(/["']?id["']?\s*:\s*["']?(\d{3,10})/), ctc = code.match(/trackingCode["']?\s*:\s*["'](AF\d{5,10})["']/);
    if (cid && ctc && $('pf-cpid')) {
      $('pf-cpid').value = cid[1]; $('pf-cptc').value = ctc[1];
      var tp = code.match(/template["']?\s*:\s*["'](\w+)["']/), cw = code.match(/width["']?\s*:\s*["']?(\d{2,4})/), ch = code.match(/height["']?\s*:\s*["']?(\d{2,4})/);
      if (tp) $('pf-cptpl').value = tp[1] === 'banner' ? 'banner' : 'carousel';
      if (cw) $('pf-cpw').value = cw[1]; if (ch) $('pf-cph').value = ch[1];
      var r = document.querySelector('input[name="pf-type"][value="coupang"]'); if (r) { r.checked = true; typeSwitch(); }
      got = true;
    } else {
      var doc = null;
      try { doc = new DOMParser().parseFromString(code, 'text/html'); } catch (e) { doc = null; }
      var a = doc && doc.querySelector('a[href]'), imgs = doc ? Array.prototype.slice.call(doc.querySelectorAll('img[src]')) : [];
      var img = imgs.filter(function (i) { return !(i.getAttribute('width') === '1' || i.getAttribute('height') === '1'); })[0];
      var href = a ? a.getAttribute('href') : '';
      if (!href && !out.iframe) { var m = code.match(/https?:\/\/[^\s"'<>]+/); href = m ? m[0] : ''; }
      if (href && /^https?:\/\//i.test(href)) { $('pf-link').value = href; got = true; }
      if (img && /^https:\/\//i.test(img.getAttribute('src'))) {
        $('pf-img').value = img.getAttribute('src');
        var w = parseInt(img.getAttribute('width'), 10), hh = parseInt(img.getAttribute('height'), 10);
        if (w > 1 && hh > 1) { $('pf-w').value = w; $('pf-h').value = hh; }
        if (img.getAttribute('alt') && $('pf-alt') && !$('pf-alt').value) $('pf-alt').value = img.getAttribute('alt').slice(0, 100);
        got = true;
      }
      var r2 = document.querySelector('input[name="pf-type"][value="link"]'); if (got && r2) { r2.checked = true; typeSwitch(); }
    }
    msg.className = got ? 'msg ok' : 'msg err';
    msg.textContent = t(got ? 'ads2.f.extracted' : 'ads2.f.extract_none');
  }
  function typeSwitch() {
    var r = document.querySelector('input[name="pf-type"]:checked'), cp = r && r.value === 'coupang';
    if ($('pf-cp')) $('pf-cp').hidden = !cp;
    if ($('pf-lk')) $('pf-lk').hidden = !!cp && !!r;
  }
  function numOr(v, lo, hi) { var n = parseInt(v, 10); return n >= lo && n <= hi ? n : 0; }

  // (ADS-SYNC) 사이트 광고를 고치거나 끄거나 지우면 같은 id 의 Player 광고도 같이 (내 홍보 그림·영상·글만 내용까지)
  function syncApp(webList) {
    var byId = {}; webList.forEach(function (w) { byId[w.id] = w; });
    var oldIds = {}; promos().forEach(function (w) { oldIds[w.id] = true; });
    var cur = appPromos(), changed = false;
    var next = cur.filter(function (a) { var k = a.from || a.id; if (oldIds[k] && !byId[k]) { changed = true; return false; } return true; }).map(function (a) {
      var w = byId[a.from || a.id]; if (!w) return a;
      var b = Object.assign({}, a, { on: w.on !== false });
      if (!a.from && w.type === 'mine' && w.k === a.k) { b.link = w.link; b.t = w.t; b.f = w.f; b.disc = w.disc; b.geo = w.geo; if (w.name) b.name = w.name; }
      if (JSON.stringify(b) !== JSON.stringify(a)) changed = true;
      return b;
    });
    return changed ? next : null;
  }
  function saveBoth(list, app) {
    var body = { promos: list }; if (app) body.app_promos = app;
    return A.api('PUT', '/api/admin/site', body);
  }
  function save(list, okKey) {
    return saveBoth(list, syncApp(list)).then(function () { A.toast(t(okKey || 'ads2.saved')); return A.reload(); }).catch(A.fail);
  }
  function submit(f) {
    var prog = f.getAttribute('data-prog'), msg = $('pf-msg'), cur = editing();
    if (prog === 'app') {   // (ADS-4)
      var ag = readGeo(msg); if (!ag.ok) return;
      var ab = { id: cur ? cur.id : undefined, on: cur ? cur.on !== false : true };
      if (val('pf-disc')) ab.disc = val('pf-disc');
      if (val('pf-name')) ab.name = val('pf-name');
      if (ag.geo) ab.geo = ag.geo;
      submitMine(f, cur, ab);
      return;
    }
    var r = document.querySelector('input[name="pf-type"]:checked');
    var type = prog === 'coupang' && (!r || r.value === 'coupang') ? 'coupang' : 'link';
    var slotEl = document.querySelector('input[name="pf-slot"]:checked');
    var p = { id: cur ? cur.id : undefined, prog: prog, slot: slotEl ? slotEl.value : 'top', on: cur ? cur.on !== false : true, type: type, disc: val('pf-disc') };
    if (prog === 'custom' && val('pf-name')) p.name = val('pf-name');
    var gg = readGeo(msg); if (!gg.ok) return;
    if (gg.geo) p.geo = gg.geo;   // (ADS-3)
    if (prog === 'custom' && submitMine(f, cur, p)) return;
    if (type === 'coupang') {
      p.cp = { id: val('pf-cpid'), tc: val('pf-cptc').toUpperCase(), tpl: val('pf-cptpl') === 'banner' ? 'banner' : 'carousel', w: numOr(val('pf-cpw'), 100, 1200) || 680, h: numOr(val('pf-cph'), 50, 800) || 140 };
      if (!/^\d{3,10}$/.test(p.cp.id) || !/^AF\d{5,10}$/.test(p.cp.tc)) { msg.className = 'msg err'; msg.textContent = t('ads2.err.cp'); return; }
    } else {
      p.link = val('pf-link'); p.img = val('pf-img');
      var w = numOr(val('pf-w'), 16, 1600), h = numOr(val('pf-h'), 16, 1000); if (w && h) { p.w = w; p.h = h; }
      if (val('pf-alt')) p.alt = val('pf-alt');
      if (!/^https?:\/\/[^\s/"'<>\\`]+[^\s"'<>\\`]*$/i.test(p.link) || p.link.length > 600) { msg.className = 'msg err'; msg.textContent = t('ads2.err.link'); $('pf-link').focus(); return; }
      if (!/^https:\/\/[^\s/"'<>\\`]+[^\s"'<>\\`]*$/i.test(p.img) || p.img.length > 600) { msg.className = 'msg err'; msg.textContent = t('ads2.err.img'); $('pf-img').focus(); return; }
    }
    var list = promos().slice();
    if (cur) list = list.map(function (x) { return x.id === cur.id ? p : x; });
    else { if (list.length >= MAX) { msg.className = 'msg err'; msg.textContent = t('ads2.max', { max: MAX }); return; } list.push(p); }
    P.edit = null; P.up = null; P.geo = null;
    save(list);
  }

  // 사이트 광고(내 홍보) → 같은 id 의 Player 광고 모양
  function toApp(w) {
    var a = { id: w.id, k: w.k, on: w.on !== false, link: w.link };
    ['t', 'f', 'disc', 'name', 'geo'].forEach(function (k) { if (w[k] !== undefined) a[k] = w[k]; });
    return a;
  }
  function copyToApp(id) {
    var w = promos().filter(function (x) { return x.id === id; })[0]; if (!w) return;
    var ap = appPromos().slice();
    if (ap.length >= APP_MAX) { A.toast(t('err.ads.app_max', { max: APP_MAX })); return; }
    ap.push(toApp(w));
    A.api('PUT', '/api/admin/site', { app_promos: ap }).then(function () { A.toast(t('aq.copied')); return A.reload(); }).catch(A.fail);
  }

  // ── (AQ, 형 11-20) ⚡ 광고 빨리 만들기 ──────────────────────────────────────────
  //   ① 그림: 화면을 캡처(윈도우 키 + Shift + S)해서 Ctrl+V — 붙여 넣기 칸이 없어도 이 화면 어디서든 받는다. 안 붙이면 태그 속 그림을 Worker 가 대신 받아 옴
  //   ② 태그: 제휴 프로그램이 주는 <a href><img alt></a> 태그(쿠팡 「이미지+텍스트」·「텍스트」, 아마존·Awin·A8 등 같은 모양) 또는 링크 하나
  //   [확인] → 가로 3:1(960×300) 광고 그림을 브라우저가 만든다: 왼쪽 상품 그림(잘리지 않게) · 오른쪽 이름·짧은 글·🛒 단추 → 글을 고치면 바로 다시 그림
  //   [광고 넣기] → 그림 1장 올리고, 같은 id 로 📱 Player 광고 + 내 사이트 광고(고른 자리)에 함께 저장
  var AQ = null;   // { img(Image), imgUrl, from: 웹광고id, prog, link, title, sub, btn, disc, step }
  // (11-20 형) 칸을 누르면 파일 창이 열려서 붙여 넣기가 안 됐음 → 누르면 칸만 고르고(파란 테두리 + 「이제 Ctrl + V」), 파일은 아래 단추로
  function aqDropInner(url) {
    return (url ? '<img src="' + esc(url) + '" alt="" style="max-height:150px;max-width:100%;border-radius:8px">' : '<b style="font-size:16px">⌨ ' + esc(t('aq.drop_big')) + '</b>') +
      '<span class="aq-on">✓ ' + esc(t('aq.focus')) + '</span><span class="muted">' + esc(t('aq.drop')) + '</span>';
  }
  function aqNew() { return { img: null, imgUrl: '', from: '', prog: 'custom', link: '', title: '', sub: '', btn: t('aq.btn_default'), disc: '', step: 1, toApp: true, toWeb: true, slot: 'top' }; }
  function hostOf(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }
  function allProgs() { var o = []; groups().forEach(function (g) { (g.progs || []).forEach(function (p) { if (p.kind !== 'coupang' || true) o.push({ g: g, p: p }); }); }); return o; }
  // 링크 주소로 프로그램 짐작(고지 문구·나라 기본값) — 쿠팡·아마존(나라별 도메인)만. 나머지는 고른 그대로
  var AMZ = { 'amazon.com': 'amazon_us', 'amazon.co.uk': 'amazon_uk', 'amazon.es': 'amazon_es', 'amazon.com.mx': 'amazon_mx', 'amazon.com.br': 'amazon_br', 'amazon.de': 'amazon_de',
    'amazon.fr': 'amazon_fr', 'amazon.in': 'amazon_in', 'amazon.it': 'amazon_it', 'amazon.co.jp': 'amazon_jp', 'amazon.com.tr': 'amazon_tr' };
  function guessProg(link) {
    var h = hostOf(link).replace(/^www\./, '');
    if (COUPANG_RE.test(h)) return 'coupang';
    if (AMZ[h]) return AMZ[h];
    if (AMAZON_RE.test(h)) return (AQ && /^amazon_/.test(AQ.prog)) ? AQ.prog : 'amazon_us';
    return '';
  }
  function progDisc(id) { var x = progById(id); return (x && x.p && x.p.disc) || ''; }
  function quickCard() {
    if (!AQ) AQ = aqNew();
    if (P.geo === null) P.geo = AQ.geo ? { m: AQ.geo.m, cc: AQ.geo.cc.slice() } : { m: 'all', cc: [] };
    var h = '<section class="card"><h2>⚡ ' + esc(t('aq.title')) + '</h2><p class="muted">' + esc(t('aq.lead')) + '</p>' +
      '<ol class="ads-how muted"><li>' + esc(t('aq.how.1')) + '</li><li>' + esc(t('aq.how.2')) + '</li><li>' + esc(t('aq.how.3')) + '</li></ol>' +
      // ① 그림 붙여 넣기 칸 (클로드 입력 칸처럼)
      '<h3 style="margin:14px 0 6px">① ' + esc(t('aq.img_h')) + '</h3>' +
      '<style>#aq-drop:focus{outline:3px solid #6c5ce7;outline-offset:2px;background:#f1eeff}#aq-drop .aq-on{display:none;color:#5b4bd6;font-weight:700}#aq-drop:focus .aq-on{display:block}</style>' +
      '<div id="aq-drop" tabindex="0" role="button" aria-label="' + esc(t('aq.drop_big')) + '" style="border:2px dashed #b9b4d6;border-radius:14px;padding:18px;text-align:center;cursor:text;background:#faf9ff;min-height:120px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px">' + aqDropInner(AQ.imgUrl) + '</div>' +
      '<p class="row" style="margin:6px 0 0"><button type="button" class="small" data-aq="file">📁 ' + esc(t('aq.pick')) + '</button><input type="file" id="aq-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></p>' +
      '<p id="aq-imsg" class="msg" role="status"></p>' +
      // ② 태그
      '<h3 style="margin:14px 0 6px">② ' + esc(t('aq.tag_h')) + '</h3>' +
      '<textarea id="aq-tag" rows="3" spellcheck="false" placeholder="' + esc(t('aq.tag_ph')) + '" style="width:100%;font-family:ui-monospace,monospace;font-size:13px"></textarea>' +
      '<p class="muted" style="margin:4px 0 0">' + esc(t('aq.tag_help')) + '</p>' +
      '<p class="row" style="margin-top:12px"><button type="button" class="primary" data-aq="go">' + esc(t('aq.go')) + '</button><span id="aq-msg" class="msg" role="status"></span></p>' +
      '<div id="aq-edit"' + (AQ.step >= 2 ? '' : ' hidden') + '>' + aqEditHtml() + '</div></section>';
    return h;
  }
  function aqEditHtml() {
    var progOpts = '<option value="custom"' + (AQ.prog === 'custom' ? ' selected' : '') + '>' + esc(t('ads3.sub.mine')) + '</option>' +
      groups().map(function (g) { return '<optgroup label="' + esc(groupLabel(g)) + '">' + (g.progs || []).map(function (p) {
        return '<option value="' + esc(p.id) + '"' + (AQ.prog === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</optgroup>'; }).join('');
    var amazon = AMAZON_RE.test(hostOf(AQ.link)), full = appPromos().length >= APP_MAX;
    return '<h3 style="margin:18px 0 6px">③ ' + esc(t('aq.preview_h')) + '</h3>' +
      '<div class="ads-box" style="max-width:640px"><canvas id="aq-cv" width="960" height="300" style="width:100%;height:auto;border-radius:12px;display:block"></canvas></div>' +
      '<p class="muted" style="margin:4px 0 10px">' + esc(t('aq.preview_help')) + '</p>' +
      '<label for="aq-title">' + esc(t('aq.f_title')) + '</label><input id="aq-title" type="text" maxlength="60" value="' + esc(AQ.title) + '">' +
      '<label for="aq-sub2">' + esc(t('aq.f_sub')) + '</label><input id="aq-sub2" type="text" maxlength="60" placeholder="' + esc(t('aq.f_sub_ph')) + '" value="' + esc(AQ.sub) + '">' +
      '<label for="aq-btn">' + esc(t('aq.f_btn')) + '</label><input id="aq-btn" type="text" maxlength="20" value="' + esc(AQ.btn) + '">' +
      '<label for="aq-link">' + esc(t('ads2.f.link')) + '</label><input id="aq-link" type="url" maxlength="600" spellcheck="false" value="' + esc(AQ.link) + '">' +
      '<label for="aq-prog">' + esc(t('aq.f_prog')) + '</label><select id="aq-prog">' + progOpts + '</select>' +
      '<label for="aq-disc">' + esc(t('ads2.f.disc')) + '</label><textarea id="aq-disc" rows="2" maxlength="300">' + esc(AQ.disc) + '</textarea>' +
      geoField() +
      '<fieldset><legend>' + esc(t('aq.where')) + '</legend>' +
      '<label class="check"><input type="checkbox" id="aq-toapp"' + (AQ.toApp && !amazon && !full ? ' checked' : '') + (amazon || full ? ' disabled' : '') + '> <b>📱 ' + esc(t('aq.also_app')) + '</b></label>' +
      (amazon ? '<p class="muted ads-webonly">🔒 ' + esc(t('ads4.app.amazon')) + '</p>' : full ? '<p class="muted ads-webonly">' + esc(t('err.ads.app_max', { max: APP_MAX })) + '</p>' : '<p class="muted" style="margin:0">' + esc(t('ads4.app.when')) + '</p>') +
      '<label class="check"><input type="checkbox" id="aq-toweb"' + (AQ.toWeb && !AQ.from ? ' checked' : '') + (AQ.from ? ' disabled' : '') + '> <b>🖥 ' + esc(t('aq.also_web')) + '</b></label>' +
      (AQ.from ? '<p class="muted" style="margin:0">' + esc(t('aq.from_web')) + '</p>' : '<div class="row" style="gap:10px">' + ['top', 'left', 'bottom'].map(function (sl) {
        return '<label class="check"><input type="radio" name="aq-slot" value="' + sl + '"' + (AQ.slot === sl ? ' checked' : '') + '> ' + esc(slotName(sl)) + '</label>'; }).join('') + '</div>') +
      '</fieldset>' +
      '<p class="row" style="margin-top:14px"><button type="button" class="primary" data-aq="save">✓ ' + esc(t('aq.save')) + '</button><button type="button" data-aq="reset">' + esc(t('ads2.cancel')) + '</button><span id="aq-smsg" class="msg" role="status"></span></p>';
  }
  function aqAfter() { if (AQ && AQ.step >= 2) aqDraw(); }
  function aqSetImg(file) {
    if (!file || !/^image\//.test(file.type || '')) return;
    if (file.size > 10 * 1024 * 1024) { setMsg('aq-imsg', 'err', t('ads3.img.big')); return; }
    loadImg(file).then(function (r) {
      if (AQ.imgUrl) URL.revokeObjectURL(AQ.imgUrl);
      AQ.img = r.img; AQ.imgUrl = r.url;
      var d = $('aq-drop'); if (d) d.innerHTML = aqDropInner(r.url);
      setMsg('aq-imsg', 'ok', '✓ ' + t('aq.img_ok', { w: r.img.naturalWidth, h: r.img.naturalHeight }));
      if (AQ.step >= 2) aqDraw();
    }).catch(function (e) { setMsg('aq-imsg', 'err', (e && e.text) || t('err.server')); });
  }
  // 태그에서 링크·상품 이름·그림 주소
  function aqParse(code) {
    var out = { link: '', title: '', img: '', iframe: false, note: '' };
    code = String(code || '').trim(); if (!code) return out;
    var doc = null; try { doc = new DOMParser().parseFromString(code, 'text/html'); } catch (e) { doc = null; }
    if (doc && doc.querySelector('iframe,script')) out.iframe = /PartnersCoupang|coupa\.ng|coupang/i.test(code) || !!doc.querySelector('iframe');
    var a = doc && doc.querySelector('a[href]'), im = doc ? Array.prototype.slice.call(doc.querySelectorAll('img[src]')).filter(function (i) { return !(i.getAttribute('width') === '1' || i.getAttribute('height') === '1'); })[0] : null;
    var href = a ? a.getAttribute('href') : '';
    if (!href && !out.iframe) { var m = code.match(/https?:\/\/[^\s"'<>]+/); href = m ? m[0] : ''; }
    if (/^https?:\/\//i.test(href)) out.link = href;
    if (im) { out.img = /^https?:\/\//i.test(im.getAttribute('src')) ? im.getAttribute('src') : ''; out.title = (im.getAttribute('alt') || im.getAttribute('title') || '').trim(); }
    if (!out.title && a) out.title = (a.getAttribute('title') || a.textContent || '').trim();
    out.title = out.title.replace(/\s+/g, ' ').slice(0, 60);
    if (doc && doc.body && a) {   // (11-20 형) 태그 앞뒤에 직접 쓴 글(예: 「…</a>정말 맛있어요」) → 짧은 글
      var bd = doc.body.cloneNode(true);
      Array.prototype.forEach.call(bd.querySelectorAll('a,script,iframe,style,img'), function (n) { n.remove(); });
      out.note = (bd.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    }
    return out;
  }
  function aqGo() {
    if (AQ.step >= 2) aqRead();   // 다시 누를 때 고친 글은 그대로
    var x = aqParse(val('aq-tag')), msg = $('aq-msg');
    if (!x.link && (x.iframe || !AQ.link)) { msg.className = 'msg err'; msg.textContent = t(x.iframe ? 'aq.err_dynamic' : 'aq.err_tag'); $('aq-tag').focus(); return; }
    if (x.link) { AQ.link = x.link; var gp = guessProg(x.link); if (gp) AQ.prog = gp; }
    if (x.title && !AQ.title) AQ.title = x.title;
    if (x.note) AQ.sub = x.note;
    if (!AQ.disc) AQ.disc = progDisc(AQ.prog);
    if (AQ.prog === 'coupang' && P.geo && P.geo.m === 'all' && !P.geo.cc.length) P.geo = { m: 'o', cc: ['KR'] };   // 쿠팡 = 한국 배송 → 처음엔 대한민국만
    var next = function () { AQ.step = 2; var e = $('aq-edit'); if (e) { e.innerHTML = aqEditHtml(); e.hidden = false; } aqDraw(); msg.className = 'msg ok'; msg.textContent = '✓ ' + t('aq.ready'); try { $('aq-cv').scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (er) { /* */ } };
    if (AQ.img || !x.img) { if (!AQ.img) setMsg('aq-imsg', 'err', t('aq.need_img')); next(); return; }
    // 붙인 그림이 없으면 태그 속 그림을 Worker 가 대신 받아 온다
    msg.className = 'msg'; msg.textContent = t('aq.fetching');
    fetch('/api/admin/imgfetch?u=' + encodeURIComponent(x.img), { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { if (!r.ok) throw 0; return r.blob(); })
      .then(function (b) { return loadImg(b).then(function (r) { AQ.img = r.img; AQ.imgUrl = r.url; var d = $('aq-drop'); if (d) d.innerHTML = aqDropInner(r.url); setMsg('aq-imsg', 'ok', '✓ ' + t('aq.img_from_tag')); }); })
      .catch(function () { setMsg('aq-imsg', 'err', t('aq.img_fetch_fail')); })
      .then(next);
  }
  function aqRead() {
    ['title', 'btn', 'link', 'disc'].forEach(function (k) { var el = $('aq-' + k); if (el) AQ[k] = el.value; });
    var s2 = $('aq-sub2'); if (s2) AQ.sub = s2.value;
    var pg = $('aq-prog'); if (pg) AQ.prog = pg.value;
    if ($('aq-toapp')) AQ.toApp = $('aq-toapp').checked;
    if ($('aq-toweb')) AQ.toWeb = $('aq-toweb').checked;
    var sl = document.querySelector('input[name="aq-slot"]:checked'); if (sl) AQ.slot = sl.value;
  }
  // 글을 줄에 맞춰 자르기 (최대 lines 줄, 넘치면 …)
  function wrap(g, text, maxW, lines) {
    var words = String(text || '').split(/(\s+)/), out = [], line = '';
    var push = function (w) {
      var test = line + w;
      if (g.measureText(test).width <= maxW || !line.trim()) { line = test; return; }
      out.push(line.trim()); line = w.trim();
    };
    words.forEach(function (w) {
      if (g.measureText(w).width > maxW) { Array.prototype.forEach.call(w, function (ch) { push(ch); }); } else push(w);
    });
    if (line.trim()) out.push(line.trim());
    if (out.length > lines) { out = out.slice(0, lines); var last = out[lines - 1]; while (last && g.measureText(last + '…').width > maxW) last = last.slice(0, -1); out[lines - 1] = last + '…'; }
    return out;
  }
  function avgColor(img) {
    try {
      var c = document.createElement('canvas'); c.width = 16; c.height = 16; var g = c.getContext('2d'); g.drawImage(img, 0, 0, 16, 16);
      var d = g.getImageData(0, 0, 16, 16).data, r = 0, gg = 0, b = 0, n = 0;
      for (var i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; var lum = d[i] + d[i + 1] + d[i + 2]; if (lum > 720) continue; r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
      return n ? [r / n, gg / n, b / n] : [109, 74, 255];
    } catch (e) { return [109, 74, 255]; }
  }
  function aqDraw() {
    var cv = $('aq-cv'); if (!cv || !AQ) return;
    var g = cv.getContext('2d'), W = 960, H = 300, img = AQ.img;
    var c = img ? avgColor(img) : [109, 74, 255];
    var mix = function (k) { return 'rgb(' + c.map(function (v) { return Math.round(v * k + 255 * (1 - k)); }).join(',') + ')'; };
    var deep = 'rgb(' + c.map(function (v) { return Math.round(v * 0.55); }).join(',') + ')';
    // 바탕: 아주 옅은 상품 색 → 흰색
    var gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, mix(0.28)); gr.addColorStop(0.45, mix(0.12)); gr.addColorStop(1, '#ffffff');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // 왼쪽 상품 그림 칸(흰 카드) — 그림은 잘리지 않게
    var bx = 22, by = 22, bw = 300, bh = 256;
    g.fillStyle = '#ffffff'; g.shadowColor = 'rgba(0,0,0,.12)'; g.shadowBlur = 18; g.shadowOffsetY = 4;
    if (g.roundRect) { g.beginPath(); g.roundRect(bx, by, bw, bh, 18); g.fill(); } else g.fillRect(bx, by, bw, bh);
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
    if (img) {
      var s = Math.min((bw - 24) / img.naturalWidth, (bh - 24) / img.naturalHeight), dw = img.naturalWidth * s, dh = img.naturalHeight * s;
      g.imageSmoothingQuality = 'high'; g.drawImage(img, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
    } else { g.fillStyle = '#c9c6d8'; g.font = '600 22px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('🖼', bx + bw / 2, by + bh / 2 + 8); g.textAlign = 'left'; }
    // 오른쪽 글
    var fam = getComputedStyle(document.body).fontFamily || 'system-ui,sans-serif';
    var tx = 352, tw = W - tx - 34, y = 70;
    g.fillStyle = '#16151c'; g.font = '800 36px ' + fam;
    var tl = wrap(g, AQ.title || t('aq.title_ph'), tw, 2);
    tl.forEach(function (ln) { g.fillText(ln, tx, y); y += 46; });
    if (AQ.sub) { g.fillStyle = '#4a4858'; g.font = '500 24px ' + fam; wrap(g, AQ.sub, tw, 1).forEach(function (ln) { g.fillText(ln, tx, y + 4); y += 34; }); }
    // 단추
    var bt = '🛒 ' + (AQ.btn || t('aq.btn_default')).replace(/^🛒\s*/, '') + '  ›';
    g.font = '800 26px ' + fam; var bwid = Math.min(tw, g.measureText(bt).width + 56), bhh = 58, bxx = tx, byy = H - 36 - bhh;
    g.fillStyle = deep;
    if (g.roundRect) { g.beginPath(); g.roundRect(bxx, byy, bwid, bhh, 29); g.fill(); } else g.fillRect(bxx, byy, bwid, bhh);
    g.fillStyle = '#ffffff'; g.textBaseline = 'middle'; g.fillText(bt, bxx + 28, byy + bhh / 2 + 1); g.textBaseline = 'alphabetic';
  }
  function aqSave() {
    aqRead();
    var msg = $('aq-smsg'), btn = document.querySelector('[data-aq="save"]');
    var link = String(AQ.link || '').trim(), title = String(AQ.title || '').trim();
    var err = function (k, el) { msg.className = 'msg err'; msg.textContent = t(k, { max: APP_MAX }); if (el && $(el)) $(el).focus(); };
    if (!AQ.img) { err('aq.need_img'); try { $('aq-drop').focus(); } catch (e) { /* */ } return; }
    if (!/^https?:\/\/[^\s/"'<>\\`]+[^\s"'<>\\`]*$/i.test(link) || link.length > 600) { err('ads2.err.link', 'aq-link'); return; }
    var host = hostOf(link), amazon = AMAZON_RE.test(host);
    if (!AQ.toApp && !AQ.toWeb) { err('aq.need_where'); return; }
    if (AQ.toApp && !amazon && COUPANG_RE.test(host) && !String(AQ.disc || '').trim()) { err('err.ads.disc', 'aq-disc'); return; }
    var gg = readGeo(msg); if (!gg.ok) return;
    var toApp = AQ.toApp && !amazon && appPromos().length < APP_MAX, toWeb = AQ.toWeb && !AQ.from;
    if (toWeb && promos().length >= MAX) { err('ads2.max'); return; }
    btn.disabled = true; msg.className = 'msg'; msg.textContent = t('ads3.up.doing');
    var cv = $('aq-cv'), pid = newPid();
    toWebp(cv, 200).then(function (b) { return upFile(pid, 'i', b, 'image/webp'); }).then(function (x) {
      var f = { i: { v: x.v, w: x.w, h: x.h } }, prog = progById(AQ.prog), pname = prog ? prog.p.name : '';
      var base = { id: pid, k: 'img', on: true, link: link, f: f };
      if (title) base.t = title.slice(0, 40);
      if (String(AQ.disc || '').trim()) base.disc = String(AQ.disc).trim().slice(0, 300);
      if (pname) base.name = pname.slice(0, 60);
      if (gg.geo) base.geo = gg.geo;
      var body = {};
      var web = promos().slice();
      if (toWeb) web.push(Object.assign({ prog: 'custom', type: 'mine', slot: AQ.slot || 'top' }, base));
      if (toWeb) body.promos = web;
      if (toApp) {
        var ap = appPromos().slice();
        if (AQ.from) base.from = AQ.from;   // 사이트 광고에서 만들었으면 그 광고와 짝(from) — 그 광고를 지우거나 끄면 같이
        ap.push(base);
        body.app_promos = ap;
      }
      return A.api('PUT', '/api/admin/site', body);
    }).then(function () {
      var done = t(toApp ? (toWeb ? 'aq.done_both' : 'aq.done_app') : 'aq.done_web');
      AQ = null; P.geo = null; A.toast(done); return A.reload().then(function () { S.adsSub = toApp ? 'app' : 'list'; draw(); });
    }).catch(function (e) { btn.disabled = false; if (e && e.text) { msg.className = 'msg err'; msg.textContent = e.text; } else { msg.textContent = ''; A.fail(e); } });
  }
  function aqFrom(id) {
    var w = promos().filter(function (x) { return x.id === id; })[0]; if (!w) return;
    AQ = aqNew(); AQ.from = w.id; AQ.link = w.link || ''; AQ.prog = w.prog || 'custom'; AQ.disc = w.disc || progDisc(w.prog); AQ.title = w.alt || w.name || '';
    AQ.toWeb = false;
    P.geo = w.geo ? { m: w.geo.m, cc: w.geo.cc.slice() } : null;
    S.adsSub = 'quick'; P.edit = null; draw();
    var ta = $('aq-tag'); if (ta) ta.value = w.link || '';
    setMsg('aq-msg', 'ok', t('aq.from_hint'));
  }
  document.addEventListener('paste', function (e) {   // Ctrl+V — 그림이 들어 있으면 어디서든(태그 칸에 글자를 붙일 때는 그대로)
    if (S.tab !== 'ads' || S.adsSub !== 'quick' || !AQ || !e.clipboardData) return;
    var items = e.clipboardData.items || [], file = null;
    for (var i = 0; i < items.length; i++) if (items[i].kind === 'file' && /^image\//.test(items[i].type)) { file = items[i].getAsFile(); break; }
    if (!file) return;
    e.preventDefault(); aqSetImg(file);
  });
  document.addEventListener('dragover', function (e) { if (S.tab === 'ads' && S.adsSub === 'quick' && e.target.closest && e.target.closest('#aq-drop')) e.preventDefault(); });
  document.addEventListener('drop', function (e) {
    if (!(S.tab === 'ads' && S.adsSub === 'quick' && e.target.closest && e.target.closest('#aq-drop'))) return;
    e.preventDefault(); var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) aqSetImg(f);
  });
  document.addEventListener('input', function (e) {
    if (S.tab !== 'ads' || S.adsSub !== 'quick' || !AQ || !e.target || !/^aq-(title|sub2|btn)$/.test(e.target.id)) return;
    aqRead(); aqDraw();
  });

  // ── 누르기 ──────────────────────────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    if (S.tab !== 'ads') return;
    var el = e.target.closest && e.target.closest('[data-ads-copy],[data-ads-copygo],[data-ads-copyclose],[data-ads-sub],[data-ads-add],[data-ads-edit],[data-ads-del],[data-ads-cancel],[data-ads-extract],[data-ads-imgcheck],[data-geo-rm],[data-geo-group],[data-ads-postreset],[data-app-edit],[data-app-del],[data-app-copy],[data-aq-from],[data-aq],#aq-drop');
    if (!el) return;
    if (el.hasAttribute('data-ads-copy')) { var cid = el.getAttribute('data-ads-copy'); P.copy = P.copy && P.copy.id === cid && !P.copy.run ? null : (P.copy && P.copy.run ? P.copy : { id: cid }); draw(); return; }
    if (el.hasAttribute('data-ads-copygo')) { if (!P.copy || !P.copy.run) copyGo(el.getAttribute('data-ads-copygo')); return; }
    if (el.hasAttribute('data-ads-copyclose')) { if (P.copy && !P.copy.run) { P.copy = null; draw(); } return; }
    if (el.hasAttribute('data-geo-rm')) { var rc = el.getAttribute('data-geo-rm'); P.geo.cc = P.geo.cc.filter(function (c) { return c !== rc; }); redrawGeo(); return; }
    if (el.hasAttribute('data-geo-group')) { (el.getAttribute('data-geo-group') === 'en' ? EN_CC : ES_CC).forEach(function (c) { if (P.geo.cc.indexOf(c) < 0 && P.geo.cc.length < 60) P.geo.cc.push(c); }); redrawGeo(); return; }
    if (el.hasAttribute('data-ads-postreset')) { P.up.posterOwn = false; grabScene(Number(($('pf-scene') || {}).value || 1)); return; }
    if (el.hasAttribute('data-ads-sub')) { if (S.adsSub === 'quick' && AQ) aqRead(); S.adsSub = el.getAttribute('data-ads-sub'); P.edit = null; P.up = null; P.geo = null; draw(); return; }
    if (el.hasAttribute('data-ads-add')) { P.edit = { prog: el.getAttribute('data-ads-add') }; P.up = null; P.geo = null; draw(); return; }
    if (el.hasAttribute('data-ads-edit')) {
      var p = promos().filter(function (x) { return x.id === el.getAttribute('data-ads-edit'); })[0];
      if (p) { P.edit = { prog: p.prog, id: p.id }; P.up = null; P.geo = null; var g = progById(p.prog); if (S.adsSub !== 'list' && g) S.adsSub = g.g.id; draw(); }
      return;
    }
    if (el.id === 'aq-drop') { el.focus(); return; }
    if (el.hasAttribute('data-aq')) { var a = el.getAttribute('data-aq'); if (a === 'go') aqGo(); else if (a === 'file') { var fi = $('aq-file'); if (fi) fi.click(); } else if (a === 'save') aqSave(); else if (a === 'reset') { AQ = null; P.geo = null; draw(); } return; }
    if (el.hasAttribute('data-app-copy')) { copyToApp(el.getAttribute('data-app-copy')); return; }
    if (el.hasAttribute('data-aq-from')) { aqFrom(el.getAttribute('data-aq-from')); return; }
    if (el.hasAttribute('data-app-edit')) { P.edit = { prog: 'app', id: el.getAttribute('data-app-edit') }; P.up = null; P.geo = null; draw(); return; }
    if (el.hasAttribute('data-app-del')) {
      if (!confirm(t('ads2.del_q'))) return;
      var aid = el.getAttribute('data-app-del');
      if (P.edit && P.edit.id === aid) { P.edit = null; P.up = null; P.geo = null; }
      saveApp(appPromos().filter(function (x) { return x.id !== aid; }), 'ads2.deleted');
      return;
    }
    if (el.hasAttribute('data-ads-del')) {
      if (!confirm(t('ads2.del_q'))) return;
      var id = el.getAttribute('data-ads-del');
      if (P.edit && P.edit.id === id) { P.edit = null; P.up = null; P.geo = null; }
      save(promos().filter(function (x) { return x.id !== id; }), 'ads2.deleted');
      return;
    }
    if (el.hasAttribute('data-ads-cancel')) { P.edit = null; P.up = null; P.geo = null; draw(); return; }
    if (el.hasAttribute('data-ads-extract')) { extract(); return; }
    if (el.hasAttribute('data-ads-imgcheck')) { var u = val('pf-img'); if (/^https:\/\//i.test(u)) window.open(u, '_blank', 'noopener'); return; }
  });
  document.addEventListener('change', function (e) {
    if (S.tab !== 'ads' || !e.target) return;
    if (e.target.id === 'ads-note') { saveNote(e.target); return; }   // (ADS-EMPTY-OFF)
    if (e.target.name === 'pf-type') { typeSwitch(); return; }
    if (e.target.name === 'pf-k') { kindSwitch(); return; }
    if (e.target.name === 'pf-geo') { P.geo.m = e.target.value; if ($('pf-geobox')) $('pf-geobox').hidden = P.geo.m === 'all'; return; }
    if (e.target.id === 'pf-geoadd') { var c = e.target.value; if (c && P.geo.cc.indexOf(c) < 0 && P.geo.cc.length < 60) P.geo.cc.push(c); redrawGeo(); return; }
    if (e.target.id === 'aq-file') { aqSetImg(e.target.files && e.target.files[0]); e.target.value = ''; return; }
    if (e.target.id === 'aq-prog') { var od = AQ && AQ.disc, pdOld = AQ && progDisc(AQ.prog); aqRead(); if (AQ && (!od || od === pdOld)) { AQ.disc = progDisc(AQ.prog); if ($('aq-disc')) $('aq-disc').value = AQ.disc; } return; }
    if (e.target.id === 'aq-link' && S.adsSub === 'quick') { aqRead(); var gp2 = guessProg(AQ.link); if (gp2 && gp2 !== AQ.prog) { AQ.prog = gp2; if ($('aq-prog')) $('aq-prog').value = gp2; if (!AQ.disc && $('aq-disc')) { AQ.disc = progDisc(gp2); $('aq-disc').value = AQ.disc; } } var e2 = $('aq-edit'); if (e2) { e2.innerHTML = aqEditHtml(); aqDraw(); } return; }
    if (e.target.id === 'pf-imgfile') { pickImg(e.target.files && e.target.files[0]); e.target.value = ''; return; }
    if (e.target.id === 'pf-vidfile') { pickVid(e.target.files && e.target.files[0]); e.target.value = ''; return; }
    if (e.target.id === 'pf-postfile') { pickPoster(e.target.files && e.target.files[0]); e.target.value = ''; return; }
    if (e.target.id === 'pf-scene') { if (P.up) P.up.posterOwn = false; grabScene(Number(e.target.value)); return; }
    var aon = e.target.getAttribute && e.target.getAttribute('data-app-on');
    if (aon) { saveApp(appPromos().map(function (x) { return x.id === aon ? Object.assign({}, x, { on: e.target.checked }) : x; })); return; }
    if (e.target.id === 'pf-link' && isApp()) { appLinkCheck(); return; }
    var id = e.target.getAttribute && e.target.getAttribute('data-ads-on');
    if (id) save(promos().map(function (x) { return x.id === id ? Object.assign({}, x, { on: e.target.checked }) : x; }));
  });
  document.addEventListener('submit', function (e) {
    if (!e.target || e.target.id !== 'ads-pform') return;
    e.preventDefault(); e.stopPropagation();
    submit(e.target);
  }, true);

  // (ADS-3) 애드센스 저장(admin.js submitAds)이 부른다: 보여 줄 나라 — null = 전 세계, false = 나라를 하나도 안 고름(오류)
  function geoValue() {
    var g = P.geo;
    if (!g || g.m === 'all') return null;
    return g.cc.length ? { m: g.m, cc: g.cc.slice() } : false;
  }
  AML.adminAds = { open: open, geoValue: geoValue };
})();
