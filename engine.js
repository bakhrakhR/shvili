/*
 * Швиль — движок правил. Чистые функции без DOM и сети.
 *
 * Партия = журнал событий. Состояние получается последовательным применением
 * reduce(state, event). Событие: {seat, action, seed, at}. Зерно seed создаёт
 * сервер в момент записи события, поэтому до хода будущего тайла не знает никто.
 * Недопустимое событие не меняет состояние: все клиенты отбрасывают его одинаково.
 */
(function (root) {
  'use strict';

  /* ---------- Справочники ---------- */

  const TERRAINS = ['negev', 'carmel', 'hermon', 'sea', 'fields'];
  const ANIMALS = ['hyrax', 'ibex', 'turtle', 'vulture', 'hoopoe'];
  const [HYRAX, IBEX, TURTLE, VULTURE, HOOPOE] = [0, 1, 2, 3, 4];
  const TOKENS_PER_ANIMAL = 20;
  const TURNS = 20;
  // Дополнение «Вехи»
  const ADD_TOKENS = 7;    // добавка фишек каждого вида
  const FAST_TURNS = 15;   // основных ходов в ускоренной партии
  const FAST_SPARE = 5;    // пар в личном запасе, по одной фишке каждого вида
  const MARK_AREA = 5;     // с какого размера области можно ставить веху
  const ROW = 4;
  const DROP_AFTER_MS = 3 * 60 * 1000;
  const SOLO_AREA = 7;
  const TURTLE_D_MIN = 3; // самая короткая цепочка, которую засчитывает черепаха D (лосось D)

  // Стороны клетки по порядку: В, СВ, СЗ, З, ЮЗ, ЮВ. Напротив стороны i лежит i+3.
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const key = (q, r) => q + ',' + r;
  const parse = k => k.split(',').map(Number);
  const around = k => { const [q, r] = parse(k); return DIRS.map(d => key(q + d[0], r + d[1])); };

  function combos(n, k, from = 0) {
    if (!k) return [[]];
    const out = [];
    for (let i = from; i < n; i++) for (const c of combos(n, k - 1, i + 1)) out.push([i, ...c]);
    return out;
  }

  /*
   * Набор тайлов собственный и полностью симметричный: каждое животное встречается
   * на 35 тайлах из 85, каждая пара и каждая тройка животных ровно на трёх.
   */
  // Ландшафт хранится для каждой из шести сторон. split: сколько сторон подряд достаётся каждому ландшафту.
  const sided = (t, split = t.terr.length === 1 ? [6] : [3, 3]) => ({ ...t, split, sides: split.flatMap((n, i) => Array(n).fill(t.terr[i])) });
  const TILES = (() => {
    const list = [];
    for (let t = 0; t < 5; t++) for (let a = 0; a < 5; a++) list.push({ terr: [t], animals: [a], key: true });
    const pairs = combos(5, 2), triples = combos(5, 3);
    pairs.forEach((terr, c) => {
      for (const s of [0, 3, 7]) list.push({ terr, animals: pairs[(c + s) % 10], key: false });
      for (const s of [1, 4, 6]) list.push({ terr, animals: triples[(c + s) % 10], key: false });
    });
    // Добавка первых дней, без тайлов нового вида. На ней доигрывают партии, начатые до 23 декабря.
    for (let t = 0; t < 5; t++) for (const d of [0, 1, 3]) list.push({ terr: [t], animals: [(t + d) % 5], key: true });
    pairs.forEach((terr, c) => {
      list.push({ terr, animals: pairs[(c + 5) % 10], key: false });
      for (const s of [2, 8]) list.push({ terr, animals: triples[(c + s) % 10], key: false });
    });
    // Добавка: 15 ключевых с тремя ландшафтами. Каждая тройка по разу, пять троек ещё раз в зеркальном порядке.
    const threes = [...triples, ...[0, 1, 2, 3, 4].map(i => [i, (i + 2) % 5, (i + 1) % 5])];
    threes.forEach((terr, i) => list.push({ terr, animals: [+'012340233014124'[i]], key: true, split: [2, 2, 2] }));
    // И 30 двойных. На каждую пару ландшафтов один ровный и два неравных: 4 стороны на 2 и наоборот.
    pairs.forEach((terr, c) => {
      list.push({ terr, animals: pairs[(c + 5) % 10], key: false });
      list.push({ terr, animals: triples[(c + 2) % 10], key: false, split: [4, 2] });
      list.push({ terr, animals: triples[(c + 8) % 10], key: false, split: [2, 4] });
    });
    return list.map(t => sided(t, t.split));
  })();
  const TILE_SET = 2;                                    // какой набор берут новые партии с дополнением
  const POOLS = [[0, 85], [0, 85, 85, 130], [0, 85, 130, 175]]; // номера тайлов: база, прежняя добавка, нынешняя
  const poolOf = set => { const p = POOLS[set], out = []; for (let i = 0; i < p.length; i += 2) for (let id = p[i]; id < p[i + 1]; id++) out.push(id); return out; };
  const BASE_TILES = 85, BASE_STARTERS = 5;

  // Стартовый тайл: три скреплённые клетки, все ландшафты и все животные, первая клетка ключевая.
  const START_CELLS = [[0, 0], [-1, 1], [0, 1]];
  const STARTERS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => {
    const m = n => (i + n) % 5;
    if (i >= BASE_STARTERS) return [ // добавка
      { terr: [m(0)], animals: [m(4)], key: true, rot: 0 },
      { terr: [m(1), m(3)], animals: [m(2), m(0), m(4)], key: false, rot: 1 },
      { terr: [m(4), m(2)], animals: [m(3), m(1)], key: false, rot: 2 },
    ].map(t => sided(t));
    return [
      { terr: [m(0)], animals: [m(2)], key: true, rot: 0 },
      { terr: [m(1), m(2)], animals: [m(0), m(3)], key: false, rot: 1 },
      { terr: [m(3), m(4)], animals: [m(1), m(4), m(2)], key: false, rot: 2 },
    ].map(t => sided(t));
  });
  const START_ID = 200;
  const tile = id => id >= START_ID ? STARTERS[((id - START_ID) / 3) | 0][(id - START_ID) % 3] : TILES[id];

  // Ландшафт на стороне side с учётом поворота: счёт сторон тайла начинается от rot.
  const sideTerrain = (id, rot, side) => tile(id).sides[(side - rot + 6) % 6];

  /* ---------- Случайность ---------- */

  function rng(seed) {
    let h = 1779033703 ^ seed.length;
    for (let i = 0; i < seed.length; i++) {
      h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    const next = () => {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
    let a = next(), b = next(), c = next(), d = next();
    const u32 = () => { // sfc32
      const t = (((a + b) | 0) + d) | 0;
      d = (d + 1) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      c = (c + t) | 0;
      return t >>> 0;
    };
    for (let i = 0; i < 12; i++) u32();
    return n => Math.floor(u32() / 4294967296 * n);
  }

  /* ---------- Ряд, мешок и стопка ---------- */

  const sum = a => a.reduce((x, y) => x + y, 0);

  function emptyAside(s) {
    s.aside.forEach((n, i) => { s.bag[i] += n; });
    s.aside = [0, 0, 0, 0, 0];
  }
  function drawToken(s, rnd) {
    if (!sum(s.bag)) emptyAside(s);
    let n = sum(s.bag);
    if (!n) return null;
    n = rnd(n);
    for (let a = 0; a < 5; a++) { if (n < s.bag[a]) { s.bag[a]--; return a; } n -= s.bag[a]; }
  }
  function drawTile(s, rnd) {
    if (!s.left) return null;
    // sure — тайлы, которые уже показали и замешали обратно: они точно в стопке, остальные неизвестны.
    const known = s.sure.length ? rnd(s.left) : Infinity;
    s.left--;
    if (known < s.sure.length) return s.sure.splice(known, 1)[0];
    return s.pool.splice(rnd(s.pool.length), 1)[0];
  }
  function swap(s, slots, rnd) {
    for (const i of slots) if (s.row.tokens[i] !== null) s.aside[s.row.tokens[i]]++;
    for (const i of slots) s.row.tokens[i] = drawToken(s, rnd);
  }
  const allSame = t => t[0] !== null && t.every(x => x === t[0]);
  // Четыре одинаковые фишки меняются обязательно и до тех пор, пока набор не станет другим.
  function settle(s, rnd) {
    let n = 0;
    while (allSame(s.row.tokens)) {
      const a = s.row.tokens[0];
      if (sum(s.bag) + sum(s.aside) === s.bag[a] + s.aside[a]) break; // менять уже не на что
      swap(s, [0, 1, 2, 3], rnd);
      n++;
    }
    return n;
  }
  function tripleSlots(tokens) {
    for (let a = 0; a < 5; a++) {
      const at = tokens.map((t, i) => t === a ? i : -1).filter(i => i >= 0);
      if (at.length === 3) return at;
    }
    return null;
  }

  /* ---------- Партия ---------- */

  const MODES = ['cards', 'family', 'middle'];
  const LETTERS = ['A', 'B', 'C', 'D'];
  const ALL_LETTERS = [...LETTERS, 'E', 'F', 'G']; // E, F, G приходят с дополнением
  const MARK_LETTERS = [...'ABCDEFGHIJKL'];

  function start(ev) {
    // впятером и вшестером тайлов хватает только с дополнением, поэтому оно включается само
    const { players: n, mode, cards } = ev.action, add = ev.action.add === true || ev.action.players > 4, fast = add && ev.action.fast === true;
    if (!Number.isInteger(n) || n < 1 || n > (add ? 6 : 4) || !MODES.includes(mode)) return null;
    const letters = add ? ALL_LETTERS : LETTERS, set = !add ? 0 : ev.action.set === 2 ? 2 : 1;
    const rnd = rng(ev.seed);
    const s = {
      n, mode, solo: n === 1, cards: null, players: [],
      row: { tiles: [], tokens: [] },
      pool: poolOf(set), sure: [],
      left: Math.max(n, 2) * TURNS + 3 + (add ? n : 0),
      bag: Array(5).fill(TOKENS_PER_ANIMAL + (add ? ADD_TOKENS : 0)), aside: [0, 0, 0, 0, 0],
      turn: 0, culled: false, over: false, last: null, auto: 0, at: ev.at, moves: 0,
      add, fast, turns: fast ? FAST_TURNS : TURNS,
      phase: null, keys: [], first: 0, open: null, // подготовка с ключевыми тайлами и открытые карты вех
      interval: 0, acted: false,                   // промежуток между ходами и начал ли ходящий действовать
    };
    if (mode === 'cards') {
      s.cards = ANIMALS.map((_, i) => {
        const r = letters[rnd(letters.length)];
        return cards && letters.includes(cards[i]) ? cards[i] : r;
      });
    }
    const starters = STARTERS.map((_, i) => i).slice(0, add ? STARTERS.length : BASE_STARTERS);
    for (let p = 0; p < n; p++) {
      const id = starters.splice(rnd(starters.length), 1)[0];
      const board = {};
      START_CELLS.forEach(([q, r], j) => {
        board[key(q, r)] = { id: START_ID + id * 3 + j, rot: STARTERS[id][j].rot, token: null };
      });
      s.players.push({ board, drops: 0, turns: 0, out: false, acts: 0, marks: Array(5).fill(null), spare: [], spareAt: -1 });
    }
    for (let i = 0; i < ROW; i++) s.row.tiles.push(drawTile(s, rnd));
    for (let i = 0; i < ROW; i++) s.row.tokens.push(drawToken(s, rnd));
    s.auto = settle(s, rnd);
    emptyAside(s);
    s.turn = rnd(n);
    if (add) prepareMarks(s, rnd);
    return s;
  }

  // Подготовка дополнения: ключевой тайл каждому, открытые карты вех, запас ускоренной партии.
  function prepareMarks(s, rnd) {
    const shown = [];
    while (s.keys.length < s.n) {
      const id = drawTile(s, rnd);
      (tile(id).key ? s.keys : shown).push(id);
    }
    s.sure = shown; s.left += shown.length;
    s.open = TERRAINS.map(() => {
      const deck = [...MARK_LETTERS];
      return Array.from({ length: Math.max(2, s.n) }, () => deck.splice(rnd(deck.length), 1)[0]).sort();
    });
    if (s.fast) for (const p of s.players) for (let a = 0; a < FAST_SPARE; a++) {
      s.bag[a]--;
      p.spare.push({ tile: drawTile(s, rnd), token: a });
    }
    s.first = s.turn;
    s.phase = 'keys';
    s.turn = (s.first + s.n - 1) % s.n; // выбирают в порядке, обратном порядку хода
  }

  const slot = i => Number.isInteger(i) && i >= 0 && i < ROW;
  const frontier = board => {
    const out = new Set();
    for (const k in board) for (const m of around(k)) if (!board[m]) out.add(m);
    return [...out];
  };
  const accepts = (cell, animal) => !!cell && cell.token === null && cell.mark === undefined && tile(cell.id).animals.includes(animal);

  // Ландшафты, для которых на только что выложенный тайл можно поставить веху.
  function markable(board, at, marks) {
    return [...tile(board[at].id).terr].filter(t => marks[t] === null && region(board, at, t).length >= MARK_AREA);
  }

  // Общая проверка: тайл id с фишкой animal ложится в at, фишка в put, веха mark.
  function badPlacement(s, p, id, animal, a) {
    if (!Number.isInteger(a.rot) || a.rot < 0 || a.rot > 5) return 'rot';
    if (typeof a.at !== 'string' || !/^-?\d{1,2},-?\d{1,2}$/.test(a.at) || key(...parse(a.at)) !== a.at) return 'cell';
    if (p.board[a.at] || !around(a.at).some(k => p.board[k])) return 'cell';
    if (a.mark !== undefined && a.mark !== null) {
      const { t, c } = a.mark;
      if (!s.add || !Number.isInteger(t) || t < 0 || t > 4 || !s.open[t].includes(c) || a.put === a.at) return 'mark';
      if (!markable({ ...p.board, [a.at]: { id, rot: a.rot, token: null } }, a.at, p.marks).includes(t)) return 'mark';
    }
    if (a.put !== null) {
      const target = a.put === a.at ? { id, token: null }
        : typeof a.put === 'string' && Object.prototype.hasOwnProperty.call(p.board, a.put) ? p.board[a.put] : null;
      if (!accepts(target, animal)) return 'put';
    }
    return null;
  }
  // Ускоренная партия: одна пара из запаса за промежуток, пока ходящий не начал действовать сам.
  const canSpare = (s, seat) => {
    const p = s && s.players[seat];
    return !!p && s.fast && !s.over && !s.phase && !p.out && p.spare.length > 0 && p.turns < s.turns &&
      p.spareAt !== s.interval && (seat !== s.turn || !s.acted);
  };

  // Возвращает причину отказа или null. Интерфейс и редьюсер пользуются одной проверкой.
  function illegal(s, seat, a) {
    if (!s || s.over) return 'over';
    const p = s.players[seat];
    if (a.t === 'spare' || a.t === 'trade') {
      if (!canSpare(s, seat)) return 'spare';
      const has = i => Number.isInteger(i) && i >= 0 && i < p.spare.length;
      if (a.t === 'trade') return p.drops < 1 ? 'drops' : has(a.i) && has(a.j) && a.i !== a.j ? null : 'slots';
      return has(a.i) ? badPlacement(s, p, p.spare[a.i].tile, p.spare[a.i].token, a) : 'slots';
    }
    if (seat !== s.turn) return 'turn';
    if ((s.phase === 'keys') !== (a.t === 'key')) return 'phase';
    if (a.t === 'key') {
      if (!Number.isInteger(a.i) || a.i < 0 || a.i >= s.keys.length) return 'slots';
      return badPlacement(s, p, s.keys[a.i], null, { at: a.at, rot: a.rot, put: null });
    }
    if (a.t === 'cull') return s.culled ? 'culled' : tripleSlots(s.row.tokens) ? null : 'triple';
    if (a.t === 'wipe') {
      if (p.drops < 1) return 'drops';
      const ok = Array.isArray(a.slots) && a.slots.length > 0 && a.slots.length <= ROW &&
        a.slots.every(slot) && new Set(a.slots).size === a.slots.length;
      return ok ? null : 'slots';
    }
    if (a.t === 'turn') {
      if (!slot(a.tile) || !slot(a.token)) return 'slots';
      if (a.tile !== a.token && p.drops < 1) return 'drops';
      return badPlacement(s, p, s.row.tiles[a.tile], s.row.tokens[a.token], a);
    }
    return 'action';
  }

  // Можно ли продолжить без того, чей сейчас ход: он молчит дольше DROP_AFTER_MS.
  const canDrop = (s, seat, at) => !!s && !s.over && !s.solo && seat !== s.turn && !!s.players[seat] && !s.players[seat].out && at - s.at >= DROP_AFTER_MS;

  function nextSeat(s) {
    for (let i = 1; i <= s.n; i++) {
      const seat = (s.turn + i) % s.n;
      if (!s.players[seat].out && s.players[seat].turns < s.turns) return seat;
    }
    return -1;
  }
  function passTurn(s) {
    s.culled = s.acted = false;
    s.interval++;
    const seat = nextSeat(s);
    if (seat < 0) s.over = true; else s.turn = seat;
  }
  function passKey(s) { // следующий выбирает ключевой тайл; первый игрок выбирает последним
    while (s.turn !== s.first) {
      s.turn = (s.turn + s.n - 1) % s.n;
      if (!s.players[s.turn].out) return;
    }
    s.phase = null;
    if (s.players[s.first].out) s.turn = nextSeat(s);
  }
  // Выложить тайл, поставить веху и фишку. Возвращает запись о ходе.
  function lay(s, p, id, animal, a) {
    p.board[a.at] = { id, rot: a.rot, token: null };
    const mark = a.mark || null;
    if (mark) {
      p.board[a.at].mark = mark.t;
      p.marks[mark.t] = mark.c;
      s.open[mark.t].splice(s.open[mark.t].indexOf(mark.c), 1);
    }
    if (a.put === null) s.bag[animal]++;
    else {
      p.board[a.put].token = animal;
      if (tile(p.board[a.put].id).key) p.drops++;
    }
    return { at: a.at, put: a.put, animal, tile: id, mark };
  }

  function reduce(prev, ev) {
    const a = ev && ev.action;
    if (!a || typeof a !== 'object') return prev;

    if (a.t === 'start') {
      if (ev.seat !== 0 || (prev && !prev.over)) return prev;
      return start(ev) || prev;
    }

    if (a.t === 'drop') { // партия продолжается без того, кто долго не ходит
      if (!canDrop(prev, ev.seat, ev.at)) return prev;
      const s = structuredClone(prev);
      s.players[s.turn].out = true;
      s.last = { seat: s.turn, t: 'drop' };
      s.at = ev.at; s.moves++;
      emptyAside(s);
      if (s.players.filter(p => !p.out).length < 2) s.over = true; else if (s.phase === 'keys') passKey(s); else passTurn(s);
      return s;
    }

    if (illegal(prev, ev.seat, a)) return prev;
    const s = structuredClone(prev), p = s.players[ev.seat], rnd = rng(ev.seed);
    if (ev.seat === s.turn) s.at = ev.at; // чужая пара из запаса не продлевает ожидание ходящего
    s.moves++; s.auto = 0; p.acts++;

    if (a.t === 'key') {
      p.board[a.at] = { id: s.keys.splice(a.i, 1)[0], rot: a.rot, token: null };
      s.last = { seat: ev.seat, t: 'key', at: a.at };
      passKey(s);
      return s;
    }
    if (a.t === 'trade') {
      p.drops--;
      [p.spare[a.i].token, p.spare[a.j].token] = [p.spare[a.j].token, p.spare[a.i].token];
      s.last = { seat: ev.seat, t: 'trade' };
      return s;
    }
    if (a.t === 'spare') {
      const pair = p.spare.splice(a.i, 1)[0];
      p.spareAt = s.interval;
      s.last = { seat: ev.seat, t: 'spare', ...lay(s, p, pair.tile, pair.token, a) };
      return s;
    }
    if (a.t !== 'turn') s.acted = true;

    if (a.t === 'cull') {
      s.culled = true;
      swap(s, tripleSlots(s.row.tokens), rnd);
      s.auto = settle(s, rnd);
      s.last = { seat: ev.seat, t: 'cull' };
      return s;
    }
    if (a.t === 'wipe') {
      p.drops--;
      swap(s, [...a.slots].sort(), rnd);
      s.auto = settle(s, rnd);
      s.last = { seat: ev.seat, t: 'wipe' };
      return s;
    }

    // Обычный ход: взять, выложить, пополнить.
    emptyAside(s);
    if (a.tile !== a.token) p.drops--;
    const id = s.row.tiles[a.tile], animal = s.row.tokens[a.token];
    s.row.tiles[a.tile] = null; s.row.tokens[a.token] = null;
    p.turns++;
    s.last = { seat: ev.seat, t: 'turn', ...lay(s, p, id, animal, a) };

    if (s.solo) { // из ряда уходят тайл и фишка, самые дальние от стопки; остальные сдвигаются
      s.row.tiles = s.row.tiles.filter(x => x !== null).slice(0, -1);
      s.row.tokens = s.row.tokens.filter(x => x !== null).slice(0, -1);
      const need = ROW - s.row.tiles.length;
      if (s.left < need) { s.over = true; return s; }
      s.row.tiles.unshift(...Array.from({ length: need }, () => drawTile(s, rnd)));
      s.row.tokens.unshift(...Array.from({ length: need }, () => drawToken(s, rnd)));
    } else {
      if (!s.left) { s.over = true; return s; }
      s.row.tiles[a.tile] = drawTile(s, rnd);
      s.row.tokens[a.token] = drawToken(s, rnd);
    }
    s.auto = settle(s, rnd);
    emptyAside(s);
    passTurn(s);
    return s;
  }

  /* ---------- Подсчёт: общие помощники ---------- */

  const step = (table, n) => n <= 0 ? 0 : table[Math.min(n, table.length) - 1];

  function groups(cells) { // связные группы набора клеток
    const left = new Set(cells), out = [];
    for (const c of cells) {
      if (!left.delete(c)) continue;
      const g = [c];
      for (let i = 0; i < g.length; i++) for (const m of around(g[i])) if (left.delete(m)) g.push(m);
      out.push(g);
    }
    return out;
  }

  // Самое выгодное разбиение клеток на непересекающиеся фигуры [{mask, pts}].
  function bestPartition(n, shapes) {
    const by = Array.from({ length: n }, () => []);
    for (const s of shapes) by[31 - Math.clz32(s.mask & -s.mask)].push(s);
    const memo = new Map();
    const go = left => {
      if (!left) return 0;
      const known = memo.get(left);
      if (known !== undefined) return known;
      const low = left & -left;
      let best = go(left ^ low); // клетка может не войти ни в одну фигуру
      for (const s of by[31 - Math.clz32(low)]) {
        if ((s.mask & left) === s.mask) best = Math.max(best, s.pts + go(left ^ s.mask));
      }
      memo.set(left, best);
      return best;
    };
    return go(2 ** n - 1);
  }
  function partitionScore(cells, shapesOf) {
    let total = 0;
    for (const g of groups(cells)) {
      const idx = new Map(g.map((c, i) => [c, i])), seen = new Map();
      const add = (list, pts) => {
        let mask = 0;
        for (const c of list) { const i = idx.get(c); if (i === undefined) return; mask |= 1 << i; }
        seen.set(mask, Math.max(pts, seen.get(mask) || 0));
      };
      shapesOf(g, add);
      total += bestPartition(g.length, [...seen].map(([mask, pts]) => ({ mask, pts })));
    }
    return total;
  }

  function sights(cells) { // пары на одной прямой без третьего между ними, хотя бы через одну клетку
    const set = new Set(cells), out = [];
    cells.forEach(c => {
      const [q, r] = parse(c);
      for (const [dq, dr] of DIRS.slice(0, 3)) {
        const between = [];
        for (let i = 1; i <= 60; i++) {
          const k = key(q + dq * i, r + dr * i);
          if (set.has(k)) { if (i > 1) out.push([c, k, between]); break; }
          between.push(k);
        }
      }
    });
    return out;
  }

  /* ---------- Подсчёт: животные ---------- */

  const TABLES = {
    hyraxA: [4, 11, 19, 27], hyraxC: [2, 5, 8], hyraxD: [0, 5, 8, 13],
    ibexA: [2, 5, 9, 13], ibexB: [2, 5, 9, 13], ibexC: [2, 4, 7, 10, 14, 18, 23, 28], ibexD: [2, 5, 8, 12, 16, 21],
    turtleA: [2, 5, 8, 12, 16, 20, 25], turtleB: [2, 4, 9, 11, 17], turtleC: [0, 0, 10, 12, 15],
    vultureA: [2, 5, 8, 11, 14, 18, 22, 26], vultureB: [0, 5, 9, 12, 16, 20, 24, 28], vultureD: [4, 7, 9],
    hoopoeB: [3, 5, 7], hoopoeD: [5, 7, 9, 11],
    family: [2, 5, 9, 9], middle: [0, 5, 8, 12],
  };
  const T = TABLES;

  /*
   * Числа дополнения. Помеченные «наше» в описании не найдены и подобраны для Швиля:
   * их можно менять здесь, описания целей и карт в интерфейсе подстроятся сами.
   */
  const ADD = {
    hyraxE: 3, hyraxF: 12, hyraxG: [5, 12, 20, 29],                     // G наше
    ibexE: 10, ibexF: 13, ibexG: 15,                                    // наше
    turtleE: [2, 4, 8, 13, 18, 24], turtleF: { min: 3, max: 7, hyrax: 2 }, turtleG: [1, 3, 7, 10, 14], // наше
    vultureE: 7, vultureF: [3, 6, 9, 13, 17, 21, 25, 29], vultureG: [6, 13, 20, 28], // F и G наше
    hoopoeE: [0, 0, 0, 2, 2, 4], hoopoeF: 3, hoopoeG: [0, 1, 2, 3, 5],  // G наше
    // Карты вех: F, H, I, J наше (в описании известно только, что пара ключевых даёт 3)
    markAnimal: 1, markF: [1, 3, 5, 7], markG: 1, markH: 2, markI: 1, markJ: 2, markK: [5, 4, 3, 2, 1], markL: 3,
  };
  const CARMEL = 1, SEA = 3, FIELDS = 4; // лес, река и прерия описания
  const onLand = (board, k, t) => tile(board[k].id).terr.includes(t);

  function scoreHyrax(cells, card, board) {
    if (card === 'E') {
      const set = new Set(cells);
      return ADD.hyraxE * cells.filter(c => !around(c).some(k => set.has(k)) && around(c).some(k => !board[k])).length;
    }
    if (card === 'F') return ADD.hyraxF * groups(cells).filter(x => x.length >= 3 &&
      new Set(x.flatMap(around).map(k => board[k] ? board[k].token : null).filter(a => a !== null && a !== HYRAX)).size === 4).length;
    if (card === 'G') return step(ADD.hyraxG, groups(cells).filter(x => x.length === 2 && x.some(k => onLand(board, k, CARMEL))).length);
    const g = groups(cells).map(x => x.length), count = n => g.filter(x => x === n).length;
    if (card === 'A') return step(T.hyraxA, count(2));
    if (card === 'B') return count(3) * 10;
    if (card === 'C') return sum(g.map(n => T.hyraxC[n - 1] || 0)) + (count(1) && count(2) && count(3) ? 3 : 0);
    return sum(g.map(n => T.hyraxD[n - 1] || 0));
  }

  function scoreIbex(cells, card, board) {
    if (card === 'C') return sum(groups(cells).map(g => step(T.ibexC, g.length)));
    return partitionScore(cells, (g, add) => {
      const move = (c, d, n = 1) => { const [q, r] = parse(c); return key(q + DIRS[d][0] * n, r + DIRS[d][1] * n); };
      for (const c of g) {
        if (card === 'A') {
          add([c], T.ibexA[0]);
          for (let d = 0; d < 3; d++) for (let n = 2; n <= 4; n++) add(Array.from({ length: n }, (_, i) => move(c, d, i)), T.ibexA[n - 1]);
        } else if (card === 'B') {
          add([c], T.ibexB[0]);
          for (let d = 0; d < 6; d++) {
            const a = move(c, d), b = move(c, (d + 1) % 6), e = move(c, (d + 2) % 6);
            add([c, a], T.ibexB[1]);
            add([c, a, b], T.ibexB[2]);
            add([c, a, b, e], T.ibexB[3]); // ромб: два треугольника с общей стороной
          }
        } else if (card === 'E') { // дуга из трёх: c в середине, соседи через одну сторону
          for (let d = 0; d < 6; d++) add([move(c, d), c, move(c, (d + 2) % 6)], ADD.ibexE);
        } else if (card === 'F') { // треугольник, минус очко за каждое животное вокруг
          for (let d = 0; d < 6; d++) {
            const trio = [c, move(c, d), move(c, (d + 1) % 6)];
            const crowd = new Set(trio.flatMap(around).filter(k => !trio.includes(k) && board[k] && board[k].token !== null)).size;
            add(trio, Math.max(0, ADD.ibexF - crowd));
          }
        } else if (card === 'G') { // ромб, где есть тайл с полями
          for (let d = 0; d < 6; d++) {
            const four = [c, move(c, d), move(c, (d + 1) % 6), move(c, (d + 2) % 6)];
            if (four.every(k => g.includes(k)) && four.some(k => onLand(board, k, FIELDS))) add(four, ADD.ibexG);
          }
        }
      }
      if (card === 'D') {
        const centres = new Set(g.flatMap(around));
        for (const c of centres) {
          const ring = around(c);
          for (let from = 0; from < 6; from++) for (let n = 1; n <= 6; n++) {
            add(Array.from({ length: n }, (_, i) => ring[(from + i) % 6]), T.ibexD[n - 1]);
          }
        }
      }
    });
  }

  function scoreTurtle(cells, card, board) {
    const set = new Set(cells);
    let total = 0;
    for (const g of groups(cells)) {
      if (g.some(c => around(c).filter(k => set.has(k)).length > 2)) continue;
      if (card === 'A') total += step(T.turtleA, g.length);
      else if (card === 'B') total += step(T.turtleB, g.length);
      else if (card === 'C') total += step(T.turtleC, g.length);
      else if (card === 'E') total += isZigzag(g) ? step(ADD.turtleE, g.length) : 0;
      else if (card === 'F') {
        const near = new Set(g.flatMap(around).filter(k => board[k] && board[k].token === HYRAX)).size;
        if (g.length >= ADD.turtleF.min) total += Math.min(g.length, ADD.turtleF.max) + near * ADD.turtleF.hyrax;
      } else if (card === 'G') total += step(ADD.turtleG, g.length) + g.filter(k => onLand(board, k, SEA)).length;
      else if (g.length >= TURTLE_D_MIN) {
        const guests = new Set(g.flatMap(around).filter(k => board[k] && board[k].token !== null && board[k].token !== TURTLE));
        total += g.length + guests.size;
      }
    }
    return total;
  }

  // Зигзаг: шаги чередуются между двумя соседними направлениями.
  function isZigzag(g) {
    if (g.length < 3) return true;
    const set = new Set(g), near = k => around(k).filter(m => set.has(m));
    let at = g.find(k => near(k).length === 1), prev = null;
    if (!at) return false; // замкнутая цепочка
    const dirs = [];
    for (let i = 1; i < g.length; i++) {
      const next = near(at).find(m => m !== prev);
      dirs.push(around(at).indexOf(next));
      prev = at; at = next;
    }
    return dirs.every((d, i) => i < 2 || d === dirs[i - 2]) && [1, 5].includes((dirs[1] - dirs[0] + 6) % 6);
  }

  function scoreVulture(cells, card, board) {
    const set = new Set(cells), alone = cells.filter(c => !around(c).some(k => set.has(k)));
    if (card === 'A') return step(T.vultureA, alone.length);
    const lines = sights(cells);
    if (card === 'B') {
      const seen = new Set(lines.flatMap(l => [l[0], l[1]]));
      return step(T.vultureB, alone.filter(c => seen.has(c)).length);
    }
    if (card === 'C') return lines.length * 3;
    if (card === 'E') { // пара: оба видят только друг друга
      const seen = {};
      for (const [a, b] of lines) { seen[a] = (seen[a] || 0) + 1; seen[b] = (seen[b] || 0) + 1; }
      return ADD.vultureE * lines.filter(([a, b]) => seen[a] === 1 && seen[b] === 1).length;
    }
    if (card === 'F') { // видит удода не вплотную; сип или соседний удод закрывают обзор дальше
      return step(ADD.vultureF, cells.filter(c => DIRS.some(([dq, dr]) => {
        const [q, r] = parse(c);
        for (let i = 1; i <= 60; i++) {
          const m = board[key(q + dq * i, r + dr * i)], a = m ? m.token : null;
          if (a === HOOPOE) return i > 1;
          if (a === VULTURE) return false;
        }
        return false;
      })).length);
    }
    const idx = new Map(cells.map((c, i) => [c, i]));
    if (card === 'G') return step(ADD.vultureG, bestPartition(cells.length, lines
      .filter(([, , between]) => new Set(between.flatMap(k => board[k] ? tile(board[k].id).terr : [])).size >= 3)
      .map(([a, b]) => ({ mask: (1 << idx.get(a)) | (1 << idx.get(b)), pts: 1 }))));
    return bestPartition(cells.length, lines.map(([a, b, between]) => {
      const kinds = new Set(between.map(k => board[k] ? board[k].token : null).filter(x => x !== null));
      return { mask: (1 << idx.get(a)) | (1 << idx.get(b)), pts: step(T.vultureD, kinds.size) };
    }).filter(x => x.pts));
  }

  function scoreHoopoe(cells, card, board) {
    const tally = list => {
      const n = [0, 0, 0, 0, 0];
      for (const k of list) if (board[k] && board[k].token !== null) n[board[k].token]++;
      return n;
    };
    if (card === 'D') {
      const idx = new Map(cells.map((c, i) => [c, i])), pairs = [];
      for (const c of cells) for (const m of around(c)) {
        if (!idx.has(m) || idx.get(m) < idx.get(c)) continue;
        const ring = new Set([...around(c), ...around(m)]);
        ring.delete(c); ring.delete(m);
        const kinds = tally(ring).filter((n, a) => a !== HOOPOE && n >= 2).length;
        if (kinds) pairs.push({ mask: (1 << idx.get(c)) | (1 << idx.get(m)), pts: step(T.hoopoeD, kinds) });
      }
      return bestPartition(cells.length, pairs);
    }
    return sum(cells.map(c => {
      const n = tally(around(c)), others = n.filter((_, a) => a !== HOOPOE);
      if (card === 'A') return n.filter(Boolean).length;
      if (card === 'B') return step(T.hoopoeB, others.filter(x => x >= 2).length);
      if (card === 'E') return step(ADD.hoopoeE, sum(n));
      if (card === 'F') return n.filter(Boolean).length === 2 ? ADD.hoopoeF : 0;
      if (card === 'G') { // чем соседние тайлы касаются тайла удода
        const touch = new Set();
        around(c).forEach((k, d) => { if (board[k]) touch.add(sideTerrain(board[k].id, board[k].rot, (d + 3) % 6)); });
        return step(ADD.hoopoeG, touch.size);
      }
      return Math.max(...others);
    }));
  }

  const SCORERS = [scoreHyrax, scoreIbex, scoreTurtle, scoreVulture, scoreHoopoe];

  function animalScores(board, mode, cards) {
    const cells = [[], [], [], [], []];
    for (const k in board) if (board[k].token !== null) cells[board[k].token].push(k);
    return cells.map((list, a) => mode === 'cards'
      ? SCORERS[a](list, cards[a], board)
      : sum(groups(list).map(g => step(TABLES[mode], g.length))));
  }

  /* ---------- Подсчёт: ландшафты и итог ---------- */

  function region(board, from, t) { // область ландшафта t вокруг клетки from
    const seen = new Set([from]), g = [from];
    for (let i = 0; i < g.length; i++) around(g[i]).forEach((m, d) => {
      if (!board[m] || seen.has(m)) return;
      if (sideTerrain(board[g[i]].id, board[g[i]].rot, d) !== t) return;
      if (sideTerrain(board[m].id, board[m].rot, (d + 3) % 6) !== t) return;
      seen.add(m); g.push(m);
    });
    return g;
  }
  function regions(board, t) { // все области ландшафта
    const seen = new Set(), out = [];
    for (const k in board) {
      if (seen.has(k) || !onLand(board, k, t)) continue;
      const g = region(board, k, t);
      g.forEach(m => seen.add(m));
      out.push(g);
    }
    return out;
  }
  // Самая большая область каждого ландшафта: список клеток.
  const areas = board => TERRAINS.map((_, t) => regions(board, t).reduce((best, g) => g.length > best.length ? g : best, []));

  // Прибавка к области от карты вехи и очки самой карты.
  const markBoost = c => c === 'I' ? ADD.markI : c === 'J' ? ADD.markJ : 0;
  function markScore(board, t, c) {
    const a = 'ABCDE'.indexOf(c), here = Object.keys(board).filter(k => onLand(board, k, t));
    if (a >= 0) return ADD.markAnimal * here.filter(k => board[k].token === a).length;
    if (c === 'F') return step(ADD.markF, here.filter(k => tile(board[k].id).key && board[k].token !== null).length);
    if (c === 'G') return ADD.markG * regions(board, t).length;
    if (c === 'H') return ADD.markH * regions(board, t).filter(g => g.length >= 2).length;
    if (c === 'K') return ADD.markK[regions(board, t).length - 1] || 0;
    return c === 'L' ? ADD.markL : 0;
  }

  function majority(sizes) { // размеры областей соперников по одному ландшафту -> бонусы
    const n = sizes.length, top = Math.max(...sizes), first = sizes.filter(x => x === top).length;
    if (n < 2) return sizes.map(() => 0);
    if (n === 2) return sizes.map(x => x === top ? (first === 1 ? 2 : 1) : 0);
    const rest = sizes.filter(x => x < top), second = rest.length ? Math.max(...rest) : -1;
    return sizes.map(x => {
      if (x === top) return first === 1 ? 3 : first === 2 ? 2 : 1;
      return first === 1 && x === second && rest.filter(y => y === second).length === 1 ? 1 : 0;
    });
  }

  function score(s) {
    const rows = s.players.map((p, seat) => {
      const animals = animalScores(p.board, s.mode, s.cards);
      const sizes = areas(p.board).map((a, t) => a.length + markBoost(p.marks[t])); // с прибавкой вех I и J
      const marks = p.marks.map((c, t) => c === null ? null : markScore(p.board, t, c));
      return { seat, out: p.out, animals, areas: sizes, bonus: [0, 0, 0, 0, 0], drops: p.drops, marks };
    });
    const active = rows.filter(r => !r.out);
    for (let t = 0; t < 5; t++) {
      if (s.solo) rows[0].bonus[t] = rows[0].areas[t] >= SOLO_AREA ? 2 : 0;
      else if (s.mode !== 'family') majority(active.map(r => r.areas[t])).forEach((b, i) => { active[i].bonus[t] = b; });
    }
    for (const r of rows) r.total = sum(r.animals) + sum(r.areas) + sum(r.bonus) + sum(r.marks) + r.drops; // null в сумме равен нулю
    const rank = r => r.total * 1000 + r.drops;
    const top = Math.max(...active.map(rank));
    return { rows, winners: active.filter(r => rank(r) === top).map(r => r.seat) };
  }

  const api = {
    TERRAINS, ANIMALS, TILES, STARTERS, TURNS, DROP_AFTER_MS, DIRS, TABLES, MODES, LETTERS,
    BASE_TILES, TILE_SET, poolOf, START_ID, FAST_TURNS, FAST_SPARE, MARK_AREA, ALL_LETTERS, MARK_LETTERS, ADD,
    canDrop, canSpare, markable, markScore, markBoost, region, regions,
    key, parse, around, tile, sideTerrain, frontier, accepts, tripleSlots,
    reduce, illegal, replay: events => events.reduce(reduce, null),
    score, animalScores, areas, majority, groups, sights, rng,
  };
  if (typeof module !== 'undefined') module.exports = api;
  root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
