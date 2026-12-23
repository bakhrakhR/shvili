/* Швиль — экраны, ввод и синхронизация. Состояние партии всегда выводится из журнала событий. */
(function () {
  'use strict';
  const { Engine: E, Art, Texts: X, Net } = window;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const plural = (n, one, few, many) => {
    const a = Math.abs(n) % 100, b = a % 10;
    return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
  };
  const points = n => `${n} ${plural(n, 'очко', 'очка', 'очков')}`;
  const stars = n => `${n} ${plural(n, 'звезда', 'звезды', 'звёзд')}`;
  const cap = s => s[0].toUpperCase() + s.slice(1);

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
  let busy = false, timer = 0, shownOver = -1, seenMoves = -1;
  const cam = { x: 0, y: 0, k: 1, auto: true };

  const S = () => room && room.state;
  const myTurn = () => !!S() && !S().over && room.seat === S().turn;
  const freshDraft = () => ({ step: 'pick', tile: null, token: null, at: null, rot: 0, put: null, free: false, first: false, marks: [] }); // first: сначала животное, потом тайл
  const name = seat => room.local ? 'Вы' : room.names[seat] || 'Игрок ' + (seat + 1);

  let toastTimer = 0;
  function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4200);
  }
  const fail = e => toast(X.ERRORS[e.code] || 'Сервер не ответил как ожидалось. Попробуйте ещё раз.');
  const show = screen => { document.body.dataset.screen = screen; if (screen !== 'game') document.title = 'Швиль'; };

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

  function addEvents(list) {
    for (const e of list) {
      if (e.idx !== room.events.length) continue;
      room.events.push(e);
      room.state = E.reduce(room.state, e);
    }
    if (room.local) store.set('solo', room.events);
  }

  let first0 = true, backTimer = 0;
  let before = null; // прошлое показанное состояние, чтобы понять, что изменилось
  function afterEvents() {
    const s = S();
    if (!s) return;
    const stamp = room.events.findLastIndex(e => e.action.t === 'start') * 10000 + s.moves;
    if (stamp !== seenMoves) {
      const first = first0 = seenMoves < 0;
      seenMoves = stamp;
      draft = freshDraft();
      cam.auto = true;
      if (s.moves === 0) shownOver = -1;
      if (!s.over) revealed = false;
      if (toTable && s.last && s.last.t === 'turn' && s.last.seat === room.seat) { atTable = true; toTable = false; }
      fx = {};
      if (!first && before && before.n === s.n && s.moves > 0) {
        const old = [...before.row.tiles], oldT = [...before.row.tokens], l = s.last;
        fx.tiles = s.row.tiles.map((x, i) => x !== null && (s.solo ? !old.includes(x) : x !== old[i]));
        fx.tokens = s.row.tokens.map((x, i) => l.t === 'turn' ? (s.solo ? i < 2 : fx.tiles[i] || x !== oldT[i]) : x !== oldT[i]);
        fx.scores = E.score(before).rows.map(r => r.total);
        if (l.t === 'turn' && (atTable || l.seat === view)) {
          fx.seat = l.seat;
          fx.gain = { k: l.put || l.at, n: E.score(s).rows[l.seat].total - fx.scores[l.seat] };
          if (l.seat !== room.seat) { fx.tile = l.at; fx.chip = l.put; }
        }
      } else if (s.moves === 0) { fx.tiles = fx.tokens = [true, true, true, true]; fx.deal = true; }
      before = s;
      if (!s.over && !(fx.gain && myTurn() && view !== room.seat)) view = room.seat < 0 ? s.turn : first || myTurn() ? Math.max(room.seat, 0) : view;
      if (s.auto && !first) toast('Выпали четыре одинаковые фишки, ряд обновлён.');
      if ($('sheet').dataset.kind === 'results' && !s.over) $('sheet').close();
    }
    show('game');
    render();
    clearTimeout(backTimer);
    if (!s.over && myTurn() && view !== room.seat) { // дать увидеть ход соперника и вернуться к своей карте
      backTimer = setTimeout(() => { if (room && myTurn() && draft.step === 'pick') { view = room.seat; cam.auto = true; render(); } }, 1500);
    }
    if (s.over && live && shownOver !== stamp) {
      shownOver = stamp;
      setTimeout(() => { if (room && S() && S().over) openSheet('results'); }, first0 || still.matches ? 0 : 1100);
    }
  }

  async function send(action) {
    if (busy) return;
    busy = true; render();
    try {
      if (room.local) {
        const seed = [...crypto.getRandomValues(new Uint32Array(4))].map(n => n.toString(16)).join('');
        addEvents([{ idx: room.events.length, seat: 0, action, seed, at: Date.now() }]);
      } else addEvents([await Net.act(room.code, room.token, room.events.length, action)]);
    } catch (e) {
      const r = room;
      if (['conflict', 'network', 'token'].includes(e.code)) {
        try { await pull(); } catch (x) { if (x.code === 'room') { busy = false; return closed(r); } }
      }
      if (e.code !== 'conflict') fail(e);
    }
    busy = false;
    if (S()) afterEvents(); else if (room) renderLobby();
  }

  async function pull() {
    const r = room, data = await Net.get(r.code, r.events.length);
    if (room !== r) return;
    if (!data) throw Object.assign(new Error('room'), { code: 'room' });
    r.names = data.players; r.started = data.started; r.skew = data.now - Date.now();
    r.offline = false;
    addEvents(data.events);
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
    const wait = (myTurn() ? 8000 : 2000) * (document.hidden ? 5 : 1);
    timer = setTimeout(async () => {
      const r = room, before = r && r.events.length, was = r && r.names.length + '|' + r.offline;
      try { if (!busy) await pull(); } catch (e) {
        if (r && e.code === 'room') return closed(r);
        if (room === r && r) r.offline = true;
      }
      if (room !== r || !r) return;
      if (r.events.length !== before) afterEvents();
      else if (!S()) renderLobby();
      else if (was !== r.names.length + '|' + r.offline || !myTurn()) renderBar();
      loop();
    }, wait);
  }
  document.addEventListener('visibilitychange', () => {
    const r = room;
    if (document.hidden || !r || r.local || r.closed) return;
    pull().then(() => S() ? afterEvents() : renderLobby()).catch(e => { if (e.code === 'room') closed(r); }).finally(loop);
  });

  /* ---------- Вход и комнаты ---------- */

  const link = code => location.href.split('#')[0] + '#' + code;
  const remember = r => {
    const all = store.get('rooms', {});
    all[r.code] = { ...all[r.code], token: r.token, seat: r.seat, ts: Date.now() };
    const keep = Object.entries(all).sort((a, b) => b[1].ts - a[1].ts).slice(0, 8);
    store.set('rooms', Object.fromEntries(keep));
  };
  const forget = code => { const all = store.get('rooms', {}); delete all[code]; store.set('rooms', all); };
  const note = r => { // имена и состояние для списка комнат на главной
    const all = store.get('rooms', {}), was = all[r.code];
    if (!was) return;
    const now = { ...was, names: r.names, state: !r.state ? 'lobby' : r.state.over ? 'over' : 'game' };
    if (JSON.stringify(now) !== JSON.stringify(was)) { all[r.code] = now; store.set('rooms', all); }
  };
  const setHash = h => history.replaceState(null, '', location.href.split('#')[0] + (h ? '#' + h : ''));

  function enter(data) {
    room = { local: false, code: data.code, token: data.token || null, seat: data.seat ?? -1, names: [], events: [], state: null, started: false, skew: 0 };
    seenMoves = shownOver = -1; revealed = false; before = null; view = 0; atTable = toTable = false; cam.auto = true;
    if (room.token) remember(room);
    setHash(room.code);
  }

  async function openRoom(code) {
    code = code.toUpperCase();
    if (!Net.ready) return goHome('Онлайн ещё не настроен: заполните config.js.');
    const saved = store.get('rooms', {})[code];
    enter({ code, ...(saved || {}) });
    try { await pull(); } catch (e) {
      if (e.code === 'room') forget(code);
      return goHome(X.ERRORS[e.code] || 'Не получилось открыть комнату.');
    }
    if (S()) { if (room.seat < 0) toast('Партия уже идёт, вы смотрите её как зритель.'); afterEvents(); }
    else renderLobby();
    loop();
  }

  function goHome(message) {
    clearTimeout(timer);
    room = null;
    setHash('');
    if ($('sheet').open) $('sheet').close();
    renderHome();
    if (message) toast(message);
  }

  function renderHome() {
    show('home');
    $('myName').value ||= store.get('name', '');
    $('soloGo').hidden = !store.get('solo', null);
    const note = Net.isSecret ? 'В config.js вставлен секретный ключ. Замените его публичным: секретный открывает всю базу.'
      : 'Комнаты заработают после подключения базы. Соло доступно уже сейчас.';
    $('onlineNote').textContent = note;
    $('onlineNote').hidden = Net.ready;
    for (const b of document.querySelectorAll('#createForm button,#joinForm button')) b.disabled = !Net.ready;
    renderRooms();
    checkRooms();
  }
  const STATE = { lobby: 'ждёт игроков', game: 'партия идёт', over: 'партия завершена' };
  function renderRooms() {
    const rooms = Net.ready ? Object.entries(store.get('rooms', {})).sort((a, b) => b[1].ts - a[1].ts) : [];
    $('recent').hidden = !rooms.length;
    $('recentList').innerHTML = rooms.map(([c, r]) => {
      const others = (r.names || []).filter((_, i) => i !== r.seat);
      const about = [others.length ? 'с ' + others.join(', ') : '', STATE[r.state] || ''].filter(Boolean).join(' · ');
      return `<li><button type="button" class="open" data-room="${esc(c)}"><b>${esc(c)}</b>${about ? `<span>${esc(about)}</span>` : ''}</button>` +
        `<button type="button" class="link" data-close="${esc(c)}">${r.seat === 0 ? 'Закрыть' : 'Убрать'}</button></li>`;
    }).join('');
  }
  async function checkRooms() { // закрытые комнаты уходят из списка сами
    if (!Net.ready) return;
    const gone = await Promise.all(Object.keys(store.get('rooms', {})).map(c => Net.get(c, 1e6).then(d => d ? null : c, () => null)));
    if (!gone.some(Boolean)) return;
    gone.filter(Boolean).forEach(forget);
    renderRooms();
  }

  let closing = null; // код комнаты, которую просят закрыть
  function askClose(code) { closing = code; openSheet('close'); }
  async function doClose() {
    const code = closing, saved = store.get('rooms', {})[code];
    if (busy || !saved) return;
    if (saved.seat === 0) {
      busy = true;
      try { await Net.close(code, saved.token); }
      catch (e) {
        busy = false;
        if (e.code === 'setup') return toast('Обновите базу: выполните новый supabase.sql ещё раз.');
        if (e.code !== 'token') return toast(e.code === 'network' ? 'Нет связи, комната не закрыта. Попробуйте ещё раз.' : 'Комната не закрылась. Попробуйте ещё раз.');
      }
      busy = false;
    }
    forget(code);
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
  const goalHtml = ([, text, rows, ex]) => `<div class="how"><p>${text}</p>${mini(ex)}</div>${table(rows)}`;
  function setHtml(mode) { // цели готового набора
    if (mode === 'random') return '<p class="note">Каждому животному выпадет одна из четырёх целей. Какими они бывают, можно посмотреть в «Своём наборе».</p>';
    if (X.FLAT[mode]) return `<article class="flat"><h3>${X.FLAT[mode][0]}</h3><p>${X.FLAT[mode][1]}</p>${table(X.FLAT[mode][2])}</article>`;
    return X.ANIMALS.map((a, i) => `<article>${Art.animal(i)}<h3>${a.title}: ${X.CARDS[i].A[0].toLowerCase()}</h3>${goalHtml(X.CARDS[i].A)}</article>`).join('');
  }
  function modeForm(id) {
    const c = store.get('mode', { mode: 'A', own: ['A', 'A', 'A', 'A', 'A'] }), own = c.mode === 'own';
    return `<fieldset class="modes" id="${id}">${MODES.map(([v, t, d]) => `<label><input type="radio" name="${id}" value="${v}" ${c.mode === v ? 'checked' : ''}><span><b>${t}</b>${d}</span></label>`).join('')}
      <div class="set" ${own ? 'hidden' : ''} aria-live="polite">${own ? '' : setHtml(c.mode)}</div>
      <div class="own" ${own ? '' : 'hidden'}>${X.ANIMALS.map((a, i) => `<article>${Art.animal(i)}<h3>${a.title}</h3>
        <div class="opts" role="radiogroup" aria-label="${a.title}: цель">${E.LETTERS.map(l => `<label><input type="radio" name="${id}-${i}" value="${l}" ${c.own[i] === l ? 'checked' : ''}><i>${X.CARDS[i][l][0]}</i></label>`).join('')}</div>
        <div class="goal" aria-live="polite">${goalHtml(X.CARDS[i][c.own[i]])}</div></article>`).join('')}</div>
      <p class="note">В любой партии считаются ещё и самые большие области пяти ландшафтов.</p></fieldset>`;
  }
  function changeMode(form, input) {
    if (input.name === form.id) {
      const own = input.value === 'own', set = form.querySelector('.set');
      form.querySelector('.own').hidden = !own;
      set.hidden = own;
      if (!own) set.innerHTML = setHtml(input.value);
    } else input.closest('article').querySelector('.goal').innerHTML = goalHtml(X.CARDS[+input.name.split('-')[1]][input.value]);
  }
  function readMode(id) {
    const at = n => document.querySelector(`[name="${n}"]:checked`).value;
    const mode = at(id), own = X.ANIMALS.map((_, i) => at(id + '-' + i));
    store.set('mode', { mode, own });
    if (mode === 'family' || mode === 'middle') return { t: 'start', mode };
    return { t: 'start', mode: 'cards', cards: mode === 'own' ? own : mode === 'A' ? Array(5).fill('A') : null };
  }

  function renderLobby() {
    if (!room) return;
    show('lobby');
    const joined = room.seat >= 0, host = room.seat === 0;
    $('lobbyCode').textContent = room.code;
    $('linkText').value = link(room.code);
    $('nameForm').hidden = joined;
    if (!joined && !$('guestName').value) $('guestName').value = store.get('name', '');
    $('lobbyPlayers').innerHTML = room.names.map((n, i) => `<li>${esc(n)}${i === room.seat ? ' <small>это вы</small>' : i === 0 ? ' <small>ведёт комнату</small>' : ''}</li>`).join('') +
      (room.names.length < 4 ? '<li class="empty">Свободное место</li>' : '');
    $('hostBox').hidden = $('lobbyClose').hidden = !host;
    if (host && !$('lobbyMode').firstChild) $('lobbyMode').innerHTML = modeForm('lm');
    $('startBtn').disabled = busy || room.names.length < 2;
    $('lobbyNote').textContent = room.offline ? 'Нет связи, пробую снова.' : host ? (room.names.length < 2 ? 'Отправьте ссылку: для начала нужен ещё один игрок.' : '')
      : joined ? `${name(0)} выбирает правила и начинает партию.` : '';
  }

  $('createForm').onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const n = $('myName').value.trim();
    store.set('name', n);
    try { enter(await Net.create(n)); room.names = [n]; busy = false; renderLobby(); loop(); } catch (err) { fail(err); }
    busy = false;
  };
  $('joinForm').onsubmit = e => { e.preventDefault(); store.set('name', $('myName').value.trim()); openRoom($('joinCode').value.trim()); };
  $('nameForm').onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const n = $('guestName').value.trim();
    store.set('name', n);
    try { enter(await Net.join(room.code, n)); await pull(); } catch (err) {
      if (err.code === 'started') { busy = false; return openRoom(room.code); }
      fail(err);
    }
    busy = false;
    if (S()) afterEvents(); else renderLobby();
    loop();
  };
  $('startBtn').onclick = () => send(readMode('lm'));
  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch { toast('Скопируйте вручную: ' + text); }
  }
  $('copyLink').onclick = () => copy(link(room.code), 'Ссылка скопирована. Отправьте её друзьям.');
  $('lobbyClose').onclick = () => askClose(room.code);
  $('linkText').onclick = e => e.target.select();

  /* ---------- Соло ---------- */

  function enterSolo(events) {
    room = { local: true, code: null, seat: 0, names: ['Вы'], events: [], state: null, skew: 0 };
    seenMoves = shownOver = -1; revealed = false; before = null; view = 0; atTable = toTable = false; cam.auto = true;
    addEvents(events);
  }
  $('soloBtn').onclick = () => openSheet('solo');
  $('soloGo').onclick = () => {
    enterSolo(store.get('solo', []));
    if (S()) afterEvents(); else goHome('Сохранённая партия не открылась. Начните новую.');
  };

  /* ---------- Подсчёт для экрана ---------- */

  function draftBoard() { // своя карта с учётом незавершённого хода
    const s = S(), p = s.players[room.seat], board = { ...p.board };
    let d = p.drops;
    if (draft.tile !== null && draft.tile !== draft.token && draft.token !== null) d--;
    if (draft.at) board[draft.at] = { id: s.row.tiles[draft.tile], rot: draft.rot, token: null };
    if (draft.put) {
      board[draft.put] = { ...board[draft.put], token: s.row.tokens[draft.token] };
      if (E.tile(board[draft.put].id).key) d++;
    }
    return { board, drops: d };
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
      return wrap(k, Art.cell(board[k].id, board[k].rot, board[k].token, move), fx.deal ? `style="--i:${i}"` : '');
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
    const me = Math.max(room.seat, 0), [a, b, c] = [1, 2, 3].map(i => (me + i) % s.n);
    const plans = s.n === 2 ? [[[a], [me]], [[me, a]]]
      : s.n === 3 ? [[[a, b], [me]], [[me, a, b]], [[a], [b], [me]]] : [[[a, b], [me, c]], [[me, a, b, c]], [[a], [b], [c], [me]]];
    const size = s.players.map(p => { const [x0, y0, x1, y1] = bounds(Object.keys(p.board)); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }; });
    const total = (list, f) => list.reduce((n, x) => n + f(x), 0), tall = row => Math.max(...row.map(i => size[i].h));
    const wideAt = (i, k) => Math.max(SLIM, size[i].w * k), across = r => w - GAP * (r.length + 1);
    const fits = (rows, k) => rows.every(r => total(r, i => wideAt(i, k)) <= across(r)) && total(rows, r => tall(r) * k + PLATE + GAP) + GAP <= h;
    let rows = plans[0], k = .02;
    for (const plan of plans) { // самый крупный масштаб для каждой раскладки ищем делением пополам
      let lo = .02, hi = 1.1;
      if (!fits(plan, lo)) continue;
      for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (fits(plan, m)) lo = m; else hi = m; }
      if (lo > k) { rows = plan; k = lo; }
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
    const starW = measure(star, '500 16px ' + f), ptsW = pts ? measure(pts, '500 19px Alegreya, serif') + 10 : 0;
    const rest = 10 + (turn ? 13 : 0) + 9 + 18 + starW + ptsW + 11, fits = t => measure(t, '500 17px ' + f) + rest <= p.w - 8;
    let label = p.seat === room.seat ? 'Вы' : name(p.seat);
    if (!fits(label)) { while (label.length > 1 && !fits(label + '…')) label = label.slice(0, -1); label += '…'; }
    const nameW = measure(label, '500 17px ' + f), w = nameW + rest;
    let x = 10 + (turn ? 13 : 0);
    let html = `<rect width="${w.toFixed(1)}" height="28" rx="14"/>` + (turn ? '<circle class="dot" cx="14" cy="14" r="4"/>' : '') + `<text x="${x}" y="19.500">${esc(label)}</text>`;
    x += nameW + 9;
    if (pts) { html += `<text class="pn" x="${x.toFixed(1)}" y="20">${pts}</text>`; x += ptsW; }
    html += `<use href="#star" transform="translate(${(x + 7).toFixed(1)} 13.500) scale(.66)"/><text class="ps" x="${(x + 18).toFixed(1)}" y="19.500">${star}</text>`;
    return `<g class="plate ${turn ? 'turn' : ''} ${pl.out ? 'out' : ''}" transform="translate(${(p.x + (p.w - w) / 2).toFixed(1)} ${(p.y + 7).toFixed(1)})">${html}</g>`;
  }
  function renderTable() {
    const s = S(), box = $('stage').getBoundingClientRect(), sc = E.score(s);
    if (!box.width) return;
    $('world').innerHTML = seating(s, box.width, box.height).map(p => {
      const pl = s.players[p.seat], last = s.last && s.last.t === 'turn' && s.last.seat === p.seat ? s.last.at : null;
      return `<g class="park ${!s.over && p.seat === s.turn ? 'turn' : ''} ${pl.out ? 'out' : ''}" data-park="${p.seat}" role="button" tabindex="0" aria-label="Открыть парк: ${esc(p.seat === room.seat ? 'ваш' : name(p.seat))}">` +
        `<rect class="mat" x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" width="${p.w.toFixed(1)}" height="${p.h.toFixed(1)}" rx="16"/>` +
        `<g transform="translate(${p.ox.toFixed(1)} ${p.oy.toFixed(1)}) scale(${p.k.toFixed(4)})">${tilesHtml(pl.board, p.seat, (k, inner, extra) => `<g transform="${at(k)}" ${extra}>${inner}</g>`)}` +
        `${last ? `<path class="last" transform="${at(last)}" d="${Art.HEX}"/>` : ''}${gainHtml(p.seat, p.k)}</g>${plateHtml(s, sc, p)}</g>`;
    }).join('');
    $('boardNote').textContent = '';
    if (cam.auto) fit(); else place();
  }
  function look(seat) { // seat — чей парк открыть, null — весь стол
    atTable = seat === null; toTable = false;
    view = atTable ? Math.max(room.seat, 0) : seat;
    cam.auto = true;
    if ($('sheet').open) $('sheet').close();
    render();
  }

  function renderBoard() {
    if (atTable) return renderTable();
    const s = S(), own = view === room.seat && myTurn(), p = s.players[view];
    const board = own ? draftBoard().board : p.board;
    const last = s.last && s.last.t === 'turn' && s.last.seat === view && !(own && draft.at) ? s.last.at : null;
    const g = (cls, k, inner, extra = '') => `<g class="${cls}" transform="${at(k)}" data-k="${k}" ${extra}>${inner}</g>`;
    const press = label => `role="button" tabindex="0" aria-label="${label}"`;
    const place = own && draft.step === 'place', tokens = own && draft.step === 'token', open = tokens ? spots() : [];
    let html = place ? E.frontier(p.board).filter(k => k !== draft.at).map(k => g('slot', k, `<path d="${Art.hex(4)}"/>`, press('Место ' + k))).join('') : '';
    html += tilesHtml(board, view, (k, inner, extra) => g(own && k === draft.at ? 'ghost' : '', k, inner +
      (tokens && !open.includes(k) ? `<path class="veil ${board[k].token === null ? '' : 'light'}" d="${Art.hex(0, 5)}"/>` : ''), extra));
    if (last) html += `<path class="last" transform="${at(last)}" d="${Art.HEX}"/>`;
    if (place && draft.at) html += `<path class="pick" transform="${at(draft.at)}" d="${Art.HEX}"/>`;
    if (tokens) html += open.map(k => g('spot' + (k === draft.put ? ' on' : ''), k, `<path d="${Art.HEX}"/>`, press('Тайл ' + k))).join('');
    html += gainHtml(view, 1);
    $('world').innerHTML = html;
    $('boardNote').textContent = s.solo ? 'Стопка: ' + s.left : view === room.seat ? 'Ваш парк' : 'Парк: ' + name(view);
    if (cam.auto) fit(true); else place();
  }
  function spots() { // куда встанет выбранная фишка
    const s = S(), animal = s.row.tokens[draft.token], b = { ...s.players[room.seat].board };
    if (draft.at) b[draft.at] = { id: s.row.tiles[draft.tile], rot: draft.rot, token: null };
    return Object.keys(b).filter(k => E.accepts(b[k], animal));
  }

  // Плавно едем только при автоподгонке: за пальцем карта следует без задержки.
  const place = (smooth = false) => {
    $('world').classList.toggle('glide', smooth);
    $('stage').classList.toggle('moved', !cam.auto);
    $('world').style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
  };
  function fit(smooth = false) {
    if (atTable) { cam.x = cam.y = 0; cam.k = 1; return place(smooth); } // раскладка стола уже в пикселях экрана
    const box = $('stage').getBoundingClientRect(), b = S().players[view].board;
    if (!box.width) return;
    const own = view === room.seat && myTurn();
    const cells = Object.keys(b);
    if (own && draft.step === 'place') cells.push(...E.frontier(b)); else if (own && draft.at) cells.push(draft.at);
    const [x0, y0, x1, y1] = bounds(cells);
    cam.k = Math.min(box.width / (x1 - x0), box.height / (y1 - y0), 1.5);
    cam.x = box.width / 2 - cam.k * (x0 + x1) / 2;
    cam.y = box.height / 2 - cam.k * (y0 + y1) / 2;
    place(smooth && !fx.deal);
  }
  function zoom(f, px, py) {
    const k = Math.min(atTable ? 6 : 3, Math.max(atTable ? .6 : .25, cam.k * f)), r = k / cam.k;
    cam.x = px - (px - cam.x) * r; cam.y = py - (py - cam.y) * r;
    cam.k = k; cam.auto = false; place();
  }
  const mid = () => { const b = $('stage').getBoundingClientRect(); return [b.width / 2, b.height / 2]; };
  $('zin').onclick = () => zoom(1.3, ...mid());
  $('zout').onclick = () => zoom(1 / 1.3, ...mid());
  $('zfit').onclick = () => { cam.auto = true; fit(true); };

  const fingers = new Map();
  let moved = 0;
  const bd = $('board');
  const local = e => { const b = bd.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  bd.addEventListener('pointerdown', e => { if (!fingers.size) moved = 0; fingers.set(e.pointerId, local(e)); });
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
  const turnTile = n => { draft.rot = (draft.rot + n + 6) % 6; fx.spin = draft.at; fx.dir = n > 0 ? 'ccw' : 'cw'; render(); };
  const tap = el => {
    const park = el.closest('[data-park]');
    if (park) return look(+park.dataset.park);
    const g = el.closest('[data-k]');
    if (!g || !myTurn() || view !== room.seat || busy) return;
    const k = g.dataset.k, s = S();
    if (draft.step === 'place') {
      if (k === draft.at) return turnTile(1);
      if (!s.players[room.seat].board[k]) { draft.at = k; fx.tile = k; }
      else return;
    } else if (draft.step === 'token') {
      if (!spots().includes(k)) return;
      draft.put = draft.put === k ? null : k;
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
    const s = S(), active = myTurn() && !busy, wipe = draft.step === 'wipe', token = draft.step === 'token';
    const chosen = active && (draft.step === 'place' || token); // пара выбрана
    const tileLaid = token && !draft.first, chipLaid = draft.put && (token || draft.first); // что уже ушло из ряда на поле
    const canPick = active && !token && !chipLaid;
    $('market').className = active ? 'active' : '';
    $('market').innerHTML = s.row.tiles.map((id, i) => {
      const a = s.row.tokens[i], t = id === null ? null : E.tile(id);
      const on = draft.tile === i, onT = wipe ? draft.marks.includes(i) : draft.token === i;
      const grow = x => (x ? ' big' + (fx.pick ? ' grow' : '') : chosen ? ' off' : '');
      const label = t ? 'Тайл: ' + t.terr.map(x => X.TERRAINS[x]).join(' и ') + ', ' + t.animals.map(x => X.ANIMALS[x].one).join(', ') : '';
      const lit = onT && token ? ' lit' + (tileLaid ? ' alone' + (fx.lift ? ' lift' : '') : '') : '';
      return `<div class="pair ${on && onT ? 'on' : ''}" style="--i:${i}">` +
        (t && on && tileLaid ? `<span class="t gone"><svg class="hex" viewBox="-46 -52 92 108" aria-hidden="true"><path d="${Art.hex(3)}"/></svg></span>`
          : t ? `<button type="button" class="t ${on ? 'on' : ''}${grow(on && chosen)} ${fx.tiles && fx.tiles[i] ? 'fresh' : ''}" data-tile="${i}" ${canPick && !wipe ? '' : 'disabled'} aria-label="${label}">${Art.tile(id)}</button>` : '<span class="t"></span>') +
        (a === null || (onT && chipLaid) ? '' : `<button type="button" style="--c:${Art.color(a)}" class="f ${onT ? 'on' : ''}${grow(onT && chosen)}${lit} ${fx.tokens && fx.tokens[i] ? 'fresh' : ''}" data-token="${i}" ${canPick ? '' : 'disabled'} aria-label="Фишка: ${X.ANIMALS[a].one}">${Art.animal(a)}</button>`) + '</div>';
    }).join('');
  }
  $('market').onclick = e => {
    const b = e.target.closest('button');
    if (!b || !myTurn() || busy) return;
    const isTile = b.dataset.tile !== undefined, i = +(isTile ? b.dataset.tile : b.dataset.token);
    if (draft.step === 'wipe') {
      draft.marks = draft.marks.includes(i) ? draft.marks.filter(x => x !== i) : [...draft.marks, i];
    } else {
      if (!draft.free) draft.tile = draft.token = i;
      else if (isTile) draft.tile = i; else draft.token = i;
      draft.put = null; draft.first = false;
      fx.pick = true;
      if (draft.tile !== null && draft.token !== null) { draft.step = 'place'; toTable = toTable || atTable; if (atTable || view !== room.seat) { atTable = false; view = room.seat; cam.auto = true; } }
    }
    render();
  };

  /* ---------- Строка действий ---------- */

  const btn = (act, text, cls = '', off = false, label = '') => `<button type="button" ${label ? `aria-label="${label}"` : ''} class="${cls}" data-act="${act}" ${off || busy ? 'disabled' : ''}>${text}</button>`;
  const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + points(Math.abs(n));

  function renderAction() {
    const s = S();
    let text = '', b = '';
    if (s.over) {
      text = counting() ? 'Партия завершена' : 'Посчитайте очки и сверьтесь'; b = btn('results', counting() ? 'Итоги' : 'Показать итоги', 'main');
    } else if (!myTurn()) {
      text = room.seat < 0 ? 'Вы зритель' : room.offline ? 'Нет связи, пробую снова' : `Ходит ${esc(name(s.turn))}`;
      if (room.seat >= 0 && !s.players[room.seat].out && Date.now() + room.skew - s.at > E.DROP_AFTER_MS) {
        text += '. Нет хода больше трёх минут'; b = btn('drop', 'Играть дальше без этого игрока');
      }
      if (room.seat >= 0 && s.players[room.seat].out) text = 'Остальные продолжили партию без вас';
    } else if (draft.step === 'pick') {
      const p = s.players[room.seat], tri = !s.culled && E.tripleSlots(s.row.tokens);
      text = draft.free ? 'Выберите тайл и животное из любых пар' : 'Возьмите из ряда тайл с животным';
      if (draft.free) b = btn('reset', 'Отмена');
      else {
        if (tri) b += btn('cull', `Заменить трёх ${X.ANIMALS[s.row.tokens[tri[0]]].many}`);
        if (p.drops) b += btn('free', `${Art.star()}Взять порознь`) + btn('wipe', `${Art.star()}Заменить фишки`);
      }
    } else if (draft.step === 'wipe') {
      text = 'Отметьте фишки, которые заменить за звезду';
      b = btn('reset', 'Отмена') + btn('wipeGo', draft.marks.length ? `Заменить: ${draft.marks.length}` : 'Заменить', 'main', !draft.marks.length);
    } else if (draft.step !== 'pick' && (atTable || view !== room.seat)) { // тайл в руке, а смотрим не на свой парк
      text = 'Ход не закончен'; b = btn('home', 'К своему парку', 'main');
    } else if (draft.step === 'place') {
      const rotate = btn('left', Art.left, 'turn', false, 'Повернуть влево') + btn('right', Art.right, 'turn', false, 'Повернуть вправо');
      if (draft.first) { // животное уже на поле, тайл завершает ход
        text = !draft.at ? 'Теперь разместите тайл на свободном месте' : live ? `Весь ход: <b>${signed(gain())}</b>` : 'Поверните тайл, если нужно';
        b = btn('toAnimal', 'Назад') + (draft.at ? rotate + btn('go', 'Завершить ход', 'main') : '');
      } else {
        text = !draft.at ? 'Разместите тайл на свободном месте' : 'Поверните тайл, если нужно' + (live ? `: <b>${signed(gain())}</b>` : '');
        b = btn('reset', 'Назад') + (draft.at ? rotate + btn('toToken', 'Разместить', 'main') : spots().length ? btn('toAnimal', 'Сначала животное') : '');
      }
    } else {
      const a = X.ANIMALS[s.row.tokens[draft.token]], free = spots().length;
      if (draft.first) {
        text = !draft.put ? `Разместите ${a.acc} на обведённом тайле` : live ? `Животное: <b>${signed(gain())}</b>` : 'Место выбрано, его ещё можно поменять';
        b = btn('back', 'Назад') + (draft.put ? btn('toTile', 'Разместить', 'main') : '');
      } else {
        text = !free ? `Для ${a.acc} нет места, фишка уйдёт в мешок` : !draft.put ? `Разместите ${a.acc} на обведённом тайле` : live ? `Весь ход: <b>${signed(gain())}</b>` : 'Проверьте и завершите ход';
        b = btn('back', 'Назад') + (draft.put || !free ? btn('go', 'Завершить ход', 'main') : btn('go', 'Без фишки'));
      }
    }
    const now = { pick: 0, wipe: 0, place: draft.first ? 2 : 1, token: draft.first ? 1 : 2 }[draft.step];
    const steps = s.over || !myTurn() ? '' : `<ol class="steps">${['Пара', ...(draft.first ? ['Животное', 'Тайл'] : ['Тайл', 'Животное'])].map((t, i) =>
      `<li class="${i < now ? 'done' : i === now ? 'now' : ''}" ${i === now ? 'aria-current="step"' : ''}>${i + 1}. ${t}</li>`).join('')}</ol>`;
    $('action').innerHTML = `${steps}<p>${text}</p><div class="btns">${b}</div>`;
  }
  const ACTS = {
    results: () => { revealed = true; render(); openSheet('results'); },
    drop: () => send({ t: 'drop' }),
    reset: () => { draft = freshDraft(); if (toTable) look(null); else render(); },
    home: () => { const t = toTable || atTable; look(room.seat); toTable = t; },
    cull: () => send({ t: 'cull' }),
    free: () => { draft = { ...freshDraft(), free: true }; render(); },
    wipe: () => { draft = { ...freshDraft(), step: 'wipe' }; render(); },
    wipeGo: () => send({ t: 'wipe', slots: [...draft.marks].sort() }),
    left: () => turnTile(1),
    right: () => turnTile(-1),
    toToken: () => { draft.step = 'token'; draft.put = null; fx.lift = true; render(); },
    back: () => { draft.step = 'place'; draft.put = null; draft.first = false; fx.pick = true; render(); },
    toAnimal: () => { draft.step = 'token'; draft.first = true; draft.at = null; fx.pick = true; render(); },
    toTile: () => { draft.step = 'place'; fx.pick = true; render(); },
    go: () => send({ t: 'turn', tile: draft.tile, token: draft.token, at: draft.at, rot: draft.rot, put: draft.put }),
    again: () => { $('sheet').close(); if (room.local) openSheet('solo'); else openSheet('again'); },
    againGo: () => { $('sheet').close(); send(readMode('am')); },
    soloGo: () => {
      const a = readMode('sm');
      $('sheet').close(); setHash(''); enterSolo([]); send({ ...a, players: 1 });
    },
    closeGo: () => doClose(),
    closeNo: () => $('sheet').close(),
    device: () => copy(link(room.code + '-' + room.token), 'Личная ссылка скопирована. Не пересылайте её: по ней ходят за вас.'),
  };
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.act) ACTS[b.dataset.act]();
    else if (b.dataset.sheet) openSheet(b.dataset.sheet);
    else if (b.dataset.home !== undefined) goHome();
    else if (b.dataset.room) openRoom(b.dataset.room);
    else if (b.dataset.close) askClose(b.dataset.close);
    else if (b.dataset.seat) look(+b.dataset.seat);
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
    if (document.startViewTransition && !still.matches) document.startViewTransition(apply); else apply();
  }
  for (const x of document.querySelectorAll('.gamma')) x.insertAdjacentHTML('beforeend', Art.sun + Art.moon);
  night.addEventListener('change', syncGamma); // пока выбора нет, гамма следует за системой
  const themeWatch = new MutationObserver(syncGamma);
  themeWatch.observe(page, { attributes: true, attributeFilter: ['data-theme'] });
  syncGamma();

  /* ---------- Верх, карты, итоги ---------- */

  function renderBar() {
    const s = S(), sc = E.score(s), turn = Math.min(E.TURNS, s.players[s.turn].turns + 1);
    $('status').innerHTML = s.over ? 'Партия завершена' : `<span>${s.solo ? 'Соло' : myTurn() ? 'Ваш ход' : 'Ходит ' + esc(name(s.turn))},</span> <span>${turn} из ${E.TURNS}</span>`;
    document.title = (myTurn() && !s.solo ? '● Ваш ход. ' : '') + 'Швиль';
    $('chips').innerHTML = (s.n > 1 ? `<button type="button" data-table class="tbl ${atTable ? 'on' : ''}">${Art.table}<b>Весь стол</b></button>` : '') + s.players.map((p, i) => `<button type="button" data-seat="${i}" class="${!atTable && i === view ? 'on' : ''} ${!s.over && i === s.turn ? 'turn' : ''} ${p.out ? 'out' : ''}"><b>${esc(name(i))}</b>${counting() ? `<span class="n">${sc.rows[i].total}</span>` : ''}<span class="d" aria-label="${stars(p.drops)}">${Art.star()}${p.drops}</span></button>`).join('');
    if (fx.scores && counting()) $('chips').querySelectorAll('.n').forEach((el, i) => {
      if (fx.scores[i] !== sc.rows[i].total) { el.classList.add('bump'); countTo(el, fx.scores[i], sc.rows[i].total); }
    });
    fx.scores = null;
    renderAction();
  }

  function mini(ex) { // рисунок-пример к карте
    const cells = ex.split(' ').map(x => ['hitvo'.indexOf(x[0]), ...Art.centre(...E.parse(x.slice(1)))]);
    const x = cells.map(c => c[1]), y = cells.map(c => c[2]);
    const box = [Math.min(...x) - 46, Math.min(...y) - 53, Math.max(...x) - Math.min(...x) + 92, Math.max(...y) - Math.min(...y) + 106];
    return `<svg class="mini" viewBox="${box.join(' ')}" aria-hidden="true">${cells.map(([a, cx, cy]) => `<g transform="translate(${cx} ${cy})"><path d="${Art.HEX}" class="mh"/>${a < 0 ? '' : Art.token(a, 41)}</g>`).join('')}</svg>`;
  }
  const table = rows => `<ul class="pts">${rows.map(([n, p]) => `<li><span>${n}</span><b>${p}</b></li>`).join('')}</ul>`;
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
    return `${sw}${who}${own}${lands}`;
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
      ${line(Art.star(), 'Звёзды', r => r.drops)}${line('', 'Итого', r => r.total, 'sum')}</tbody></table></div>
      <p class="note">Маленькое число у ландшафта: ${s.solo ? 'бонус за область от 7 тайлов' : 'бонус за первенство'}.</p>
      <div class="btns">${s.solo ? '' : '<button type="button" data-table>Посмотреть весь стол</button>'}
      ${end}</div>`;
  }

  const SHEETS = {
    cards: () => ['Цели', cardsHtml()],
    rules: () => ['Правила', X.RULES + (room && room.token ? `<h3>Другое устройство</h3><p>Чтобы продолжить свою партию на другом телефоне или компьютере, откройте там личную ссылку.</p><div class="btns">${btn('device', 'Скопировать личную ссылку')}</div>` : '')],
    results: () => ['Итоги', resultsHtml()],
    solo: () => ['Соло', (store.get('solo', null) ? '<p class="note">Сохранённая соло-партия будет заменена новой.</p>' : '') + modeForm('sm') + `<div class="startbar">${btn('soloGo', 'Начать', 'main')}</div>`],
    close: () => {
      const r = store.get('rooms', {})[closing] || {}, host = r.seat === 0;
      return [host ? `Закрыть комнату ${closing}?` : `Убрать комнату ${closing}?`,
        `<p>${host ? 'Комната и партия удалятся у всех игроков. Вернуть их нельзя.' : 'Она пропадёт только из вашего списка, остальные продолжат играть. Вернуться на своё место вы не сможете.'}</p>
        <div class="btns">${btn('closeNo', 'Оставить')}${btn('closeGo', host ? 'Закрыть комнату' : 'Убрать из списка', 'main')}</div>`];
    },
    again: () => ['Ещё партия', modeForm('am') + `<div class="startbar">${btn('againGo', 'Начать', 'main')}</div>`],
  };
  function openSheet(kind) {
    const [title, html] = SHEETS[kind](), d = $('sheet');
    d.dataset.kind = kind;
    $('sheetTitle').textContent = title;
    $('sheetBody').innerHTML = html;
    if (!d.open) d.showModal();
    $('sheetBody').scrollTop = 0;
  }
  $('sheetClose').onclick = () => $('sheet').close();
  $('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close(); };
  document.addEventListener('change', e => {
    if (e.target.dataset.gammaSwitch !== undefined) return setGamma(e.target.checked);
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

  function render() {
    if (!S()) return;
    renderBar(); renderBoard(); renderMarket();
    $('side').innerHTML = cardsHtml();
    fx = {};
  }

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

  function route() {
    const m = /^#([A-Za-z0-9]{5})(?:-([0-9a-f]{64}))?$/.exec(location.hash);
    if (!m) return renderHome();
    const code = m[1].toUpperCase();
    if (!m[2]) return openRoom(code);
    // Личная ссылка: место игрока определяется по журналу ключей на сервере.
    setHash(code);
    if (!Net.ready) return openRoom(code);
    Net.seat(code, m[2]).then(seat => { remember({ code, token: m[2], seat }); openRoom(code); }).catch(e => goHome(X.ERRORS[e.code] || ''));
  }
  window.addEventListener('hashchange', route);
  route();
})();
