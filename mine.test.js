/* Связанные устройства: что остаётся после обмена, разбор кода, подпись устройства, QR. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
global.window = global.window || {};
const Mine = require('../mine.js'), QR = require('../qr.js');

const log = (game, seeds, at = 100) => [{ seed: game, at: 1 }, ...[...seeds].map((s, i) => ({ seed: game + s, at: at + i }))];

test('соло: одну партию продолжили, остаётся более длинная', () => {
  const a = log('g', 'abc'), b = log('g', 'abcde');
  assert.equal(Mine.newer(a, b), b);
  assert.equal(Mine.newer(b, a), b);
  assert.equal(Mine.newer(a, log('g', 'abc')).length, 4);
});
test('соло: разошлись или партии разные, остаётся та, где ходили последней', () => {
  const a = log('g', 'abcxyz', 100), b = log('g', 'abcQ', 500), c = log('h', 'a', 900);
  assert.equal(Mine.newer(a, b), b);
  assert.equal(Mine.newer(b, a), b);
  assert.equal(Mine.newer(b, c), c);
  assert.equal(Mine.newer(c, b), c);
});
test('соло: пустое место уступает партии', () => {
  const a = log('g', 'a');
  assert.equal(Mine.newer([], a), a);
  assert.equal(Mine.newer(a, []), a);
  assert.deepEqual(Mine.newer([], []), []);
});

const remote = (code, ts, more = {}) => ({ code, seat: 0, token: 't' + code, ts, started: true, names: ['Дана'], ...more });
test('список комнат: новые приходят, убранные на другом устройстве уходят, свои ещё не отданные остаются', () => {
  const { rooms, added } = Mine.merge({ OLD: { token: 'a', seat: 1, ts: 5, up: 5 }, NEW: { token: 'b', seat: 0, ts: 9 }, OPEN: { token: 'c', seat: 0, ts: 3, up: 3 } }, [remote('FAR', 7)], {}, 'OPEN');
  assert.deepEqual(Object.keys(rooms).sort(), ['FAR', 'NEW', 'OPEN']);
  assert.deepEqual(added, ['FAR']);
  assert.deepEqual(rooms.FAR, { token: 'tFAR', seat: 0, ts: 7, up: 7, names: ['Дана'], state: 'game' });
});
test('список комнат: своё место в комнате не подменяется, отметка о передаче не отстаёт от времени', () => {
  const { rooms, added } = Mine.merge({ AAA: { token: 'mine', seat: 2, ts: 50 } }, [remote('AAA', 49)], { AAA: 50 });
  assert.deepEqual(rooms.AAA, { token: 'mine', seat: 2, ts: 50, up: 50 });
  assert.deepEqual(added, []);
  assert.equal(Mine.merge({ AAA: { token: 'x', seat: 0, ts: 60, up: 50 } }, [remote('AAA', 49)], {}).rooms.AAA.up, 50, 'открыли, пока ждали ответа: отдадим ещё раз');
});

test('код: с чёрточкой, пробелом, строчными, ссылкой; коды комнат и личные ссылки не подходят', () => {
  for (const s of ['K7M2X9PQ', 'k7m2-x9pq', ' K7M2 X9PQ ', 'https://a.b/c/#me-K7M2X9PQ', '#me-k7m2x9pq']) assert.equal(Mine.code(s), 'K7M2X9PQ', s);
  for (const s of ['', 'K7M2X', 'https://a.b/c/#K7M2X', 'K7M2X-' + 'a'.repeat(64), 'K7M2X9P', 'K7M2X9PQA', 'K7M2X9P0', 'https://a.b/K7M2X9PQ']) assert.equal(Mine.code(s), null, s);
});
test('подпись устройства', () => {
  const as = (userAgent, maxTouchPoints = 0, home = false) => Mine.label({ userAgent, maxTouchPoints }, home);
  assert.equal(as('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 5), 'iPhone, Safari');
  assert.equal(as('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', 5, true), 'iPhone, с экрана «Домой»');
  assert.equal(as('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 5), 'iPad, Safari');
  assert.equal(as('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0'), 'Компьютер Windows, Edge');
  assert.equal(as('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36', 5), 'Телефон Android, Chrome');
  assert.equal(as('что-то другое'), 'Компьютер');
});

// Сетки проверены отдельной программой чтения QR, здесь стережём, чтобы они не изменились.
test('QR: размеры, метки по углам, образец', () => {
  const g = QR('https://bakhrakhr.github.io/shvili/#me-K7M2X9PQ'), eye = (y, x) => g.slice(y, y + 7).map(r => r.slice(x, x + 7).map(b => b ? '#' : '.').join('')).join('/');
  const mark = '#######/#.....#/#.###.#/#.###.#/#.###.#/#.....#/#######';
  assert.equal(g.length, 33);
  assert.deepEqual([eye(0, 0), eye(0, 26), eye(26, 0)], [mark, mark, mark]);
  assert.ok(g.every(r => r.length === 33 && r.every(b => typeof b === 'boolean')));
  assert.equal(crypto.createHash('sha256').update(g.map(r => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16), '8d108f9f2aa2234f');
  assert.deepEqual([1, 14, 15, 26, 42, 62, 84, 106, 107].map(n => (QR('x'.repeat(n)) || []).length), [21, 21, 25, 25, 29, 33, 37, 41, 0]);
});
