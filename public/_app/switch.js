/* public/_app/switch.js — (CH-SWITCH 3.66.0, 형 11-28) 아티스트 바꾸기 (인스타그램 계정 전환처럼)
 * -----------------------------------------------------------------------------
 * 여러 채널 Worker(같은 Cloudflare 계정)의 내 아티스트 목록 — 방문자 화면 프로필 메뉴 맨 위 · 관리 화면 「지금: ○○ ▾」 가 같이 쓴다.
 * 메뉴를 처음 열 때만 이 파일을 불러오고(visitor.js·admin.js 가 넣음), 목록은 GET /api/admin/multi/pick 1번 (채널 Worker — 우리 서버 요청 0).
 *   찾기 칸 · 지금 아티스트 ✓ · 최근 바꾼 5개(이 브라우저 localStorage) · 나머지 이름순 (목록 안에서 스크롤, 그림은 보일 때만 — loading=lazy)
 *   누르면 POST /api/admin/multi/hop {site, tab} → 그 채널 관리 화면(로그인 그대로, 보던 탭 그대로). ↗ = 그 채널 화면 새 탭.
 * 사용: AML.switcher.mount(상자, { tab: '지금 탭' })
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var AML = window.AML = window.AML || {};
  if (AML.switcher) return;
  var t = function (k, v) { return AML.t ? AML.t(k, v) : k; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var RK = 'aml_sw_recent', cache = null, loading = null;
  function recent() { try { var a = JSON.parse(localStorage.getItem(RK) || '[]'); return Array.isArray(a) ? a.slice(0, 5) : []; } catch (e) { return []; } }
  function remember(n) { try { localStorage.setItem(RK, JSON.stringify([n].concat(recent().filter(function (x) { return x !== n; })).slice(0, 5))); } catch (e) { /* 저장 불가 */ } }
  function norm(s) { s = String(s || ''); try { s = s.normalize('NFKC'); } catch (e) { /* 옛 브라우저 */ } return s.toLowerCase().replace(/\s+/g, ' ').trim(); }
  function load() {
    if (cache) return Promise.resolve(cache);
    if (loading) return loading;
    loading = fetch('/api/admin/multi/pick', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { loading = null; if (!d || d.ok === false) throw (d && d.error) || { code: 'err.server' }; cache = d; return d; },
        function (e) { loading = null; throw e; });
    return loading;
  }
  function row(x, cur) {
    var first = (Array.from ? Array.from(x.title || '?')[0] : String(x.title || '?').charAt(0)) || '?';
    var av = x.img ? '<img src="' + esc(x.img) + '" alt="" width="28" height="28" loading="lazy" decoding="async" style="width:28px;height:28px;border-radius:50%;object-fit:cover;flex:none">'
      : '<span aria-hidden="true" style="width:28px;height:28px;border-radius:50%;flex:none;display:inline-grid;place-items:center;font-size:12px;font-weight:600;background:rgba(127,127,127,.2)">' + esc(first) + '</span>';
    return '<li style="display:flex;align-items:center;gap:6px;margin:0;padding:0">' +
      '<button type="button" data-sw-pick="' + esc(x.name) + '"' + (cur ? ' aria-current="true"' : '') + ' style="flex:1;min-width:0;width:auto;display:flex;align-items:center;gap:10px;padding:6px 8px;border:0;border-radius:8px;background:' + (cur ? 'rgba(127,127,127,.14)' : 'transparent') + ';color:inherit;font:inherit;text-align:left;cursor:pointer">' +
        av + '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(x.title) + '</span>' + (cur ? '<span aria-label="' + esc(t('sw.current_mark')) + '">✓</span>' : '') + '</button>' +
      '<a href="' + esc(x.url + '/') + '" target="_blank" rel="noopener" title="' + esc(t('sw.open_site')) + '" aria-label="' + esc(t('sw.open_site')) + ': ' + esc(x.title) + '" style="flex:none;display:inline-block;width:auto;padding:6px 8px;color:inherit;opacity:.6;text-decoration:none">↗</a></li>';
  }
  function draw(box, d, q) {
    var list = box.querySelector('[data-sw-list]'); if (!list) return;
    var byName = {}; d.sites.forEach(function (x) { byName[x.name] = x; });
    var nq = norm(q), h = '';
    if (nq) {
      var hit = d.sites.filter(function (x) { return norm(x.title).indexOf(nq) >= 0 || x.name.indexOf(nq) >= 0; });
      h = hit.length ? hit.slice(0, 200).map(function (x) { return row(x, x.name === d.current); }).join('') : '<li style="padding:8px;opacity:.7">' + esc(t('sw.none')) + '</li>';
    } else {
      var top = [d.current].concat(recent().filter(function (n) { return n !== d.current; })).filter(function (n) { return byName[n]; });
      var seen = {}; top.forEach(function (n) { seen[n] = 1; });
      h = top.map(function (n) { return row(byName[n], n === d.current); }).join('');
      var rest = d.sites.filter(function (x) { return !seen[x.name]; });
      if (rest.length) h += '<li aria-hidden="true" style="padding:6px 8px 2px;font-size:12px;opacity:.6">' + esc(t('sw.all', { n: d.sites.length })) + '</li>' + rest.map(function (x) { return row(x, false); }).join('');
    }
    list.innerHTML = h;
  }
  function mount(box, opt) {
    opt = opt || {};
    box.innerHTML = '<div style="padding:6px 4px 4px"><div style="font-size:12px;opacity:.7;padding:0 4px 6px">' + esc(t('sw.title')) + '</div>' +
      '<input type="search" data-sw-q placeholder="' + esc(t('sw.search')) + '" aria-label="' + esc(t('sw.search')) + '" autocomplete="off" style="width:100%;box-sizing:border-box;padding:7px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;font:inherit">' +
      '<ul data-sw-list role="list" style="list-style:none;margin:6px 0 0;padding:0;max-height:320px;overflow:auto"><li style="padding:8px;opacity:.7">' + esc(t('sw.loading')) + '</li></ul>' +
      '<p data-sw-msg role="status" style="margin:4px 4px 0;font-size:12px;opacity:.8"></p></div>';
    var q = box.querySelector('[data-sw-q]');
    load().then(function (d) {
      draw(box, d, '');
      if (d.sites.length <= 6) q.style.display = 'none';   // 몇 개뿐이면 찾기 칸 없이
    }).catch(function () { var l = box.querySelector('[data-sw-list]'); if (l) l.innerHTML = '<li style="padding:8px">' + esc(t('sw.fail')) + '</li>'; });
    q.addEventListener('input', function () { if (cache) draw(box, cache, q.value); });
    box.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-sw-pick]'); if (!b) return;
      e.preventDefault();
      var n = b.getAttribute('data-sw-pick');
      if (cache && n === cache.current) { if (opt.onSame) opt.onSame(); return; }
      var msg = box.querySelector('[data-sw-msg]'); if (msg) msg.textContent = t('sw.going');
      if (cache) remember(cache.current);   // 떠나는 아티스트도 최근 목록에
      remember(n);
      fetch('/api/admin/multi/hop', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ site: n, tab: (typeof opt.tab === 'function' ? opt.tab() : opt.tab) || '' }) })
        .then(function (r) { return r.json(); })
        .then(function (d) { if (!d || !d.url) throw d; location.href = d.url; })
        .catch(function () { if (msg) msg.textContent = t('sw.fail'); });
    });
    return { focus: function () { if (q.style.display !== 'none') q.focus(); } };
  }
  AML.switcher = { mount: mount };
})();
