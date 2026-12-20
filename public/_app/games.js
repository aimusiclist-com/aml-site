/* (GAME-1, 형 11-21) 개인사이트 큰 재생 화면의 🎮 게임 — 방문자가 🎮 를 처음 누를 때만 받는 파일(첫 화면 무게 +0).
 * 게임은 게임 서버(D.games, 예 https://aml-games.xxx.workers.dev/games/)의 iframe 으로만 연다 — 파일·요청 모두 게임 서버로 가므로
 * 이 사이트(아티스트 Worker·R2) 요청은 늘지 않는다. 최고 점수·게임 설정은 이 브라우저(localStorage)에만. 세계 순위는 결과 화면에서 보기만(GAME-2 — 우리사이트의 정적 순위 파일, 점수는 보내지 않음).
 * 시작·멈춤·결과 화면은 여기서 그린다(게임은 그리지 않는다 — 안드로이드·PC 와 같게). 음악은 그대로 흐른다(게임은 소리 없음).
 * 아래 AmlGameHost 는 aimusiclist 저장소 work/android-1 의 android/games/web/aml-host.js 를 그대로 옮긴 것(규격 api 1).
 */
(function () {
  'use strict';
  var S = {"en": {"games_title": "Games", "games_getting": "Getting the game…", "games_best": "My best {n}", "game_start": "Start", "game_resume": "Resume", "game_paused": "Paused", "game_score": "Score", "game_new_best": "New best!", "game_again": "Play again", "game_other": "Another game", "game_close": "Close game", "game_error": "This game couldn't open.", "rank_world": "World ranking", "rank_title": "Game rankings", "rank_daily": "Scores from today's games show up in the rankings the next day.", "rank_login": "Only games played while logged in are counted.", "rank_channel_note": "The rankings show the channel of the song that was playing the moment your game ended.", "rank_updated": "Updated {when}", "rank_next": "Next update {when}", "rank_empty": "No rankings yet.", "rank_submit": "Add to rankings", "games_list": "All games"}, "ko": {"games_title": "게임", "games_getting": "게임을 받는 중이에요…", "games_best": "내 최고 {n}", "game_start": "시작", "game_resume": "이어서 하기", "game_paused": "잠깐 멈춤", "game_score": "점수", "game_new_best": "새 기록!", "game_again": "다시 하기", "game_other": "다른 게임", "game_close": "게임 닫기", "game_error": "이 게임을 열 수 없어요.", "rank_world": "World 순위", "rank_title": "게임 순위", "rank_daily": "오늘 게임하신 점수는 다음 날 순위에 나와요.", "rank_login": "로그인하고 즐기신 분만 순위에 올라가요.", "rank_channel_note": "순위에는 게임이 끝나는 순간 재생되고 있던 곡의 채널이 소개돼요.", "rank_updated": "{when}에 바뀜", "rank_next": "다음에 바뀌는 때 {when}", "rank_empty": "아직 순위가 없어요.", "rank_submit": "순위에 올리기", "games_list": "게임 목록"}, "ja": {"games_title": "ゲーム", "games_getting": "ゲームを入手しています…", "games_best": "自己ベスト {n}", "game_start": "スタート", "game_resume": "再開", "game_paused": "一時停止中", "game_score": "スコア", "game_new_best": "新記録！", "game_again": "もう一度", "game_other": "別のゲーム", "game_close": "ゲームを閉じる", "game_error": "このゲームを開けませんでした。", "rank_world": "世界ランキング", "rank_title": "ゲームランキング", "rank_daily": "今日のゲームのスコアは、翌日のランキングに反映されます。", "rank_login": "ログインして遊んだ分だけが集計されます。", "rank_channel_note": "ランキングには、ゲームが終わった瞬間に流れていた曲のチャンネルが紹介されます。", "rank_updated": "{when}に更新", "rank_next": "次の更新 {when}", "rank_empty": "まだランキングがありません。", "rank_submit": "ランキングに登録", "games_list": "ゲーム一覧"}, "de": {"games_title": "Spiele", "games_getting": "Spiel wird geladen …", "games_best": "Mein Rekord: {n}", "game_start": "Start", "game_resume": "Weiter", "game_paused": "Pausiert", "game_score": "Punkte", "game_new_best": "Neuer Rekord!", "game_again": "Nochmal spielen", "game_other": "Anderes Spiel", "game_close": "Spiel schließen", "game_error": "Dieses Spiel konnte nicht geöffnet werden.", "rank_world": "Weltrangliste", "rank_title": "Spiel-Ranglisten", "rank_daily": "Die Punkte aus den heutigen Spielen erscheinen am nächsten Tag in der Rangliste.", "rank_login": "Gezählt werden nur Spiele, die angemeldet gespielt wurden.", "rank_channel_note": "In der Rangliste wird der Kanal des Songs vorgestellt, der lief, als dein Spiel endete.", "rank_updated": "Aktualisiert {when}", "rank_next": "Nächste Aktualisierung {when}", "rank_empty": "Noch keine Ranglisten.", "rank_submit": "In die Rangliste eintragen", "games_list": "Alle Spiele"}, "es": {"games_title": "Juegos", "games_getting": "Obteniendo el juego…", "games_best": "Mi récord: {n}", "game_start": "Empezar", "game_resume": "Continuar", "game_paused": "En pausa", "game_score": "Puntuación", "game_new_best": "¡Nuevo récord!", "game_again": "Jugar otra vez", "game_other": "Otro juego", "game_close": "Cerrar juego", "game_error": "No se pudo abrir este juego.", "rank_world": "Ranking mundial", "rank_title": "Clasificaciones de juegos", "rank_daily": "Las puntuaciones de las partidas de hoy aparecen en la clasificación al día siguiente.", "rank_login": "Solo cuentan las partidas jugadas con la sesión iniciada.", "rank_channel_note": "En la clasificación aparece el canal de la canción que sonaba en el momento en que terminó tu partida.", "rank_updated": "Actualizado {when}", "rank_next": "Próxima actualización {when}", "rank_empty": "Aún no hay clasificaciones.", "rank_submit": "Subir a la clasificación", "games_list": "Todos los juegos"}, "fr": {"games_title": "Jeux", "games_getting": "Récupération du jeu…", "games_best": "Mon record : {n}", "game_start": "Commencer", "game_resume": "Reprendre", "game_paused": "En pause", "game_score": "Score", "game_new_best": "Nouveau record !", "game_again": "Rejouer", "game_other": "Un autre jeu", "game_close": "Fermer le jeu", "game_error": "Impossible d'ouvrir ce jeu.", "rank_world": "Classement mondial", "rank_title": "Classements des jeux", "rank_daily": "Les scores des parties d'aujourd'hui apparaissent dans le classement le lendemain.", "rank_login": "Seules les parties jouées en étant connecté sont comptées.", "rank_channel_note": "Le classement présente la chaîne de la chanson qui jouait au moment où votre partie s'est terminée.", "rank_updated": "Mis à jour {when}", "rank_next": "Prochaine mise à jour {when}", "rank_empty": "Pas encore de classement.", "rank_submit": "Ajouter au classement", "games_list": "Tous les jeux"}, "hi": {"games_title": "गेम", "games_getting": "गेम लाया जा रहा है…", "games_best": "मेरा सर्वश्रेष्ठ {n}", "game_start": "शुरू करें", "game_resume": "जारी रखें", "game_paused": "रुका हुआ", "game_score": "स्कोर", "game_new_best": "नया रिकॉर्ड!", "game_again": "फिर से खेलें", "game_other": "दूसरा गेम", "game_close": "गेम बंद करें", "game_error": "यह गेम नहीं खुल सका।", "rank_world": "विश्व रैंकिंग", "rank_title": "गेम रैंकिंग", "rank_daily": "आज के गेम के स्कोर अगले दिन रैंकिंग में दिखते हैं।", "rank_login": "केवल लॉग इन करके खेले गए गेम ही गिने जाते हैं।", "rank_channel_note": "रैंकिंग में उस गाने का चैनल दिखाया जाता है जो आपका गेम खत्म होते समय चल रहा था।", "rank_updated": "{when} को अपडेट हुई", "rank_next": "अगला अपडेट {when}", "rank_empty": "अभी कोई रैंकिंग नहीं है।", "rank_submit": "रैंकिंग में जोड़ें", "games_list": "सभी गेम"}, "id": {"games_title": "Game", "games_getting": "Mengambil game…", "games_best": "Skor terbaikku: {n}", "game_start": "Mulai", "game_resume": "Lanjutkan", "game_paused": "Dijeda", "game_score": "Skor", "game_new_best": "Rekor baru!", "game_again": "Main lagi", "game_other": "Game lain", "game_close": "Tutup game", "game_error": "Game ini tidak bisa dibuka.", "rank_world": "Peringkat dunia", "rank_title": "Peringkat game", "rank_daily": "Skor dari game hari ini muncul di peringkat keesokan harinya.", "rank_login": "Hanya game yang dimainkan saat masuk akun yang dihitung.", "rank_channel_note": "Peringkat menampilkan kanal lagu yang sedang diputar saat permainanmu berakhir.", "rank_updated": "Diperbarui {when}", "rank_next": "Pembaruan berikutnya {when}", "rank_empty": "Belum ada peringkat.", "rank_submit": "Masukkan ke peringkat", "games_list": "Semua game"}, "it": {"games_title": "Giochi", "games_getting": "Download del gioco…", "games_best": "Il mio record: {n}", "game_start": "Inizia", "game_resume": "Riprendi", "game_paused": "In pausa", "game_score": "Punteggio", "game_new_best": "Nuovo record!", "game_again": "Gioca ancora", "game_other": "Un altro gioco", "game_close": "Chiudi gioco", "game_error": "Impossibile aprire questo gioco.", "rank_world": "Classifica mondiale", "rank_title": "Classifiche dei giochi", "rank_daily": "I punteggi delle partite di oggi compaiono in classifica il giorno dopo.", "rank_login": "Contano solo le partite giocate dopo aver effettuato l'accesso.", "rank_channel_note": "La classifica presenta il canale del brano in riproduzione nel momento in cui è finita la tua partita.", "rank_updated": "Aggiornato {when}", "rank_next": "Prossimo aggiornamento {when}", "rank_empty": "Ancora nessuna classifica.", "rank_submit": "Aggiungi alla classifica", "games_list": "Tutti i giochi"}, "pt-br": {"games_title": "Jogos", "games_getting": "Baixando o jogo…", "games_best": "Meu recorde: {n}", "game_start": "Começar", "game_resume": "Continuar", "game_paused": "Pausado", "game_score": "Pontuação", "game_new_best": "Novo recorde!", "game_again": "Jogar de novo", "game_other": "Outro jogo", "game_close": "Fechar jogo", "game_error": "Não foi possível abrir este jogo.", "rank_world": "Ranking mundial", "rank_title": "Rankings de jogos", "rank_daily": "As pontuações dos jogos de hoje aparecem no ranking no dia seguinte.", "rank_login": "Só contam as partidas jogadas com login feito.", "rank_channel_note": "O ranking mostra o canal da música que estava tocando no momento em que sua partida terminou.", "rank_updated": "Atualizado {when}", "rank_next": "Próxima atualização {when}", "rank_empty": "Ainda não há rankings.", "rank_submit": "Enviar para o ranking", "games_list": "Todos os jogos"}, "ru": {"games_title": "Игры", "games_getting": "Загрузка игры…", "games_best": "Мой рекорд: {n}", "game_start": "Начать", "game_resume": "Продолжить", "game_paused": "Пауза", "game_score": "Счёт", "game_new_best": "Новый рекорд!", "game_again": "Сыграть ещё раз", "game_other": "Другая игра", "game_close": "Закрыть игру", "game_error": "Не удалось открыть эту игру.", "rank_world": "Мировой рейтинг", "rank_title": "Игровые рейтинги", "rank_daily": "Результаты сегодняшних игр появятся в рейтинге на следующий день.", "rank_login": "Учитываются только игры, сыгранные после входа в аккаунт.", "rank_channel_note": "В рейтинге показывается канал песни, которая играла в момент окончания игры.", "rank_updated": "Обновлено {when}", "rank_next": "Следующее обновление {when}", "rank_empty": "Рейтингов пока нет.", "rank_submit": "Добавить в рейтинг", "games_list": "Все игры"}, "th": {"games_title": "เกม", "games_getting": "กำลังรับเกม…", "games_best": "คะแนนสูงสุดของฉัน {n}", "game_start": "เริ่ม", "game_resume": "เล่นต่อ", "game_paused": "หยุดชั่วคราว", "game_score": "คะแนน", "game_new_best": "สถิติใหม่!", "game_again": "เล่นอีกครั้ง", "game_other": "เกมอื่น", "game_close": "ปิดเกม", "game_error": "เปิดเกมนี้ไม่ได้", "rank_world": "อันดับโลก", "rank_title": "อันดับเกม", "rank_daily": "คะแนนจากเกมที่เล่นวันนี้จะแสดงในอันดับในวันถัดไป", "rank_login": "นับเฉพาะเกมที่เล่นขณะเข้าสู่ระบบเท่านั้น", "rank_channel_note": "ในอันดับจะแนะนำช่องของเพลงที่กำลังเล่นอยู่ตอนที่เกมจบ", "rank_updated": "อัปเดตเมื่อ {when}", "rank_next": "อัปเดตครั้งถัดไป {when}", "rank_empty": "ยังไม่มีอันดับ", "rank_submit": "ส่งเข้าอันดับ", "games_list": "เกมทั้งหมด"}, "tr": {"games_title": "Oyunlar", "games_getting": "Oyun alınıyor…", "games_best": "En iyi skorum: {n}", "game_start": "Başla", "game_resume": "Devam et", "game_paused": "Duraklatıldı", "game_score": "Skor", "game_new_best": "Yeni rekor!", "game_again": "Tekrar oyna", "game_other": "Başka oyun", "game_close": "Oyunu kapat", "game_error": "Bu oyun açılamadı.", "rank_world": "Dünya sıralaması", "rank_title": "Oyun sıralamaları", "rank_daily": "Bugünkü oyunların puanları ertesi gün sıralamada görünür.", "rank_login": "Yalnızca giriş yapılarak oynanan oyunlar sayılır.", "rank_channel_note": "Sıralamada, oyunun bittiği anda çalan şarkının kanalı tanıtılır.", "rank_updated": "Güncellenme: {when}", "rank_next": "Sonraki güncelleme {when}", "rank_empty": "Henüz sıralama yok.", "rank_submit": "Sıralamaya ekle", "games_list": "Tüm oyunlar"}, "vi": {"games_title": "Trò chơi", "games_getting": "Đang tải trò chơi…", "games_best": "Kỷ lục của tôi: {n}", "game_start": "Bắt đầu", "game_resume": "Tiếp tục", "game_paused": "Đã tạm dừng", "game_score": "Điểm", "game_new_best": "Kỷ lục mới!", "game_again": "Chơi lại", "game_other": "Trò chơi khác", "game_close": "Đóng trò chơi", "game_error": "Không mở được trò chơi này.", "rank_world": "Xếp hạng thế giới", "rank_title": "Bảng xếp hạng trò chơi", "rank_daily": "Điểm của các ván chơi hôm nay sẽ lên bảng xếp hạng vào ngày hôm sau.", "rank_login": "Chỉ tính những ván chơi khi đã đăng nhập.", "rank_channel_note": "Bảng xếp hạng giới thiệu kênh của bài hát đang phát vào lúc trò chơi kết thúc.", "rank_updated": "Cập nhật {when}", "rank_next": "Lần cập nhật tới {when}", "rank_empty": "Chưa có bảng xếp hạng.", "rank_submit": "Đưa lên bảng xếp hạng", "games_list": "Tất cả trò chơi"}, "zh-tw": {"games_title": "遊戲", "games_getting": "正在取得遊戲…", "games_best": "我的最高分 {n}", "game_start": "開始", "game_resume": "繼續", "game_paused": "已暫停", "game_score": "分數", "game_new_best": "新紀錄！", "game_again": "再玩一次", "game_other": "換一款遊戲", "game_close": "關閉遊戲", "game_error": "無法開啟這款遊戲。", "rank_world": "世界排名", "rank_title": "遊戲排名", "rank_daily": "今天玩的遊戲分數會在隔天顯示於排名。", "rank_login": "只有登入後遊玩的分數才會列入排名。", "rank_channel_note": "排名中會介紹遊戲結束當下正在播放的歌曲所屬的頻道。", "rank_updated": "更新於 {when}", "rank_next": "下次更新 {when}", "rank_empty": "目前還沒有排名。", "rank_submit": "登上排名", "games_list": "所有遊戲"}};
  var DAY = 864e5, GAP_BTN = 'margin:0 4px';
  var st = { opts: null, list: null, box: null, ui: null, host: null, game: null, lastId: '', timer: 0, score: 0, state: '', last: null };

  function lang() { var l = (window.AML && AML.lang) || 'en'; return S[l] ? l : (S[String(l).split('-')[0]] ? String(l).split('-')[0] : 'en'); }
  function tt(k, p) { var s = (S[lang()] || S.en)[k] || S.en[k] || k; return p ? s.replace(/\{(\w+)\}/g, function (m, x) { return p[x] === undefined ? m : p[x]; }) : s; }
  function pick(o) { if (!o || typeof o !== 'object') return ''; var l = (window.AML && AML.lang) || 'en'; return String(o[l] || o[String(l).split('-')[0]] || o.en || ''); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function num(n) { try { return new Intl.NumberFormat((window.AML && AML.lang) || 'en').format(n); } catch (e) { return String(n); } }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 저장 불가 브라우저 */ } return null; }
  function bestKey(g) { return 'aml_gbest_' + g.id + '@' + (g.sv || 1); }
  function best(g) { var n = parseInt(ls(bestKey(g)) || '0', 10); return n > 0 ? n : 0; }

  // 게임 목록: 하루 한 번만 다시 받는다(게임 서버로 — 이 사이트 요청 +0)
  function loadList(base) {
    var c = null; try { c = JSON.parse(ls('aml_glist') || 'null'); } catch (e) { c = null; }
    if (c && c.base === base && Date.now() - c.at < DAY && c.games && c.games.length) return Promise.resolve(c.games);
    return fetch(base + 'index.json', { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) { if (!r.ok) throw new Error('list'); return r.json(); }).then(function (j) {
      var gs = (j && j.games || []).filter(function (g) { return g && g.api === 1 && typeof g.id === 'string' && typeof g.play === 'string' && g.cap; });
      if (!gs.length) throw new Error('empty');
      ls('aml_glist', JSON.stringify({ base: base, at: Date.now(), games: gs }));
      return gs;
    }).catch(function (e) { if (c && c.base === base && c.games && c.games.length) return c.games; throw e; });
  }
  function randomGame(list, avoid) {
    var pool = list.filter(function (g) { return g.id !== avoid; });
    if (!pool.length) pool = list;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // ── 그리기 ─────────────────────────────────────────────────────────────────
  var CSS = '.aml-game{position:absolute;inset:0;display:flex;flex-direction:column;background:#0B0B0F;color:#fff;border-radius:inherit;overflow:hidden;font:14px/1.4 system-ui,sans-serif;z-index:2}' +
    '.aml-game-bar{display:flex;align-items:center;gap:6px;height:40px;padding:0 6px 0 12px;background:rgb(255 255 255/.06);flex:none}' +
    '.aml-game-name{flex:1;min-width:0;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.aml-game-sc{font-variant-numeric:tabular-nums;opacity:.9;white-space:nowrap}' +
    '.aml-game-bar button{width:34px;height:34px;border:0;border-radius:50%;background:rgb(255 255 255/.12);color:#fff;font-size:15px;line-height:1;cursor:pointer;padding:0;display:grid;place-items:center}' +
    '.aml-game-bar button:disabled{opacity:.35;cursor:default}' +
    '.aml-game-stage{position:relative;flex:1;min-height:240px}' +
    '.aml-game-stage iframe{position:absolute;inset:0}' +
    '.aml-game-ov{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:18px;text-align:center;background:rgb(11 11 15/.86);z-index:3}' +
    '.aml-game-ov[hidden]{display:none}' +
    '.aml-game-ov h3{margin:0;font-size:20px}.aml-game-ov p{margin:0;opacity:.85}' +
    '.aml-game-big{font-size:40px;font-weight:800;font-variant-numeric:tabular-nums}' +
    '.aml-game-new{color:#ffd54a;font-weight:800}' +
    '.aml-game-ov .row{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}' +
    '.aml-game-ov button{min-height:44px;padding:0 20px;border:0;border-radius:22px;font:inherit;font-weight:700;cursor:pointer;background:rgb(255 255 255/.14);color:#fff}' +
    '.aml-game-ov button.pri{background:#fff;color:#111}' +
    '.aml-game-ov a.aml-game-w{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;border-radius:22px;font-weight:700;text-decoration:none;background:rgb(255 255 255/.14);color:#fff}' +
    '.aml-game-ov.is-res{justify-content:flex-start;overflow-y:auto;overscroll-behavior:contain}' +   /* (GAME-2) 결과 + 순위: 칸 안에서 위아래로 */
    '.aml-game-rk{width:100%;max-width:360px;margin-top:6px;text-align:left;font-size:13px}' +
    '.aml-game-rk h4{margin:0 0 6px;font-size:14px;text-align:center}' +
    '.aml-game-rk ol{list-style:none;margin:0;padding:0}' +
    '.aml-game-rk li{display:flex;gap:8px;align-items:baseline;padding:5px 2px;border-bottom:1px solid rgb(255 255 255/.1)}' +
    '.aml-game-rk li b{width:22px;flex:none;text-align:right;opacity:.7;font-variant-numeric:tabular-nums}' +
    '.aml-game-rk li span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.aml-game-rk li small{display:block;opacity:.65;font-size:11px;overflow:hidden;text-overflow:ellipsis}' +
    '.aml-game-rk li small a{color:inherit}' +
    '.aml-game-rk li i{font-style:normal;font-weight:700;font-variant-numeric:tabular-nums}' +
    '.aml-game-rk p{margin:6px 0 0;opacity:.7;font-size:12px;text-align:center}';
  // (GAME-WEB 3.73.0) 메뉴 「게임」 화면의 기본 모양 — :where() = 점수 0 이라 스킨의 어떤 규칙이든 이긴다(스킨이 마음대로 꾸밈)
  var VCSS = ':where(.aml-games-lead){margin:0 0 16px;color:var(--aml-muted,#888)}' +
    ':where(.aml-games){list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:12px}' +
    ':where(.aml-games-wait){padding:12px 0;color:var(--aml-muted,#888)}' +
    ':where(.aml-game-card){display:flex;align-items:center;gap:14px;width:100%;min-height:88px;padding:12px;border:1px solid var(--aml-line,rgb(128 128 128/.25));border-radius:14px;background:var(--aml-panel,transparent);color:inherit;font:inherit;text-align:start;cursor:pointer}' +
    ':where(.aml-game-card):hover{border-color:var(--aml-accent,currentColor)}' +
    ':where(.aml-game-icon){width:64px;height:64px;flex:none;border-radius:12px;object-fit:cover;background:var(--aml-panel-2,rgb(128 128 128/.15));display:grid;place-items:center;font-size:28px}' +
    ':where(.aml-game-text){flex:1;min-width:0;display:grid;gap:2px}' +
    ':where(.aml-game-title){font-weight:700;overflow-wrap:anywhere}' +
    ':where(.aml-game-how){font-size:13px;color:var(--aml-muted,#888);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}' +
    ':where(.aml-game-best){font-size:12px;color:var(--aml-accent,currentColor)}' +
    ':where(.aml-game-go){width:36px;height:36px;flex:none;border-radius:50%;background:var(--aml-accent-fill,#111);color:var(--aml-accent-ink,#fff);display:grid;place-items:center}' +
    ':where(.aml-game-go) svg{width:16px;height:16px}' +
    ':where(.aml-game-room){margin:0 0 20px}' +
    ':where(.aml-game-box){position:relative;width:min(100%,560px);aspect-ratio:1;margin:0 auto;border-radius:16px;overflow:hidden;background:#0b0b0f}';
  function vcss() { if (document.getElementById('aml-games-css')) return; var s = document.createElement('style'); s.id = 'aml-games-css'; s.textContent = VCSS; document.head.insertBefore(s, document.head.firstChild); }
  function css() { if (document.getElementById('aml-game-css')) return; var s = document.createElement('style'); s.id = 'aml-game-css'; s.textContent = CSS; document.head.appendChild(s); }

  function mount(box) {
    css();
    var ui = document.createElement('div');
    ui.className = 'aml-game'; ui.setAttribute('role', 'region');
    ui.innerHTML = '<div class="aml-game-bar"><span class="aml-game-name"></span><span class="aml-game-sc" hidden></span>' +
      '<button type="button" data-g="pause" disabled>⏸</button><button type="button" data-g="close">✕</button></div>' +
      '<div class="aml-game-stage"><div class="aml-game-ov"></div></div>';
    box.appendChild(ui);
    ui.addEventListener('click', onClick);
    return ui;
  }
  function q(s) { return st.ui ? st.ui.querySelector(s) : null; }
  function bar() {
    var g = st.game, run = st.state === 'run';
    q('.aml-game-name').textContent = g ? pick(g.name) || g.id : tt('games_title');
    var sc = q('.aml-game-sc'); sc.hidden = !(run || st.state === 'pause'); sc.textContent = tt('game_score') + ' ' + num(st.score);
    var pb = q('[data-g=pause]'); pb.disabled = !run; pb.setAttribute('aria-label', tt('game_paused')); pb.title = tt('game_paused');
    var cb = q('[data-g=close]'); cb.setAttribute('aria-label', tt('game_close')); cb.title = tt('game_close');
    st.ui.setAttribute('aria-label', tt('games_title'));
  }
  function ov(html, cls) { var o = q('.aml-game-ov'); o.className = 'aml-game-ov' + (cls ? ' ' + cls : ''); if (html === null) { o.hidden = true; o.innerHTML = ''; return; } o.hidden = false; o.innerHTML = html; o.scrollTop = 0; var b = o.querySelector('button.pri') || o.querySelector('button'); if (b) try { b.focus({ preventScroll: true }); } catch (e) { /* */ } }
  function B(act, label, pri) { return '<button type="button" data-g="' + act + '"' + (pri ? ' class="pri"' : '') + '>' + esc(label) + '</button>'; }
  // ── (GAME-2) 세계 순위 1~10위: 우리사이트가 하루 한 번 만드는 정적 파일(opts.rank.r + index.json)만 읽는다 ──
  //   결과 화면을 열 때만 읽는다(미리 받지 않음 — 게임을 안 하는 사람은 0번). 이 브라우저에 넣어 두고 「만든 때(rt)」가 바뀌었을 때만 다시 받는다.
  //   실패하면 30분 뒤에나 다시(받아오기 단추 없음 · 점수를 보내지 않음 · 방문자 = 보기만) — 세 판 통일 결정 3번(11-22).
  var AML_LANGS = ['en', 'ko', 'ja', 'zh-tw', 'es', 'pt-br', 'fr', 'de', 'it', 'ru', 'id', 'vi', 'th', 'tr', 'hi'];
  function board(g) { return g.id + '@' + (g.sv || 1); }
  function loadRank() {
    var R = st.opts && st.opts.rank;
    if (!R) return Promise.resolve(null);
    var c = null; try { c = JSON.parse(ls('aml_grank') || 'null'); } catch (e) { c = null; }
    if (c && c.r === R.r && c.j && (R.rt ? c.rt === R.rt : Date.now() - c.at < DAY)) return Promise.resolve(c.j);
    var f = null; try { f = JSON.parse(ls('aml_grank_fail') || 'null'); } catch (e) { f = null; }   // (통일 3번) 실패하면 30분 뒤에나 다시
    if (f && f.r === R.r && f.rt === (R.rt || '') && Date.now() - f.at < 30 * 6e4) return Promise.resolve(c && c.r === R.r ? c.j : null);
    return fetch(R.r + 'index.json', { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) { if (!r.ok) throw new Error('rank'); return r.json(); }).then(function (j) {
      if (!j || typeof j.boards !== 'object') throw new Error('rank');
      ls('aml_grank', JSON.stringify({ r: R.r, rt: R.rt || '', at: Date.now(), j: j })); ls('aml_grank_fail', null);
      return j;
    }).catch(function () { ls('aml_grank_fail', JSON.stringify({ r: R.r, rt: R.rt || '', at: Date.now() })); return c && c.r === R.r ? c.j : null; });
  }
  function worldUrl(g) {
    var R = st.opts && st.opts.rank, l = lang();
    return R ? R.w + (l !== 'en' && AML_LANGS.indexOf(l) >= 0 ? '/' + l : '') + '/game-rankings?g=' + encodeURIComponent(board(g)) : '';
  }
  function when(iso) { try { return new Date(iso).toLocaleString((window.AML && AML.lang) || 'en', { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return ''; } }
  function drawRank(g, j) {
    var box = q('.aml-game-rk'); if (!box || st.game !== g) return;
    if (!j) { box.hidden = true; return; }   // 순위 파일이 아직 없으면 칸을 보이지 않는다
    var b = j.boards && j.boards[board(g)], rows = b && Array.isArray(b.top) ? b.top.slice(0, 10) : [];
    var h = '<h4>' + esc(tt('rank_title')) + '</h4>';
    if (!rows.length) h += '<p>' + esc(tt('rank_empty')) + '</p>';
    else h += '<ol>' + rows.map(function (r, i) {
      if (!Array.isArray(r)) return '';
      var ch = r[2] ? (/^https:\/\//.test(r[3] || '') ? '<a href="' + esc(r[3]) + '" target="_blank" rel="noopener">' + esc(r[2]) + '</a>' : esc(r[2])) : '';
      return '<li><b>' + (i + 1) + '</b><span>' + esc(r[0]) + (ch ? '<small>' + ch + '</small>' : '') + '</span><i>' + num(+r[1] || 0) + '</i></li>';
    }).join('') + '</ol>';
    h += '<p>' + esc(tt('rank_daily')) + ' ' + esc(tt('rank_login')) + '</p>';
    h += '<p>' + esc(tt('rank_channel_note')) + '</p>';   // (11-22 형) 순위 한 줄의 채널 = 판이 끝날 때 나오던 곡 — 세 판 같은 글·같은 자리
    if (j.at) h += '<p>' + esc(tt('rank_updated', { when: when(j.at) })) + (j.next ? ' · ' + esc(tt('rank_next', { when: when(j.next) })) : '') + '</p>';
    box.innerHTML = h; box.hidden = false;
  }

  function show(state, extra) {
    st.state = state; bar();
    if (state === 'over') st.last = extra;
    var g = st.game;
    if (state === 'load') ov('<p>' + esc(tt('games_getting')) + '</p>');
    else if (state === 'ready') ov('<h3>' + esc(pick(g.name)) + '</h3><p>' + esc(pick(g.how)) + '</p>' + (best(g) ? '<p>' + esc(tt('games_best', { n: num(best(g)) })) + '</p>' : '') + '<div class="row">' + B('start', tt('game_start'), 1) + '</div>');
    else if (state === 'pause') ov('<h3>' + esc(tt('game_paused')) + '</h3><p>' + esc(tt('game_score')) + ' ' + num(st.score) + '</p><div class="row">' + B('resume', tt('game_resume'), 1) + B('other', st.opts.onOther ? tt('games_list') : tt('game_other')) + '</div>');
    else if (state === 'over') {
      var w = worldUrl(g), sub = !!(st.opts.submit && extra.valid && extra.score > 0);   // (GAME-WEB) 순위에 올릴 수 있는 판
      ov('<p>' + esc(tt('game_score')) + '</p><div class="aml-game-big">' + num(extra.score) + '</div>' + (extra.isNew ? '<p class="aml-game-new">' + esc(tt('game_new_best')) + '</p>' : '') +
        '<p style="font-size:13px">' + esc(tt('games_best', { n: num(best(g)) })) + '</p>' + (sub ? '<div class="row">' + B('submit', tt('rank_submit'), 1) + '</div>' : '') + '<div class="row">' + B('again', tt('game_again'), !sub) + B('other', st.opts.onOther ? tt('games_list') : tt('game_other')) +
        (w ? '<a class="aml-game-w" href="' + esc(w) + '" target="_blank" rel="noopener">' + esc(tt('rank_world')) + '</a>' : '') + '</div>' +
        (w ? '<div class="aml-game-rk" hidden></div>' : ''), w ? 'is-res' : '');
      if (w) loadRank().then(function (j) { drawRank(g, j); });
    }
    else if (state === 'error') ov('<p>' + esc(tt('game_error')) + '</p><div class="row">' + B('other', tt('game_other')) + B('close', tt('game_close'), 1) + '</div>');
    else ov(null);
  }

  // ── 게임 하나 열기 ─────────────────────────────────────────────────────────
  function stopLevels() { if (st.timer) { clearInterval(st.timer); st.timer = 0; } }
  function killHost() { stopLevels(); if (st.host) { st.host.destroy(); st.host = null; } }
  function startGame(g) {
    killHost();
    st.game = g; st.score = 0; st.lastId = g.id; ls('aml_glast', g.id);
    show('load');
    var saved = null; try { saved = JSON.parse(ls('aml_gsave_' + g.id) || 'null'); } catch (e) { saved = null; }
    st.host = window.AmlGameHost({
      box: q('.aml-game-stage'), base: st.opts.base, game: g, lang: (window.AML && AML.lang) || 'en', best: best(g), saved: saved,
      onReady: function () { if (st.game === g) show('ready'); },
      onScore: function (n) { st.score = n; if (st.state === 'run') bar(); },
      onOver: function (r) {
        stopLevels(); st.score = r.score;
        var isNew = false;
        if (r.valid && r.score > 0 && r.score > best(g)) { ls(bestKey(g), String(r.score)); isNew = true; }   // 한 시간·한도를 넘은 점수(valid=false)는 기록에 넣지 않는다
        // (GAME-WEB 3.73.0) 판이 끝난 순간 나오던 곡(PC판과 같은 규칙) — 「순위에 올리기」가 이 곡과 함께 aimusiclist 로 연다
        var now = null; try { now = st.opts.now ? st.opts.now() : null; } catch (e) { now = null; }
        show('over', { score: r.score, isNew: isNew, valid: !!r.valid, ms: Math.max(0, Math.round(+r.playedMs || 0)), at: Date.now(), track: now });
      },
      onSave: function (o) { try { ls('aml_gsave_' + g.id, JSON.stringify(o)); } catch (e) { /* */ } },
      onHaptic: function () { try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* */ } },
      onError: function () { killHost(); show('error'); }
    });
    if (!st.host) show('error');
  }
  function run() {
    if (!st.host) return;
    show('run');
    stopLevels();
    if (st.game && st.game.music && st.opts.levels) st.timer = setInterval(function () { var v = st.opts.levels(); if (v) st.host && st.host.levels(v); }, 50);   // 음악 크기 7칸, 1초에 20번
  }
  function onClick(e) {
    var b = e.target.closest && e.target.closest('[data-g]'); if (!b) return;
    var a = b.getAttribute('data-g');
    if (a === 'start' || a === 'again') { st.score = 0; st.host && st.host.start(); run(); }
    else if (a === 'pause') api.pause();
    else if (a === 'resume') { st.host && st.host.resume(); run(); }
    else if (a === 'other') { if (st.opts.onOther) { var oo = st.opts.onOther; api.close(true); oo(); } else next(); }
    else if (a === 'submit') { var u = st.last && st.opts.submit ? st.opts.submit(st.game, st.last) : ''; if (u && st.opts.openWin) st.opts.openWin(u); }
    else if (a === 'close') api.close();
  }
  function next() {
    show('load');
    loadList(st.opts.base).then(function (list) { st.list = list; if (st.ui) startGame(randomGame(list, st.lastId)); }).catch(function () { killHost(); if (st.ui) show('error'); });
  }

  var api = {
    /** opts: { box(크기 있는 칸), base(게임 서버 /games/), rank({r, rt, w} | null — GAME-2 세계 순위), levels() → 7칸 0~1, onClose() } */
    open: function (opts) {
      if (st.ui && st.box === opts.box) { if (st.state === 'pause') return; api.close(true); }
      else if (st.ui) api.close(true);
      st.opts = opts; st.box = opts.box; st.lastId = st.lastId || ls('aml_glast') || '';
      st.ui = mount(opts.box);
      if (opts.pick) loadList(opts.base).then(function (list) {   // (GAME-WEB) 게임 목록 화면에서 고른 게임
        st.list = list; var g = list.filter(function (x) { return x.id === opts.pick; })[0];
        if (st.ui) { if (g) startGame(g); else show('error'); }
      }).catch(function () { killHost(); if (st.ui) show('error'); });
      else next();
    },
    /** (GAME-WEB 3.73.0) 게임 목록 화면용 — 하루 한 번 받는 목록(게임 서버) · 지금 언어의 이름·설명 · 내 최고 */
    list: function (base) { vcss(); return loadList(base); },
    name: function (g) { return pick(g.name) || g.id; },
    how: function (g) { return pick(g.how); },
    best: function (g) { return best(g); },
    t: function (k) { return tt(k); },
    get box() { return st.box; },
    pause: function () { if (st.state !== 'run' || !st.host) return; stopLevels(); st.host.pause(); show('pause'); },
    close: function (quiet) {
      killHost();
      if (st.ui) { st.ui.removeEventListener('click', onClick); if (st.ui.parentNode) st.ui.parentNode.removeChild(st.ui); }
      st.ui = null; st.state = ''; st.game = null;
      var cb = st.opts && st.opts.onClose; st.box = null;
      if (!quiet && cb) cb();
    },
    get active() { return !!st.ui; },
    /** (GAME-2 통일 5번) 결과 · 「열 수 없어요」 화면인가 — 이때 사람이 곡을 바꾸면 visitor.js 가 닫는다 */
    get ended() { return st.state === 'over' || st.state === 'error'; }
  };
  // 탭이 가려지면 aml-host 가 게임을 멈춘다 → 여기서도 멈춤 화면을 보인다
  document.addEventListener('visibilitychange', function () { if (document.hidden) api.pause(); });
  window.AML_GAMES = api;
})();

/*
 * aml-host.js — 웹 화면(개인사이트 · PC판 · 우리사이트)에 AIMusicList 게임을 끼우는 쪽 (규격 api 1)
 *
 * 게임은 「게임 서버」의 주소에서 iframe 으로 연다(다른 출처 + sandbox="allow-scripts" → 게임은 이 화면의 쿠키·저장소·DOM 을 볼 수 없다).
 * 게임과 주고받는 말은 postMessage 의 JSON 글 한 줄이고, 뜻은 안드로이드 앱과 똑같다(게임 설계도 v1 §4 · §8).
 *
 *   var host = AmlGameHost({
 *     box:   document.getElementById('game'),      // ★ 크기가 분명한 칸(폭·높이가 0 이 아니어야 한다). iframe 이 이 칸을 꽉 채운다
 *     base:  'https://…/games/',                   // 곡 목록 파일의 games.u
 *     game:  목록(index.json)의 게임 한 줄,           // { id, v, sv, play, entry, cap:{max,perSec}, music, … }
 *     lang:  'ko', best: 1230, saved: null,        // 화면 언어 · 이 게임의 내 최고 · AML.save 로 저장해 둔 값
 *     onReady:  function () {},                    // 게임이 준비됨 → 시작 화면([시작] 단추)을 보여 준다
 *     onScore:  function (n) {},                   // 판 도중 점수
 *     onOver:   function (r) {},                   // 한 판 끝: { score, playedMs, valid } — valid 가 false 면 최고 기록·순위에 쓰지 않는다
 *     onSave:   function (o) {},                   // 작은 설정(4,000자까지) — 게임별로 저장해 두었다가 다음에 saved 로 돌려준다
 *     onHaptic: function () {},                    // 짧은 진동(되면)
 *     onError:  function (why) {}                  // 'timeout'(15초 안에 준비 안 됨) · 'bad-game'(목록 한 줄이 이상함)
 *   });
 *   host.start();  host.pause();  host.resume();  host.levels([7칸 0~1]);  host.destroy();
 *
 * 꼭 지킬 것: ① 시작·결과·멈춤 화면은 이쪽(플레이어)이 그린다 ② 화면이 가려지면 pause(이 파일이 탭 숨김은 알아서 한다) ③ 한 시간은 이쪽이 잰다.
 */
(function (root) {
  'use strict';
  var API = 1, MAX = 999999999, READY_MS = 15000;

  function AmlGameHost(opt) {
    var g = opt.game || {}, box = opt.box, frame = null, dead = false, ready = false;
    var running = false, started = false, over = false, acc = 0, from = 0, timer = 0;
    function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }
    function played() { return Math.round(acc + (running ? now() - from : 0)); }
    function call(f, a) { if (typeof f === 'function') { try { f(a); } catch (e) { if (root.console) console.error(e); } } }
    function send(m) { if (dead || !frame || !frame.contentWindow) return; m.aml = API; frame.contentWindow.postMessage(JSON.stringify(m), '*'); }

    // 목록 한 줄 확인: 게임 폴더는 play/{id}-{v}/ 모양만, 시작 파일은 그 안의 html 만
    var okPlay = typeof g.play === 'string' && /^play\/[a-z0-9-]{3,24}-\d{1,6}\/$/.test(g.play);
    var entry = typeof g.entry === 'string' && /^[A-Za-z0-9_.-]+\.html$/.test(g.entry) ? g.entry : 'index.html';
    var base = String(opt.base || '');
    if (!box || !okPlay || !/^https:\/\/[^\s]+\/$/.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/[^\s]*\/$/.test(base)) { call(opt.onError, 'bad-game'); return null; }

    function onMsg(e) {
      if (dead || !frame || e.source !== frame.contentWindow) return;      // 이 게임 칸에서 온 말만
      var m = e.data; if (typeof m === 'string') { try { m = JSON.parse(m); } catch (x) { return; } }
      if (!m || m.aml !== API) return;
      if (m.t === 'ready') {
        if (timer) { clearTimeout(timer); timer = 0; }
        ready = true;
        send({ t: 'init', lang: String(opt.lang || 'en'), best: Math.max(0, Math.floor(Number(opt.best) || 0)), saved: opt.saved === undefined ? null : opt.saved });
        call(opt.onReady);
      } else if (m.t === 'score') {
        if (running) call(opt.onScore, clamp(m.s));
      } else if (m.t === 'over') {
        if (!started || over) return;
        var ms = played(); running = false; over = true;
        var s = clamp(m.s), cap = g.cap || {};
        var valid = s <= (Number(cap.max) || 0) && s <= (Number(cap.perSec) || 0) * (ms / 1000 + 1);    // 한 시간은 이쪽이 잰 것으로(게임이 알려 주는 시간은 믿지 않는다)
        call(opt.onOver, { score: s, playedMs: ms, valid: valid });
      } else if (m.t === 'save') {
        var d; try { d = JSON.stringify(m.d); } catch (x) { d = null; }
        if (d && d.length <= 4000) call(opt.onSave, m.d);
      } else if (m.t === 'haptic') call(opt.onHaptic);
    }
    function clamp(n) { n = Math.floor(Number(n)); if (!isFinite(n) || n < 0) n = 0; return n > MAX ? MAX : n; }
    function onHide() { if (document.hidden) api.pause(); }                // 탭이 가려지면 멈춘다(다시 하기는 사용자가 누를 때)

    var api = {
      /** 한 판 시작(「다시 하기」도 이것) */
      start: function () { if (dead || !ready) return; acc = 0; from = now(); running = true; started = true; over = false; send({ t: 'start' }); },
      pause: function () { if (dead || !running) return; acc += now() - from; running = false; send({ t: 'pause' }); },
      resume: function () { if (dead || !started || running || over) return; from = now(); running = true; send({ t: 'resume' }); },
      /** 음악 크기 7칸(각 0~1), 1초에 20번쯤 — game.music 이 true 인 게임에만, 달리는 동안만 */
      levels: function (v) { if (running && g.music && v && v.length) send({ t: 'levels', v: Array.prototype.slice.call(v, 0, 7) }); },
      destroy: function () {
        if (dead) return; dead = true; running = false;
        if (timer) clearTimeout(timer);
        root.removeEventListener('message', onMsg); document.removeEventListener('visibilitychange', onHide);
        if (frame && frame.parentNode) frame.parentNode.removeChild(frame); frame = null;
      },
      get running() { return running; }, get ready() { return ready; }, get playedMs() { return played(); }
    };

    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');                        // ★ allow-same-origin 을 넣지 않는다
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('allow', '');
    frame.setAttribute('title', (g.name && (g.name[opt.lang] || g.name.en)) || 'game');
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0;background:#0B0B0F';
    root.addEventListener('message', onMsg); document.addEventListener('visibilitychange', onHide);
    timer = setTimeout(function () { timer = 0; if (!ready && !dead) call(opt.onError, 'timeout'); }, READY_MS);
    frame.src = base + g.play + entry;
    box.appendChild(frame);
    return api;
  }

  root.AmlGameHost = AmlGameHost;
})(typeof window !== 'undefined' ? window : this);
