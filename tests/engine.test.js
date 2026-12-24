// Запуск: node --test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine.js');
const eq = (a, b, m) => assert.deepEqual(a, b, m);

/* Поле из строки: "h0,0 i1,0" — буква животного и клетка. Буква «.» ставит пустой тайл. */
const L = { h: 0, i: 1, t: 2, v: 3, o: 4, '.': null };
const B = str => Object.fromEntries(str.trim().split(/\s+/).map(x => [x.slice(1), { id: 0, rot: 0, token: L[x[0]] }]));
const sc = (animal, card, str) => E.animalScores(B(str), 'cards', Array(5).fill(card))[L[animal]];
const line = (a, n, q = 0, r = 0) => Array.from({ length: n }, (_, i) => `${a}${q + i},${r}`).join(' ');

test('состав тайлов базы', () => {
  const base = E.TILES.slice(0, E.BASE_TILES);
  eq(base.length, 85);
  eq(base.filter(t => t.key).length, 25);
  const combo = {}, animal = [0, 0, 0, 0, 0], sets = new Set();
  for (const t of base) {
    combo[t.terr] = (combo[t.terr] || 0) + 1;
    t.animals.forEach(a => animal[a]++);
    eq(new Set(t.animals).size, t.animals.length);
    sets.add(t.terr + '|' + t.animals);
    assert.ok(t.key ? t.terr.length === 1 && t.animals.length === 1 : t.terr.length === 2 && [2, 3].includes(t.animals.length));
  }
  eq(sets.size, 85, 'повторов нет');
  eq(Object.values(combo).sort(), [...Array(5).fill(5), ...Array(10).fill(6)]);
  eq(animal, Array(5).fill(35));
  for (const s of E.STARTERS) {
    eq(s.flatMap(c => c.terr).sort(), [0, 1, 2, 3, 4]);
    eq(new Set(s.flatMap(c => c.animals)).size, 5);
    eq(s.filter(c => c.key).length, 1);
  }
});

test('даман', () => {
  const pairs = n => Array.from({ length: n }, (_, i) => line('h', 2, 0, i * 2)).join(' ');
  eq([1, 2, 3, 4, 5].map(n => sc('h', 'A', pairs(n))), [4, 11, 19, 27, 27]);
  eq(sc('h', 'A', line('h', 3)), 0);
  eq(sc('h', 'B', line('h', 3) + ' ' + line('h', 3, 0, 3) + ' h9,9'), 20);
  eq(sc('h', 'B', line('h', 4)), 0);
  eq(sc('h', 'C', 'h0,0'), 2);
  eq(sc('h', 'C', `h0,0 ${line('h', 2, 0, 2)} ${line('h', 3, 0, 4)}`), 2 + 5 + 8 + 3);
  eq(sc('h', 'C', line('h', 4)), 0);
  eq(sc('h', 'D', `h0,0 ${line('h', 2, 0, 2)} ${line('h', 3, 0, 4)} ${line('h', 4, 0, 6)}`), 0 + 5 + 8 + 13);
});

test('козерог', () => {
  eq([1, 2, 3, 4, 5, 8].map(n => sc('i', 'A', line('i', n))), [2, 5, 9, 13, 15, 26]);
  eq(sc('i', 'A', 'i0,0 i1,0 i0,1'), 7, 'угол из трёх: пара и одиночка');
  eq(sc('i', 'A', 'i0,0 i0,1 i0,2 i0,3'), 13, 'другое направление');
  eq(sc('i', 'A', 'i0,0 i-1,1 i-2,2'), 9, 'третье направление');
  eq(sc('i', 'B', 'i0,0'), 2);
  eq(sc('i', 'B', 'i0,0 i1,0'), 5);
  eq(sc('i', 'B', 'i0,0 i1,0 i0,1'), 9, 'треугольник');
  eq(sc('i', 'B', 'i0,0 i1,0 i0,1 i1,-1'), 13, 'ромб');
  eq(sc('i', 'B', line('i', 3)), 7, 'прямая не треугольник');
  eq([1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => sc('i', 'C', line('i', n))), [2, 4, 7, 10, 14, 18, 23, 28, 28]);
  const ring = E.around('0,0').map(k => 'i' + k);
  eq([1, 2, 3, 4, 5, 6].map(n => sc('i', 'D', ring.slice(0, n).join(' '))), [2, 5, 8, 12, 16, 21]);
  eq(sc('i', 'D', line('i', 3)), 7, 'прямая не дуга');
});

test('черепаха', () => {
  eq([1, 2, 3, 4, 5, 6, 7, 8].map(n => sc('t', 'A', line('t', n))), [2, 5, 8, 12, 16, 20, 25, 25]);
  eq([1, 2, 3, 4, 5, 6].map(n => sc('t', 'B', line('t', n))), [2, 4, 9, 11, 17, 17]);
  eq([1, 2, 3, 4, 5, 6].map(n => sc('t', 'C', line('t', n))), [0, 0, 10, 12, 15, 15]);
  eq(sc('t', 'A', 't0,0 t1,0 t0,1'), 8, 'треугольник допустим');
  eq(sc('t', 'A', 't0,0 t1,0 t2,0 t1,1 t1,2'), 0, 'развилка ломает цепочку');
  eq(sc('t', 'A', 't0,0 t1,0 t0,1 t1,-1'), 0, 'ромб не цепочка');
  eq(sc('t', 'D', 't0,0 t1,0 t2,0 h0,1 i3,0 .1,1 v6,6'), 5, 'три черепахи и два соседа, общий сосед один раз');
  eq(sc('t', 'D', 't0,0 t1,0 h0,1 i2,0'), 0, 'цепочка короче трёх не считается');
  eq(sc('t', 'D', 't0,0 t1,0 t0,1 h1,1'), 4, 'треугольник допустим');
  eq(sc('t', 'D', 't0,0 t1,0 t2,0 t1,1 t1,2 h3,0'), 0, 'развилка ломает цепочку');
});

test('сип', () => {
  const far = n => Array.from({ length: n }, (_, i) => `v${i * 2},0`).join(' ');
  eq([1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => sc('v', 'A', far(n))), [2, 5, 8, 11, 14, 18, 22, 26, 26]);
  eq(sc('v', 'A', 'v0,0 v1,0 v5,0'), 2);
  eq([1, 2, 3, 4, 5, 6, 7, 8].map(n => sc('v', 'B', far(n))), [0, 5, 9, 12, 16, 20, 24, 28]);
  eq(sc('v', 'B', 'v0,0 v1,0 v3,0'), 0, 'обзор есть, но без соседей только один');
  eq(sc('v', 'C', 'v0,0 v2,0 v4,0'), 6, 'средний перекрывает крайних');
  eq(sc('v', 'C', 'v0,0 v2,0 v0,2'), 9, 'треугольник: три линии');
  eq(sc('v', 'C', 'v0,0 v1,0'), 0, 'соседи не считаются линией');
  eq(sc('v', 'C', 'v0,0 v1,1'), 0, 'не на прямой');
  eq(sc('v', 'D', 'v0,0 h1,0 v2,0'), 4);
  eq(sc('v', 'D', 'v0,0 h1,0 i2,0 h3,0 v4,0'), 7, 'два вида, повтор не считается');
  eq(sc('v', 'D', 'v0,0 h1,0 i2,0 t3,0 o4,0 v5,0'), 9);
  eq(sc('v', 'D', 'v0,0 h1,0 v2,0 h3,0 i4,0 v5,0'), 7, 'сип только в одной паре, берётся лучшая');
  eq(sc('v', 'D', 'v0,0 .1,0 v2,0'), 0);
});

test('удод', () => {
  const n = E.around('0,0');
  const at = s => 'o0,0 ' + [...s].map((a, i) => a + n[i]).join(' ');
  eq(sc('o', 'A', at('hitvo')), 5 + 2, 'второй удод видит первого и сипа');
  eq(sc('o', 'A', at('hhh')), 1);
  eq(sc('o', 'A', 'o0,0'), 0);
  eq([at('hh'), at('hhii'), at('hhiitt'), at('hit')].map(x => sc('o', 'B', x)), [3, 5, 7, 0]);
  eq(sc('o', 'C', at('hhhiit')), 3);
  eq(sc('o', 'C', at('hhhhhh')), 6);
  eq(sc('o', 'D', 'o0,0 o1,0 h0,1 h1,1'), 5);
  eq(sc('o', 'D', 'o0,0 o1,0 h0,1 h1,1 i2,0 i2,-1 t1,-1 t0,-1 v-1,0 v-1,1'), 11, 'все восемь клеток');
  eq(sc('o', 'D', 'o0,0 h1,0 h0,1'), 0, 'одиночка без пары');
  eq(sc('o', 'D', 'o0,0 o1,0 o2,0 h0,1 h1,1'), 5, 'удод только в одной паре');
});

test('упрощённые режимы', () => {
  const s = [1, 2, 3, 4, 6].map(n => line('h', n));
  eq(s.map(x => E.animalScores(B(x), 'family')[0]), [2, 5, 9, 9, 9]);
  eq(s.map(x => E.animalScores(B(x), 'middle')[0]), [0, 5, 8, 12, 12]);
});

test('первенство по областям', () => {
  const m = E.majority;
  eq(m([5, 3]), [2, 0]); eq(m([4, 4]), [1, 1]);
  eq(m([5, 3, 2]), [3, 1, 0]); eq(m([5, 3, 3]), [3, 0, 0]); eq(m([5, 5, 3]), [2, 2, 0]);
  eq(m([4, 4, 4]), [1, 1, 1]); eq(m([4, 4, 4, 4]), [1, 1, 1, 1]); eq(m([4, 4, 4, 2]), [1, 1, 1, 0]);
  eq(m([6, 5, 4, 3]), [3, 1, 0, 0]); eq(m([5, 5, 3, 2]), [2, 2, 0, 0]);
});

test('области: стык сторон и повороты', () => {
  const dbl = E.TILES.findIndex(t => t.terr[0] === 0 && t.terr[1] === 1); // Негев на сторонах rot..rot+2
  const negev = 0;
  const size = (rot, side) => {
    const [q, r] = E.DIRS[side];
    return E.areas({ '0,0': { id: dbl, rot, token: null }, [E.key(q, r)]: { id: negev, rot: 0, token: null } })[0].length;
  };
  for (let rot = 0; rot < 6; rot++) for (let side = 0; side < 6; side++) {
    eq(size(rot, side), (side - rot + 6) % 6 < 3 ? 2 : 1, `rot ${rot} side ${side}`);
  }
});

/* ---------- Независимая проверка перебора разбиений ---------- */
test('лучшее разбиение совпадает с полным перебором', () => {
  const rnd = E.rng('partition');
  const setKey = a => [...a].sort().join('|');
  const shape = { // распознаём фигуру по набору клеток, а не строим, как движок
    A: g => {
      if (g.length > 4) return 0;
      const p = g.map(E.parse).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      if (g.length > 1) {
        const d = [p[1][0] - p[0][0], p[1][1] - p[0][1]];
        if (!E.DIRS.some(x => x[0] === d[0] && x[1] === d[1])) return 0;
        for (let i = 1; i < p.length; i++) if (p[i][0] - p[i - 1][0] !== d[0] || p[i][1] - p[i - 1][1] !== d[1]) return 0;
      }
      return [2, 5, 9, 13][g.length - 1];
    },
    B: g => {
      let e = 0;
      g.forEach((a, i) => g.slice(i + 1).forEach(b => { if (E.around(a).includes(b)) e++; }));
      return { '1,0': 2, '2,1': 5, '3,3': 9, '4,5': 13 }[g.length + ',' + e] || 0;
    },
    D: g => {
      if (g.length > 6) return 0;
      const ok = g.length === 1 || [...new Set(g.flatMap(E.around))].some(c => {
        const r = E.around(c); return g.every(x => r.includes(x));
      }) && E.groups(g).length === 1;
      return ok ? [2, 5, 8, 12, 16, 21][g.length - 1] : 0;
    },
  };
  const brute = (cells, f) => { // все разбиения множества
    if (!cells.length) return 0;
    const [h, ...rest] = cells;
    let best = 0;
    for (let m = 0; m < 1 << rest.length; m++) {
      const g = [h, ...rest.filter((_, i) => m >> i & 1)], v = f(g);
      if (v || g.length === 1) best = Math.max(best, v + brute(rest.filter((_, i) => !(m >> i & 1)), f));
    }
    return best;
  };
  for (let n = 0; n < 60; n++) {
    const cells = ['0,0'];
    while (cells.length < 8) {
      const f = [...new Set(cells.flatMap(E.around))].filter(k => !cells.includes(k));
      cells.push(f[rnd(f.length)]);
    }
    for (const card of 'ABD') eq(sc('i', card, cells.map(k => 'i' + k).join(' ')), brute(cells, shape[card]), card + ' ' + setKey(cells));
  }
});

test('худший случай подсчёта считается быстро', () => {
  const blob = [];
  for (let q = 0; q < 5; q++) for (let r = 0; r < 4; r++) blob.push(`${q},${r}`);
  for (const [a, c] of ['iA', 'iB', 'iD', 'oD', 'vD']) {
    const t = Date.now();
    sc(a, c, blob.map(k => a + k).join(' '));
    assert.ok(Date.now() - t < 400, `${a}${c}: ${Date.now() - t} мс`);
  }
});

/* ---------- Ход партии ---------- */
let clock = 1e12;
const ev = (seat, action, seed) => ({ seat, action, seed: String(seed), at: clock += 1000 });
const begin = (players, seed, extra = {}) => E.reduce(null, ev(0, { t: 'start', players, mode: 'cards', ...extra }, seed));
const tokensIn = s => s.bag.reduce((a, b) => a + b) + s.aside.reduce((a, b) => a + b) + s.row.tokens.filter(x => x !== null).length +
  s.players.reduce((n, p) => n + Object.values(p.board).filter(c => c.token !== null).length, 0);

function randomMove(s, rnd) {
  const p = s.players[s.turn];
  if (!s.culled && E.tripleSlots(s.row.tokens) && rnd(2)) return { t: 'cull' };
  if (p.drops && !rnd(6)) return { t: 'wipe', slots: [0, 1, 2, 3].filter((x, i) => i === 0 || rnd(2)) };
  const tile = rnd(4), token = p.drops && !rnd(4) ? rnd(4) : tile;
  const f = E.frontier(p.board), at = f[rnd(f.length)], animal = s.row.tokens[token];
  const spots = Object.keys(p.board).filter(k => E.accepts(p.board[k], animal));
  if (E.tile(s.row.tiles[tile]).animals.includes(animal)) spots.push(at);
  return { t: 'turn', tile, token, at, rot: rnd(6), put: spots.length && rnd(12) ? spots[rnd(spots.length)] : null };
}

test('полные партии: 20 ходов, сохранение фишек и тайлов, повтор журнала', () => {
  for (let players = 1; players <= 4; players++) for (let g = 0; g < 60; g++) {
    const rnd = E.rng(`play${players}-${g}`), log = [];
    const push = e => { log.push(e); return e; };
    const mode = g % 6 === 4 ? 'family' : g % 6 === 5 ? 'middle' : 'cards';
    let s = E.reduce(null, push(ev(0, { t: 'start', players, mode }, `s${players}-${g}`)));
    eq(s.left + 4, players === 1 ? 43 : players * 20 + 3);
    let removed = 0;
    while (!s.over) {
      const a = randomMove(s, rnd), seat = s.turn;
      eq(E.illegal(s, seat, a), null);
      const n = E.reduce(s, push(ev(seat, a, rnd(1e9))));
      assert.notEqual(n, s);
      if (players === 1 && a.t === 'turn') removed++;
      eq(tokensIn(n) + removed, 100);
      if (!n.over) {
        assert.ok(new Set(n.row.tokens).size > 1, 'четыре одинаковые не остаются');
        eq(n.row.tiles.filter(x => x !== null).length, 4);
        if (a.t === 'turn') eq(n.aside, [0, 0, 0, 0, 0]);
        const used = [...n.pool, ...n.row.tiles, ...n.players.flatMap(p => Object.values(p.board).map(c => c.id).filter(id => id < 100))];
        eq(new Set(used).size, used.length, 'тайл не раздваивается');
      }
      s = n;
      assert.ok(log.length < 600);
    }
    eq(s.players.map(p => p.turns), Array(players).fill(20));
    for (const p of s.players) eq(Object.keys(p.board).length, 23);
    eq(s.left, players === 1 ? 1 : 0);
    const r = E.score(s);
    assert.ok(r.winners.length && r.rows.every(x => Number.isInteger(x.total) && x.total > 0));
    eq(E.replay(log), s, 'журнал даёт то же состояние');
  }
});

test('запрещённые действия ничего не меняют', () => {
  const s = begin(2, 'x'), me = s.turn, no = (seat, a) => assert.equal(E.reduce(s, ev(seat, a, 1)), s, JSON.stringify(a));
  const f = E.frontier(s.players[me].board)[0], ok = { t: 'turn', tile: 0, token: 0, at: f, rot: 0, put: null };
  assert.notEqual(E.reduce(s, ev(me, ok, 1)), s);
  no(1 - me, ok);
  no(me, { ...ok, token: 1 });
  no(me, { ...ok, at: '0,0' }); no(me, { ...ok, at: '9,9' }); no(me, { ...ok, at: '__proto__' });
  no(me, { ...ok, rot: 6 }); no(me, { ...ok, rot: 1.5 }); no(me, { ...ok, tile: 4 });
  no(me, { ...ok, put: '9,9' }); no(me, { ...ok, put: 'constructor' }); no(me, { ...ok, put: undefined });
  no(me, { t: 'wipe', slots: [0] }); no(me, { t: 'zzz' }); no(me, null); no(me, 5);
  no(0, { t: 'start', players: 2, mode: 'cards' });
  assert.equal(E.reduce(null, ev(1, { t: 'start', players: 2, mode: 'cards' }, 1)), null);
  assert.equal(E.reduce(null, ev(0, { t: 'start', players: 7, mode: 'cards' }, 1)), null);
});

test('бесплатная замена один раз за ход, платная тратит каплю', () => {
  let s = begin(2, 'c');
  s = structuredClone(s);
  const back = s.row.tokens; back.forEach(a => s.bag[a]++);
  s.row.tokens = [0, 0, 0, 1]; s.bag[0] -= 3; s.bag[1]--;
  const me = s.turn;
  assert.equal(E.reduce(s, ev(me, { t: 'wipe', slots: [3] }, 1)), s, 'без капель нельзя');
  const a = E.reduce(s, ev(me, { t: 'cull' }, 1));
  eq([a.culled, a.turn, a.row.tokens[3], tokensIn(a)], [true, me, 1, 100]);
  a.row.tokens = [2, 2, 2, 1];
  assert.equal(E.reduce(a, ev(me, { t: 'cull' }, 2)), a);
  a.players[me].drops = 2;
  const b = E.reduce(a, ev(me, { t: 'wipe', slots: [0, 2] }, 2));
  eq([b.players[me].drops, b.row.tokens[1], b.row.tokens[3]], [1, 2, 1]);
});

test('капля за ключевой тайл, в том числе на старте', () => {
  let s = structuredClone(begin(2, 'k'));
  const p = s.players[s.turn], need = E.tile(p.board['0,0'].id).animals[0];
  s.row.tokens[2] = need;
  const n = E.reduce(s, ev(s.turn, { t: 'turn', tile: 2, token: 2, at: E.frontier(p.board)[0], rot: 0, put: '0,0' }, 1));
  eq(n.players[s.turn].drops, 1);
});

test('партия продолжается без пропавшего игрока', () => {
  let s = begin(3, 'd');
  const gone = s.turn, other = (gone + 1) % 3;
  assert.equal(E.reduce(s, ev(other, { t: 'drop' }, 1)), s, 'рано');
  clock += E.DROP_AFTER_MS;
  assert.equal(E.reduce(s, ev(gone, { t: 'drop' }, 1)), s, 'себя нельзя');
  s = E.reduce(s, ev(other, { t: 'drop' }, 1));
  eq([s.players[gone].out, s.turn], [true, other]);
  const rnd = E.rng('dd');
  while (!s.over) { s = E.reduce(s, ev(s.turn, randomMove(s, rnd), rnd(1e9))); assert.ok(!s.players[s.turn].out || s.over); }
  eq(s.players.filter(p => !p.out).map(p => p.turns), [20, 20]);
  assert.ok(!E.score(s).winners.includes(gone));
});

test('соло: бонус за область от 7 тайлов и сдвиг ряда', () => {
  const s = begin(1, 'solo'), f = E.frontier(s.players[0].board)[0];
  const n = E.reduce(s, ev(0, { t: 'turn', tile: 1, token: 1, at: f, rot: 0, put: null }, 5));
  eq(n.row.tiles.slice(2), [s.row.tiles[0], s.row.tiles[2]]);
  if (!n.auto) eq(n.row.tokens.slice(2), [s.row.tokens[0], s.row.tokens[2]]);
  eq(n.left, s.left - 2);
});
