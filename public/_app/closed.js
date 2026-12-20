/* (WD-1) 닫힌 사이트 화면(/closed.html) — 방문자 언어로 글자 바꾸기 */
(function () {
  var A = window.AML;
  if (!A || !A.setLang) return;
  A.setLang(A.pickLang('en')).then(function () {
    document.title = A.t('closed.title');
    var els = document.querySelectorAll('[data-t]');
    for (var i = 0; i < els.length; i++) els[i].textContent = A.t(els[i].getAttribute('data-t'));
  });
})();
