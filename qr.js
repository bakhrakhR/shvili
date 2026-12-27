/* Швиль — QR-код для ссылки. Байтовый режим, запас прочности M, до 106 знаков (версии 1–6), без библиотек.
   QR(text) возвращает сетку: массив строк из true/false, или null, если текст не помещается. */
(function () {
  'use strict';
  // версия → [всего слов, слов защиты в блоке, блоков]
  const SIZE = [null, [26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4]];

  // Поле Галуа 256 для кодов Рида — Соломона.
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x << 1 ^ (x > 127 ? 0x11d : 0); }
  const mul = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
  function guard(data, n) { // n слов защиты для блока
    let g = [1];
    for (let i = 0; i < n; i++) { const h = [...g, 0]; g.forEach((c, j) => { h[j + 1] ^= mul(c, EXP[i]); }); g = h; }
    const r = [...data, ...Array(n).fill(0)];
    for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) g.forEach((c, j) => { r[i + j] ^= mul(c, f); }); }
    return r.slice(data.length);
  }

  function words(bytes, v) { // данные и защита в порядке укладки
    const [all, ec, blocks] = SIZE[v], room = all - ec * blocks;
    const bits = [];
    const put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push(x >> i & 1); };
    put(4, 4); put(bytes.length, 8); for (const b of bytes) put(b, 8);
    put(0, Math.min(4, room * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
    const each = room / blocks, parts = Array.from({ length: blocks }, (_, i) => data.slice(i * each, (i + 1) * each)), ends = parts.map(p => guard(p, ec));
    const weave = (list, n) => Array.from({ length: n }, (_, i) => list.map(p => p[i])).flat();
    return [...weave(parts, each), ...weave(ends, ec)];
  }

  const MASKS = [(y, x) => (y + x) % 2, y => y % 2, (y, x) => x % 3, (y, x) => (y + x) % 3, (y, x) => ((y >> 1) + (x / 3 | 0)) % 2,
    (y, x) => y * x % 2 + y * x % 3, (y, x) => (y * x % 2 + y * x % 3) % 2, (y, x) => ((y + x) % 2 + y * x % 3) % 2];

  function draw(v, stream, mask) {
    const n = 17 + v * 4, m = Array.from({ length: n }, () => Array(n).fill(null)); // null: место под данные
    const eye = (cy, cx) => { for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) if (m[cy + y] && cx + x >= 0 && cx + x < n) { const d = Math.max(Math.abs(y - 3), Math.abs(x - 3)); m[cy + y][cx + x] = d !== 2 && d < 4; } };
    eye(0, 0); eye(0, n - 7); eye(n - 7, 0);
    if (v > 1) for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) m[n - 7 + y][n - 7 + x] = Math.max(Math.abs(y), Math.abs(x)) !== 1;
    for (let i = 8; i < n - 8; i++) m[6][i] = m[i][6] = i % 2 === 0;
    // Служебная полоса: уровень M и номер маски с проверочными битами.
    let f = mask << 10;
    for (let i = 14; i > 9; i--) if (f >> i & 1) f ^= 0x537 << i - 10;
    f = (mask << 10 | f) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const on = (f >> i & 1) === 1;
      m[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = on;
      m[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = on;
    }
    m[n - 8][8] = true;
    let k = 0;
    for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right--;
      for (let i = 0; i < n; i++) for (const x of [right, right - 1]) {
        const y = up ? n - 1 - i : i;
        if (m[y][x] !== null) continue;
        const bit = k >> 3 < stream.length ? stream[k >> 3] >> 7 - k % 8 & 1 : 0;
        k++;
        m[y][x] = (bit ^ (MASKS[mask](y, x) === 0 ? 1 : 0)) === 1;
      }
    }
    return m;
  }

  function fault(m) { // чем меньше, тем легче камере
    const n = m.length, lines = [...m, ...m.map((_, i) => m.map(r => r[i]))];
    let bad = 0, dark = 0;
    for (const l of lines) {
      const s = l.map(b => b ? 1 : 0).join('');
      for (const run of s.match(/0{5,}|1{5,}/g) || []) bad += run.length - 2;
      for (let i = 0; i <= n - 11; i++) { const w = s.substr(i, 11); if (w === '10111010000' || w === '00001011101') bad += 40; }
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (m[y][x]) dark++;
      if (y && x && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) bad += 3;
    }
    return bad + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  }

  function QR(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const v = SIZE.findIndex((s, i) => i && bytes.length + 2 <= s[0] - s[1] * s[2]);
    if (v < 0) return null;
    const stream = words(bytes, v);
    return MASKS.map((_, i) => draw(v, stream, i)).reduce((a, b) => fault(b) < fault(a) ? b : a);
  }
  (typeof window === 'undefined' ? globalThis : window).QR = QR;
  if (typeof module !== 'undefined') module.exports = QR;
})();
