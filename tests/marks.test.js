// Дополнение «Вехи». Запуск: node --test tests/*.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine.js');
const eq = (a, b, m) => assert.deepEqual(a, b, m);

/*
 * Поле из строки «h0,0@1 .2,0»: буква животного, клетка, после @ ландшафт ключевого тайла.
 * Без @ стоит тайл Негева. Буква «.» — тайл без фишки, «#» — тайл с вехой.
 */
const L = { h: 0, i: 1, t: 2, v: 3, o: 4, '.': null, '#': null };
const keyTile = t => E.TILES.findIndex(x => x.key && x.terr[0] === t);
const B = str => Object.fromEntries(str.trim().split(/\s+/).map(x => {
  const [, l, k, t] = /^(.)([^@]+)(?:@(\d))?$/.exec(x);
  const cell = { id: keyTile(+(t || 0)), rot: 0, token: L[l] };
  if (l === '#') cell.mark = +(t || 0);
  return [k, cell];
}));
const sc = (a, card, str) => E.animalScores(B(str), 'cards', Array(5).fill(card))[L[a]];
const line = (a, n, q = 0, r = 0, t = '') => Array.from({ length: n }, (_, i) => `${a}${q + i},${r}${t}`).join(' ');
const ring = E.around('0,0');

test('добавка тайлов, стартовых тайлов и фишек', () => {
  const extra = E.poolOf(2).slice(E.BASE_TILES).map(E.tile), keys = extra.filter(t => t.key), doubles = extra.filter(t => !t.key);
  eq([E.poolOf(2).length, keys.length, doubles.length], [130, 15, 30]);
  const times = list => Object.values(list.reduce((n, x) => ({ ...n, [x]: (n[x] || 0) + 1 }), {}));
  assert.ok(keys.every(t => t.terr.length === 3 && t.animals.length === 1), 'со звездой: три ландшафта, одно животное');
  eq(times(keys.flatMap(t => t.animals)), Array(5).fill(3), 'каждое животное на трёх');
  eq(times(keys.flatMap(t => t.terr)), Array(5).fill(9), 'каждый ландшафт на девяти');
  eq(times(keys.map(t => [...t.terr].sort())).length, 10, 'встречаются все сочетания трёх ландшафтов');
  // тайлы различны, даже если их повернуть
  const turned = t => t.sides.map((_, r) => t.sides.map((_, i) => t.sides[(i + r) % 6]).join('')).sort()[0] + '|' + t.animals;
  eq(new Set(extra.map(turned)).size, 45, 'одинаковых тайлов нет');
  eq(times(doubles.map(t => t.split.join('+'))), [10, 10, 10], 'ровных 3+3, неравных 4+2 и 2+4 поровну');
  eq(times(doubles.map(t => t.terr)), Array(10).fill(3), 'по три на пару ландшафтов');
  eq(times(doubles.flatMap(t => t.sides)), Array(5).fill(36), 'сторон каждого ландшафта поровну');
  eq(new Set(times(doubles.flatMap(t => t.animals))).size, 1, 'животные распределены поровну');
  for (const t of E.TILES) { eq(t.sides.length, 6); eq([...new Set(t.sides)], t.terr); }
  eq(E.STARTERS.length, 10);
  eq(new Set(E.STARTERS.map(s => JSON.stringify(s.map(c => [c.terr, c.animals])))).size, 10);
});

const three = E.TILES.findIndex(t => t.terr.join() === '0,1,2'); // Негев, Кармель, Хермон по две стороны

test('тайл с тремя ландшафтами: области, веха, звезда', () => {
  eq([0, 1, 2, 3, 4, 5].map(d => E.sideTerrain(three, 0, d)), [0, 0, 1, 1, 2, 2]);
  eq([0, 1, 2, 3, 4, 5].map(d => E.sideTerrain(three, 1, d)), [2, 0, 0, 1, 1, 2], 'поворот сдвигает стороны');
  // четыре тайла Негева у стороны 0, четыре Кармеля у стороны 2, четыре Хермона у стороны 4
  const [a, , b, , c] = ring, board = { '0,0': { id: three, rot: 0, token: null } };
  [[a, 0, 0], [b, 1, 2], [c, 2, 4]].forEach(([k, t, d]) => {
    const [q, r] = E.parse(k);
    for (let i = 0; i < 4; i++) board[E.key(q * (i + 1), r * (i + 1))] = { id: keyTile(t), rot: 0, token: null };
  });
  eq(E.areas(board).map(g => g.length), [5, 5, 5, 0, 0], 'входит сразу в три области');
  eq(E.markable(board, '0,0', Array(5).fill(null)), [0, 1, 2], 'можно выбрать любую из трёх вех');
  eq(E.markable(board, '0,0', [null, 'A', null, null, null]), [0, 2]);
  eq(E.markable({ ...board, '0,0': { id: three, rot: 3, token: null } }, '0,0', Array(5).fill(null)), [], 'повернули не той стороной: ничего не соединилось');
  board['0,0'].token = E.tile(three).animals[0];
  for (const t of [0, 1, 2]) eq([E.markScore(board, t, 'ABCDE'[board['0,0'].token]), E.markScore(board, t, 'F')], [1, 1], 'животное и звезда считаются для каждого из трёх');
  eq(E.markScore(board, 3, 'F'), 0);
});

test('неравный двойной тайл соединяется четырьмя сторонами и двумя', () => {
  const id = E.TILES.findIndex(t => t.split.join() === '4,2' && t.terr.join() === '0,1');
  const joined = t => ring.filter((k, d) => E.areas({ '0,0': { id, rot: 0, token: null }, [k]: { id: keyTile(t), rot: 0, token: null } })[t].length === 2).length;
  eq([joined(0), joined(1), joined(2)], [4, 2, 0]);
});

test('партия, начатая на прежней добавке, доигрывается на ней', () => {
  const was = E.reduce(null, { seat: 0, action: { t: 'start', players: 3, mode: 'cards', add: true }, seed: 's', at: 1 });
  const now = E.reduce(null, { seat: 0, action: { t: 'start', players: 3, mode: 'cards', add: true, set: 2 }, seed: 's', at: 1 });
  const seen = s => [...s.pool, ...s.row.tiles, ...s.keys, ...s.sure];
  assert.ok(seen(was).every(id => id < 130) && seen(was).length === 130);
  assert.ok(seen(now).every(id => id < 85 || id >= 130) && seen(now).length === 130);
});

/* ---------- Новые цели ---------- */

test('даман E, F, G', () => {
  eq(sc('h', 'E', 'h0,0'), 3);
  eq(sc('h', 'E', 'h0,0 ' + ring.map(k => '.' + k).join(' ')), 0, 'пустых мест рядом нет');
  eq(sc('h', 'E', 'h0,0 ' + ring.slice(1).map(k => 'i' + k).join(' ')), 3, 'одно пустое место');
  eq(sc('h', 'E', 'h0,0 h1,0 h5,5'), 3, 'соседние не считаются');
  const trio = 'h0,0 h1,0 h0,1 ';
  eq(sc('h', 'F', trio + 'i2,0 t-1,0 v0,-1 o1,1'), 12);
  eq(sc('h', 'F', trio + 'i2,0 t-1,0 v0,-1 i1,1'), 0, 'не хватает удода');
  eq(sc('h', 'F', 'h0,0 h1,0 i2,0 t-1,0 v0,-1 o1,1'), 0, 'двое мало');
  eq(sc('h', 'F', trio + 'h2,0 i3,0 t-1,0 v0,-1 o1,1'), 12, 'четверо тоже группа');
  eq(sc('h', 'G', 'h0,0@1 h1,0'), 5);
  eq(sc('h', 'G', 'h0,0 h1,0'), 0, 'Кармеля нет');
  eq(sc('h', 'G', 'h0,0@1 h1,0 h2,0'), 0, 'трое не пара');
  const pairs = n => Array.from({ length: n }, (_, i) => `h0,${i * 2}@1 h1,${i * 2}`).join(' ');
  eq([1, 2, 3, 4, 5].map(n => sc('h', 'G', pairs(n))), [5, 12, 20, 29, 29]);
});

test('козерог E, F, G', () => {
  const arc = 'i1,0 i1,-1 i0,-1';
  eq(sc('i', 'E', arc), 10);
  eq(sc('i', 'E', line('i', 3)), 0, 'прямая не дуга');
  eq(sc('i', 'E', 'i0,0 i1,0 i0,1'), 0, 'треугольник не дуга');
  eq(sc('i', 'E', ring.map(k => 'i' + k).join(' ')), 20, 'кольцо из шести: две дуги');
  eq(sc('i', 'E', ring.slice(0, 5).map(k => 'i' + k).join(' ')), 10, 'каждый только в одной');
  eq(sc('i', 'F', 'i0,0 i1,0 i0,1'), 13);
  eq(sc('i', 'F', 'i0,0 i1,0 i0,1 t2,0 h-1,0 .0,-1'), 11, 'минус два соседа');
  eq(sc('i', 'F', 'i0,0 i1,0 i0,1 i2,0'), 12, 'чужой козерог тоже сосед');
  eq(sc('i', 'F', arc), 0);
  eq(sc('i', 'G', 'i0,0@4 i1,0 i0,1 i1,-1'), 15);
  eq(sc('i', 'G', 'i0,0 i1,0 i0,1 i1,-1'), 0, 'полей нет');
  eq(sc('i', 'G', line('i', 4, 0, 0, '@4')), 0, 'прямая не ромб');
});

test('черепаха E, F, G', () => {
  const zig = ['0,0', '1,0', '1,1', '2,1', '2,2', '3,2', '3,3'], mirror = ['0,0', '1,0', '2,-1', '3,-1', '4,-2', '5,-2', '6,-3'];
  const z = (l, n) => l.slice(0, n).map(k => 't' + k).join(' ');
  eq([1, 2, 3, 4, 5, 6, 7].map(n => sc('t', 'E', z(zig, n))), [2, 4, 8, 13, 18, 24, 24]);
  eq([3, 6].map(n => sc('t', 'E', z(mirror, n))), [8, 24], 'зеркальный вариант');
  eq(sc('t', 'E', line('t', 3)), 0, 'прямая не зигзаг');
  eq(sc('t', 'E', 't1,0 t1,-1 t0,-1 t-1,0'), 0, 'дуга не зигзаг');
  eq(sc('t', 'E', 't0,0 t1,0 t0,1'), 0, 'треугольник не зигзаг');
  eq(sc('t', 'E', z(zig, 4) + ' t1,2'), 0, 'развилка');
  // тот же зигзаг, повёрнутый во все шесть сторон
  for (let d = 0; d < 6; d++) for (const turn of [1, 5]) {
    let at = '0,0'; const cells = [at];
    for (let i = 0; i < 4; i++) { at = E.around(at)[i % 2 ? (d + turn) % 6 : d]; cells.push(at); }
    eq(sc('t', 'E', cells.map(k => 't' + k).join(' ')), 18, `направление ${d}/${turn}`);
  }
  eq(sc('t', 'F', 't0,0 t1,0 t2,0 h0,1 h2,-1 i3,0'), 3 + 4, 'три черепахи и два дамана');
  eq(sc('t', 'F', 't0,0 t1,0 h0,1'), 0, 'короче трёх');
  eq(sc('t', 'F', line('t', 9) + ' h0,1'), 7 + 2, 'длина не больше семи');
  eq(sc('t', 'F', 't0,0 t1,0 t2,0 t0,2 t1,2 t2,2 h0,1 h1,1'), (3 + 4) * 2, 'даман считается для обеих цепочек');
  eq([1, 2, 3, 4, 5, 6].map(n => sc('t', 'G', line('t', n))), [1, 3, 7, 10, 14, 14]);
  eq(sc('t', 'G', 't0,0@3 t1,0@3 t2,0'), 7 + 2);
});

test('сип E, F, G', () => {
  eq(sc('v', 'E', 'v0,0 .1,0 v3,0'), 7);
  eq(sc('v', 'E', 'v0,0 v2,0 v4,0'), 0, 'средний видит двоих, пары нет');
  eq(sc('v', 'E', 'v0,0 v2,0 v0,5 v3,5'), 0, 'сипы 0,0 и 0,5 видят по двое');
  eq(sc('v', 'E', 'v0,0 v2,0 v9,1 v9,4'), 14);
  eq(sc('v', 'E', 'v0,0 v1,0'), 0, 'вплотную не видят');
  eq(sc('v', 'F', 'v0,0 .1,0 o2,0'), 3);
  eq(sc('v', 'F', 'v0,0 o1,0'), 0, 'удод вплотную');
  eq(sc('v', 'F', 'v0,0 o1,0 o3,0'), 0, 'соседний закрывает дальнего');
  eq(sc('v', 'F', 'v0,0 v1,0 o3,0'), 3, 'второй сип закрывает обзор первому');
  eq(sc('v', 'F', 'v0,0 h1,0 o2,0'), 3, 'другие животные не мешают');
  const seers = n => ring.slice(0, n).map((_, i) => { const [q, r] = E.DIRS[i]; return `v${q * 2},${r * 2}`; }).join(' ') + ' o0,0';
  eq([1, 2, 3, 4, 5, 6].map(n => sc('v', 'F', seers(n))), [3, 6, 9, 13, 17, 21]);
  eq(sc('v', 'G', 'v0,0 .1,0@0 .2,0@1 .3,0@3 v4,0'), 6);
  eq(sc('v', 'G', 'v0,0@4 .1,0@0 .2,0@1 .3,0@1 v4,0@2'), 0, 'свои тайлы не в счёт');
  eq(sc('v', 'G', 'v0,0 .1,0@0 .2,0@1 .3,0@3 v4,0 .5,0@0 .6,0@1 .7,0@3 v8,0'), 6, 'сип только в одной паре');
});

test('удод E, F, G', () => {
  const near = n => 'o0,0 ' + ring.slice(0, n).map((k, i) => 'hitv'[i % 4] + k).join(' ');
  eq([0, 1, 2, 3, 4, 5, 6].map(n => n ? sc('o', 'E', near(n)) : sc('o', 'E', 'o0,0')), [0, 0, 0, 0, 2, 2, 4]);
  eq(sc('o', 'E', near(5) + ` #${ring[5]}`), 2, 'веха не животное');
  eq(sc('o', 'F', `o0,0 h${ring[0]} h${ring[1]} t${ring[2]}`), 3);
  eq(sc('o', 'F', `o0,0 h${ring[0]}`), 0);
  eq(sc('o', 'F', `o0,0 h${ring[0]} t${ring[1]} i${ring[2]}`), 0);
  eq(sc('o', 'F', `o0,0 h${ring[0]} o${ring[2]} `), 3, 'другой удод тоже вид');
  const lands = n => 'o0,0 ' + ring.slice(0, n).map((k, i) => `.${k}@${i % 5}`).join(' ');
  eq([1, 2, 3, 4, 5, 6].map(n => sc('o', 'G', lands(n))), [0, 1, 2, 3, 5, 5]);
  // двойной тайл касается удода только одной своей половиной
  const dbl = E.TILES.findIndex(t => t.terr[0] === 0 && t.terr[1] === 1);
  const b = r => ({ ...B('o0,0 .-1,0@2'), '1,0': { id: dbl, rot: r, token: null } });
  const g = r => E.animalScores(b(r), 'cards', Array(5).fill('G'))[4];
  for (let r = 0; r < 6; r++) eq(g(r), 1, 'всегда ровно два ландшафта');
});

/* ---------- Вехи ---------- */

test('карты вех', () => {
  const m = (t, c, str) => E.markScore(B(str), t, c);
  const five = 'h0,0@2 i1,0@2 t2,0@2 v3,0@2 o4,0@2 h6,0@2 h9,0@1';
  eq(['A', 'B', 'C', 'D', 'E'].map(c => m(2, c, five)), [2, 1, 1, 1, 1]);
  eq(m(3, 'C', line('t', 4, 0, 0, '@3')), 4, 'пример описания: четыре животных дают 4');
  eq([0, 1, 2, 3, 4, 5].map(n => m(0, 'F', (n ? line('h', n) + ' ' : '') + '.0,5 #1,5')), [0, 1, 3, 5, 7, 7]);
  eq(m(0, 'G', '.0,0 .2,0 .4,0 .6,0 .8,0'), 5, 'пример описания: пять областей дают 5');
  eq(m(0, 'H', '.0,0 .1,0 .3,0 .5,0 .6,0 .7,0'), 4, 'две области от двух тайлов');
  const lone = n => Array.from({ length: n }, (_, i) => `.${i * 2},0`).join(' ');
  eq([1, 2, 3, 4, 5, 6, 7].map(n => m(0, 'K', lone(n))), [5, 4, 3, 2, 1, 0, 0]);
  eq(['I', 'J', 'L'].map(c => m(0, c, '.0,0')), [0, 0, 3]);
  eq(['A', 'I', 'J'].map(E.markBoost), [0, 1, 2]);
});

test('прибавка I и J: очки области, первенство и порог соло', () => {
  const player = (str, marks) => ({ board: B(str), drops: 0, turns: 20, out: false, marks });
  const none = Array(5).fill(null), st = (...players) => ({ players, mode: 'cards', cards: Array(5).fill('A'), solo: players.length === 1 });
  const a = '.0,0 .1,0 .2,0 .3,0 .4,0', b = a + ' .5,0';
  let r = E.score(st(player(a, none), player(b, none))).rows;
  eq([r[0].areas[0], r[0].bonus[0], r[1].bonus[0]], [5, 0, 2]);
  r = E.score(st(player(a, ['J', null, null, null, null]), player(b, none))).rows;
  eq([r[0].areas[0], r[0].bonus[0], r[1].bonus[0], r[0].marks[0]], [7, 2, 0, 0]);
  r = E.score(st(player(a, ['I', null, null, null, null]), player(b, none))).rows;
  eq([r[0].areas[0], r[0].bonus[0], r[1].bonus[0]], [6, 1, 1], 'сравнялись');
  r = E.score(st(player(b, ['I', null, null, null, null]))).rows;
  eq([r[0].areas[0], r[0].bonus[0]], [7, 2]);
  r = E.score(st(player(a, ['L', null, null, null, null]), player(a, none)));
  eq(r.rows[0].total - r.rows[1].total, 3);
});

/* ---------- Ход партии ---------- */

let clock = 2e12;
const ev = (seat, action, seed) => ({ seat, action, seed: String(seed), at: clock += 1000 });
const begin = (players, seed, extra = {}) => E.reduce(null, ev(0, { t: 'start', players, mode: 'cards', add: true, set: 2, ...extra }, seed));
const chips = s => s.bag.reduce((a, b) => a + b) + s.aside.reduce((a, b) => a + b) + s.row.tokens.filter(x => x !== null).length +
  s.players.reduce((n, p) => n + p.spare.length + Object.values(p.board).filter(c => c.token !== null).length, 0);
const free = (p, animal) => Object.keys(p.board).filter(k => E.accepts(p.board[k], animal));

function placement(s, p, id, animal, rnd, keen) { // случайное место; keen — охотно ставить вехи
  const f = E.frontier(p.board);
  let at = f[rnd(f.length)], rot = rnd(6);
  if (keen) { // ищем место, где область дорастает до вехи или хотя бы растёт
    let best = -1;
    for (const k of f) for (let r = 0; r < (E.tile(id).terr.length === 1 ? 1 : 6); r++) {
      const b = { ...p.board, [k]: { id, rot: r, token: null } };
      const v = Math.max(...E.tile(id).terr.map(t => E.region(b, k, t).length + (p.marks[t] === null ? 0 : -9)));
      if (v > best) { best = v; at = k; rot = r; }
    }
  }
  const lands = E.markable({ ...p.board, [at]: { id, rot, token: null } }, at, p.marks);
  const mark = lands.length && rnd(8) ? { t: lands[rnd(lands.length)] } : null;
  if (mark) mark.c = s.open[mark.t][rnd(s.open[mark.t].length)];
  const spots = free(p, animal);
  if (!mark && E.tile(id).animals.includes(animal)) spots.push(at);
  return { at, rot, put: spots.length && rnd(12) ? spots[rnd(spots.length)] : null, mark };
}
function move(s, rnd, keen) {
  if (s.phase === 'keys') { const f = E.frontier(s.players[s.turn].board); return [s.turn, { t: 'key', i: rnd(s.keys.length), at: f[rnd(f.length)], rot: rnd(6) }]; }
  if (s.fast) for (let k = 0; k < s.n; k++) {
    const seat = (s.turn + k) % s.n, p = s.players[seat];
    if (!E.canSpare(s, seat) || rnd(3)) continue;
    if (p.drops && p.spare.length > 1 && !rnd(5)) return [seat, { t: 'trade', i: 0, j: 1 }];
    const i = rnd(p.spare.length);
    return [seat, { t: 'spare', i, ...placement(s, p, p.spare[i].tile, p.spare[i].token, rnd, keen) }];
  }
  const p = s.players[s.turn];
  if (!s.culled && E.tripleSlots(s.row.tokens) && rnd(2)) return [s.turn, { t: 'cull' }];
  if (p.drops && !rnd(8)) return [s.turn, { t: 'wipe', slots: [0, 2] }];
  const tile = rnd(4), token = p.drops && !rnd(4) ? rnd(4) : tile;
  return [s.turn, { t: 'turn', tile, token, ...placement(s, p, s.row.tiles[tile], s.row.tokens[token], rnd, keen) }];
}

test('подготовка: числа тайлов, карт и порядок выбора', () => {
  const total = { 1: 44, 2: 45, 3: 66, 4: 87, 5: 108, 6: 129 }, open = { 1: 2, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 };
  for (let n = 1; n <= 6; n++) for (let g = 0; g < 20; g++) {
    let s = begin(n, `prep${n}-${g}`);
    eq(s.left + 4 + n, total[n], 'тайлов в партии');
    eq(s.open.map(d => d.length), Array(5).fill(open[n]));
    for (const d of s.open) { eq(new Set(d).size, d.length); assert.ok(d.every(c => E.MARK_LETTERS.includes(c))); }
    eq(chips(s), 135);
    eq(s.keys.length, n); assert.ok(s.keys.every(id => E.tile(id).key));
    const seen = [];
    while (s.phase === 'keys') {
      seen.push(s.turn);
      const me = s.turn, f = E.frontier(s.players[me].board)[0];
      assert.equal(E.illegal(s, me, { t: 'turn', tile: 0, token: 0, at: f, rot: 0, put: null }), 'phase');
      if (n > 1) assert.equal(E.illegal(s, (me + 1) % n, { t: 'key', i: 0, at: f, rot: 0 }), 'turn');
      s = E.reduce(s, ev(me, { t: 'key', i: s.keys.length - 1, at: f, rot: 0 }, g));
    }
    eq(seen, Array.from({ length: n }, (_, i) => (s.first - 1 - i + 2 * n) % n), 'порядок обратный');
    eq([s.turn, s.keys.length], [s.first, 0]);
    assert.ok(s.players.every(p => Object.keys(p.board).length === 4 && p.drops === 0));
    assert.equal(E.illegal(s, s.turn, { t: 'key', i: 0, at: '0,0', rot: 0 }), 'phase');
  }
  assert.equal(E.reduce(null, ev(0, { t: 'start', players: 5, mode: 'cards' }, 1)).add, true, 'впятером дополнение включается само');
  assert.equal(begin(7, 1), null);
});

test('показанные тайлы точно возвращаются в стопку', () => {
  for (let g = 0; g < 30; g++) {
    let s = begin(1, 'sure' + g), sure = new Set(s.sure), rnd = E.rng('sure' + g);
    const drawn = new Set(s.row.tiles);
    while (!s.over) { s = E.reduce(s, ev(...move(s, rnd), rnd(1e9))); s.row.tiles.forEach(t => drawn.add(t)); }
    const lost = [...sure].filter(t => !drawn.has(t));
    assert.ok(lost.length <= s.left, 'не вышли только оставшиеся в стопке');
    eq(new Set([...lost, ...s.sure]).size, lost.length);
  }
});

test('веха: условие, место, цена', () => {
  let s = begin(2, 'veha');
  while (s.phase) s = E.reduce(s, ev(s.turn, { t: 'key', i: 0, at: E.frontier(s.players[s.turn].board)[0], rot: 0 }, 1));
  s = structuredClone(s);
  const me = s.turn, sea = E.TILES.findIndex(t => t.key && t.terr[0] === 3), a = E.tile(sea).animals[0];
  s.players[me].board = B('.0,0@3 .1,0@3 .2,0@3 .3,0@3 .0,1@1');
  s.row.tiles[0] = sea; s.row.tokens[0] = a; s.open[3] = ['A', 'L'];
  const act = { t: 'turn', tile: 0, token: 0, at: '4,0', rot: 0, put: null }, no = (x, why) => assert.equal(E.illegal(s, me, { ...act, ...x }), why);
  no({ mark: { t: 3, c: 'L' } }, null);
  no({ mark: { t: 3, c: 'B' } }, 'mark'); no({ mark: { t: 1, c: s.open[1][0] } }, 'mark'); no({ mark: { t: 9, c: 'L' } }, 'mark'); no({ mark: {} }, 'mark');
  no({ at: '0,2', mark: { t: 3, c: 'L' } }, 'mark');
  no({ put: '4,0', mark: { t: 3, c: 'L' } }, 'mark');
  no({ put: '4,0' }, null);
  const n = E.reduce(s, ev(me, { ...act, mark: { t: 3, c: 'L' } }, 1)), p = n.players[me];
  eq([p.board['4,0'].mark, p.marks, n.open[3], p.drops], [3, [null, null, null, 'L', null], ['A'], 0]);
  assert.ok(!E.accepts(p.board['4,0'], a), 'животное сюда уже не встанет');
  eq(E.regions(p.board, 3)[0].length, 5, 'тайл остаётся в области');
  eq(E.score(n).rows[me].marks[3], 3);
  // вторая веха того же ландшафта недоступна, отказ не окончателен
  const again = structuredClone(n); again.turn = me; again.row.tiles[0] = sea; again.row.tokens[0] = a;
  assert.equal(E.illegal(again, me, { ...act, at: '5,0', mark: { t: 3, c: 'A' } }), 'mark');
  const late = structuredClone(E.reduce(s, ev(me, act, 1))); late.turn = me; late.row.tiles[0] = sea; late.row.tokens[0] = a;
  assert.equal(E.illegal(late, me, { ...act, at: '5,0', mark: { t: 3, c: 'A' } }), null, 'на шестом тайле можно');
  // без дополнения вех нет
  const base = E.reduce(null, ev(0, { t: 'start', players: 2, mode: 'cards' }, 'b'));
  assert.equal(E.illegal(base, base.turn, { ...act, at: E.frontier(base.players[base.turn].board)[0], mark: { t: 0, c: 'L' } }), 'mark');
});

test('двойной тайл доводит до пяти обе области: веха одна', () => {
  const dbl = E.TILES.findIndex(t => t.terr[0] === 0 && t.terr[1] === 1);
  const b = { ...B('.1,0@0 .2,0@0 .3,0@0 .4,0@0 .-1,0@1 .-2,0@1 .-3,0@1 .-4,0@1'), '0,0': { id: dbl, rot: 0, token: null } };
  eq(E.markable(b, '0,0', Array(5).fill(null)), [0, 1]);
  eq(E.markable(b, '0,0', ['A', null, null, null, null]), [1]);
});

test('полные партии с дополнением на 1–6 игроков, обычные и ускоренные', () => {
  let marks = 0, spares = 0, games = 0, lost = 0;
  for (let n = 1; n <= 6; n++) for (let g = 0; g < 30; g++) {
    const rnd = E.rng(`add${n}-${g}`), log = [], fast = g % 3 === 2, keen = g % 2 === 0;
    const push = e => { log.push(e); return e; };
    let s = E.reduce(null, push(ev(0, { t: 'start', players: n, mode: g % 7 === 6 ? 'middle' : 'cards', add: true, set: 2, fast }, `a${n}-${g}`)));
    let removed = 0;
    while (!s.over) {
      const [seat, a] = move(s, rnd, keen);
      eq(E.illegal(s, seat, a), null, JSON.stringify(a));
      const x = E.reduce(s, push(ev(seat, a, rnd(1e9))));
      if (n === 1 && a.t === 'turn') removed++;
      if (a.t === 'spare') spares++;
      eq(chips(x) + removed, 135);
      if (!x.over) {
        assert.ok(new Set(x.row.tokens).size > 1);
        const used = [...x.pool, ...x.sure, ...x.keys, ...x.row.tiles, ...x.players.flatMap(p => [...p.spare.map(y => y.tile), ...Object.values(p.board).map(c => c.id).filter(id => id < E.START_ID)])];
        eq(new Set(used).size, used.length, 'тайл не раздваивается');
      }
      s = x;
      assert.ok(log.length < 900);
    }
    const r = E.score(s); games++;
    for (const [i, p] of s.players.entries()) {
      eq(p.turns, fast ? 15 : 20);
      const played = Object.keys(p.board).length - 4;
      eq(played, fast ? 20 - p.spare.length : 20);
      lost += p.spare.length;
      const cells = Object.values(p.board).filter(c => c.mark !== undefined);
      eq(cells.length, p.marks.filter(Boolean).length);
      eq(new Set(cells.map(c => c.mark)).size, cells.length, 'не больше одной вехи на ландшафт');
      assert.ok(cells.every(c => c.token === null && E.tile(c.id).terr.includes(c.mark)));
      marks += cells.length;
      const row = r.rows[i], add = a => a.reduce((x, y) => x + y, 0);
      eq(row.total, add(row.animals) + add(row.areas) + add(row.bonus) + add(row.marks) + row.drops);
      assert.ok(Number.isInteger(row.total));
    }
    eq(s.open.flat().length + s.players.flatMap(p => p.marks).filter(Boolean).length, 5 * Math.max(2, n));
    if (!fast) eq(s.left, n === 1 ? 1 : 0);
    eq(E.replay(log), s, 'журнал даёт то же состояние');
  }
  assert.ok(marks > games, 'вехи ставились: ' + marks);
  assert.ok(spares > 500, 'запас разыгрывался: ' + spares);
});

test('ускоренная партия: запас', () => {
  let s = begin(3, 'fast', { fast: true });
  for (const p of s.players) eq([p.spare.map(x => x.token), new Set(p.spare.map(x => x.tile)).size], [[0, 1, 2, 3, 4], 5]);
  eq(s.left + 4 + 3 + 15, 66);
  assert.ok(!E.canSpare(s, 0), 'во время подготовки нельзя');
  while (s.phase) s = E.reduce(s, ev(s.turn, { t: 'key', i: 0, at: E.frontier(s.players[s.turn].board)[0], rot: 0 }, 1));
  const me = s.turn, other = (me + 1) % 3, spot = seat => E.frontier(s.players[seat].board)[0];
  const spare = (seat, i = 0) => ({ t: 'spare', i, at: spot(seat), rot: 0, put: null });
  assert.ok([0, 1, 2].every(i => E.canSpare(s, i)));
  const at0 = s.at;
  s = E.reduce(s, ev(other, spare(other), 1));
  eq([s.players[other].spare.length, s.turn, s.at], [4, me, at0], 'ход не сбился, ожидание не продлилось');
  assert.equal(E.illegal(s, other, spare(other)), 'spare', 'одна пара за промежуток');
  s = E.reduce(s, ev(me, spare(me), 1));
  eq(s.turn, me, 'своя пара до начала хода');
  s = structuredClone(s); s.players[me].drops = 1;
  const w = E.reduce(s, ev(me, { t: 'wipe', slots: [0] }, 1)), last = (me + 2) % 3;
  assert.ok(E.canSpare(w, last) && !E.canSpare(w, me));
  s = E.reduce(s, ev(me, { t: 'turn', tile: 0, token: 0, at: spot(me), rot: 0, put: null }, 1));
  assert.ok(E.canSpare(s, me) && E.canSpare(s, other), 'новый промежуток');
  s = structuredClone(s); s.players[last].drops = 1;
  const before = s.players[last].spare, t = E.reduce(s, ev(last, { t: 'trade', i: 0, j: 4 }, 1)).players[last];
  eq([t.drops, t.spare[0].token, t.spare[4].token, t.spare[0].tile], [0, before[4].token, before[0].token, before[0].tile]);
  assert.equal(E.illegal(s, other, { t: 'trade', i: 0, j: 1 }), 'drops');
  assert.equal(E.illegal(s, last, { t: 'trade', i: 0, j: 0 }), 'slots'); assert.equal(E.illegal(s, last, { t: 'spare', i: 7 }), 'slots');
  s.players[last].turns = 15;
  assert.ok(!E.canSpare(s, last), 'после последнего хода запас пропадает');
  assert.ok(!E.canSpare(begin(2, 'slow'), 0));
});

test('игрок пропал во время подготовки', () => {
  let s = begin(3, 'gone');
  const gone = s.turn;
  clock += E.DROP_AFTER_MS;
  s = E.reduce(s, ev(s.first, { t: 'drop' }, 1));
  eq([s.players[gone].out, s.phase, s.turn !== gone], [true, 'keys', true]);
  while (s.phase) s = E.reduce(s, ev(s.turn, { t: 'key', i: 0, at: E.frontier(s.players[s.turn].board)[0], rot: 0 }, 1));
  const rnd = E.rng('gone');
  while (!s.over) s = E.reduce(s, ev(...move(s, rnd), rnd(1e9)));
  eq(s.players.filter(p => !p.out).map(p => p.turns), [20, 20]);
  // пропал первый игрок, он выбирает последним
  let z = begin(2, 'gone2');
  z = E.reduce(z, ev(z.turn, { t: 'key', i: 0, at: E.frontier(z.players[z.turn].board)[0], rot: 0 }, 1));
  clock += E.DROP_AFTER_MS;
  z = E.reduce(z, ev(1 - z.turn, { t: 'drop' }, 1));
  assert.ok(z.over, 'остался один');
});

test('цели E–G выпадают только с дополнением', () => {
  const seen = new Set();
  for (let i = 0; i < 80; i++) begin(2, 'goal' + i).cards.forEach(c => seen.add(c));
  eq([...seen].sort(), [...'ABCDEFG']);
  for (let i = 0; i < 80; i++) {
    const s = E.reduce(null, ev(0, { t: 'start', players: 2, mode: 'cards', cards: ['G', 'E', 'A', 'B', 'C'] }, 'plain' + i));
    assert.ok(s.cards.every(c => 'ABCD'.includes(c)) && !s.phase && !s.open);
  }
  eq(begin(2, 1, { cards: ['G', 'E', 'A', 'F', 'C'] }).cards, ['G', 'E', 'A', 'F', 'C']);
});

test('пропавшего можно пропустить только через три минуты и не самому', () => {
  const s = E.reduce(null, ev(0, { t: 'start', players: 3, mode: 'cards', add: true, set: 2 }, 1)), next = (s.turn + 1) % 3;
  const late = s.at + E.DROP_AFTER_MS;
  assert.equal(E.canDrop(s, next, late - 1), false);
  assert.equal(E.canDrop(s, next, late), true);
  assert.equal(E.canDrop(s, s.turn, late), false, 'сам себя ходящий не пропускает');
  assert.equal(E.canDrop(s, -1, late), false, 'зритель тоже');
});

test('вшестером партия начинается с дополнением, даже если его забыли включить', () => {
  const s = E.reduce(null, ev(0, { t: 'start', players: 6, mode: 'cards' }, 1));
  assert.equal(s.add, true);
  assert.equal(s.keys.length, 6);
  assert.equal(E.reduce(null, ev(0, { t: 'start', players: 4, mode: 'cards' }, 1)).add, false, 'вчетвером решают игроки');
});
