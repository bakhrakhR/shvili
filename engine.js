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
  const TILES = (() => {
    const list = [];
    for (let t = 0; t < 5; t++) for (let a = 0; a < 5; a++) list.push({ terr: [t], animals: [a], key: true });
    const pairs = combos(5, 2), triples = combos(5, 3);
    pairs.forEach((terr, c) => {
      for (const s of [0, 3, 7]) list.push({ terr, animals: pairs[(c + s) % 10], key: false });
      for (const s of [1, 4, 6]) list.push({ terr, animals: triples[(c + s) % 10], key: false });
    });
    return list;
  })();

  // Стартовый тайл: три скреплённые клетки, все ландшафты и все животные, первая клетка ключевая.
  const START_CELLS = [[0, 0], [-1, 1], [0, 1]];
  const STARTERS = [0, 1, 2, 3, 4].map(i => {
    const m = n => (i + n) % 5;
    return [
      { terr: [m(0)], animals: [m(2)], key: true, rot: 0 },
      { terr: [m(1), m(2)], animals: [m(0), m(3)], key: false, rot: 1 },
      { terr: [m(3), m(4)], animals: [m(1), m(4), m(2)], key: false, rot: 2 },
    ];
  });
  const START_ID = 100;
  const tile = id => id >= START_ID ? STARTERS[((id - START_ID) / 3) | 0][(id - START_ID) % 3] : TILES[id];

  // Ландшафт на стороне side с учётом поворота: первые три стороны от rot принадлежат terr[0].
  const sideTerrain = (id, rot, side) => {
    const t = tile(id).terr;
    return t.length === 1 ? t[0] : t[(side - rot + 6) % 6 < 3 ? 0 : 1];
  };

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
    s.left--;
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

  function start(ev) {
    const { players: n, mode, cards } = ev.action;
    if (!Number.isInteger(n) || n < 1 || n > 4 || !MODES.includes(mode)) return null;
    const rnd = rng(ev.seed);
    const s = {
      n, mode, solo: n === 1, cards: null, players: [],
      row: { tiles: [], tokens: [] },
      pool: TILES.map((_, i) => i), left: Math.max(n, 2) * TURNS + 3,
      bag: Array(5).fill(TOKENS_PER_ANIMAL), aside: [0, 0, 0, 0, 0],
      turn: 0, culled: false, over: false, last: null, auto: 0, at: ev.at, moves: 0,
    };
    if (mode === 'cards') {
      s.cards = ANIMALS.map((_, i) => {
        const r = LETTERS[rnd(4)];
        return cards && LETTERS.includes(cards[i]) ? cards[i] : r;
      });
    }
    const starters = [0, 1, 2, 3, 4];
    for (let p = 0; p < n; p++) {
      const id = starters.splice(rnd(starters.length), 1)[0];
      const board = {};
      START_CELLS.forEach(([q, r], j) => {
        board[key(q, r)] = { id: START_ID + id * 3 + j, rot: STARTERS[id][j].rot, token: null };
      });
      s.players.push({ board, drops: 0, turns: 0, out: false });
    }
    for (let i = 0; i < ROW; i++) s.row.tiles.push(drawTile(s, rnd));
    for (let i = 0; i < ROW; i++) s.row.tokens.push(drawToken(s, rnd));
    s.auto = settle(s, rnd);
    emptyAside(s);
    s.turn = rnd(n);
    return s;
  }

  const slot = i => Number.isInteger(i) && i >= 0 && i < ROW;
  const frontier = board => {
    const out = new Set();
    for (const k in board) for (const m of around(k)) if (!board[m]) out.add(m);
    return [...out];
  };
  const accepts = (cell, animal) => !!cell && cell.token === null && tile(cell.id).animals.includes(animal);

  // Возвращает причину отказа или null. Интерфейс и редьюсер пользуются одной проверкой.
  function illegal(s, seat, a) {
    if (!s || s.over) return 'over';
    if (seat !== s.turn) return 'turn';
    const p = s.players[seat];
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
      if (!Number.isInteger(a.rot) || a.rot < 0 || a.rot > 5) return 'rot';
      if (typeof a.at !== 'string' || !/^-?\d{1,2},-?\d{1,2}$/.test(a.at) || key(...parse(a.at)) !== a.at) return 'cell';
      if (p.board[a.at] || !around(a.at).some(k => p.board[k])) return 'cell';
      if (a.put !== null) {
        const animal = s.row.tokens[a.token];
        const target = a.put === a.at ? { id: s.row.tiles[a.tile], token: null }
          : typeof a.put === 'string' && Object.prototype.hasOwnProperty.call(p.board, a.put) ? p.board[a.put] : null;
        if (!accepts(target, animal)) return 'put';
      }
      return null;
    }
    return 'action';
  }

  function nextSeat(s) {
    for (let i = 1; i <= s.n; i++) {
      const seat = (s.turn + i) % s.n;
      if (!s.players[seat].out && s.players[seat].turns < TURNS) return seat;
    }
    return -1;
  }
  function passTurn(s) {
    s.culled = false;
    const seat = nextSeat(s);
    if (seat < 0) s.over = true; else s.turn = seat;
  }

  function reduce(prev, ev) {
    const a = ev && ev.action;
    if (!a || typeof a !== 'object') return prev;

    if (a.t === 'start') {
      if (ev.seat !== 0 || (prev && !prev.over)) return prev;
      return start(ev) || prev;
    }

    if (a.t === 'drop') { // партия продолжается без того, кто долго не ходит
      if (!prev || prev.over || prev.solo || ev.seat === prev.turn || !prev.players[ev.seat] ||
        prev.players[ev.seat].out || ev.at - prev.at < DROP_AFTER_MS) return prev;
      const s = structuredClone(prev);
      s.players[s.turn].out = true;
      s.last = { seat: s.turn, t: 'drop' };
      s.at = ev.at; s.moves++;
      emptyAside(s);
      if (s.players.filter(p => !p.out).length < 2) s.over = true; else passTurn(s);
      return s;
    }

    if (illegal(prev, ev.seat, a)) return prev;
    const s = structuredClone(prev), p = s.players[ev.seat], rnd = rng(ev.seed);
    s.at = ev.at; s.moves++; s.auto = 0;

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
    p.board[a.at] = { id, rot: a.rot, token: null };
    if (a.put === null) s.bag[animal]++;
    else {
      p.board[a.put].token = animal;
      if (tile(p.board[a.put].id).key) p.drops++;
    }
    p.turns++;
    s.last = { seat: ev.seat, t: 'turn', at: a.at, put: a.put, animal, tile: id };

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

  function scoreHyrax(cells, card) {
    const g = groups(cells).map(x => x.length), count = n => g.filter(x => x === n).length;
    if (card === 'A') return step(T.hyraxA, count(2));
    if (card === 'B') return count(3) * 10;
    if (card === 'C') return sum(g.map(n => T.hyraxC[n - 1] || 0)) + (count(1) && count(2) && count(3) ? 3 : 0);
    return sum(g.map(n => T.hyraxD[n - 1] || 0));
  }

  function scoreIbex(cells, card) {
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
      else if (g.length >= TURTLE_D_MIN) {
        const guests = new Set(g.flatMap(around).filter(k => board[k] && board[k].token !== null && board[k].token !== TURTLE));
        total += g.length + guests.size;
      }
    }
    return total;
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
    const idx = new Map(cells.map((c, i) => [c, i]));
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

  function areas(board) { // самая большая область каждого ландшафта: список клеток
    return TERRAINS.map((_, t) => {
      const has = k => tile(board[k].id).terr.includes(t), seen = new Set();
      let best = [];
      for (const k in board) {
        if (seen.has(k) || !has(k)) continue;
        seen.add(k);
        const g = [k];
        for (let i = 0; i < g.length; i++) around(g[i]).forEach((m, d) => {
          if (!board[m] || seen.has(m)) return;
          if (sideTerrain(board[g[i]].id, board[g[i]].rot, d) !== t) return;
          if (sideTerrain(board[m].id, board[m].rot, (d + 3) % 6) !== t) return;
          seen.add(m); g.push(m);
        });
        if (g.length > best.length) best = g;
      }
      return best;
    });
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
      return { seat, out: p.out, animals, areas: areas(p.board).map(a => a.length), bonus: [0, 0, 0, 0, 0], drops: p.drops };
    });
    const active = rows.filter(r => !r.out);
    for (let t = 0; t < 5; t++) {
      if (s.solo) rows[0].bonus[t] = rows[0].areas[t] >= SOLO_AREA ? 2 : 0;
      else if (s.mode !== 'family') majority(active.map(r => r.areas[t])).forEach((b, i) => { active[i].bonus[t] = b; });
    }
    for (const r of rows) r.total = sum(r.animals) + sum(r.areas) + sum(r.bonus) + r.drops;
    const rank = r => r.total * 1000 + r.drops;
    const top = Math.max(...active.map(rank));
    return { rows, winners: active.filter(r => rank(r) === top).map(r => r.seat) };
  }

  const api = {
    TERRAINS, ANIMALS, TILES, STARTERS, TURNS, DROP_AFTER_MS, DIRS, TABLES, MODES, LETTERS,
    key, parse, around, tile, sideTerrain, frontier, accepts, tripleSlots,
    reduce, illegal, replay: events => events.reduce(reduce, null),
    score, animalScores, areas, majority, groups, sights, rng,
  };
  if (typeof module !== 'undefined') module.exports = api;
  root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
