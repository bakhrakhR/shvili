/* Швиль — экраны, ввод и синхронизация. Состояние партии всегда выводится из журнала событий. */
(function () {
  'use strict';
  const { Engine: E, Art, Texts: X, Net, Bell, Mine, QR } = window;
  const $ = id => document.getElementById(id);
  const version = new URLSearchParams(((document.currentScript || {}).src || '').split('?')[1]).get('v');
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const plural = (n, one, few, many) => {
    const a = Math.abs(n) % 100, b = a % 10;
    return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
  };
  const points = n => `${n} ${plural(n, 'очко', 'очка', 'очков')}`;
  const stars = n => `${n} ${plural(n, 'звезда', 'звезды', 'звёзд')}`;
  const cap = s => s[0].toUpperCase() + s.slice(1);
  const listed = (a, last) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ` ${last} ` + a.at(-1); // «а, б и в»

  const store = { // хранилище браузера может отсутствовать, игра обязана работать и без него
    get(k, d) { try { return JSON.parse(localStorage.getItem('shvil.' + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('shvil.' + k, JSON.stringify(v)); } catch { /* только память */ } },
  };

  /* ---------- Состояние ---------- */

  let room = null;   // {local, code, token, seat, names, events, state, started, skew}
  let view = 0;      // чей парк смотрим
  let atTable = false; // вид «весь стол»: все парки сразу
  let toTable = false; // ход начат из этого вида, после хода туда и вернёмся
  let draft = {};    // незавершённый ход
  let fx = {};       // что оживить при ближайшей отрисовке
  let live = store.get('live', false); // считать ли очки по ходу партии
  let revealed = false;               // итоги этой партии уже открыты
  const counting = () => live || revealed;
  let busy = false;  // действие в пути; у каждого свой объект, чтобы опоздавший ответ не трогал чужое
  let visit = 0;     // растёт при каждой смене экрана или комнаты
  let keyboard = false; // управляют с клавиатуры: после отрисовки возвращаем фокус
  let timer = 0, shownOver = -1, seenMoves = -1;
  let past = null;   // просмотр ходов игрока view: после скольких его ходов показываем парк; null: парк как сейчас
  let hold = null, holdTimer = 0; // соперник сходил: взятая пара ещё секунду видна в прежнем ряду
  const cam = { x: 0, y: 0, k: 1, auto: true };

  const S = () => room && room.state;
  const myTurn = () => !!S() && !S().over && room.seat === S().turn;
  const acts = () => { const p = S() && S().players[room.seat]; return p ? p.acts : -1; };
  // first: сначала животное, потом тайл; mark: веха на новый тайл; spare: пара из личного запаса.
  // acts — сколько действий я сделал до этого черновика: если число выросло, черновик устарел.
  const freshDraft = () => ({ step: 'pick', tile: null, token: null, at: null, rot: 0, put: null, free: false, first: false, skip: false, marks: [], mark: null, spare: false, acts: acts() });
  const keysPhase = () => !!S() && S().phase === 'keys';
  const spareOpen = () => !!S() && E.canSpare(S(), room.seat);
  const acting = () => myTurn() || (draft.spare && spareOpen()); // могу распоряжаться полем сейчас
  // Откуда берём: общий ряд, ключевые тайлы подготовки или свой запас.
  function source() {
    const s = S();
    if (draft.spare) { const l = s.players[room.seat].spare; return { tiles: l.map(x => x.tile), tokens: l.map(x => x.token) }; }
    if (s.phase === 'keys') return { tiles: s.keys, tokens: s.keys.map(() => null) };
    return s.row;
  }
  const name = seat => room.local ? 'Вы' : room.names[seat] || 'Игрок ' + (seat + 1);

  // В сети ли игрок. undefined, если неизвестно: соло, нет связи или в базе прежний supabase.sql.
  const HERE_SEC = 25;
  const here = i => !room || room.local || !room.seen ? undefined : i === room.seat ? !room.offline : room.offline || room.seen[i] == null ? undefined : room.seen[i] < HERE_SEC;
  const dot = i => { const h = here(i); return h === undefined ? '' : `<i class="here ${h ? 'on' : 'off'}" role="img" aria-label="${h ? 'в сети' : 'не в сети'}" title="${h ? 'В сети' : 'Не в сети'}"></i>`; };
  const crowd = r => r.names.map((_, i) => here(i)).join(); // чтобы заметить перемену

  let toastTimer = 0;
  // Сообщение лежит в верхнем слое, чтобы не прятаться под открытым окном. Ошибка держится дольше, нажатие её убирает.
  function toast(text, ms = 4200) {
    const t = $('toast');
    if (t.matches(':popover-open')) t.hidePopover();
    t.textContent = text;
    aloud(text);
    t.classList.add('on');
    t.showPopover();
    underSays();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hushToast, ms);
  }
  const aloud = text => { $($('sheet').open ? 'heardIn' : 'heard').textContent = text; }; // под открытым окном экранный диктор ничего не читает
  function hushToast() { $('toast').classList.remove('on'); if ($('toast').matches(':popover-open')) $('toast').hidePopover(); }
  $('toast').onclick = hushToast;
  const fail = e => toast(X.ERRORS[e.code] || 'Сервер не ответил как ожидалось. Попробуйте ещё раз.', 10e3);
  // Кнопка в работе: не бледнеет, держит ширину и говорит, что делает. Возвращает функцию «готово».
  function work(b, text) {
    if (!b) return () => {};
    const rest = b.innerHTML, width = b.style.minWidth;
    b.style.minWidth = b.offsetWidth + 'px';
    b.setAttribute('aria-busy', 'true');
    if (text) b.innerHTML = Art.spin + esc(text);
    return () => { b.removeAttribute('aria-busy'); b.style.minWidth = width; if (text) b.innerHTML = rest; };
  }
  // Меняем разметку, только если она изменилась: иначе кнопка исчезает прямо под пальцем.
  const painted = new WeakMap();
  const paint = (el, html) => { if (painted.get(el) !== html) { el.innerHTML = html; painted.set(el, html); } };
  const now = () => Date.now() + (room ? room.skew : 0); // время сервера
  const show = screen => {
    const moved = document.body.dataset.screen !== screen;
    document.body.dataset.screen = screen;
    if (moved) { document.body.classList.add('warm'); scrollTo(0, 0); } // прежний экран могли пролистать, новый начинается сверху; самый первый показываем без проявления
    if (screen !== 'game') document.title = 'Швиль';
  };

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  function countTo(el, from, to) { // число очков набегает, а не перескакивает
    if (from === to || still.matches || document.hidden) { el.textContent = to; return; }
    const t0 = performance.now(), ms = 650;
    el.textContent = from;
    const tick = t => {
      const k = Math.min(1, (t - t0) / ms);
      if (!el.isConnected) return;
      el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ---------- Журнал ---------- */

  function addEvents(list, r = room) {
    for (const e of list) {
      if (e.idx !== r.events.length) continue;
      const was = r.state && r.state.last;
      r.events.push(e);
      r.state = E.reduce(r.state, e);
      if (e.action.t === 'start' && r.state && !r.state.moves) r.laid = [];
      else if (r.state && r.state.last !== was && r.state.last.at) r.laid.push(r.state.last); // отклонённый ход сюда не попадёт
    }
    if (r.local && r.events.length) { store.set('solo', r.events); Mine.soon(1200); }
  }

  let first0 = true, backTimer = 0;
  let before = null; // прошлое показанное состояние, чтобы понять, что изменилось
  function changed(s, stamp) { // что изменилось на столе с прошлого показа
    const first = first0 = seenMoves < 0, next = stamp === seenMoves + 1, l = s.last, laid = !!l && (l.t === 'turn' || l.t === 'spare'), mine = !!l && l.seat === room.seat;
    seenMoves = stamp;
    // Кто-то сыграл пару из запаса, пока я обдумываю своё: черновик остаётся.
    const keep = !first && s.moves > 0 && !s.over && (draft.step !== 'pick' || draft.spare || draft.free) && draft.acts === acts() &&
      (draft.spare ? spareOpen() : myTurn() && !!before && before.turn === s.turn && before.phase === s.phase);
    if (keep && draft.mark && !s.open[draft.mark.t].includes(draft.mark.c)) {
      draft.mark = null; draft.put = draft.first ? draft.put : null; draft.step = 'mark';
      toast('Эту карту вехи только что взяли. Выберите другую.');
    }
    if (!keep) {
      const more = draft.spare && mine && l.t === 'trade' && spareOpen(); // после обмена остаёмся в запасе
      draft = freshDraft(); draft.spare = more;
      if (first || mine || myTurn() || !s.moves) cam.auto = true; // чужой ход не сбивает приближение
    }
    if ($('sheet').open) {
      const kind = $('sheet').dataset.kind;
      if (kind === 'marks') { if (keep && draft.step === 'mark') openSheet('marks'); else $('sheet').close(); }
      if (kind === 'cards') $('sheetBody').innerHTML = cardsHtml();
      if (kind === 'drop' && !E.canDrop(s, room.seat, now())) $('sheet').close();
    }
    const was = view;
    if (s.moves === 0) { shownOver = -1; lookedAt = 0; }
    hold = null;
    if (!s.over) revealed = false;
    if (toTable && !keep && mine && l.t !== 'cull' && l.t !== 'wipe' && l.t !== 'trade') { atTable = true; toTable = false; }
    fx = {};
    if (!first && before && before.n === s.n && s.moves > 0) {
      const old = [...before.row.tiles], oldT = [...before.row.tokens];
      fx.tiles = s.row.tiles.map((x, i) => x !== null && (s.solo ? !old.includes(x) : x !== old[i]));
      fx.tokens = s.row.tokens.map((x, i) => l.t === 'turn' ? (s.solo ? i < 2 : fx.tiles[i] || x !== oldT[i]) : x !== oldT[i]);
      if (before.phase && !s.phase) fx.tiles = fx.tokens = [true, true, true, true]; // подготовка закончена, открылся ряд
      fx.scores = E.score(before).rows.map(r => r.total);
      if (next && l.t === 'turn' && !mine && !keep && !before.phase && !document.hidden) keepTaken(before.row);
      if (laid && !keep && (atTable || l.seat === view)) {
        fx.seat = l.seat;
        fx.gain = { k: l.put || l.at, n: E.score(s).rows[l.seat].total - fx.scores[l.seat] };
        if (!mine) { fx.tile = l.at; fx.chip = l.put; }
      }
    } else if (s.moves === 0) { fx.tiles = fx.tokens = Array(6).fill(true); fx.deal = true; }
    before = s;
    if (!keep && !s.over && !(fx.gain && myTurn() && view !== room.seat)) view = room.seat < 0 ? s.turn : first || myTurn() ? Math.max(room.seat, 0) : view;
    if (view !== was || myTurn() || !s.moves) past = null;
    if (view !== was || !s.moves) hideQuick();
    if (view !== was) cam.auto = true;
    if (s.auto && !first && (!l || l.t === 'turn' || l.t === 'cull' || l.t === 'wipe')) toast('Выпали четыре одинаковые фишки, ряд обновлён.');
    if ($('sheet').dataset.kind === 'results' && !s.over) $('sheet').close();
  }
  function afterEvents() {
    const s = S();
    if (!s) return;
    const begun = room.events.findLastIndex(e => e.action.t === 'start'), stamp = begun * 10000 + s.moves;
    if (room.events[begun].action.set > E.TILE_SET) $('fresh').hidden = false; // партию начали на более новой версии игры
    // Что бы ни случилось с подсветкой и сообщениями, новое состояние стола должно появиться на экране.
    if (stamp !== seenMoves) try { changed(s, stamp); } catch (e) { setTimeout(() => { throw e; }); }
    show('game');
    render();
    callMe(begun);
    clearTimeout(backTimer);
    if (!s.over && myTurn() && view !== room.seat) { // дать увидеть ход соперника и вернуться к своей карте
      backTimer = setTimeout(() => { if (room && myTurn() && draft.step === 'pick') { view = room.seat; past = null; cam.auto = true; render(); } }, 1500);
    }
    if (s.over && live && shownOver !== stamp) {
      shownOver = stamp;
      setTimeout(() => { if (room && S() && S().over) openSheet('results'); }, first0 || still.matches ? 0 : 1100);
    }
    hear();
  }

  /* ---------- Чей ход: не заметить нельзя ---------- */

  // Один раз на каждый свой ход: крупная надпись на поле. Если игрок замер, через полминуты ещё раз, не больше трёх раз.
  let called = '', rung = '', touched = 0, again = 0;
  const callKey = begun => [room.code, begun, S().phase, S().players[room.seat].turns].join('|');
  function callMe(begun) {
    if (!myTurn() || S().solo) return;
    const key = callKey(begun);
    if (document.hidden) {
      if (key !== rung && Bell.state() === 'on' && room.bell !== 'push') { rung = key; Bell.ring(room.code); }
      return;
    }
    if (key === called) return;
    called = key; again = 3;
    if (Bell.state() !== 'none') Bell.hush(room.code);
    shout();
    if (Bell.state() === 'on' && navigator.vibrate) navigator.vibrate(180);
  }
  function shout(text = 'Ваш ход', boon = false) { // крупная надпись на поле: пора ходить или область доросла до вехи
    const el = $('call');
    touched = Date.now();
    el.classList.remove('on'); $('turn').classList.remove('nudge');
    el.textContent = text;
    el.classList.toggle('boon', boon);
    void el.offsetWidth; // перезапустить анимацию
    el.classList.add('on'); if (!boon) $('turn').classList.add('nudge');
    clearTimeout(shout.timer);
    shout.timer = setTimeout(quiet, 2000);
  }
  const quiet = () => { $('call').classList.remove('on'); $('turn').classList.remove('nudge'); };
  setInterval(() => {
    if (!again || document.hidden || !myTurn() || S().solo || $('sheet').open || Date.now() - touched < 30e3) return;
    again--;
    shout();
  }, 3000);
  for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, () => { touched = Date.now(); quiet(); }, { capture: true, passive: true });

  // Колокольчик в шапке, в комнате и под рядом, пока ходят другие.
  const BELL = { on: ['bell', 'Уведомления о ходе включены'], off: ['bellOff', 'Позвать, когда мой ход'] };
  function renderBell() {
    const on = Bell.state() === 'on', show = !!room && !room.local && room.seat >= 0, [icon, label] = BELL[on ? 'on' : 'off'];
    $('bell').hidden = !show;
    paint($('bell'), Art[icon]);
    $('bell').setAttribute('aria-label', label); $('bell').title = label;
    $('bell').classList.toggle('on', on);
    paint($('lobbyBell'), show && !on ? btn('bell', Art.bellOff + 'Позвать, когда мой ход') : show ? `<p class="note">${Art.bell} Позовём, когда подойдёт ваш ход.</p>` : '');
  }
  async function attachBell(tell) { // подписать это устройство на открытую комнату
    const r = room, how = await Bell.attach(r);
    if (room !== r || !r) return;
    r.bell = how;
    if (tell && how) toast(how === 'push' ? 'Готово. Позовём, даже если игра закрыта.' : 'Готово. Позовём, пока вкладка с игрой открыта.');
    renderBell();
  }

  // Почему действие сейчас невозможно. Пусто, если можно.
  const refusal = a => a.t === 'start' ? (S() && !S().over ? 'over' : null)
    : a.t === 'drop' ? (E.canDrop(S(), room.seat, now()) ? null : 'turn') : E.illegal(S(), room.seat, a);

  const DOING = { turn: 'Завершаю ход…', key: 'Кладу тайл…', spare: 'Кладу пару…', start: 'Раскладываю…', drop: 'Продолжаю…' };
  let pressed = ''; // какую кнопку нажали: на ней и видно, что ход уходит
  async function send(action) {
    if (busy) return;
    const r = room, no = refusal(action);
    if (no) { // сервер правил не знает и записал бы ход впустую
      const spare = draft.spare && spareOpen();
      draft = freshDraft(); draft.spare = spare;
      toast(X.ERRORS.stale);
      return render();
    }
    const job = busy = { act: { againGo: 'again', dropGo: 'drop' }[pressed] || pressed, text: DOING[action.t] || 'Меняю…' }, slow = setTimeout(() => {
      const p = busy === job && S() && $('action').querySelector('p');
      if (p) { p.textContent = 'Связь медленная, ход отправляется'; painted.delete($('action')); }
    }, 900);
    if (S()) render(); else if (!r.local) renderLobby();
    const had = S() && !S().over ? S().turn : null; // чей ход был до действия
    const was = S() ? acts() : -1; // повтор возможен, только если моё действие ещё не записано
    for (let again = 3; again >= 0; again--) try {
      if (r.local) {
        const seed = [...crypto.getRandomValues(new Uint32Array(4))].map(n => n.toString(16)).join('');
        addEvents([{ idx: r.events.length, seat: 0, action, seed, at: Date.now() }], r);
      } else addEvents([await Net.act(r.code, r.token, r.events.length, action)], r);
      break;
    } catch (e) {
      if (room !== r) break; // уже на другом экране
      if (['conflict', 'network', 'token'].includes(e.code)) {
        try { await pull(); } catch (x) { if (x.code === 'room') { clearTimeout(slow); if (busy === job) busy = false; return closed(r); } }
        if (room !== r) break;
      }
      const done = S() && acts() > was; // ответ потерялся, но действие записано
      // Журнал ушёл вперёд, но ход всё ещё возможен: пробуем с новым номером.
      if (e.code === 'conflict' && again && S() && acts() === was && !refusal(action)) continue;
      if (e.code !== 'conflict' && !done) fail(e);
      break;
    }
    clearTimeout(slow);
    if (busy === job) busy = false;
    const s = r.state;
    if (r.push && s && !s.over && s.turn !== r.seat && s.turn !== had) Net.poke(r.code, r.token, s.turn, r.events.length - 1);
    if (room !== r) return;
    if (!r.local) note(r);
    if (S()) afterEvents(); else if (room) renderLobby();
  }

  async function pull() {
    const r = room, data = await Net.get(r.code, r.events.length, document.hidden ? null : r.token, lastId(r)); // спрятанная вкладка: игрока за столом нет
    if (room !== r) return;
    if (!data) throw Object.assign(new Error('room'), { code: 'room' });
    r.names = data.players; r.started = data.started; r.skew = data.now - Date.now();
    r.offline = false; r.seen = data.seen; r.push = data.push; r.picks = data.picks;
    if (data.chat) takeChat(r, data.chat);
    addEvents(data.events, r);
    note(r);
  }

  // Комнату закрыл её создатель. Итоги доигранной партии остаются на экране.
  function closed(r) {
    forget(r.code);
    if (room !== r) return;
    clearTimeout(timer);
    if (S() && S().over) { r.closed = true; render(); if ($('sheet').dataset.kind === 'results' && $('sheet').open) openSheet('results'); }
    else goHome(`Комната ${r.code} закрыта.`);
  }

  // Опрос вместо постоянного соединения: телефон спокойно засыпает и догоняет журнал.
  function loop() {
    clearTimeout(timer);
    if (!room || room.local || room.closed) return;
    const wait = (myTurn() ? 3000 : 2000) * (document.hidden ? 5 : 1);
    timer = setTimeout(async () => {
      const r = room, before = r && r.events.length, held = S() && JSON.stringify(theirPick()), was = r && crowd(r) + '|' + r.offline;
      try { if (!busy) await pull(); } catch (e) {
        if (r && e.code === 'room') return closed(r);
        if (room === r && r) r.offline = true;
      }
      if (room !== r || !r) return;
      try {
        if (r.events.length !== before) afterEvents();
        else if (!S()) renderLobby();
        else {
          if (was !== crowd(r) + '|' + r.offline || !myTurn()) { renderBar(); if (atTable) renderPlates(); }
          if (held !== JSON.stringify(theirPick())) renderMarket();
          hear();
        }
      } finally { loop(); }
    }, wait);
  }
  document.addEventListener('visibilitychange', () => {
    const r = room;
    if (!document.hidden) Mine.sync().catch(() => { /* нет связи: догоним позже */ });
    if (!r && !document.hidden) checkRooms();
    if (!r || r.local || r.closed) return;
    if (document.hidden) return leave(r);
    pull().then(() => S() ? afterEvents() : renderLobby()).catch(e => { if (e.code === 'room') closed(r); }).finally(loop);
  });

  const leave = r => { if (r && !r.local && !r.closed && r.token) Net.away(r.code, r.token); }; // остальные увидят, что игрок вышел
  window.addEventListener('pagehide', () => leave(room));

  /* ---------- За столом: чужой выбор и готовые фразы ---------- */

  const seated = () => !!room && !room.local && room.seat >= 0;
  const talks = () => seated() && !!room.chat; // в базе прежний supabase.sql: играем без чата

  // Пара, которую сейчас держит ходящий соперник. Устаревшую сервер не отдаёт, номер журнала сверяем и здесь.
  function theirPick() {
    const s = S();
    if (!room.picks || s.over || s.turn === room.seat || here(s.turn) === false) return null;
    return room.picks.find(x => x.seat === s.turn && x.idx === room.events.length) || null;
  }
  // Моя пара для остальных. Листают пары быстро, поэтому шлём по одному запросу и только последнее.
  let told = '', telling = false;
  async function tellPick() {
    if (!seated() || !room.picks || !myTurn() || busy) { told = ''; return; }
    const held = !draft.spare && (draft.tile !== null || draft.token !== null), r = room, idx = r.events.length;
    const key = held ? [idx, draft.tile, draft.token].join() : '';
    if (telling || key === told) return;
    telling = true; told = key;
    try { await Net.pick(r.code, r.token, idx, held ? draft.tile : null, held ? draft.token : null); } catch { /* подсветка не важнее хода */ }
    setTimeout(() => { telling = false; if (room && S()) tellPick(); }, 250);
  }
  // Соперник сходил. Чтобы было видно, что он взял, прежний ряд задерживается на секунду.
  function keepTaken(row) {
    const a = room.events.at(-1).action;
    if (a.t !== 'turn') return;
    hold = { row, tile: a.tile, chip: a.token, seat: S().last.seat, tiles: fx.tiles, tokens: fx.tokens };
    fx.tiles = fx.tokens = null; // новые тайлы приедут, когда прежние уйдут
    clearTimeout(holdTimer);
    const mine = hold;
    holdTimer = setTimeout(() => {
      if (hold !== mine) return;
      hold = null;
      if (!S()) return;
      fx.tiles = mine.tiles; fx.tokens = mine.tokens;
      renderMarket();
      fx = {};
    }, 1250);
  }

  // Сообщение встаёт под висящими фразами, иначе они его закроют.
  function underSays() {
    const low = Math.max(0, ...[...$('says').children].map(x => x.offsetTop + x.offsetHeight + 8));
    $('toast').style.top = low > 108 ? low + 'px' : '';
  }
  // Сообщение висит под именем того, кто его написал. Слой поверх окон: слова слышно и за открытыми итогами.
  const hush = () => { $('says').replaceChildren(); if ($('says').matches(':popover-open')) $('says').hidePopover(); };
  const SAY_MS = 10e3; // столько же задано в style.css
  // Прочитали и играем дальше: первое же нажатие убирает сообщение, если оно висит больше трёх секунд.
  window.addEventListener('pointerdown', () => { for (const x of [...$('says').children]) if (Date.now() - x.dataset.at > 3000) { if (x.dataset.id) readOne(+x.dataset.id); x.remove(); } }, { capture: true, passive: true });
  function speak(seat, text, id) {
    const layer = $('says'), chip = $('chips').querySelector(`[data-seat="${seat}"]`), whole = text.length <= 120;
    if (!chip) return;
    const bar = $('chips').getBoundingClientRect(), at = chip.getBoundingClientRect();
    const left0 = bar.left + $('chips').querySelector('.tbl').offsetWidth, inView = at.left >= left0 - 8 && at.right <= bar.right + 8;
    for (const x of layer.querySelectorAll(`[data-from="${seat}"]`)) x.remove();
    const over = $('sheet').open; // открыто окно: строка игроков под ним, показываем над окном и с именем
    if (!layer.matches(':popover-open')) layer.showPopover();
    else if (over) { layer.hidePopover(); layer.showPopover(); } // окно могло открыться позже слоя
    const el = document.createElement('p');
    el.dataset.from = seat;
    el.className = (over ? 'over' : '') + (SMILE.test(text) ? ' smile' : '');
    el.innerHTML = (inView && !over ? '' : esc(name(seat)) + ': ') + `<bdi>${esc(whole ? text : text.slice(0, 110).trimEnd() + '…')}</bdi>`; // имени на экране нет, называем его сами
    layer.append(el);
    const w = el.offsetWidth, h = el.offsetHeight + 8, mid = over ? innerWidth / 2 : Math.min(bar.right - 24, Math.max(left0 + 16, at.left + at.width / 2));
    const left = Math.max(8, Math.min(innerWidth - w - 8, mid - w / 2));
    const near = [...layer.children].filter(x => x !== el && x.offsetLeft < left + w + 6 && x.offsetLeft + x.offsetWidth > left - 6).map(x => [x.offsetTop, x.offsetTop + x.offsetHeight + 8]);
    let top = over ? 8 : bar.bottom + 9 + ($('quick').hidden ? 0 : $('quick').offsetHeight + 10), hit;
    while ((hit = near.find(([a, b]) => top < b - 2 && top + h > a + 2))) top = hit[1]; // под тем, что уже висит: сообщения бывают в две строки
    el.style.left = left + 'px'; el.style.top = top + 'px'; el.style.setProperty('--tail', mid - left + 'px');
    el.dataset.at = Date.now();
    if (id && whole) el.dataset.id = id;
    underSays();
    if (seat !== room.seat) aloud(`${name(seat)}: ${text}`);
    setTimeout(() => { el.remove(); if (!layer.children.length && layer.matches(':popover-open')) layer.hidePopover(); }, SAY_MS);
  }

  /* ---------- Чат ---------- */

  // Переписка не хранится: в базе сообщение живёт сутки, на устройстве остаётся только номер последнего прочитанного.
  const SMILE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|[\u200d\ufe0f\s]){1,12}$/u; // одни смайлики: показываем крупно
  const lastId = r => r.chat ? Math.max(0, ...r.chat.map(m => m.id)) : 0;
  const chatOpen = () => $('chat').matches(':popover-open');
  const readTo = () => (store.get('rooms', {})[room.code] || {}).chat || 0;
  const unread = () => talks() ? room.chat.filter(m => m.id > readTo() && m.seat !== room.seat).length : 0;
  function markRead(id = lastId(room)) {
    const all = store.get('rooms', {});
    if (!all[room.code] || (all[room.code].chat || 0) >= id) return;
    all[room.code].chat = id;
    store.set('rooms', all);
  }
  // Сообщение было на экране целиком, и человек в это время играл: значит, прочитал. Раньше непрочитанных нет, отметку сдвигаем.
  function readOne(id) {
    if (!talks() || room.chat.some(m => m.id > readTo() && m.id < id && m.seat !== room.seat)) return;
    markRead(id); renderTalk();
  }
  function takeChat(r, list) {
    r.chat ||= [];
    for (const m of list) {
      if (r.chat.some(x => x.id === m.id)) continue;
      const own = m.seat === r.seat && r.chat.find(x => !x.id && x.text === m.text); // своё, показанное до ответа сервера
      if (own) { Object.assign(own, m); delete own.failed; } else r.chat.push(m);
    }
    r.chat.sort((a, b) => (a.id || 1e15) - (b.id || 1e15));
    r.chat = r.chat.slice(-60);
  }
  function hear() { // новое от соперников; при входе в игру показываем только самое свежее
    const r = room;
    if (!r || !talks() || document.hidden || !S()) return;
    const first = r.heard === undefined, from = r.heard || 0, open = chatOpen();
    r.heard = lastId(r);
    for (const m of r.chat) {
      if (m.id <= from || m.seat === r.seat || !S().players[m.seat]) continue;
      if (first && (m.id <= readTo() || now() - m.at > 20e3)) continue;
      if (open) aloud(`${name(m.seat)}: ${m.text}`);
      else if (store.get('says', true) !== false) speak(m.seat, m.text, m.id);
      if (X.HURRY.test(m.text) && myTurn()) { shout(); if (Bell.state() === 'on' && navigator.vibrate) navigator.vibrate(180); }
    }
    if (open) renderChat();
    renderTalk();
  }
  function renderTalk() { // кнопка чата у надписи, чей ход
    const n = unread();
    $('sayBtn').hidden = !talks();
    const mark = $('sayBtn').querySelector('.new'); // меняем только значок: перерисуй кнопку под пальцем, и нажатие пропадёт
    mark.hidden = !n;
    mark.lastChild.textContent = n > 9 ? '9+' : n;
  }
  const clock = t => new Date(t - room.skew).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  function renderChat(down) {
    const list = $('chatList'), low = down || list.scrollHeight - list.scrollTop - list.clientHeight < 60, s = S();
    const row = (m, i, all) => {
      const own = m.seat === room.seat, head = !own && (!i || all[i - 1].seat !== m.seat);
      return `<div class="msg ${own ? 'own' : ''} ${SMILE.test(m.text) ? 'smile' : ''} ${head ? 'head' : ''}">${head ? `<b>${esc(name(m.seat))}</b>` : ''}<p><bdi>${esc(m.text)}</bdi><time>${m.id ? clock(m.at) : m.failed ? '' : '…'}</time></p>${m.failed ? `<button type="button" class="link" data-again="${all.indexOf(m)}">${m.failed} Отправить ещё раз</button>` : ''}</div>`;
    };
    paint(list, `<p class="about">Сообщения видят только те, кто за столом. Через сутки они исчезают.</p>` + room.chat.map(row).join(''));
    paint($('chatQuick'), X.SAYS.map((_, i) => i).filter(fits).map(sayBtn).join(''));
    $('chatAway').textContent = !s.over && !myTurn() && here(s.turn) === false ? `${name(s.turn)} не в сети. «Давай ходи» придёт уведомлением, если у игрока включён колокольчик.` : '';
    const bar = $('chatTurn'); // чат на телефоне закрывает ряд и надпись, чей ход
    bar.hidden = !s.over && !myTurn();
    bar.className = s.over ? 'main' : '';
    bar.dataset.act = s.over ? 'results' : 'field';
    bar.textContent = s.over ? 'Партия завершена: посмотреть итоги' : 'Ваш ход: вернуться к полю';
    if (low) list.scrollTop = list.scrollHeight;
    if (chatOpen() && !document.hidden) markRead();
  }
  function openChat(to = '') {
    if (!talks()) return;
    hideQuick(); hush();
    if ($('sheet').open) $('sheet').close();
    if (!chatOpen()) $('chat').showPopover();
    renderChat(true); renderTalk();
    const box = $('chatText');
    if (to && !box.value) box.value = to;
    if (to || matchMedia('(hover: hover)').matches) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } // на телефоне клавиатура сама не выскакивает
    lift();
  }
  function closeChat() {
    if (!chatOpen()) return;
    const inside = $('chat').contains(document.activeElement);
    $('chat').hidePopover();
    if (inside && !$('sayBtn').hidden) $('sayBtn').focus({ preventScroll: true });
  }
  // Клавиатура телефона закрывает низ экрана: поднимаем чат над ней.
  function lift() {
    const v = window.visualViewport;
    if (!v || !chatOpen()) return;
    $('chat').style.setProperty('--kb', Math.max(0, Math.round(innerHeight - v.height - v.offsetTop)) + 'px');
    $('chat').style.setProperty('--room', Math.round(v.height) + 'px');
    $('chatList').scrollTop = $('chatList').scrollHeight;
  }
  if (window.visualViewport) for (const e of ['resize', 'scroll']) window.visualViewport.addEventListener(e, lift);
  $('sayBtn').innerHTML = `${Art.say}<span class="w">Чат</span><i class="new" hidden><span class="vh">, новых сообщений: </span><b></b></i>`;
  $('chatClose').innerHTML = Art.close;
  $('chatForm').querySelector('button').innerHTML = Art.send;
  $('chat').querySelector('[data-says]').checked = store.get('says', true) !== false;
  $('chatClose').onclick = closeChat;
  $('chatForm').onsubmit = e => { e.preventDefault(); if (send1($('chatText').value)) $('chatText').value = ''; $('chatText').focus(); };
  $('chatList').onclick = e => { const b = e.target.closest('[data-again]'); if (b) { const m = room.chat[+b.dataset.again]; delete m.failed; queue(room, m); renderChat(true); } };

  // Своё сообщение видно сразу, на сервер они уходят по одному и по порядку.
  function send1(text) {
    text = String(text).replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 300).trim();
    if (!text || !talks()) return false;
    const m = { id: 0, seat: room.seat, text, at: now(), key: crypto.randomUUID() };
    room.chat.push(m);
    if (chatOpen()) renderChat(true); else speak(room.seat, text);
    queue(room, m);
    return true;
  }
  const queue = (r, m) => { r.post = (r.post || Promise.resolve()).then(() => post(r, m)); };
  async function post(r, m) {
    if (room !== r || m.id) return;
    const s = S(), seat = s.turn, who = name(seat), idx = r.events.length - 1, hurry = X.HURRY.test(m.text) && !s.over && seat !== r.seat;
    try {
      const a = await Net.chat(r.code, r.token, m.text, m.key);
      if (!m.id) { if (r.chat.some(x => x.id === a.id)) r.chat.splice(r.chat.indexOf(m), 1); else Object.assign(m, a); }
      if (room === r && chatOpen()) renderChat();
    } catch (e) {
      if (m.id || room !== r) return;
      m.failed = e.code === 'network' ? 'Нет связи.' : e.code === 'soon' ? 'Слишком часто.' : 'Не отправлено.';
      if (chatOpen()) return renderChat(true);
      for (const x of $('says').querySelectorAll(`[data-from="${r.seat}"]`)) x.remove(); // показали заранее, а оно не ушло
      return toast(`${m.failed} Сообщение осталось в чате, отправьте его ещё раз.`, 10e3);
    }
    if (!hurry) return;
    Net.nudge(r.code, r.token, seat, idx).catch(() => ({})).then(a => {
      if (room !== r) return;
      if (a.sent) toast(`Отправили уведомление: ${who}.`);
      else if (a.skip === 'soon') toast('Уведомление уже отправляли. Следующее можно через пару минут.');
      else if (a.of === 0) toast(`${who} не в игре, и уведомления не включены. Напишите в мессенджере.`, 8e3);
    });
  }
  // Готовая фраза. Из строки под чужим именем уходит с обращением.
  function say(i) {
    const text = X.SAYS[i][0], to = sayTo, chip = keyboard && !chatOpen() && $('chips').querySelector(`[data-seat="${view}"]`);
    hideQuick();
    if (chip) chip.focus();
    send1(to < 0 ? text : SMILE.test(text) ? `${name(to)} ${text}` : `${name(to)}, ${text[0].toLowerCase()}${text.slice(1)}`);
  }

  /* ---------- Вход и комнаты ---------- */

  const PLACE = /(?:^|[#\s])([A-Za-z0-9]{5})(?:-([0-9a-f]{64}))?\s*$/; // код комнаты, при личной ссылке ещё и ключ места
  const link = code => location.href.split('#')[0] + '#' + code;
  const remember = r => {
    const all = store.get('rooms', {});
    all[r.code] = { ...all[r.code], token: r.token, seat: r.seat, ts: Date.now() };
    const keep = Object.entries(all).sort((a, b) => b[1].ts - a[1].ts).slice(0, 16);
    store.set('rooms', Object.fromEntries(keep));
    Mine.soon();
  };
  const forget = code => { const all = store.get('rooms', {}); delete all[code]; store.set('rooms', all); };
  const note = r => { // имена и состояние для списка комнат на главной
    const all = store.get('rooms', {}), was = all[r.code];
    if (!was) return;
    const now = { ...was, names: r.names, state: !r.state ? 'lobby' : r.state.over ? 'over' : 'game' };
    if (JSON.stringify(now) !== JSON.stringify(was)) { all[r.code] = now; store.set('rooms', all); }
  };
  const setHash = h => history.replaceState(null, '', location.href.split('#')[0] + (h ? '#' + h : ''));

  function reset() { visit++; busy = false; seenMoves = shownOver = -1; revealed = false; before = null; view = lookedAt = 0; atTable = toTable = false; cam.auto = true; draft = {}; past = hold = null; told = ''; hush(); hideQuick(); closeChat(); $('chatText').value = ''; }
  function enter(data) {
    if (room && room.code !== data.code) leave(room);
    room = { local: false, code: data.code, token: data.token || null, seat: data.seat ?? -1, names: [], events: [], laid: [], state: null, started: false, skew: 0 };
    reset();
    $('lobbyMode').innerHTML = '';
    if (room.token) remember(room);
    setHash(room.code);
  }

  async function openRoom(code, form = null) { // form: код вписали на главной, ошибку покажем у поля
    code = code.toUpperCase();
    if (!Net.ready) return goHome('Онлайн ещё не настроен: заполните config.js.');
    const saved = store.get('rooms', {})[code];
    const known = !form && tables[code]; // журнал уже читали на главной: открываем сразу, свежее догонит
    enter({ code, ...(saved || {}) });
    const v = visit;
    if (known) { room.names = known.names; addEvents(known.events, room); if (S()) afterEvents(); else renderLobby(); }
    else if (!form) {
      $('wait').dataset.shape = saved && /game|over/.test(saved.state) ? 'game' : 'lobby';
      $('waitText').textContent = `Открываю комнату ${code}…`;
      show('wait');
    }
    try { await pull(); } catch (e) {
      if (visit !== v) return;
      if (e.code === 'room') { if (known) return closed(room); forget(code); }
      if (known && e.code === 'network') { room.offline = true; if (S()) renderBar(); else renderLobby(); loop(); return; }
      if (form) { goHome(); return complain(form, e); }
      goHome(e.code === 'network' ? 'Нет связи. Обновите страницу, и комната откроется.' : X.ERRORS[e.code] || 'Не получилось открыть комнату.', 10e3);
      if (e.code === 'network') setHash(code); // ссылка остаётся в адресе
      return;
    }
    if (visit !== v) return;
    if (S()) { if (room.seat < 0) toast('Партия уже идёт, вы смотрите её как зритель.'); afterEvents(); }
    else renderLobby();
    loop();
    attachBell();
  }

  function goHome(message, ms) {
    clearTimeout(timer);
    leave(room);
    if (room && !room.local && !room.closed && room.events) tables[room.code] = { events: room.events, state: room.state, names: room.names }; // чтобы список сразу знал, чей там ход
    hush(); hideQuick(); closeChat();
    room = null; busy = false; visit++;
    setHash('');
    if ($('sheet').open) $('sheet').close();
    renderHome();
    if (message) toast(message, ms);
  }

  function renderHome() {
    show('home');
    for (const id of ['createForm', 'joinForm']) complain($(id), null); // прежняя ошибка уже ни о чём не говорит
    $('myName').value ||= store.get('name', '');
    if (Bell.home && !Object.keys(store.get('rooms', {})).length) $('joinForm').parentNode.prepend($('joinForm')); // у иконки на iPhone своя память: сначала войти в комнату
    const note = Net.isSecret ? 'В config.js вставлен секретный ключ. Замените его публичным: секретный открывает всю базу.'
      : 'Комнаты заработают после подключения базы. Соло доступно уже сейчас.';
    $('onlineNote').textContent = note;
    $('onlineNote').hidden = Net.ready;
    for (const b of document.querySelectorAll('#createForm button,#joinForm button')) b.disabled = !Net.ready;
    solo = store.get('solo', []);
    renderRooms();
    checkRooms();
    Mine.sync().catch(() => { /* нет связи: догоним позже */ });
  }
  // Партии на главной: незаконченные сверху, первыми те, где ждут меня.
  const tables = {}; // код комнаты → её журнал: по нему видно, чей там ход
  let solo = [], roomsTimer = 0;
  const STATE = { lobby: 'ждём игроков', game: 'партия идёт', over: 'партия завершена' };
  const turnOf = s => s.phase ? 'подготовка' : `${Math.min(s.turns, s.players[s.turn].turns + 1)} из ${s.turns}`;
  const AGO = [[60, 'мин'], [24, 'ч'], [1e9, 'дн.']];
  function since(ms) { // сколько назад, одной короткой подписью
    let n = Math.floor(ms / 60e3);
    if (n < 1) return 'только что';
    for (const [size, word] of AGO) { if (n < size) return `${n} ${word} назад`; n = Math.floor(n / size); }
  }
  // Строка партии: кто за столом, чей ход крупной меткой и когда ходили в последний раз.
  const rowHtml = (open, close, title, mark, line, cls) => `<li class="${cls}"><button type="button" class="open" ${open}><b>${title}</b>${mark && `<span class="whose">${mark}</span>`}<span>${line.filter(Boolean).join(' · ')}</span></button>${close}</li>`;
  function roomRow([c, r]) {
    const t = tables[c], s = t && t.state, names = t ? t.names : r.names || [];
    const kind = s ? s.over ? 'over' : 'game' : t ? 'lobby' : r.state || '', mine = kind === 'game' && !!s && s.turn === r.seat;
    const others = names.filter((_, i) => i !== r.seat), who = listed(others, 'и') || 'Новая комната';
    const last = t && t.events.length ? since(Date.now() + (t.skew || 0) - t.events.at(-1).at) : '';
    const mark = kind !== 'game' || !s ? '' : (mine ? '<i class="call">Ваш ход</i>' : `<i class="wait">Ходит ${esc(names[s.turn] || '')}</i>`) + turnOf(s);
    return { over: kind === 'over', order: mine ? 0 : kind === 'game' ? 1 : 2, mine,
      html: rowHtml(`data-room="${esc(c)}"`, `<button type="button" class="link" data-close="${esc(c)}">${r.seat === 0 ? 'Закрыть' : 'Убрать'}</button>`, esc(who), mark,
        [s && !s.over ? last && `последний ход ${last}` : s ? last && `доиграли ${last}` : esc(STATE[kind] || ''), 'комната ' + esc(c)], mine ? 'mine' : '') };
  }
  function soloRow() {
    let s = null;
    try { s = E.replay(solo); } catch { /* сохранение не читается: скажем об этом при открытии */ }
    const over = !!s && s.over, last = since(Date.now() - solo.at(-1).at);
    return { over, order: 1, html: rowHtml('id="soloGo"', '', 'Соло', '', !s ? ['сохранённая партия'] : over ? [points(E.score(s).rows[0].total), `доиграли ${last}`] : [`последний ход ${last}`, (s.phase ? '' : 'ход ') + turnOf(s)], '') };
  }
  function renderRooms() {
    const rooms = Net.ready ? Object.entries(store.get('rooms', {})).sort((a, b) => b[1].ts - a[1].ts).map(roomRow) : [];
    if (solo.length) rooms.push(soloRow());
    const html = over => rooms.filter(r => r.over === over).sort((a, b) => a.order - b.order).map(r => r.html).join('');
    for (const [box, list, over] of [['recent', 'recentList', false], ['past', 'pastList', true]]) {
      paint($(list), html(over));
      $(box).hidden = !html(over);
    }
    document.title = rooms.some(r => r.mine) ? '● Ваш ход! Швиль' : 'Швиль';
    $('mineBtn').hidden = !Net.ready;
    $('mineMore').hidden = !Net.ready || Mine.on || !rooms.length;
    $('mineHint').hidden = !Net.ready || Mine.on || !!rooms.length;
  }
  async function checkRooms() { // чей ход в моих комнатах; закрытые уходят из списка сами
    clearTimeout(roomsTimer);
    if (room || !Net.ready) return;
    const all = document.hidden ? {} : store.get('rooms', {});
    await Promise.all(Object.keys(all).map(async c => {
      const t = tables[c] || { events: [], state: null, names: [] };
      try {
        const d = await Net.get(c, t.events.length);
        if (!d) { forget(c); delete tables[c]; return; }
        t.names = d.players; t.skew = d.now - Date.now();
        for (const e of d.events) if (e.idx === t.events.length) { t.events.push(e); t.state = E.reduce(t.state, e); }
        tables[c] = t;
      } catch { /* нет связи: остаётся то, что знаем */ }
    }));
    if (room) return;
    renderRooms();
    clearTimeout(roomsTimer);
    if (Mine.on || Object.keys(store.get('rooms', {})).length) roomsTimer = setTimeout(() => { if (!document.hidden) Mine.sync().catch(() => { /* нет связи: догоним позже */ }); checkRooms(); }, 15e3);
  }

  let closing = null; // код комнаты, которую просят закрыть
  function askClose(code) { closing = code; openSheet('close'); }
  async function doClose(b) {
    const code = closing, saved = store.get('rooms', {})[code];
    if (busy || !saved) return;
    if (saved.seat === 0) {
      const line = b.closest('#sheetBody').querySelector('.error');
      line.textContent = '';
      busy = true;
      const rest = work(b, 'Закрываю…');
      try { await Net.close(code, saved.token); }
      catch (e) {
        busy = false; rest();
        if (e.code !== 'token') { // ключ не подошёл: комната уже не наша, просто убираем её из списка
          line.textContent = e.code === 'setup' ? 'Обновите базу: выполните новый supabase.sql ещё раз.' : e.code === 'network' ? 'Нет связи, комната не закрыта. Попробуйте ещё раз.' : 'Комната не закрылась. Попробуйте ещё раз.';
          return;
        }
      }
      busy = false;
    }
    forget(code);
    if (saved.seat !== 0) Mine.drop(code);
    $('sheet').close();
    goHome(saved.seat === 0 ? `Комната ${code} закрыта.` : `Комната ${code} убрана из списка.`);
  }

  const MODES = [
    ['A', 'Первая партия', 'Набор целей A, самый простой.'],
    ['random', 'Случайные цели', 'Каждый раз новые условия.'],
    ['own', 'Свой набор', 'Выберите цель каждому животному.'],
    ['middle', 'Промежуточный', 'Одна таблица для всех животных.'],
    ['family', 'Семейный', 'Проще всего, подойдёт детям.'],
  ];
  // Описание одной цели: что считать, пример на рисунке, таблица очков.
  const goalHtml = ([, text, rows, ex]) => `<div class="how"><p>${text}</p>${mini(ex)}</div>${rows.length ? table(rows) : ''}`;
  function setHtml(mode, plus) { // цели готового набора
    if (mode === 'random') return `<p class="note">Каждому животному выпадет одна из ${plus ? 'семи' : 'четырёх'} целей. Какими они бывают, можно посмотреть в «Своём наборе».</p>`;
    if (X.FLAT[mode]) return `<article class="flat"><h3>${X.FLAT[mode][0]}</h3><p>${X.FLAT[mode][1]}</p>${table(X.FLAT[mode][2])}</article>`;
    return X.ANIMALS.map((a, i) => `<article>${Art.animal(i)}<h3>${a.title}: ${X.CARDS[i].A[0].toLowerCase()}</h3>${goalHtml(X.CARDS[i].A)}</article>`).join('');
  }
  const saveMode = () => ({ mode: 'A', own: ['A', 'A', 'A', 'A', 'A'], add: false, fast: false, ...store.get('mode', {}) });
  function modeForm(id) {
    const c = saveMode(), own = c.mode === 'own', many = id !== 'sm' && !!room && !room.local && room.names.length > 4;
    if (many) c.add = true; // выключить нельзя: впятером тайлов хватает только с дополнением
    const pick = l => c.add || E.LETTERS.includes(l) ? l : 'A';
    return `<fieldset class="modes ${c.add ? 'plus' : ''}" id="${id}">
      <div class="addon">
        <label class="switch"><span><b>Дополнение «Вехи»</b>Новые цели и тайлы, личные карты за большие области, до шести игроков</span><input type="checkbox" role="switch" name="${id}-add" ${c.add ? 'checked' : ''} ${many ? 'disabled' : ''}></label>
        <p class="many" ${many ? '' : 'hidden'}>Впятером и вшестером играют только с дополнением.</p>
        <div class="more">
          <div class="vehi" aria-hidden="true">${E.TERRAINS.map((_, t) => Art.mark(t)).join('')}</div>
          <p>Вырастите область до пяти тайлов, поставьте на новый тайл веху и заберите карту со своим подсчётом. Животное на этот тайл уже не встанет.</p>
          <label class="switch"><span><b>Ускоренная партия</b>${E.FAST_TURNS} ходов вместо 20, ещё ${E.FAST_SPARE} пар из личного запаса играются между ходами</span><input type="checkbox" role="switch" name="${id}-fast" ${c.fast ? 'checked' : ''}></label>
        </div>
      </div>
      ${MODES.map(([v, t, d]) => `<label><input type="radio" name="${id}" value="${v}" ${c.mode === v ? 'checked' : ''}><span><b>${t}</b>${d}</span></label>`).join('')}
      <div class="set" ${own ? 'hidden' : ''} aria-live="polite">${own ? '' : setHtml(c.mode, c.add)}</div>
      <div class="own" ${own ? '' : 'hidden'}>${X.ANIMALS.map((a, i) => `<article>${Art.animal(i)}<h3>${a.title}</h3>
        <div class="opts" role="radiogroup" aria-label="${a.title}: цель">${E.ALL_LETTERS.map(l => `<label class="${E.LETTERS.includes(l) ? '' : 'extra'}"><input type="radio" name="${id}-${i}" value="${l}" ${pick(c.own[i]) === l ? 'checked' : ''}><i>${X.CARDS[i][l][0]}</i></label>`).join('')}</div>
        <div class="goal" aria-live="polite">${goalHtml(X.CARDS[i][pick(c.own[i])])}</div></article>`).join('')}</div>
      <p class="note">В любой партии считаются ещё и самые большие области пяти ландшафтов.</p></fieldset>`;
  }
  function changeMode(form, input) {
    const set = form.querySelector('.set'), mode = () => form.querySelector(`[name="${form.id}"]:checked`).value;
    if (input.name === form.id + '-fast') return;
    if (input.name === form.id + '-add') {
      form.classList.toggle('plus', input.checked);
      if (!input.checked) for (const x of form.querySelectorAll('.extra :checked')) { // без дополнения целей E–G нет
        const first = x.closest('.opts').querySelector('[value=A]');
        first.checked = true;
        changeMode(form, first);
      }
      if (mode() !== 'own') set.innerHTML = setHtml(mode(), input.checked);
    } else if (input.name === form.id) {
      const own = input.value === 'own';
      form.querySelector('.own').hidden = !own;
      set.hidden = own;
      if (!own) set.innerHTML = setHtml(input.value, form.classList.contains('plus'));
    } else input.closest('article').querySelector('.goal').innerHTML = goalHtml(X.CARDS[+input.name.split('-')[1]][input.value]);
  }
  function readMode(id) {
    const at = n => document.querySelector(`[name="${n}"]:checked`).value;
    const mode = at(id), own = X.ANIMALS.map((_, i) => at(id + '-' + i));
    const box = document.querySelector(`[name="${id}-add"]`), add = box.checked, fast = document.querySelector(`[name="${id}-fast"]`).checked;
    const plus = add ? { add, fast, set: E.TILE_SET } : {};
    store.set('mode', { mode, own, add: box.disabled ? saveMode().add : add, fast });
    if (mode === 'family' || mode === 'middle') return { t: 'start', mode, ...plus };
    return { t: 'start', mode: 'cards', ...plus, cards: mode === 'own' ? own : mode === 'A' ? Array(5).fill('A') : null };
  }

  function renderLobby() {
    if (!room) return;
    show('lobby');
    const joined = room.seat >= 0, host = room.seat === 0;
    $('lobbyCode').textContent = room.code;
    $('linkText').value = link(room.code);
    $('whatsapp').href = 'https://wa.me/?text=' + encodeURIComponent('Сыграем в «Швиль»? Откройте ссылку и впишите имя: ' + link(room.code));
    $('nameForm').hidden = joined;
    $('codeBox').hidden = !joined;
    $('inviteBox').hidden = joined || !room.names.length; // гостю важнее, кто его позвал, чем код
    $('inviteTitle').textContent = `${name(0)} зовёт вас в «Швиль»`;
    if (!joined && !room.asked) { room.asked = true; $('guestName').value ||= store.get('name', ''); } // подставляем один раз, дальше поле ваше
    const old = room.shown ?? room.names.length;
    room.shown = room.names.length;
    if (old < room.names.length) aloud(`${listed(room.names.slice(old), 'и')} за столом`);
    paint($('lobbyPlayers'), room.names.map((n, i) => `<li${i >= old ? ' class="new"' : ''}>${dot(i)}${esc(n)}${i === room.seat ? ' <small>это вы</small>' : i === 0 ? ' <small>ведёт комнату</small>' : ''}</li>`).join('') +
      (room.names.length < 6 ? `<li class="empty">${room.names.length < 4 ? 'Свободное место' : 'Есть ещё место, с дополнением «Вехи»'}</li>` : ''));
    $('hostBox').hidden = $('lobbyClose').hidden = !host;
    if (host && !$('lobbyMode').firstChild) $('lobbyMode').innerHTML = modeForm('lm');
    const add = document.querySelector('[name="lm-add"]');
    if (add) { // впятером и вшестером тайлов хватает только с дополнением
      const many = room.names.length > 4;
      if (many && !add.checked) { add.checked = true; changeMode($('lm'), add); }
      add.disabled = many;
      $('lm').querySelector('.many').hidden = !many;
    }
    renderBell();
    $('startBtn').disabled = busy || room.names.length < 2;
    const lost = room.offline ? 'Нет связи, пробую снова.' : '';
    $('startNote').textContent = lost || (room.names.length < 2 ? 'Ждём второго игрока. Отправьте ему ссылку.' : '');
    $('lobbyNote').textContent = lost && !host ? lost : joined && !host ? `${name(0)} выбирает правила и начинает партию.` : '';
  }

  // Ошибка стоит у самого поля, сама не исчезает, введённое остаётся.
  function complain(form, e) {
    const text = !e ? '' : typeof e === 'string' ? e : e.code === 'network' ? 'Нет связи. Попробуйте ещё раз.' : X.ERRORS[e.code] || 'Сервер не ответил как ожидалось. Попробуйте ещё раз.';
    form.querySelector('.error').textContent = text;
    form.querySelector('input').setAttribute('aria-invalid', !!text);
  }
  for (const id of ['createForm', 'joinForm', 'nameForm']) {
    $(id).addEventListener('input', e => complain(e.currentTarget, null));
    $(id).addEventListener('invalid', e => { // поле пустое: говорим сами, браузер подсказал бы на языке телефона
      e.preventDefault();
      complain($(id), id === 'joinForm' ? 'Впишите код комнаты.' : 'Впишите имя, его увидят за столом.');
      e.target.focus();
    }, true);
  }
  const resting = new Map();
  const waiting = (form, on) => { // видно, что запрос ушёл
    const b = form.querySelector('button');
    if (on) { form.dataset.wait = 1; resting.set(form, work(b, form.id === 'createForm' ? 'Создаю комнату…' : 'Вхожу…')); }
    else { delete form.dataset.wait; (resting.get(form) || (() => {}))(); resting.delete(form); }
    b.disabled = on;
  };
  $('createForm').onsubmit = async e => {
    e.preventDefault();
    if (e.target.dataset.wait) return;
    const n = $('myName').value.trim(), v = visit;
    store.set('name', n);
    Mine.soon();
    waiting(e.target, true);
    try {
      const made = await Net.create(n);
      if (visit !== v) { remember(made); return; } // пока ждали, открыли другое: комната останется в списке
      enter(made); room.names = [n]; renderLobby(); loop(); attachBell();
    } catch (err) { if (visit === v) complain(e.target, err); } finally { waiting(e.target, false); }
  };
  $('joinForm').onsubmit = async e => {
    e.preventDefault();
    const form = e.target;
    if (form.dataset.wait) return;
    store.set('name', $('myName').value.trim());
    const pair = Mine.code($('joinCode').value);
    if (pair) { complain(form, null); return tryPair(pair, form); } // это код для связи устройств
    const m = PLACE.exec($('joinCode').value);
    if (!m) return complain(form, 'В коде пять букв и цифр, например K7M2X.');
    complain(form, null);
    waiting(form, true);
    try { await (m[2] ? takeSeat(m[1].toUpperCase(), m[2], form) : openRoom(m[1], form)); } finally { waiting(form, false); }
    if (room) $('joinCode').value = ''; // вошли; при ошибке код остаётся в поле
  };
  $('nameForm').onsubmit = async e => {
    e.preventDefault();
    if (e.target.dataset.wait) return;
    const n = $('guestName').value.trim(), code = room.code;
    let v = visit;
    store.set('name', n);
    waiting(e.target, true);
    try {
      const place = await Net.join(code, n);
      if (visit !== v) return remember(place);
      enter(place); v = visit;
      await pull();
    } catch (err) {
      if (visit !== v) return;
      if (err.code === 'started') return openRoom(code);
      if (err.code === 'room') return goHome(X.ERRORS.room, 10e3);
      complain(e.target, err);
    } finally { waiting(e.target, false); }
    if (visit !== v) return;
    if (S()) afterEvents(); else renderLobby();
    loop(); attachBell();
  };
  $('startBtn').onclick = () => { if (!busy) { const rest = work($('startBtn'), 'Раскладываю…'); send(readMode('lm')).finally(rest); } };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch { toast('Скопируйте вручную: ' + text, 10e3); return false; }
  }
  // Готово видно на самой кнопке: сообщение сверху закрывало бы код комнаты.
  let copied = 0;
  $('copyLink').onclick = async e => {
    const b = e.currentTarget, field = $('linkText');
    let ok = true;
    try { await navigator.clipboard.writeText(field.value); } catch { field.select(); ok = document.execCommand('copy'); } // старый способ работает и без разрешения
    if (!ok) return toast('Ссылка выделена в поле, скопируйте её вручную.', 10e3);
    b.style.minWidth = b.offsetWidth + 'px';
    b.innerHTML = Art.check + 'Готово';
    aloud('Ссылка скопирована');
    clearTimeout(copied);
    copied = setTimeout(() => { b.textContent = 'Скопировать'; b.style.minWidth = ''; }, 1600);
  };
  $('lobbyClose').onclick = () => askClose(room.code);
  $('linkText').onclick = e => e.target.select();

  /* ---------- Соло ---------- */

  function enterSolo(events) {
    soloLoop();
    room = { local: true, code: null, seat: 0, names: ['Вы'], events: [], laid: [], state: null, skew: 0 };
    reset();
    addEvents(events);
  }
  $('soloBtn').onclick = () => openSheet('solo');
  const soloGo = () => {
    enterSolo(store.get('solo', []));
    if (S()) afterEvents(); else goHome('Сохранённая партия не открылась. Начните новую.', 10e3);
  };

  // Соло открыто на двух связанных устройствах: ходы с другого появляются и здесь.
  let soloTimer = 0;
  function soloLoop() {
    clearTimeout(soloTimer);
    if (Mine.on) soloTimer = setTimeout(async () => {
      if (!room || !room.local) return;
      if (!document.hidden) await Mine.sync().catch(() => { /* играем дальше, догоним потом */ });
      soloLoop();
    }, 5000);
  }
  function takeSolo(log) {
    solo = log;
    if (!room || !room.local || Mine.stamp(room.events) === Mine.stamp(log)) return;
    if (room.events.length <= log.length && room.events.every((e, i) => e.seed === log[i].seed)) { addEvents(log); return afterEvents(); }
    const other = room.events[0].seed !== log[0].seed;
    if ($('sheet').open) $('sheet').close();
    enterSolo(log);
    if (S()) afterEvents();
    toast(other ? 'На другом устройстве начата новая соло-партия.' : 'Соло продолжено с другого устройства.');
  }

  /* ---------- Мои устройства ---------- */

  Mine.init({
    store,
    open: () => room && !room.local ? room.code : null,
    tell: news => {
      const inSheet = $('sheet').open && $('sheet').dataset.kind === 'me';
      if (news.left) { toast('Это устройство отвязали. Начатые партии остались здесь.', 8e3); if (inSheet) $('sheet').close(); }
      if (news.name && document.activeElement !== $('myName')) $('myName').value = news.name;
      if (news.solo) takeSolo(news.solo);
      if (news.devices) { soloLoop(); if (inSheet && !pairing && Mine.on) openSheet('me'); }
      const rooms = store.get('rooms', {});
      if (news.rooms && Bell.state() === 'on') news.rooms.reduce((p, c) => p.then(() => Bell.attach({ code: c, token: rooms[c].token })), Promise.resolve()); // колокольчик здесь включён: зовём и в новые комнаты
      if (news.rooms && room && !room.local && room.seat < 0 && rooms[room.code]) return openRoom(room.code); // смотрели зрителем, а место там своё
      if (room) return;
      solo = store.get('solo', []);
      renderRooms();
      if (news.devices || (news.rooms && news.rooms.length)) checkRooms();
    },
  });

  // Окно показывает либо список связанных, либо код для ещё одного устройства.
  let pairing = null, pairTimer = 0; // pairing: { code, until, had } пока показываем код; other: чей код вписали
  const dash = c => c.slice(0, 4) + '-' + c.slice(4);
  const ago = sec => sec < 120 ? 'только что' : sec < 3600 ? `${Math.floor(sec / 60)} мин назад` : sec < 86400 ? `${Math.floor(sec / 3600)} ч назад` : `${Math.floor(sec / 86400)} дн. назад`;
  function devicesHtml(done) {
    return `${done ? `<p class="linked">${Art.check}<span>${done}</span></p>` : ''}<p>Партии с друзьями, соло и имя у них общие. Тема и уведомления у каждого свои.</p>
      <ul class="rooms devices">${[...Mine.devices].sort((a, b) => b.self - a.self).map(d => `<li><div><b>${esc(d.label || 'Устройство')}</b><span>${d.self ? 'это устройство' : 'заходили ' + ago(d.ago)}</span></div><button type="button" class="link" data-act="unlink" data-id="${d.self ? '' : +d.id}" aria-label="Отвязать: ${esc(d.label || 'устройство')}">Отвязать</button></li>`).join('')}</ul>
      <p class="error" role="alert"></p><p class="note">Отвязанное устройство сохранит начатые партии, но новые на нём не появятся.</p><div class="btns">${btn('pairMore', 'Связать ещё одно')}</div>`;
  }
  const pairHtml = () => `<p>Начали на телефоне, продолжили на компьютере: партии с друзьями, соло и имя станут общими.</p>
    <div class="mate"><div id="qr" class="sk"></div><div><p class="note">Код этого устройства</p><p id="pairCode" aria-live="polite"><span class="sk"></span></p><p class="note">Наведите на QR камеру второго устройства. Или откройте игру там, нажмите «Мои устройства» и впишите этот код.</p></div></div>
    <form id="pairForm" novalidate><label for="pairInput">Или впишите сюда код со второго устройства</label><div><input id="pairInput" maxlength="80" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="pairError"><button type="submit">Связать</button></div><p class="error" role="alert" id="pairError"></p></form>`;
  const pairOpen = p => pairing === p && $('sheet').open && $('sheet').dataset.kind === 'me';
  async function showCode() {
    const p = pairing = { had: Math.max(1, Mine.devices.length) };
    clearTimeout(pairTimer);
    try {
      const d = await Mine.pair();
      if (!pairOpen(p)) return;
      Object.assign(p, { code: d.code, until: Date.now() + d.left * 1000 - 15e3 });
      const grid = QR(link('me-' + d.code)), n = grid ? grid.length : 0;
      $('qr').className = '';
      $('qr').innerHTML = grid ? `<svg viewBox="-4 -4 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="QR-код для второго устройства"><path d="${grid.map((l, y) => l.map((on, x) => on ? `M${x} ${y}h1v1h-1z` : '').join('')).join('')}"/></svg>` : '';
      $('qr').hidden = !grid;
      $('pairCode').textContent = dash(d.code);
      watchPair(p, 0); // своё отдаём сразу: второе устройство увидит партии, как только свяжется
    } catch (e) {
      if (!pairOpen(p)) return;
      $('sheetBody').innerHTML = e.code === 'setup' ? `<p>Чтобы связывать устройства, выполните в Supabase новый supabase.sql.</p>${room && room.token ? `<p>Эту партию можно открыть на другом устройстве по личной ссылке.</p><div class="btns">${btn('device', 'Скопировать личную ссылку')}</div>` : ''}`
        : `<p role="alert">${e.code === 'network' ? 'Нет связи, код не получен.' : 'Код не получен: сервер не ответил как ожидалось.'}</p><div class="btns"><button type="button" class="main" data-sheet="me">Попробовать ещё раз</button></div>`;
    }
  }
  function watchPair(p, ms = 2500) { // второе устройство связалось: показываем сразу
    pairTimer = setTimeout(async () => {
      if (!pairOpen(p)) return;
      if (Date.now() > p.until) return showCode();
      if (!document.hidden) await Mine.sync(true).catch(() => { /* спросим ещё раз */ });
      if (!pairOpen(p)) return;
      if (Mine.devices.length > p.had) return linked();
      watchPair(p);
    }, ms);
  }
  function linked(who) {
    pairing = null;
    const other = Mine.devices.filter(d => !d.self).at(-1), text = `Готово. Связано: ${who || (other && other.label) || 'второе устройство'}.`;
    openSheet('me', esc(text));
    aloud(text);
  }
  // Код вписали или пришли по QR: сначала показываем, чьё это устройство.
  let peer = null;
  async function tryPair(code, form) {
    const say = text => { if (form && form.isConnected) complain(form, text); else openSheet('pairNo', text); };
    if (pairing && pairing.code === code) return say('Это код этого же устройства. Нужен код со второго.');
    const rest = form ? work(form.querySelector('button'), 'Проверяю…') : () => {};
    if (!form) openSheet('pairWait');
    try {
      const d = await Mine.peek(code);
      rest();
      if (form ? !form.isConnected || (form.id === 'pairForm' && !$('sheet').open) : $('sheet').dataset.kind !== 'pairWait' || !$('sheet').open) return; // окно закрыли, пока ждали
      if (d.self) return say('Это код этого же устройства. Нужен код со второго.');
      if (d.same) return say('Эти устройства уже связаны.');
      peer = { ...d, code, scanned: !form };
      if (form && form.id === 'joinForm') $('joinCode').value = '';
      openSheet('pairAsk');
    } catch (e) { rest(); say(e.code === 'network' ? 'Нет связи. Попробуйте ещё раз.' : X.ERRORS[e.code] || 'Сервер не ответил как ожидалось. Попробуйте ещё раз.'); }
  }
  document.addEventListener('submit', e => {
    if (e.target.id !== 'pairForm') return;
    e.preventDefault();
    if (e.target.querySelector('[aria-busy]')) return;
    const c = Mine.code($('pairInput').value);
    if (!c) { complain(e.target, 'В коде восемь букв и цифр, например K7M2-X9PQ.'); return $('pairInput').focus(); }
    tryPair(c, e.target);
  });
  document.addEventListener('input', e => { if (e.target.id === 'pairInput') complain($('pairForm'), null); });

  /* ---------- Подсчёт для экрана ---------- */

  function draftBoard() { // своя карта с учётом незавершённого хода
    const s = S(), p = s.players[room.seat], board = { ...p.board }, from = source(), marks = [...p.marks];
    let d = p.drops;
    if (!draft.spare && draft.tile !== null && draft.token !== null && draft.tile !== draft.token) d--;
    if (draft.at) board[draft.at] = laidTile(from);
    if (draft.mark) marks[draft.mark.t] = draft.mark.c;
    if (draft.put) {
      board[draft.put] = { ...board[draft.put], token: from.tokens[draft.token] };
      if (E.tile(board[draft.put].id).key) d++;
    }
    return { board, drops: d, marks };
  }
  const laidTile = from => ({ id: from.tiles[draft.tile], rot: draft.rot, token: null, ...(draft.mark ? { mark: draft.mark.t } : {}) });
  // Ландшафты, для которых новый тайл даёт поставить веху.
  function lands() {
    const s = S();
    if (!s.add || s.phase || !draft.at) return [];
    const p = s.players[room.seat];
    return E.markable({ ...p.board, [draft.at]: laidTile(source()) }, draft.at, p.marks).filter(t => s.open[t].length);
  }
  function gain() {
    const s = S(), me = room.seat, total = x => E.score(x).rows[me].total;
    return total({ ...s, players: s.players.map((p, i) => i === me ? { ...p, ...draftBoard() } : p) }) - total(s);
  }

  /* ---------- Поле ---------- */

  const at = k => `translate(${Art.centre(...E.parse(k)).map(n => n.toFixed(1)).join(' ')})`;
  // Тайлы одного парка. Анимация достаётся только тому парку, где что-то изменилось.
  function tilesHtml(board, seat, wrap) {
    const keys = Object.keys(board).sort((a, b) => E.parse(a)[1] - E.parse(b)[1]), here = (fx.seat ?? seat) === seat;
    return keys.map(k => `<g transform="${at(k)}">${Art.edge}</g>`).join('') + keys.map((k, i) => {
      const move = !here ? '' : (k === fx.tile ? 'drop ' : '') + (k === fx.spin ? fx.dir : '') + (k === fx.chip ? ' land-chip' : '') + (fx.deal ? ' deal' : '');
      return wrap(k, Art.cell(board[k].id, board[k].rot, board[k].token, move, board[k].mark), fx.deal ? `style="--i:${i}"` : '');
    }).join('');
  }
  function gainHtml(seat, k) { // k — масштаб парка: на общем столе прибавка остаётся читаемой
    if (!counting() || !fx.gain || !fx.gain.n || fx.seat !== seat) return '';
    return `<g transform="${at(fx.gain.k)} scale(${Math.max(1, .6 / k).toFixed(2)})"><text class="gain" y="8">${fx.gain.n > 0 ? '+' : '−'}${Math.abs(fx.gain.n)}</text></g>`;
  }
  const bounds = cells => {
    const xy = cells.map(k => Art.centre(...E.parse(k))), x = xy.map(p => p[0]), y = xy.map(p => p[1]);
    return [Math.min(...x) - 48, Math.min(...y) - 54, Math.max(...x) + 48, Math.max(...y) + 54];
  };

  /* ---------- Весь стол ---------- */

  const GAP = 8, PLATE = 38, SLIM = 124; // px экрана: зазор, место под плашку с именем, самый узкий парк
  const ruler = document.createElement('canvas').getContext('2d');
  const measure = (text, font) => { ruler.font = font; return ruler.measureText(text).width; };

  // Рассадка по часовой стрелке: я внизу, следующий по ходу слева. Берём раскладку, где парки крупнее.
  function seating(s, w, h) {
    const me = Math.max(room.seat, 0), [a, b, c, d, f] = [1, 2, 3, 4, 5].map(i => (me + i) % s.n);
    const plans = {
      2: [[[a], [me]], [[me, a]]],
      3: [[[a, b], [me]], [[me, a, b]], [[a], [b], [me]]],
      4: [[[a, b], [me, c]], [[me, a, b, c]], [[a], [b], [c], [me]]],
      5: [[[b, c], [a, d], [me]], [[b, c], [a, me, d]], [[me, a, b, c, d]]],
      6: [[[c, d], [b, f], [a, me]], [[b, c, d], [a, me, f]], [[me, a, b, c, d, f]]],
    }[s.n];
    const size = s.players.map(p => { const [x0, y0, x1, y1] = bounds(Object.keys(p.board)); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }; });
    const total = (list, f) => list.reduce((n, x) => n + f(x), 0), tall = row => Math.max(...row.map(i => size[i].h));
    const wideAt = (i, k) => Math.max(SLIM, size[i].w * k), across = r => w - GAP * (r.length + 1);
    const fits = (rows, k) => rows.every(r => total(r, i => wideAt(i, k)) <= across(r)) && total(rows, r => tall(r) * k + PLATE + GAP) + GAP <= h;
    let rows = plans[0], k = .02;
    for (const plan of plans) { // самый крупный масштаб для каждой раскладки ищем делением пополам
      let lo = .02, hi = 1.1;
      if (!fits(plan, lo)) continue;
      for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (fits(plan, m)) lo = m; else hi = m; }
      if (lo > k * (s.n > 4 && plan.length === 1 ? 1.2 : 1)) { rows = plan; k = lo; } // длинный ряд из 5–6 узких парков только при явной выгоде
    }
    const spareH = (h - GAP * (rows.length + 1) - total(rows, r => tall(r) * k + PLATE)) / rows.length;
    const parks = [];
    let y = GAP;
    for (const r of rows) {
      const high = tall(r) * k + PLATE + spareH, spareW = (across(r) - total(r, i => wideAt(i, k))) / r.length;
      let x = GAP;
      for (const i of r) {
        const wide = wideAt(i, k) + spareW;
        parks.push({ seat: i, x, y, w: wide, h: high, k, ox: x + wide / 2 - size[i].x * k, oy: y + PLATE + (high - PLATE) / 2 - size[i].y * k });
        x += wide + GAP;
      }
      y += high + GAP;
    }
    return parks;
  }
  function plateHtml(s, sc, p) {
    const f = '"Alegreya Sans", "Gill Sans", Calibri, sans-serif', turn = !s.over && p.seat === s.turn, pl = s.players[p.seat];
    const star = String(pl.drops), pts = counting() ? String(sc.rows[p.seat].total) : '';
    const h = pl.out ? undefined : here(p.seat);
    const starW = measure(star, '500 16px ' + f), ptsW = pts ? measure(pts, '500 19px Alegreya, serif') + 10 : 0;
    const rest = 10 + (h === undefined ? 0 : 15) + 9 + 18 + starW + ptsW + 11, fits = t => measure(t, '500 17px ' + f) + rest <= p.w - 8;
    let label = p.seat === room.seat ? 'Вы' : name(p.seat);
    if (!fits(label)) { while (label.length > 1 && !fits(label + '…')) label = label.slice(0, -1); label += '…'; }
    const nameW = measure(label, '500 17px ' + f), w = nameW + rest;
    let x = 10 + (h === undefined ? 0 : 15);
    let html = `<rect width="${w.toFixed(1)}" height="28" rx="14"/>` + (h === undefined ? '' : `<circle class="here ${h ? 'on' : 'off'}" cx="15" cy="14" r="5"/>`) + `<text x="${x}" y="19.500">${esc(label)}</text>`;
    x += nameW + 9;
    if (pts) { html += `<text class="pn" x="${x.toFixed(1)}" y="20">${pts}</text>`; x += ptsW; }
    html += `<use href="#star" transform="translate(${(x + 7).toFixed(1)} 13.500) scale(.66)"/> <text class="ps" x="${(x + 18).toFixed(1)}" y="19.500">${star}</text>`;
    return `<g aria-hidden="true" class="plate ${turn ? 'turn' : ''} ${pl.out ? 'out' : ''}" transform="translate(${(p.x + (p.w - w) / 2).toFixed(1)} ${(p.y + 7).toFixed(1)})">${html}</g>`;
  }
  let plates = []; // чтобы обновить таблички, не перерисовывая парки
  function renderPlates() {
    const s = S(), sc = E.score(s);
    for (const p of plates) { const el = document.querySelector(`[data-park="${p.seat}"] .plate`), html = plateHtml(s, sc, p); if (el && el.outerHTML !== html) el.outerHTML = html; }
  }
  // Что сыграли соперники после моего последнего хода: вернувшийся за стол видит всё пропущенное, а не только последний ход.
  const missed = () => room.seat < 0 ? room.laid.slice(-1) : room.laid.slice(room.laid.findLastIndex(m => m.seat === room.seat) + 1);
  const fresh = seat => (seat === room.seat ? room.laid.slice(-1) : missed()).filter(m => m.seat === seat);
  const markHtml = m => `<path class="last" transform="${at(m.at)}" d="${Art.HEX}"/>` + (m.put && m.put !== m.at ? `<circle class="last" transform="${at(m.put)}" cy="-1" r="35"/>` : '');
  const freshHtml = seat => fresh(seat).map(markHtml).join('');
  let lookedAt = 0; // сколько ходов было в партии, когда я последний раз видел весь стол
  const unseen = () => {
    if (lookedAt > room.laid.length) lookedAt = 0; // началась новая партия
    return S().n > 2 && room.seat >= 0 && !S().over ? Math.min(missed().length, room.laid.length - lookedAt) : 0;
  };
  function renderTable() {
    const s = S(), box = $('stage').getBoundingClientRect(), sc = E.score(s);
    if (!box.width) return;
    plates = seating(s, box.width, box.height);
    $('world').innerHTML = plates.map(p => {
      const pl = s.players[p.seat];
      return `<g class="park ${!s.over && p.seat === s.turn ? 'turn' : ''} ${pl.out ? 'out' : ''}" data-park="${p.seat}" role="button" tabindex="0" aria-label="${esc(p.seat === room.seat ? 'Вы' : name(p.seat))} ${counting() ? points(sc.rows[p.seat].total) + ' ' : ''}${stars(pl.drops)}, открыть парк">` +
        `<rect class="mat" x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" width="${p.w.toFixed(1)}" height="${p.h.toFixed(1)}" rx="16"/>` +
        `<g transform="translate(${p.ox.toFixed(1)} ${p.oy.toFixed(1)}) scale(${p.k.toFixed(4)})">${tilesHtml(pl.board, p.seat, (k, inner, extra) => `<g transform="${at(k)}" ${extra}>${inner}</g>`)}` +
        `${freshHtml(p.seat)}${gainHtml(p.seat, p.k)}</g>${plateHtml(s, sc, p)}</g>`;
    }).join('');
    $('boardNote').textContent = '';
    if (cam.auto) fit(); else place();
  }
  function look(seat) { // seat — чей парк открыть, null — весь стол
    if (seat === null) hideQuick();
    atTable = seat === null; toTable = false;
    view = atTable ? Math.max(room.seat, 0) : seat;
    past = past === null || atTable ? null : moves(view).length || null; // листали ходы: у другого игрока начинаем с последнего
    cam.auto = true;
    if ($('sheet').open) $('sheet').close();
    render();
  }

  function renderBoard() {
    if (atTable) return renderTable();
    const s = S(), old = past === null ? null : moves(view), step = old && old[past - 1]; // old: листаем ходы, парк показан в прошлом
    const own = !old && view === room.seat && acting(), p = s.players[view];
    const board = old ? (step ? step.now : old[0].was).players[view].board : own ? draftBoard().board : p.board;
    const g = (cls, k, inner, extra = '') => `<g class="${cls}" transform="${at(k)}" data-k="${k}" ${extra}>${inner}</g>`;
    const press = label => `role="button" tabindex="0" aria-label="${label}"`;
    const placing = own && draft.step === 'place', tokens = own && draft.step === 'token' && !draft.skip, open = tokens ? spots() : [];
    let html = placing ? E.frontier(p.board).filter(k => k !== draft.at).map(k => g('slot', k, `<path d="${Art.hex(4)}"/>`, press('Место ' + k))).join('') : '';
    html += tilesHtml(board, view, (k, inner, extra) => g(own && k === draft.at ? 'ghost' : '', k, inner +
      (tokens && !open.includes(k) ? `<path class="veil ${board[k].token === null ? '' : 'light'}" d="${Art.hex(0, 5)}"/>` : ''), extra));
    if (old) html += step ? markHtml(step) : ''; else if (!own || !draft.at) html += freshHtml(view);
    if ((placing || (own && draft.step === 'mark')) && draft.at) html += `<path class="pick" transform="${at(draft.at)}" d="${Art.HEX}"/>`;
    if (tokens) html += open.map(k => g('spot' + (k === draft.put ? ' on' : ''), k, `<path d="${Art.HEX}"/>`, press('Тайл ' + k))).join('');
    html += gainHtml(view, 1);
    $('world').innerHTML = html;
    $('boardNote').textContent = s.solo ? 'Стопка: ' + s.left : view === room.seat ? 'Ваш парк' : 'Парк: ' + name(view);
    if (cam.auto) fit(true); else place();
  }
  function spots() { // куда встанет выбранная фишка
    const s = S(), from = source(), animal = from.tokens[draft.token], b = { ...s.players[room.seat].board };
    if (animal === null || animal === undefined) return [];
    if (draft.at) b[draft.at] = laidTile(from);
    return Object.keys(b).filter(k => E.accepts(b[k], animal));
  }

  // Плавно едем только при автоподгонке: за пальцем карта следует без задержки.
  const place = (smooth = false) => {
    $('world').classList.toggle('glide', smooth);
    $('stage').classList.toggle('moved', !cam.auto);
    $('world').style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
  };
  const SHIFTS = [0, .25, -.25, .5, -.5, .75, -.75, 1, -1].flatMap((x, _, all) => all.map(y => [x, y])).sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2); // куда сдвигать карту: сначала поближе к середине
  function fit(smooth = false) {
    if (atTable) { cam.x = cam.y = 0; cam.k = 1; return place(smooth); } // раскладка стола уже в пикселях экрана
    const box = $('stage').getBoundingClientRect(), b = S().players[view].board;
    if (!box.width) return;
    const own = view === room.seat && acting(), low = past === null ? 0 : $('replay').offsetHeight + 8, head = $('quick').hidden ? 0 : $('quick').offsetHeight + 12; // снизу полоска ходов, сверху фразы
    const cells = Object.keys(b);
    if (own && draft.step === 'place') cells.push(...E.frontier(b)); else if (own && draft.at) cells.push(draft.at);
    const [x0, y0, x1, y1] = bounds(cells);
    // Подпись и кнопки по углам не должны лежать на тайлах. Сначала сдвигаем карту в пределах свободного места,
    // и только если этого мало, понемногу уменьшаем.
    const tall = box.height - low - head, spots = cells.map(k => Art.centre(...E.parse(k)));
    const blocks = [...$('stage').querySelectorAll('#boardNote, #replayBtn, .zoom'), $('sideBtn')].map(e => e.getBoundingClientRect()).filter(r => r.width && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top)
      .map(r => [r.left - box.left - 4, r.top - box.top - 4, r.right - box.left + 4, r.bottom - box.top + 4]);
    const clear = (x, y, k) => !spots.some(([cx, cy]) => blocks.some(([l, t, r, b]) => { // ближайшая к центру тайла точка прямоугольника внутри шестиугольника
      const X = x + cx * k, Y = y + cy * k, dx = Math.max(l - X, 0, X - r) / k, dy = Math.max(t - Y, 0, Y - b) / k;
      return dx < 42 && dy < 48 - dx * 24 / 42;
    }));
    const most = Math.min(box.width / (x1 - x0), tall / (y1 - y0), 1.5);
    let best = null;
    for (let k = most; !best && k > most * .72; k *= .96) {
      const sx = box.width - k * (x1 - x0), sy = tall - k * (y1 - y0);
      for (const [fx, fy] of SHIFTS) {
        const x = sx * (.5 + fx / 2) - k * x0, y = head + sy * (.5 + fy / 2) - k * y0;
        if (clear(x, y, k)) { best = [x, y, k]; break; }
      }
    }
    [cam.x, cam.y, cam.k] = best || [(box.width - most * (x0 + x1)) / 2, head + (tall - most * (y0 + y1)) / 2, most];
    place(smooth && !fx.deal);
  }
  function zoom(f, px, py) {
    const k = Math.min(atTable ? 6 : 3, Math.max(atTable ? .6 : .25, cam.k * f)), r = k / cam.k;
    cam.x = px - (px - cam.x) * r; cam.y = py - (py - cam.y) * r;
    cam.k = k; cam.auto = false; place();
  }
  // Ходы партии с состоянием до и после каждого. Собираются из журнала, когда их впервые просят показать.
  let tape = {};
  function moves(seat) {
    if (tape.room !== room || tape.n !== room.events.length) {
      let s = null, list = [];
      for (const e of room.events) {
        const was = s;
        s = E.reduce(s, e);
        if (e.action.t === 'start' && s && !s.moves) list = [];
        else if (s && was && s.last !== was.last && s.last.at) list.push({ ...s.last, was, now: s });
      }
      tape = { room, n: room.events.length, list };
    }
    return tape.list.filter(m => m.seat === seat);
  }
  const holding = () => view === room.seat && acting() && draft.step !== 'pick'; // тайл в руке: своё поле занято ходом
  const gained = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}<i class="vh"> ${points(Math.abs(n)).split(' ')[1]}</i>`; // места мало: слово «очки» только вслух
  function rewind(to) {
    const list = moves(view), forth = past !== null && to === past + 1;
    past = Math.max(0, Math.min(list.length, to));
    if (forth && past) { fx.tile = list[past - 1].at; fx.chip = list[past - 1].put; } // вперёд ход разыгрывается заново
    renderPast(); renderBoard();
    fx = {};
  }
  function renderPast() {
    if (atTable || holding() || !room.laid.some(m => m.seat === view)) past = null;
    $('replayBtn').hidden = past !== null || atTable || holding() || !room.laid.some(m => m.seat === view);
    $('replay').hidden = past === null;
    $('stage').classList.toggle('rewind', past !== null);
    if (past === null) return;
    const list = moves(view), m = list[past - 1], made = list.slice(0, past).filter(x => x.t === 'turn').length, all = list.filter(x => x.t === 'turn').length;
    const what = !m ? '' : m.t === 'key' ? 'тайл со звездой' : [
      m.put ? X.ANIMALS[m.now.players[view].board[m.put].token].one : 'без фишки',
      m.now.players[view].board[m.at].mark !== undefined && 'веха',
      counting() && gained(E.score(m.now).rows[view].total - E.score(m.was).rows[view].total),
    ].filter(Boolean).join(', ');
    paint($('replayText'), !m ? '<b>Начало партии</b>' : `<b>${m.t === 'key' ? 'Подготовка' : m.t === 'spare' ? 'Из запаса' : `Ход ${made} из ${all}`}</b> <span>${what}</span>`);
    $('replayAt').max = list.length; $('replayAt').value = past;
    $('replayAt').setAttribute('aria-valuetext', $('replayText').textContent);
    $('replay').querySelector('[data-act=pastBack]').disabled = !past;
    $('replay').querySelector('[data-act=pastNext]').disabled = past === list.length;
  }
  $('replayAt').addEventListener('input', e => rewind(+e.target.value));
  $('replayBtn').innerHTML = Art.past + 'Ходы';
  for (const [act, icon] of [['pastBack', 'back'], ['pastNext', 'ahead'], ['pastEnd', 'cross']]) $('replay').querySelector(`[data-act=${act}]`).innerHTML = Art[icon];

  // Нажали на имя: открывается парк, а под именем строка со смайликами и фразами. Второе нажатие её убирает.
  let sayTo = -1; // кому говорим: место игрока или -1, если всем
  const sayBtn = i => { const [text, , loud] = X.SAYS[i]; return `<button type="button" data-say="${i}" ${loud ? `class="emo" aria-label="Смайлик: ${loud}"` : ''}>${text}</button>`; };
  const fits = i => { const when = X.SAYS[i][1]; return !when || (!S().over && when === (S().turn === room.seat ? 'mine' : 'wait')); };
  function nick(seat) {
    const q = $('quick'), again = !q.hidden && q.dataset.seat === String(seat), s = S();
    hideQuick();
    if (!again && talks()) {
      sayTo = seat === room.seat || s.n < 3 ? -1 : seat; // вдвоём и так понятно, кому
      const list = X.SAYS.map((_, i) => i).filter(i => fits(i) && (X.SAYS[i][1] !== 'wait' || seat === s.turn || seat === room.seat));
      if (seat === s.turn) list.sort((a, b) => (X.SAYS[b][1] === 'wait') - (X.SAYS[a][1] === 'wait')); // ждём его хода: «Давай ходи» первым
      q.innerHTML = `<div>${list.map(sayBtn).join('')}</div><button type="button" data-chat="${sayTo}" aria-label="Написать в чат">${Art.say}</button>`;
      q.dataset.seat = seat;
      q.setAttribute('aria-label', sayTo < 0 ? 'Сказать за столом' : `Сказать: ${name(seat)}`);
      q.hidden = false;
    }
    look(seat);
    if (q.hidden) return;
    const chip = $('chips').querySelector(`[data-seat="${seat}"]`).getBoundingClientRect(), box = $('stage').getBoundingClientRect(), w = q.offsetWidth;
    const at = chip.left + chip.width / 2 - box.left, far = box.width - w - 8 - $('sideBtn').offsetWidth, left = Math.max(8, Math.min(far, at - w / 2)); // справа на компьютере кнопка целей
    q.style.left = left + 'px';
    q.style.setProperty('--tail', Math.max(18, Math.min(w - 18, at - left)) + 'px');
    if (keyboard) q.querySelector('button').focus();
  }
  function hideQuick() { $('quick').hidden = true; sayTo = -1; }
  window.addEventListener('pointerdown', e => { if (!$('quick').hidden && !e.target.closest('#quick, #chips')) hideQuick(); }, true);

  const mid = () => { const b = $('stage').getBoundingClientRect(); return [b.width / 2, b.height / 2]; };
  $('zin').onclick = () => zoom(1.3, ...mid());
  $('zout').onclick = () => zoom(1 / 1.3, ...mid());
  $('zfit').onclick = () => { cam.auto = true; fit(true); };

  const fingers = new Map();
  let moved = 0;
  const bd = $('board');
  const local = e => { const b = bd.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  bd.addEventListener('pointerdown', e => { // первый палец всегда начинает заново: отпускание прошлого могло потеряться
    if (e.isPrimary) fingers.clear();
    if (!fingers.size) moved = 0;
    fingers.set(e.pointerId, local(e)); });
  window.addEventListener('pointermove', e => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const now = local(e), dx = now[0] - was[0], dy = now[1] - was[1];
    moved += Math.hypot(dx, dy);
    if (fingers.size === 1) {
      if (moved > 9) { cam.x += dx; cam.y += dy; cam.auto = false; place(); }
    } else {
      const other = [...fingers].find(f => f[0] !== e.pointerId)[1];
      const d0 = Math.hypot(was[0] - other[0], was[1] - other[1]), d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
      cam.x += dx / 2; cam.y += dy / 2;
      zoom(d1 / (d0 || 1), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    }
    fingers.set(e.pointerId, now);
  });
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, e => fingers.delete(e.pointerId));
  bd.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0015), ...local(e)); }, { passive: false });
  const turnTile = n => { draft.rot = (draft.rot + n + 6) % 6; fx.spin = draft.at; fx.dir = n > 0 ? 'ccw' : 'cw'; draft.mark = null; render(); };
  const tap = el => {
    const park = el.closest('[data-park]');
    if (park) return look(+park.dataset.park);
    const g = el.closest('[data-k]');
    if (!g || !acting() || view !== room.seat || busy) return;
    const k = g.dataset.k, s = S();
    if (draft.step === 'place') {
      if (k === draft.at) return turnTile(1);
      if (!s.players[room.seat].board[k]) { draft.at = k; draft.mark = null; fx.tile = k; }
      else return;
    } else if (draft.step === 'token') {
      if (!spots().includes(k)) return;
      draft.put = draft.put === k ? null : k; draft.skip = false;
      if (draft.put) fx.chip = k;
    } else return;
    render();
  };
  bd.addEventListener('click', e => { if (moved <= 9) tap(e.target); });
  bd.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(e.target); } });
  const stageSize = new ResizeObserver(() => { if (!S() || !cam.auto) return; if (atTable) renderTable(); else fit(); });
  stageSize.observe($('stage'));

  /* ---------- Ряд ---------- */

  function renderMarket() {
    if (draft.spare) hold = null;
    const s = S(), active = acting() && !busy && !hold, wipe = draft.step === 'wipe' || draft.step === 'trade', token = draft.step === 'token', veha = draft.step === 'mark';
    const chosen = active && (draft.step === 'place' || token || veha); // пара выбрана
    const tileLaid = (token && !draft.first) || veha, chipLaid = draft.put && (token || draft.first); // что уже ушло из ряда на поле
    const canPick = active && !token && !veha && !chipLaid, from = hold ? hold.row : source(), keys = keysPhase() && !draft.spare;
    const theirs = hold || (acting() ? null : theirPick()), taken = hold ? ' theirs taken' : ' theirs'; // чужая пара: выбирает или уже взял
    $('market').className = (active ? 'active' : '') + (token ? ' aiming' : '') + (keys ? ' keys' : '') + (from.tiles.length > 4 ? ' many' : '');
    $('market').style.setProperty('--n', token ? 4 : from.tiles.length);
    const aimed = !!$('market').querySelector('.aim'); // цель уже на экране: перерисовка ряда не должна её мигать
    const hand = $('market').querySelector('.pair:has(.big)'), wasAt = hand && active ? hand.getBoundingClientRect().left : null;
    const pair = (i, j) => { // тайл i и фишка j: они из разных пар, только если взяты порознь
      const id = from.tiles[i], a = from.tokens[j], t = id === null ? null : E.tile(id);
      const on = draft.tile === i, onT = wipe ? draft.marks.includes(j) : draft.token === j;
      const grow = x => (x ? ' big' + (fx.pick ? ' grow' : '') : chosen ? ' off' : '');
      const label = t ? 'Тайл: ' + listed(t.terr.map(x => X.TERRAINS[x]), 'и') + ', ' + t.animals.map(x => X.ANIMALS[x].one).join(', ') : '';
      const his = !!theirs && theirs.tile === i, hisT = !!theirs && theirs.chip === j;
      const tag = his || (hisT && theirs.tile === null) ? `<span class="tag${hold ? ' taken' : ''}">${esc(name(theirs.seat))}</span>` : '';
      const lit = onT && token ? ' lit' + (tileLaid ? ' alone' + (fx.lift ? ' lift' : '') : '') : '';
      return `<div class="pair ${on && onT ? 'on' : ''}" style="--i:${i}">${tag}` +
        (t && on && tileLaid ? `<span class="t gone"><svg class="hex" viewBox="-46 -52 92 108" aria-hidden="true"><path d="${Art.hex(3)}"/></svg></span>`
          : t ? `<button type="button" class="t ${on ? 'on' : ''}${his ? taken : ''}${grow(on && chosen)} ${fx.tiles && fx.tiles[i] ? 'fresh' : ''}" data-tile="${i}" ${canPick && !wipe ? '' : 'disabled'} aria-label="${label}">${Art.tile(id)}</button>` : '<span class="t"></span>') +
        (a === null || (onT && chipLaid) ? '' : `<button type="button" style="--c:${Art.color(a)}" class="f ${onT ? 'on' : ''}${hisT ? taken : ''}${grow(onT && chosen)}${lit} ${fx.tokens && fx.tokens[j] ? 'fresh' : ''}" data-token="${j}" ${canPick ? '' : 'disabled'} aria-label="Фишка: ${X.ANIMALS[a].one}">${Art.animal(a)}</button>`) + '</div>';
    };
    paint($('market'), (token ? pair(draft.tile, draft.token) + aim(from.tokens[draft.token]) : from.tiles.map((_, i) => pair(i, i)).join('')) + (keys ? `<div class="peek"><span>Первый ряд</span>${s.row.tiles.map((id, i) => `<i>${Art.tile(id)}${Art.animal(s.row.tokens[i])}</i>`).join('')}</div>` : ''));
    if (token && !aimed) $('market').querySelector('.aim').classList.add('in');
    const now = $('market').querySelector('.pair:has(.big)'), dx = wasAt === null || !now ? 0 : wasAt - now.getBoundingClientRect().left;
    if (Math.abs(dx) > 2) { now.style.setProperty('--dx', dx + 'px'); now.classList.add('slide'); } // пара переезжает к своей цели и обратно
  }
  // Пока животное ищет место, ряд не нужен: вместо него цель этого животного.
  function aim(a) {
    const s = S(), [title, text, rows] = s.mode === 'cards' ? X.CARDS[a][s.cards[a]] : X.FLAT[s.mode];
    return `<div class="aim"><h2>${title}</h2><p>${text}</p>${table(rows)}</div>`;
  }
  $('market').onclick = e => {
    const b = e.target.closest('button');
    if (!b || !acting() || busy || hold) return;
    const isTile = b.dataset.tile !== undefined, i = +(isTile ? b.dataset.tile : b.dataset.token);
    if (draft.step === 'wipe' || draft.step === 'trade') {
      draft.marks = draft.marks.includes(i) ? draft.marks.filter(x => x !== i) : [...draft.marks, i];
      if (draft.step === 'trade') draft.marks = draft.marks.slice(-2);
    } else {
      const keys = keysPhase();
      if (keys) draft.tile = i;
      else if (!draft.free) draft.tile = draft.token = i;
      else if (isTile) draft.tile = i; else draft.token = i;
      draft.put = draft.mark = null; draft.first = false;
      fx.pick = true;
      if (draft.tile !== null && (draft.token !== null || keys)) { draft.step = 'place'; toTable = toTable || atTable; atTable = false; view = room.seat; cam.auto = true; } // видны все места
    }
    render();
  };

  /* ---------- Строка действий ---------- */

  const btn = (act, text, cls = '', off = false, label = '') => `<button type="button" ${label ? `aria-label="${label}"` : ''} class="${cls}" data-act="${act}" ${off ? 'disabled' : ''}>${text}</button>`;
  // Две подписи одной кнопки: полная и короткая, для телефона.
  // Короткая подпись для телефона; более полная слышна в ней же, глазами её не видно.
  const duo = (act, icon, long, short) => btn(act, `${icon}<span class="l">${long}</span><span class="s">${short}</span>`, 'duo');
  const heard = t => `<span class="vh">${t}</span>`;
  const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + points(Math.abs(n));

  const spareBtn = () => { const n = S().players[room.seat].spare.length; return duo('spare', '', `Из запаса: ${n}`, `Запас: ${n}`); };
  function stepBar() { // этапы хода; «Бонус» появляется, только когда он возможен
    const st = draft.step, keys = keysPhase() && !draft.spare;
    const veha = !keys && (st === 'mark' || ((st === 'place' || (st === 'token' && !draft.first)) && lands().length > 0));
    const names = keys ? ['Тайл со звездой', 'Место'] : ['Пара', ...(draft.first ? ['Животное', 'Тайл', veha && 'Бонус'] : ['Тайл', veha && 'Бонус', 'Животное'])].filter(Boolean);
    const now = keys ? +(st === 'place') : names.indexOf({ place: 'Тайл', token: 'Животное', mark: 'Бонус' }[st] || 'Пара');
    return `<ol class="steps" style="--n:${names.length}">${names.map((t, i) =>
      `<li class="${i < now ? 'done' : i === now ? 'now' : ''}${t === 'Бонус' ? ' boon' : ''}" ${i === now ? 'aria-current="step"' : ''}>${i + 1}. ${t}</li>`).join('')}</ol>`;
  }

  function renderAction() {
    const s = S();
    let text = '', b = '';
    if (s.over) {
      text = counting() ? 'Партия завершена' : 'Посчитайте очки и сверьтесь'; b = btn('results', counting() ? 'Итоги' : 'Показать итоги', 'main');
    } else if (!acting()) {
      text = room.seat < 0 ? 'Вы зритель' : room.offline ? 'Нет связи, пробую снова' : here(s.turn) === false ? `${esc(name(s.turn))} сейчас не в сети` : theirPick() ? (s.phase ? 'Подсвечен тайл, который выбирают сейчас' : 'Подсвечена пара, которую выбирают сейчас') : view !== room.seat || atTable ? missed().some(m => atTable || m.seat === view) ? 'Обведено то, что сыграли после вашего хода' : 'Пока можно рассмотреть чужие парки' : 'Пока можно рассмотреть чужие парки';
      if (spareOpen()) b = spareBtn();
      if (room.seat >= 0 && !s.players[room.seat].out && Bell.state() !== 'on') b += duo('bell', Art.bellOff, 'Позвать, когда мой ход', `Позвать${heard(', когда мой ход')}`);
      if (E.canDrop(s, room.seat, now())) {
        text = `${esc(name(s.turn))} не ходит больше трёх минут`; b += duo('drop', '', 'Играть дальше без игрока', `Играть дальше${heard(' без игрока')}`);
      }
      if (room.seat >= 0 && s.players[room.seat].out) text = 'Остальные продолжили партию без вас';
      if (room.seat < 0 && !Mine.on) b += '<button type="button" data-sheet="me">Это моя партия</button>'; // начал на другом устройстве, а сюда пришёл по общей ссылке
    } else if (draft.step === 'pick' && draft.spare) {
      const p = s.players[room.seat];
      text = 'Ваш запас: выберите пару';
      b = btn('leave', 'Назад') + (p.drops && p.spare.length > 1 ? btn('trade', `${Art.star()}Поменять фишки`) : '');
    } else if (draft.step === 'pick' && keysPhase()) {
      text = s.solo ? 'Добавьте к своим этот тайл со звездой' : 'Выберите тайл со звездой';
    } else if (draft.step === 'pick') {
      const p = s.players[room.seat], tri = !s.culled && E.tripleSlots(s.row.tokens);
      text = draft.free ? 'Выберите тайл и животное из любых пар' : 'Возьмите из ряда тайл с животным' + (atTable && s.n > 2 && missed().length ? '. Обведены новые ходы соперников' : '');
      if (draft.free) b = btn('reset', 'Отмена');
      else {
        if (tri) b += duo('cull', Art.animal(s.row.tokens[tri[0]]), `Сменить трёх ${X.ANIMALS[s.row.tokens[tri[0]]].many}`, `Сменить 3${heard(' ' + X.ANIMALS[s.row.tokens[tri[0]]].many)}`);
        if (p.drops) b += duo('free', Art.star(), 'Взять порознь', heard('Взять ') + 'Порознь') + duo('wipe', Art.star(), 'Сменить фишки', `Сменить${heard(' фишки')}`);
        if (spareOpen()) b += spareBtn();
      }
    } else if (draft.step === 'trade') {
      text = 'Отметьте две фишки, которые поменять местами за звезду';
      b = btn('spare', 'Отмена') + btn('tradeGo', 'Поменять', 'main', draft.marks.length !== 2);
    } else if (draft.step === 'wipe') {
      text = 'Отметьте фишки, которые сменить за звезду';
      b = btn('reset', 'Отмена') + btn('wipeGo', draft.marks.length ? `Сменить: ${draft.marks.length}` : 'Сменить', 'main', !draft.marks.length);
    } else if (draft.step !== 'pick' && (atTable || view !== room.seat)) { // тайл в руке, а смотрим не на свой парк
      text = 'Ход не закончен'; b = btn('home', 'К своему парку', 'main');
    } else if (draft.step === 'place') {
      const rotate = E.tile(source().tiles[draft.tile]).terr.length === 1 ? '' // все стороны одинаковы, поворачивать нечего
        : btn('left', Art.left, 'turn', false, 'Повернуть влево') + btn('right', Art.right, 'turn', false, 'Повернуть вправо');
      const can = lands(), spin = rotate ? 'Поверните тайл, если нужно' : 'Место выбрано, его ещё можно поменять';
      const hope = can.length ? `<span class="boon">Здесь ждёт бонус</span>` : spin;
      if (draft.first) { // животное уже на поле, тайл завершает ход
        text = !draft.at ? 'Теперь разместите тайл на свободном месте' : live && !can.length ? `Весь ход: <b>${signed(gain())}</b>` : hope;
        b = btn('toAnimal', 'Назад') + (draft.at ? rotate + (can.length ? btn('laid', 'Разместить', 'main') : btn('go', 'Завершить ход', 'main')) : '');
      } else {
        text = !draft.at ? 'Разместите тайл на свободном месте' : hope + (live ? `: <b>${signed(gain())}</b>` : '');
        b = btn('reset', 'Назад') + (draft.at ? rotate + btn('laid', 'Разместить', 'main') : spots().length ? btn('toAnimal', 'Сначала животное') : '');
      }
    } else if (draft.step === 'mark') {
      const can = lands(), m = draft.mark;
      text = m ? `${X.MARK_NAMES[m.t]}, карта «${X.mark(m.t, m.c)[0]}»` + (live ? `: <b>${signed(gain())}</b>` : '')
        : can.length > 1 ? `${can.length === 2 ? 'Две' : 'Три'} области доросли до вехи, бонус за одну` : `Область ${X.LAND[can[0]][0]} доросла до вехи`;
      b = btn('back', 'Назад') + (m ? btn('choose', 'Другой') + btn('go', 'Завершить ход', 'main') : btn('noMark', 'Без бонуса') + btn('choose', Art.mark(can[0]) + 'Взять бонус', 'boon'));
    } else {
      const a = X.ANIMALS[source().tokens[draft.token]], free = spots().length;
      if (draft.first) {
        text = !draft.put ? `Разместите ${a.acc} на обведённом тайле` : live ? `Животное: <b>${signed(gain())}</b>` : 'Место выбрано, его ещё можно поменять';
        b = btn('back', 'Назад') + (draft.put ? btn('toTile', 'Разместить', 'main') : '');
      } else {
        const whole = live ? `Весь ход: <b>${signed(gain())}</b>` : '';
        text = !free ? `Для ${a.acc} нет места, фишка уйдёт в мешок` : draft.skip ? `Фишка уйдёт в мешок${whole && '. ' + whole}` : !draft.put ? `Разместите ${a.acc} на обведённом тайле` : whole || 'Проверьте и завершите ход';
        b = btn('back', 'Назад') + (draft.put || draft.skip || !free ? btn('go', 'Завершить ход', 'main') : btn('skip', 'Без фишки'));
      }
    }
    const steps = s.over || !acting() ? '' : stepBar();
    if (busy) b = b.replaceAll('<button ', '<button disabled ');
    paint($('action'), `${steps}<p>${text}</p><div class="btns" style="--n:${b.split('<button ').length - 1}" data-n="${b.split('<button ').length - 1}">${b}</div>`);
    const going = busy && busy.act && $('action').querySelector(`[data-act="${busy.act}"]`);
    if (going) { work(going, busy.text); painted.delete($('action')); } // вид «в работе» в разметку не входит, следующая отрисовка его сотрёт
  }
  const ACTS = {
    past: () => { cam.auto = true; rewind(moves(view).length); if (keyboard) $('replayAt').focus(); },
    pastBack: () => rewind(past - 1),
    pastNext: () => rewind(past + 1),
    pastEnd: () => { past = null; cam.auto = true; render(); if (keyboard) $('replayBtn').focus(); },
    field: closeChat,
    results: () => { revealed = true; render(); openSheet('results'); },
    drop: () => openSheet('drop'),
    dropGo: () => { $('sheet').close(); send({ t: 'drop' }); },
    reset: () => { draft = { ...freshDraft(), spare: draft.spare }; if (toTable && !draft.spare) look(null); else render(); },
    spare: () => { draft = { ...freshDraft(), spare: true }; render(); },
    leave: () => { draft = freshDraft(); render(); },
    trade: () => { draft = { ...freshDraft(), spare: true, step: 'trade' }; render(); },
    tradeGo: () => send({ t: 'trade', i: draft.marks[0], j: draft.marks[1] }),
    home: () => { const t = toTable || atTable; look(room.seat); toTable = t; },
    cull: () => send({ t: 'cull' }),
    free: () => { draft = { ...freshDraft(), free: true }; render(); },
    wipe: () => { draft = { ...freshDraft(), step: 'wipe' }; render(); },
    wipeGo: () => send({ t: 'wipe', slots: [...draft.marks].sort() }),
    left: () => turnTile(1),
    right: () => turnTile(-1),
    laid: () => { // тайл лёг на место: дальше веха, животное или конец хода
      if (keysPhase()) return send({ t: 'key', i: draft.tile, at: draft.at, rot: draft.rot });
      cam.auto = true;
      if (lands().length) { draft.step = 'mark'; draft.mark = null; fx.lift = true; render(); return shout('Веха! Вас ждёт бонус', true); }
      ACTS.toToken();
    },
    toToken: () => { cam.auto = true; draft.step = 'token'; draft.put = null; draft.skip = false; fx.lift = true; render(); },
    skip: () => { draft.skip = true; draft.put = null; render(); }, // необратимое действие подтверждает «Завершить ход», как и любое другое
    noMark: () => { draft.mark = null; if (draft.first) ACTS.go(); else ACTS.toToken(); },
    choose: () => openSheet('marks'),
    back: () => {
      if (draft.skip) draft.skip = false; // передумали: снова выбираем место для фишки
      else if (draft.step === 'mark') { draft.step = 'place'; draft.mark = null; }
      else if (!draft.first && lands().length) { draft.step = 'mark'; draft.put = draft.mark = null; }
      else { draft.step = 'place'; draft.put = null; draft.first = false; }
      cam.auto = fx.pick = true; render();
    },
    toAnimal: () => { cam.auto = true; draft.step = 'token'; draft.first = true; draft.at = draft.mark = null; fx.pick = true; render(); },
    toTile: () => { cam.auto = true; draft.step = 'place'; fx.pick = true; render(); },
    go: () => {
      const place = { at: draft.at, rot: draft.rot, put: draft.put, ...(S().add ? { mark: draft.mark } : {}) };
      send(draft.spare ? { t: 'spare', i: draft.tile, ...place } : { t: 'turn', tile: draft.tile, token: draft.token, ...place });
    },
    again: () => { $('sheet').close(); if (room.local) openSheet('solo'); else openSheet('again'); },
    againGo: () => { $('sheet').close(); send(readMode('am')); },
    soloGo: () => {
      const a = readMode('sm');
      $('sheet').close(); setHash(''); enterSolo([]); send({ ...a, players: 1 });
    },
    closeGo: b => doClose(b),
    closeNo: () => $('sheet').close(),
    bell: b => {
      if (Bell.state() !== 'off') return openSheet('bell');
      const rest = work(b, b.id === 'bell' ? '' : 'Включаю…');
      Bell.enable().finally(rest).then(ok => { renderBell(); if (S()) renderBar(); if (ok) attachBell(true); else if (Bell.state() === 'denied') openSheet('bell'); }, () => toast('Браузер не дал включить уведомления.'));
    },
    bellOff: () => { $('sheet').close(); const r = room; Bell.disable(r).then(() => { if (r) r.bell = null; renderBell(); if (S()) renderBar(); }); },
    pairMore: () => openSheet('me', '', true),
    pairGo: async b => {
      const line = $('sheetBody').querySelector('.error'), rest = work(b, 'Связываю…'), who = peer.label;
      line.textContent = '';
      try { await Mine.join(peer.code); } catch (e) {
        rest();
        line.textContent = e.code === 'network' ? 'Нет связи, устройства не связаны. Попробуйте ещё раз.' : X.ERRORS[e.code] || 'Не получилось связать. Попробуйте ещё раз.';
        return;
      }
      rest();
      if ($('sheet').open && $('sheet').dataset.kind === 'pairAsk') linked(who);
    },
    unlink: async b => {
      const line = $('sheetBody').querySelector('.error'), rest = work(b, 'Отвязываю…');
      line.textContent = '';
      try { await Mine.leave(+b.dataset.id); } catch (e) { rest(); line.textContent = e.code === 'network' ? 'Нет связи, устройство не отвязано. Попробуйте ещё раз.' : 'Не получилось отвязать. Попробуйте ещё раз.'; return; }
      if (Mine.on) { openSheet('me'); return aloud('Устройство отвязано'); }
      $('sheet').close();
      if (!room) renderRooms();
      toast(b.dataset.id ? 'Отвязано. Других связанных устройств нет.' : 'Это устройство отвязано. Начатые партии остались здесь.', 8e3);
    },
    device: async () => { if (await copy(link(room.code + '-' + room.token))) toast('Личная ссылка скопирована. Не пересылайте её: по ней ходят за вас.', 8e3); },
  };
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.getAttribute('aria-busy')) return; // уже делаю
    pressed = b.dataset.act || '';
    if (b.dataset.act) ACTS[b.dataset.act](b);
    else if (b.dataset.sheet) openSheet(b.dataset.sheet);
    else if (b.dataset.say) say(+b.dataset.say);
    else if (b.dataset.chat) { const to = +b.dataset.chat; if (chatOpen()) closeChat(); else openChat(to >= 0 ? name(to) + ', ' : ''); }
    else if (b.dataset.home !== undefined) goHome();
    else if (b.dataset.seat) nick(+b.dataset.seat);
    else if (b.id === 'soloGo') soloGo();
    else if (b.dataset.room) openRoom(b.dataset.room);
    else if (b.dataset.close) askClose(b.dataset.close);
    else if (b.dataset.veha) { // выбрана карта вехи
      const [t, c] = b.dataset.veha.split('-');
      $('sheet').close();
      if (!acting() || !draft.at || !S().open[t].includes(c)) return render();
      draft.mark = { t: +t, c };
      fx.chip = draft.at;
      if (!draft.first) { draft.step = 'token'; draft.put = null; draft.skip = false; fx.lift = true; }
      render();
    }
    else if (b.dataset.table !== undefined) look(null);
  });

  /* ---------- Светлая и тёмная гамма ---------- */

  const page = document.documentElement, night = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (page.dataset.gamma || page.dataset.theme || (night.matches ? 'dark' : 'light')) === 'dark';
  function syncGamma() {
    for (const x of document.querySelectorAll('[data-gamma-switch]')) x.checked = isDark();
    document.querySelector('meta[name=theme-color]').content = isDark() ? '#202b28' : '#f7f8f4';
  }
  function setGamma(dark) {
    const apply = () => { page.dataset.gamma = dark ? 'dark' : 'light'; syncGamma(); };
    store.set('gamma', dark ? 'dark' : 'light');
    if (document.startViewTransition && !still.matches) document.startViewTransition(apply).ready.catch(() => { /* экран повернули во время перехода: цвета уже сменились */ }); else apply();
  }
  for (const x of document.querySelectorAll('.gamma')) x.insertAdjacentHTML('beforeend', Art.sun + Art.moon);
  night.addEventListener('change', syncGamma); // пока выбора нет, гамма следует за системой
  const themeWatch = new MutationObserver(syncGamma);
  themeWatch.observe(page, { attributes: true, attributeFilter: ['data-theme'] });
  syncGamma();

  /* ---------- Верх, карты, итоги ---------- */

  let scrolled = '';
  function renderBar() {
    const s = S(), sc = E.score(s), turn = Math.min(s.turns, s.players[s.turn].turns + 1);
    const mine = myTurn() && !s.solo;
    if (!mine) quiet();
    paint($('status'), s.over ? 'Партия завершена' : `<span class="whose">${s.solo ? 'Соло' : mine ? 'Ваш ход' : 'Ходит ' + esc(name(s.turn))}<i class="vh">,</i></span> <span>${s.phase ? 'подготовка' : `${turn} из ${s.turns}`}</span>${here(s.turn) === false ? ` <span class="gone">${dot(s.turn)}${mine ? 'нет связи, пробую снова' : 'не в сети'}</span>` : ''}`);
    $('turn').className = (s.solo ? 'solo' : s.over ? 'over' : mine ? 'mine' : 'other') + ($('turn').classList.contains('nudge') ? ' nudge' : '');
    document.title = s.solo || s.over ? 'Швиль' : mine ? '● Ваш ход! Швиль' : `Ходит ${name(s.turn)}. Швиль`;
    renderBell();
    renderTalk();
    if (chatOpen()) renderChat();
    if (atTable) lookedAt = room.laid.length;
    const news = unseen();
    paint($('chips'), (s.n > 1 ? `<button type="button" data-table class="tbl ${atTable ? 'on' : ''}">${Art.table}${news ? `<i class="new" role="img" aria-label="новых ходов: ${news}">${news}</i>` : ''}<b>Весь стол</b></button>` : '') + s.players.map((p, i) => `<button type="button" data-seat="${i}" class="${!atTable && i === view ? 'on' : ''} ${!s.over && !s.solo && i === s.turn ? 'turn' : ''} ${p.out ? 'out' : ''}" ${!s.over && i === s.turn ? 'aria-description="сейчас ходит"' : ''}><b>${p.out ? '' : dot(i)}${esc(name(i))}</b>${counting() ? `<span class="n">${sc.rows[i].total}</span>` : ''}<span class="d" aria-label="${stars(p.drops)}">${Art.star()}${p.drops}</span></button>`).join(''));
    if (fx.scores && counting()) $('chips').querySelectorAll('.n').forEach((el, i) => {
      if (fx.scores[i] !== sc.rows[i].total) { el.classList.add('bump'); countTo(el, fx.scores[i], sc.rows[i].total); }
    });
    fx.scores = null;
    if (s.n > 3 && scrolled !== s.turn + '|' + s.moves) { // за большим столом строка игроков длиннее экрана: показываем ходящего, а дальше она стоит там, куда её сдвинули
      scrolled = s.turn + '|' + s.moves;
      const box = $('chips'), c = box.querySelector('.turn');
      if (c && (c.offsetLeft < box.scrollLeft + 74 || c.offsetLeft + c.offsetWidth > box.scrollLeft + box.clientWidth)) box.scrollLeft = c.offsetLeft - box.clientWidth / 2;
    }
    renderAction();
  }

  // Цели справа на широком экране можно свернуть, поле займёт освободившееся место.
  function renderSide() {
    const off = store.get('side', true) === false;
    $('game').dataset.side = off ? 'off' : 'on';
    $('sideBtn').innerHTML = off ? Art.back + '<span>Цели</span>' : Art.ahead;
    $('sideBtn').setAttribute('aria-expanded', !off);
    $('sideBtn').setAttribute('aria-label', off ? 'Развернуть цели' : 'Свернуть цели');
    $('sideBtn').title = off ? 'Развернуть цели' : 'Свернуть цели';
  }
  $('sideBtn').onclick = () => { store.set('side', store.get('side', true) === false); renderSide(); };

  function mini(ex) { // рисунок-пример к карте
    const cells = ex.split(' ').map(x => {
      const [, l, k, t] = /^(.)([^@]+)(?:@(\d))?$/.exec(x);
      return { l, a: 'hitvo'.indexOf(l), t, c: Art.centre(...E.parse(k)) };
    });
    const x = cells.map(c => c.c[0]), y = cells.map(c => c.c[1]);
    const box = [Math.min(...x) - 46, Math.min(...y) - 53, Math.max(...x) - Math.min(...x) + 92, Math.max(...y) - Math.min(...y) + 106];
    return `<svg class="mini" viewBox="${box.join(' ')}" aria-hidden="true">${cells.map(({ l, a, t, c }) => `<g transform="translate(${c[0]} ${c[1]})">` +
      (l === '_' ? `<path d="${Art.hex(6)}" class="mo"/>` : t ? `<g clip-path="url(#hexclip)"><use href="#land-${E.TERRAINS[t]}"/></g>` : `<path d="${Art.HEX}" class="mh"/>`) +
      (a < 0 ? '' : Art.token(a, t ? 33 : 41)) + '</g>').join('')}</svg>`;
  }
  const table = rows => `<ul class="pts">${rows.map(([n, p]) => `<li><span>${n}</span><b>${p}</b></li>`).join('')}</ul>`;
  // Карта вехи: рисунок, название, условие, таблица. n — сколько она даёт сейчас.
  const vehaHtml = (t, c, n = null) => {
    const [title, text, rows] = X.mark(t, c);
    return `${Art.mark(t)}<span><b>${title}</b>${text}</span>${n === null ? '' : `<output>${n}</output>`}${rows.length ? table(rows) : ''}`;
  };
  const worth = (row, board, t, c) => E.markScore(board, t, c) + E.markBoost(c); // I и J видны как прибавка к области
  const openLands = new Set(); // какие ландшафты развёрнуты в списке открытых карт
  function marksHtml(s, row, on) {
    const p = s.players[view], mine = p.marks.map((c, t) => c && `<div class="veha">${vehaHtml(t, c, on ? worth(row, p.board, t, c) : null)}</div>`).filter(Boolean);
    return `<article class="flat"><h3>${view === room.seat ? 'Ваши вехи' : 'Вехи: ' + esc(name(view))}, ${mine.length} из 5</h3>${on ? `<output>${row.marks.reduce((a, b) => a + b, 0)}</output>` : ''}
      ${mine.join('') || '<p>Пока ни одной. Вырастите область до пяти тайлов.</p>'}</article>
      <article class="flat"><h3>Открытые карты вех</h3><p>Карту берёт тот, кто поставил веху этого ландшафта.</p>${s.open.map((d, t) => `<details data-lands="${t}" ${openLands.has(t) ? 'open' : ''}><summary>${Art.mark(t)}<span><b>${X.TERRAINS[t]}</b>${d.map(c => X.mark(t, c)[0]).join(', ') || 'карты разобраны'}</span></summary>${d.map(c => `<div class="veha">${vehaHtml(t, c)}</div>`).join('')}</details>`).join('')}</article>`;
  }
  function cardsHtml() {
    const s = S(), row = E.score(s).rows[view], on = counting(), out = n => on ? `<output>${n}</output>` : '';
    const extra = s.solo ? 'Область от 7 тайлов даёт ещё 2.' : s.mode === 'family' ? '' : s.players.filter(p => !p.out).length === 2
      ? 'Больше, чем у соперника: ещё 2, при равенстве по 1.' : 'Первое место даёт ещё 3, второе 1.';
    const own = s.mode === 'cards'
      ? s.cards.map((l, a) => { const card = X.CARDS[a][l]; return `<article>${Art.animal(a)}<h3>${X.ANIMALS[a].title}: ${card[0].toLowerCase()}</h3>${out(row.animals[a])}${goalHtml(card)}</article>`; }).join('')
      : `<article class="flat"><h3>${X.FLAT[s.mode][0]}</h3>${out(row.animals.reduce((a, b) => a + b, 0))}<p>${X.FLAT[s.mode][1]}</p>${table(X.FLAT[s.mode][2])}${on ? `<ul class="pts">${row.animals.map((n, a) => `<li>${Art.animal(a)}<b>${n}</b></li>`).join('')}</ul>` : ''}</article>`;
    const lands = `<article class="flat"><h3>Самые большие области</h3>${out([...row.areas, ...row.bonus].reduce((a, b) => a + b, 0))}<p>По каждому ландшафту: 1 очко за тайл самой большой области. ${extra}</p><ul class="pts">${row.areas.map((n, t) => `<li>${Art.land(t)}${on ? `<b>${n}${row.bonus[t] ? '+' + row.bonus[t] : ''}</b>` : `<span>${X.TERRAINS[t]}</span>`}</li>`).join('')}</ul></article>`;
    const sw = `<label class="switch"><span>Считать очки по ходу игры</span><input type="checkbox" role="switch" data-live ${live ? 'checked' : ''}></label>`;
    const who = on ? `<p class="who">${view === room.seat ? 'Ваши очки сейчас' : 'Очки, ' + esc(name(view))}: <b>${row.total}</b></p>` : '';
    return `${sw}${who}${own}${lands}${s.add ? marksHtml(s, row, on) : ''}`;
  }

  function resultsHtml() {
    const s = S(), { rows, winners } = E.score(s), me = room.seat;
    const list = winners.map(name).join(' и ');
    const title = s.solo ? points(rows[0].total)
      : winners.length > 1 ? 'Общая победа: ' + list : winners[0] === me ? 'Вы победили' : 'Победа: ' + list;
    const t = rows[0].total;
    const sub = s.solo ? (t >= 100 ? 'Превосходно, это высший уровень шкалы.' : t >= 80 ? 'Очень хорошо. До высшего уровня осталось ' + points(100 - t) + '.' : t >= 60 ? 'Хорошее начало. Следующая ступень: 80 очков.' : 'Первая ступень шкалы: 60 очков.') : '';
    let row = 0;
    const line = (icon, label, f, cls = '') => `<tr class="${cls}" style="--i:${row++}"><th scope="row">${icon}${label}</th>${rows.map(r => `<td>${f(r)}</td>`).join('')}</tr>`;
    const canAgain = s.solo || me === 0;
    const end = room.closed ? '<p class="note">Комната закрыта.</p>' : canAgain ? btn('again', 'Ещё партия', 'main') + (s.solo ? '' : `<button type="button" data-close="${esc(room.code)}">Закрыть комнату</button>`)
      : `<p class="note">Новую партию начинает ${esc(name(0))}.</p>`;
    return `<h3 class="win">${esc(title)}</h3>${sub ? `<p>${sub}</p>` : ''}<div class="scroll"><table><thead><tr><td></td>${rows.map(r => `<th scope="col">${esc(name(r.seat))}</th>`).join('')}</tr></thead><tbody>
      ${X.ANIMALS.map((a, i) => line(Art.animal(i), a.title, r => r.animals[i])).join('')}
      ${X.TERRAINS.map((n, i) => line(Art.land(i), n, r => r.areas[i] + (r.bonus[i] ? `<small> +${r.bonus[i]}</small>` : ''))).join('')}
      ${s.add ? line(Art.mark(3), 'Вехи', r => r.marks.reduce((a, b) => a + b, 0)) : ''}${line(Art.star(), 'Звёзды', r => r.drops)}${line('', 'Итого', r => r.total, 'sum')}</tbody></table></div>
      <p class="note">Маленькое число у ландшафта: ${s.solo ? 'бонус за область от 7 тайлов' : 'бонус за первенство'}.${s.add ? ' Прибавка от карт вех уже внутри размера области.' : ''}</p>
      <div class="btns">${s.solo ? '' : '<button type="button" data-table>Посмотреть весь стол</button>'}
      ${end}</div>`;
  }

  const SHEETS = {
    marks: () => {
      const d = draftBoard(), p = S().players[room.seat];
      return ['Выберите бонус', `<p>Карта принесёт очки в конце партии, она только ваша. Взамен на новом тайле встанет веха, животное на него уже не поставить.</p>` + lands().map(t =>
        `<h3>${X.MARK_NAMES[t]}: ${X.TERRAINS[t]}</h3><div class="deck">${S().open[t].map(c => `<button type="button" class="veha" data-veha="${t}-${c}">${vehaHtml(t, c, live ? worth(null, d.board, t, c) : null)}</button>`).join('')}</div>`).join('') +
        (live ? '<p class="note">Число справа: сколько карта даёт прямо сейчас.</p>' : '')];
    },
    cards: () => ['Цели', cardsHtml()],
    bell: () => {
      const st = Bell.state(), seatLink = room && room.token ? btn('device', 'Скопировать личную ссылку') : '';
      if (st === 'ios') return ['Уведомления на iPhone', `<p>На iPhone уведомления приходят только в игру с экрана «Домой». Это делается один раз.</p>
        <ol class="how-to"><li>Откройте эту страницу в Safari и нажмите «Поделиться».</li><li>Выберите «На экран „Домой“», затем «Добавить».</li><li>Откройте Швиль с новой иконки и нажмите там колокольчик.</li></ol>
        <p>Иконка запомнит ваше место в этой партии. Если вместо партии откроется главная, вставьте личную ссылку в поле «Есть код комнаты».</p><div class="btns">${seatLink}</div>
        <p class="note">В следующие комнаты входите сразу из игры с экрана «Домой», по коду.</p>`];
      if (st === 'none') return ['Уведомления', '<p>Этот браузер не умеет показывать уведомления. Если ссылка открыта внутри мессенджера, откройте её в Chrome, Safari или Firefox.</p>'];
      if (st === 'denied') return ['Уведомления запрещены', '<p>Браузер запомнил запрет для этого сайта. Разрешите уведомления в настройках сайта (значок слева от адреса) или в настройках телефона, затем обновите страницу.</p>'];
      return ['Уведомления включены', `<p>${room && room.bell === 'push' ? 'Позовём, когда подойдёт ваш ход, даже если игра закрыта.' : 'Позовём, когда подойдёт ваш ход, пока вкладка с игрой открыта.'} Если вы смотрите на стол, уведомления не приходят.</p><div class="btns">${btn('bellOff', 'Выключить')}</div>`];
    },
    rules: () => ['Правила', X.RULES + (Net.ready ? '<h3>Другое устройство</h3><p>Свяжите телефон и компьютер, и партии станут общими: начали на одном, продолжили на другом.</p><div class="btns"><button type="button" data-sheet="me">Мои устройства</button></div>' : '')],
    me: (done, more) => { const list = Mine.on && !more; if (!list) setTimeout(showCode); return ['Мои устройства', list ? devicesHtml(done) : pairHtml()]; },
    pairWait: () => ['Связать устройства?', '<div class="sk"><i class="big"></i><i class="big half"></i></div><p class="vh" role="status">Проверяю код…</p>'],
    pairNo: text => ['Мои устройства', `<p role="alert">${esc(text)}</p><div class="btns"><button type="button" class="main" data-sheet="me">Мои устройства</button></div>`],
    pairAsk: () => {
      const empty = !Object.keys(store.get('rooms', {})).length && !solo.length;
      return ['Связать устройства?', `<ul class="rooms devices"><li><div><b>${esc(peer.label || 'Второе устройство')}</b><span>${peer.name ? 'имя: ' + esc(peer.name) : 'показало этот код'}</span></div></li></ul>
        <p>Партии с друзьями, соло и имя станут общими. Соглашайтесь, только если это ваше устройство: с него смогут ходить за вас.</p>
        ${solo.length ? '<p class="note">Если соло начато на обоих, останется то, где ходили последним.</p>' : ''}
        ${empty && peer.scanned ? `<p class="note">В этом браузере партий нет. Если они в другом браузере или в игре с экрана «Домой», откройте её и впишите там код ${dash(peer.code)}.</p>` : ''}
        <p class="error" role="alert"></p><div class="btns">${btn('closeNo', 'Не сейчас')}${btn('pairGo', 'Связать', 'main')}</div>`];
    },
    results: () => ['Итоги', resultsHtml()],
    solo: () => ['Соло', (store.get('solo', null) ? `<p class="note">Сохранённая соло-партия будет заменена новой${Mine.on ? ' на всех связанных устройствах' : ''}.</p>` : '') + modeForm('sm') + `<div class="startbar">${btn('soloGo', 'Начать', 'main')}</div>`],
    drop: () => { const who = esc(name(S().turn)); return ['Продолжить без игрока?', `<p>${who} не ходит больше трёх минут. Если продолжить, вернуться в эту партию ${who} уже не сможет.</p><div class="btns">${btn('closeNo', 'Подождать')}${btn('dropGo', 'Играть дальше', 'main')}</div>`]; },
    close: () => {
      const r = store.get('rooms', {})[closing] || {}, host = r.seat === 0;
      return [host ? `Закрыть комнату ${closing}?` : `Убрать комнату ${closing}?`,
        `<p>${host ? 'Комната и партия удалятся у всех игроков. Вернуть их нельзя.' : 'Она пропадёт только из вашего списка, остальные продолжат играть. Вернуться на своё место вы не сможете.'}</p>
        <p class="error" role="alert"></p>
        <div class="btns">${btn('closeNo', 'Оставить', 'main')}${btn('closeGo', Art.bin + (host ? 'Закрыть комнату' : 'Убрать из списка'), 'danger')}</div>`];
    },
    again: () => ['Ещё партия', modeForm('am') + `<div class="startbar">${btn('againGo', 'Начать', 'main')}</div>`],
  };
  function openSheet(kind, ...rest) {
    pairing = null;
    const [title, html] = SHEETS[kind](...rest), d = $('sheet');
    hideQuick(); closeChat();
    d.dataset.kind = kind;
    $('sheetTitle').textContent = title;
    $('sheetBody').innerHTML = html;
    if (!d.open) d.showModal();
    else if (!d.contains(document.activeElement)) $('sheetTitle').focus(); // нажатая кнопка исчезла вместе с прежним содержимым
    $('sheetBody').scrollTop = 0;
    // Пока открыта инструкция для iPhone, в адресе стоит личная ссылка: иконка запомнит именно её.
    if (kind === 'bell' && Bell.state() === 'ios' && room && room.token) setHash(room.code + '-' + room.token);
  }
  $('sheet').addEventListener('close', () => { pairing = null; clearTimeout(pairTimer); if (room && !room.local && location.hash.length > 6) setHash(room.code); });
  document.addEventListener('toggle', e => {
    const t = e.target.dataset && e.target.dataset.lands;
    if (t !== undefined) openLands[e.target.open ? 'add' : 'delete'](+t);
  }, true);
  window.addEventListener('keydown', e => { if (['Tab', 'Enter', ' '].includes(e.key)) keyboard = true; }, true);
  window.addEventListener('pointerdown', () => { keyboard = false; }, true);
  document.addEventListener('touchstart', () => {}, { passive: true }); // без обработчика касаний Safari на iPhone не показывает нажатие (:active)
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && chatOpen()) { e.stopImmediatePropagation(); closeChat(); } }, true);
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('quick').hidden) { e.stopImmediatePropagation(); const seat = $('quick').dataset.seat; hideQuick(); $('chips').querySelector(`[data-seat="${seat}"]`).focus(); } }, true);
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && past !== null && !$('sheet').open) ACTS.pastEnd(); });
  $('sheetClose').onclick = () => $('sheet').close();
  $('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close(); };
  document.addEventListener('change', e => {
    if (e.target.dataset.gammaSwitch !== undefined) return setGamma(e.target.checked);
    if (e.target.dataset.says !== undefined) { store.set('says', e.target.checked); if (!e.target.checked) hush(); return; }
    if (e.target.dataset.live !== undefined) {
      const box = e.target.closest('#side, #sheetBody');
      live = e.target.checked; store.set('live', live);
      render();
      if (box.id === 'sheetBody') box.innerHTML = cardsHtml();
      box.querySelector('[data-live]').focus({ preventScroll: true });
      return;
    }
    const f = e.target.closest('.modes');
    if (f) changeMode(f, e.target);
  });

  let shownStep = '';
  function render() {
    if (!S()) return;
    const el = document.activeElement, mark = keyboard && el && el.closest('#game') && ['act', 'tile', 'token', 'seat', 'table', 'k', 'park']
      .filter(n => el.dataset[n] !== undefined).map(n => `#game [data-${n}="${el.dataset[n]}"]:is(button:enabled, [tabindex])`)[0];
    renderBar(); renderPast(); renderBoard(); renderMarket();
    tellPick();
    paint($('side'), '<h2 class="vh">Цели партии</h2>' + cardsHtml());
    fx = {};
    const next = shownStep !== draft.step;
    shownStep = draft.step;
    if (mark && !el.isConnected) { // с клавиатуры продолжаем с того же места, а на новом этапе с его первого действия
      const to = [next ? '#action .main:enabled' : mark, '#action .main:enabled', '#world [tabindex]', '#market button:enabled', '#action button:enabled'].map(q => document.querySelector(q)).find(Boolean);
      if (to) to.focus({ preventScroll: true });
    }
  }

  /* ---------- Новая версия ---------- */

  // Вкладка на телефоне живёт днями и сама не узнаёт, что сайт обновили. Спрашиваем номер версии у самой страницы.
  let asked = -1e9;
  async function checkVersion() {
    if (!version || document.hidden || performance.now() - asked < 150e3) return;
    asked = performance.now();
    try {
      const last = /app\.js\?v=([\w.-]+)/.exec(await (await fetch(location.pathname, { cache: 'reload' })).text());
      $('fresh').hidden = !last || last[1] === version;
    } catch { asked = -1e9; /* нет связи, спросим позже */ }
  }
  $('fresh').onclick = () => location.reload(); // партии хранятся в журнале, теряется только незавершённый ход
  $('version').textContent = version ? 'Версия ' + version : '';
  document.addEventListener('visibilitychange', checkVersion);
  window.addEventListener('pageshow', checkVersion);
  setInterval(checkVersion, 60e3);

  /* ---------- Запуск ---------- */

  $('defs').innerHTML = Art.defs;
  for (const [id, i] of [['zin', 'plus'], ['zout', 'minus'], ['zfit', 'fit'], ['sheetClose', 'close']]) $(id).innerHTML = Art[i];
  $('relief').innerHTML = Art.contours();
  (() => { // утренние гряды: от Хермона до Негева
    // последние два цвета гряды: утро и ночь
    const R = [[470, 95, .4, 1.4, '#c3cbc8', '#3d5157'], [545, 80, 2.2, 1.2, '#a3b0ab', '#324449'], [622, 74, 4.1, 1, '#7d908a', '#27373a'], [712, 66, 5.4, .8, '#557069', '#1c2a2b'], [812, 58, 1.1, .5, '#2c4b44', '#121c1c']];
    const rnd = E.rng('stars'), stars = Array.from({ length: 90 }, () => `<circle cx="${rnd(1600)}" cy="${rnd(520)}" r="${(1 + rnd(14) / 10).toFixed(1)}" opacity="${(.35 + rnd(60) / 100).toFixed(2)}"/>`).join('');
    const tone = (day, dark, what = 'fill') => `style="${what}:light-dark(${day},${dark})"`;
    const last = Art.ridgeline(...R[4].slice(0, 4)).y, near = Art.ridgeline(...R[3].slice(0, 4)).y;
    const top = last(1060) + 2, trail = `M690 905C760 868 905 893 930 868S800 842 850 822S1010 ${(top + 16).toFixed(1)} 1060 ${top.toFixed(1)}`;
    const x = 930, bloom = E.rng('anemones');
    const anemones = Array.from({ length: 150 }, () => {
      const t = bloom(1000) / 1000, px = bloom(2) ? bloom(560) : 1130 + bloom(470), py = last(px) + 14 + t * t * 130;
      return `<ellipse cx="${px}" cy="${py.toFixed(1)}" rx="${(2.2 + t * 4.6).toFixed(1)}" ry="${(1.5 + t * 3).toFixed(1)}" ${bloom(3) ? tone('#932c3b', '#7f2632') : tone('#b84b52', '#9a3a41')}/>`;
    }).join('');
    $('vista').innerHTML = `<defs><linearGradient id="dawn" x2="0" y2="1"><stop ${tone('#dfe5e1', '#101a24', 'stop-color')}/><stop offset=".55" ${tone('#f1e6d4', '#223440', 'stop-color')}/><stop offset="1" ${tone('#eccfae', '#42575c', 'stop-color')}/></linearGradient></defs>
      <path fill="url(#dawn)" d="M0 0H1600V900H0Z"/><g ${tone('transparent', '#ece8d8')}>${stars}</g><circle cx="800" cy="412" r="60" ${tone('#fbf4e4', '#ece6d0')}/><g ${tone('transparent', '#d9d2b9')}><circle cx="780" cy="396" r="13"/><circle cx="822" cy="424" r="17"/><circle cx="792" cy="440" r="7"/><circle cx="818" cy="386" r="6"/></g>` +
      R.map(([b, a, seed, rough, day, dark], i) => `<g class="ridge" style="--i:${i}"><path ${tone(day, dark)} d="${Art.ridgeline(b, a, seed, rough).d}"/>` +
        (i === 3 ? `<g transform="translate(${x - 170} ${(near(x - 170) - 18).toFixed(1)}) scale(.95)" style="--g:light-dark(#2c4b44,#0d1616);--d:light-dark(#557069,#1c2a2b)"><use href="#fauna-hyrax"/></g>` : '') +
        (i === 4 ? `${anemones}<path class="trail" d="${trail}"/>` : '') + '</g>').join('') +
      `<g class="soar"><g transform="translate(1000 425) scale(1.4)" style="--g:light-dark(#3b524c,#8fa1a0);--d:light-dark(#e9e2d2,#24363f)"><use href="#fauna-vulture"/></g></g>`;
  })();

  async function takeSeat(code, token, form = null) { // личная ссылка: место игрока определяется по журналу ключей на сервере
    if (!Net.ready) return openRoom(code);
    const v = visit;
    if (!form) { $('waitText').textContent = `Открываю комнату ${code}…`; show('wait'); }
    await Net.seat(code, token).then(seat => { remember({ code, token, seat }); if (visit === v) return openRoom(code, form); }, e => {
      if (visit !== v) return;
      if (form) return complain(form, e);
      goHome(e.code === 'network' ? 'Нет связи. Обновите страницу, и комната откроется.' : X.ERRORS[e.code] || '', 10e3);
      if (e.code === 'network') setHash(code + '-' + token);
    });
  }
  function route() {
    const pair = /^#me-/i.test(location.hash) && Mine.code(location.hash);
    if (pair) { if (room) goHome(); else { setHash(''); renderHome(); } return tryPair(pair); } // сняли QR второго устройства
    const m = PLACE.exec(location.hash), rooms = store.get('rooms', {});
    if (!m) return renderHome();
    const code = m[1].toUpperCase();
    // Иконка на экране «Домой» всегда открывает адрес, с которым её создали. Место в той комнате уже есть,
    // поэтому открываем ту, где играли последней.
    if (Bell.home && m[2] && rooms[code] && rooms[code].token === m[2]) return openRoom(Object.entries(rooms).sort((a, b) => b[1].ts - a[1].ts)[0][0]);
    if (!m[2]) return openRoom(code);
    setHash(code);
    takeSeat(code, m[2]);
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { // нажали на уведомление
    const code = e.data && e.data.open;
    if (/^[A-Z0-9]{5}$/.test(code) && !(room && room.code === code)) openRoom(code);
  });
  // Копия сайта для игры без сети. На страницах без номера версии (файл с диска) не нужна.
  if (version && 'serviceWorker' in navigator && window.isSecureContext) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* останется игра с сетью */ }));
  renderSide();
  window.addEventListener('hashchange', route);
  route();
})();
