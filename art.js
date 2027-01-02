/*
 * Швиль — графика в языке туристической карты. Ландшафт: приглушённая заливка и тонкая
 * штриховка того же тона. Животное: одноцветный силуэт. Цвет силуэта и прорезей задают
 * переменные --g и --d, поэтому один рисунок служит и фишкой, и отметкой на тайле.
 */
(function () {
  'use strict';
  const S = 50, W = Math.sqrt(3) * S / 2;
  const V = [[0, -S], [W, -S / 2], [W, S / 2], [0, S], [-W, S / 2], [-W, -S / 2]];
  const f = n => +n.toFixed(2);
  const pts = a => a.map(p => p.map(f).join(',')).join(' ');
  // Часть тайла: n сторон подряд, начиная со стороны r. Середина нужна, когда часть не половина.
  const part = (r, n) => pts([...range(0, n, 1).map(i => V[(2 - i - r + 12) % 6].map(x => x * 1.1)), [0, 0]]);
  const centre = (q, r) => [2 * W * (q + r / 2), 1.5 * S * r];
  // Шестиугольник с мягкими углами, inset — отступ внутрь.
  const hex = (inset = 0, round = 6) => {
    const k = 1 - inset / W, v = V.map(p => [p[0] * k, p[1] * k]);
    const toward = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [a[0] + (b[0] - a[0]) * round / l, a[1] + (b[1] - a[1]) * round / l].map(f).join(' '); };
    return v.map((p, i) => `${i ? 'L' : 'M'}${toward(p, v[(i + 5) % 6])}Q${f(p[0])} ${f(p[1])} ${toward(p, v[(i + 1) % 6])}`).join('') + 'Z';
  };
  const HEX = hex(0.9);

  /* ---------- Ландшафты ---------- */

  const TONE = { // заливка и линия днём, заливка и линия ночью
    negev: ['#eac687', '#c59a56', '#d2a968', '#a9824a'], carmel: ['#82a561', '#5a7f43', '#688b4e', '#486937'], hermon: ['#c4cedb', '#8999ad', '#9eadbf', '#6d7f95'],
    sea: ['#4c94ae', '#85bed0', '#397c97', '#69a6bb'], fields: ['#a43c38', '#d98f80', '#873531', '#b97468'], // бордовые поля заметно темнее зелёного Кармеля: их различают и при дальтонизме
  };
  const range = (a, b, step) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
  const LINES = {
    // горизонтали дюн
    negev: range(-62, 58, 9.5).map((y, i) => `<path d="M-50 ${f(y)}C-34 ${f(y - 13)} -18 ${f(y - 9)} -4 ${f(y)}S30 ${f(y + 11 - i * .5)} 50 ${f(y - 4)}"/>`).join(''),
    // кроны сверху
    carmel: range(-48, 48, 12).map((y, i) => range(-48 + (i % 2) * 7, 50, 14).map((x, j) => `<circle cx="${x}" cy="${f(y)}" r="${[2.6, 3.4, 2.2][(i + j) % 3]}"/>`).join('')).join(''),
    // цепочки вершин со штрихом на теневом склоне
    hermon: range(-40, 56, 16).map((y, i) => range(-52 + (i % 2) * 11, 56, 22).map(x => `<path d="M${x - 9} ${y}L${x} ${y - 10.5}L${x + 9} ${y}M${x + 2.4} ${f(y - 5.6)}V${y - 1}M${x + 5} ${f(y - 2.9)}V${y - .6}"/>`).join('')).join(''),
    // ровная рябь
    sea: range(-48, 50, 8).map((y, i) => `<path d="M${-54 + (i % 2) * 7} ${y}${'q3.5 -3.4 7 0t7 0'.repeat(8)}"/>`).join(''),
    // цветы среди трав
    fields: range(-46, 50, 14).map((y, i) => range(-49 + (i % 2) * 8.5, 50, 17).map(x => `<circle cx="${x}" cy="${y}" r="2.7"/><path d="M${x} ${y + 2.7}v4.6"/>`).join('')).join(''),
  };
  const land = k => `<path style="fill:light-dark(${TONE[k][0]},${TONE[k][2]})" d="M-50-56H50V56H-50Z"/><g style="${k === 'carmel' ? 'stroke:none;fill' : 'fill:none;stroke'}:light-dark(${TONE[k][1]},${TONE[k][3]})" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${LINES[k]}</g>`;

  /* ---------- Животные ---------- */

  const COLOR = { hyrax: '#3a2a24', ibex: '#b06a10', turtle: '#17694f', vulture: '#2a5188', hoopoe: '#c23b22' };

  // Насечки поперёк рога: точки на кубической кривой и нормали к ней.
  const ridges = (p, ts, len) => ts.map((t, i) => {
    const u = 1 - t, at = k => u ** 3 * p[0][k] + 3 * u * u * t * p[1][k] + 3 * u * t * t * p[2][k] + t ** 3 * p[3][k];
    const d = k => 3 * u * u * (p[1][k] - p[0][k]) + 6 * u * t * (p[2][k] - p[1][k]) + 3 * t * t * (p[3][k] - p[2][k]);
    const l = Math.hypot(d(0), d(1)), n = [-d(1) / l, d(0) / l], w = len * (1 - i / ts.length * .55);
    return `M${f(at(0) - n[0])} ${f(at(1) - n[1])}l${f(n[0] * w)} ${f(n[1] * w)}`;
  }).join('');
  const mirror = d => `<path d="${d}"/><path transform="scale(-1 1)" d="${d}"/>`;
  const feather = (a, l) => `<g transform="translate(4 2) rotate(${a})"><path d="M-1.2 -4C-2.6 ${-l * .6} -3.2 ${f(-l * .86)} 0 ${-l}C3.2 ${f(-l * .86)} 2.6 ${-l * .6} 1.2 -4Z"/><path class="c" d="M-3.500 ${f(-l * .77)}h7"/></g>`;

  const FAUNA = {
    hyrax: `
      <path d="M-25.500 1C-25.500 -4 -22 -8.500 -16.500 -11C-15.500 -15.500 -9.500 -16.500 -7.500 -12.500C6 -16.500 24 -9 26 6C26.800 12 25 16 23 18.500H-12.500C-13.500 18.500 -13.800 16.500 -12 16L-9.500 15.500C-11.500 12.500 -12.500 10.500 -13.500 8.500C-18 9 -22.500 8 -24.500 5.500C-25.300 4.500 -25.500 2.500 -25.500 1Z"/>
      <path d="M-28 21.500H28Q24 26 14 26H-15Q-24 26 -28 21.500Z"/>
      <circle class="h" cx="-17.300" cy="-3.600" r="1.900"/>
      <path class="c" d="M-14.500 -10.500q3.500 -1.500 5 2M7 18.500C2 13 4.500 3.500 13 2.500M-25 3.500q2.500 1.500 5 .5M-8.500 15.500l6.500 -1"/>`,
    ibex: `
      <path d="M-6.500 -6.500C-10 -32 23 -39 28 5C20 -19 4 -21 4.500 -7Z"/>
      <path class="c" d="${ridges([[-6.500, -6.500], [-10, -32], [23, -39], [28, 5]], [.14, .24, .34, .44, .54, .64, .74], 8.500)}"/>
      <path d="M-6.500 -7.500C-11.500 -5.500 -16 2 -23 7.500C-26.500 10.500 -26 15.500 -22 17C-17.500 18.500 -11 16.500 -6 14.500C-3.500 20 -4.500 26 -7.500 33H25C23 17 16 2 6 -7Z"/>
      <path d="M-20.500 18C-20 22.500 -20.500 26 -23 29.500C-17.500 28 -14.500 22.500 -14.800 17.500Z"/>
      <path class="c" d="M3.500 -1.500C8 -5.500 14 -5 18 -1C13.500 2.500 7.500 3 3.500 -1.500Z"/>
      <path class="h" d="M-10.500 -.200C-8.500 -2.400 -5.800 -2.200 -4.600 -.300C-6.400 1.200 -9 1.300 -10.500 -.200Z"/>
      <path class="c" d="M-25 11.500l2.300 .800M-22.500 15q3 .800 5.500 -1"/>`,
    turtle: `<g transform="rotate(32) translate(0 1) scale(.98)">
      <path d="M0 -17C4 -17.500 5.500 -21.500 4.800 -25.500C4.200 -29.500 2 -31 0 -31S-4.200 -29.500 -4.800 -25.500C-5.500 -21.500 -4 -17.500 0 -17Z"/>
      ${mirror('M8 -13.500C16 -19 26 -16 30.500 -3C31.800 1 31 4.500 29.500 6.500C26 -1.500 20 -5 12.500 -5Z')}
      ${mirror('M9.500 13C15 15 18 19.500 17.500 26.500C12.500 25.500 8 22.500 5.500 18Z')}
      <path class="gap" d="M0 -18.500C9.500 -18.500 14.500 -10.500 14 -.500C13.500 11 7 20.500 0 24.500C-7 20.500 -13.500 11 -14 -.500C-14.500 -10.500 -9.500 -18.500 0 -18.500Z"/>
      <path class="c" d="M0 -18V-12L5 -8.500V-1L0 2.500L-5 -1V-8.500L0 -12M0 2.500V6.500L4 9.500V15L0 18.500L-4 15V9.500L0 6.500M0 18.500V24M5 -8.500L11.500 -13M-5 -8.500L-11.500 -13M5 -1L14 1M-5 -1L-14 1M4 9.500L11.500 11.500M-4 9.500L-11.500 11.500"/></g>`,
    vulture: `<g transform="rotate(-10) translate(0 3.500) scale(.94)">
      <path d="M-1 -10H1V17H-1Z"/>
      ${mirror('M0 -10.500C3.500 -11 6 -10.500 8.500 -9C12 -13.500 17 -16 22 -16C25.500 -16 29 -17.500 32 -20.500C32 -16.500 30.200 -13.600 27.500 -12.200C30.400 -12.400 32.900 -13.500 34.800 -15.600C34.200 -11.800 31.900 -9.200 28.600 -8.200C31 -7.900 33.200 -8.500 35 -9.900C33.900 -6.400 31.300 -4.300 28.200 -3.900C30.200 -3.200 32.100 -3.200 33.800 -4C32.200 -1 29.500 .500 26.600 .400C28.100 1.500 29.600 2 31.200 1.800C28.800 4.300 25.800 5 22.800 4.400C17.500 7.500 11.500 5.500 6 8.500C5.300 11.500 6 14 7.300 16.300C5 18 2.500 18.600 0 18.600Z')}
      <path class="gap" d="M-5.600 -10.500C-6.200 -13.500 -3.800 -15.200 0 -15.200S6.200 -13.500 5.600 -10.500C4 -8 -4 -8 -5.600 -10.500Z"/>
      <path d="M-2.500 -14.500C-3 -18 -2.600 -20.500 -1.400 -21.700C-1.200 -23.200 -.600 -24.400 0 -24.800C.600 -24.400 1.200 -23.200 1.400 -21.700C2.600 -20.500 3 -18 2.500 -14.500Z"/>
      <path class="c" d="M9.500 -4.500Q16 -9 24 -8.500M-9.500 -4.500Q-16 -9 -24 -8.500M0 11V18M3 11L4.300 17M-3 11L-4.300 17"/></g>`,
    hoopoe: `<g transform="translate(1 3)">
      ${[[-44, 22], [-26, 26], [-8, 29], [10, 31], [28, 31], [46, 29], [64, 25]].map(x => feather(...x)).join('')}
      <path class="gap" d="M-9 2C-8.500 -4 -4 -7.500 1.500 -7.500C8 -7.500 12 -3 12 2.500C12 8 17 11 20 16.500C23 22 24 27 24 33H-4C-1.500 26 -1 19.500 -3.500 13C-7 11 -9.300 6.500 -9 2Z"/>
      <path d="M-8 -.300C-17 1.500 -26 7 -32.500 18.500C-25 11.500 -16.500 7.500 -7.500 6.500Z"/>
      <circle class="h" cx="-2" cy=".500" r="1.900"/>
      <path class="c" d="M9 16C13 15 17 15.500 20 17M8 21.500C13 20.300 19 20.800 23 22.500M7.500 27C13 25.800 19 26.300 24 28"/></g>`,
  };

  /* ---------- Вехи ---------- */

  const MARK_TONE = ['#8f5c14', '#3d6626', '#475b79', '#1d617d', '#86302a'];
  const blade = a => `<g transform="translate(0 -4) rotate(${a})"><path d="M-1.300 0V-27H6.500V-9H1.300V0Z"/><path class="c" d="M2.500 -25V-11M-.500 -21H6M-.500 -15.500H6"/></g>`;
  const MARKS = [
    // каменный тур
    `<path d="M-21 27C-28 26 -28 17 -21 14.500C-12 11.500 13 11.500 21 14.500C28 17 28 26 21 27C10 28.500 -11 28.500 -21 27Z"/><path d="M-15 11.500C-21 10 -20 2 -14 0C-6 -2.500 9 -2.500 14 .500C20 3.500 19 10.500 13 11.300C5 12.300 -8 12.500 -15 11.500Z"/><path d="M-9 -4.500C-14 -6 -13 -13 -8 -14.500C-2 -16 6 -15.500 9 -13C13 -10 11 -5 7 -4.500C2 -3.800 -4 -3.500 -9 -4.500Z"/><path d="M-5 -17.500C-8.500 -19 -7 -25 -3 -26C1 -27 6 -25.500 6 -22C6 -18.500 3 -17 0 -16.800C-2 -16.600 -3.500 -16.800 -5 -17.500Z"/><path class="c" d="M-13 20q5 -2 9 0M4 4.500q4 -1.500 7 .500M-3 -9.500q3 -1 5 0"/>`,
    // дозорная башня
    `<path d="M-11.500 28L-9 -7H9L11.500 28Z"/><path d="M-14 -8.500V-25H-8.500V-20H-2.800V-25H2.800V-20H8.500V-25H14V-8.500Z"/><path class="h" d="M-4 28V19.500A4 4 0 0 1 4 19.500V28Z"/><path class="c" d="M0 -2V5M-10 -13H10M-7 11H-3M3 8H7"/>`,
    // крепость
    `<path d="M-28 27V-11H-24V-7H-20V-11H-16V27Z"/><path d="M28 27V-11H24V-7H20V-11H16V27Z"/><path d="M-14.500 27V2H-10V6H-5V2H5V6H10V2H14.500V27Z"/><path class="h" d="M-5 27V17.500A5 5 0 0 1 5 17.500V27Z"/><path class="c" d="M-22 0V6M22 0V6"/><path d="M-22.700 -13V-27L-12 -23L-21.300 -19V-13Z"/>`,
    // маяк
    `<path d="M-8.500 25L-5.500 -7H5.500L8.500 25Z"/><path d="M-9.500 -8.500V-11.500H9.500V-8.500Z"/><path d="M-5 -13V-20H5V-13Z"/><path d="M-6.500 -21.500Q0 -29.500 6.500 -21.500Z"/><path d="M9 -17.500L30 -24V-9Z"/><path d="M-9 -17.500L-30 -24V-9Z"/><path d="M-24 28.500Q-14 21.500 0 23.500T24 28.500Z"/><path class="c" d="M-6.300 3L6 -1.500M-7.300 13.500L7 8"/>`,
    // мельница
    `<path d="M-10 28L-6.500 0Q0 -9 6.500 0L10 28Z"/>${[45, 135, 225, 315].map(blade).join('')}<circle class="h" cy="-4" r="2.600"/><path class="h" d="M-3 28V21.500A3 3 0 0 1 3 21.500V28Z"/>`,
  ];

  // Шестиконечная звезда: бонусный жетон.
  const STAR = `<path stroke-linejoin="round" d="M${range(0, 11, 1).map(i => { const a = (i * 30 - 90) * Math.PI / 180, r = i % 2 ? 6.35 : 11; return `${f(Math.cos(a) * r)} ${f(Math.sin(a) * r)}`; }).join('L')}Z"/>`;
  const defs = `
    <clipPath id="hexclip"><path d="${HEX}"/></clipPath>
    ${[2, 3, 4].flatMap(n => range(0, 5, 1).map(r => `<clipPath id="part${n}${r}"><polygon points="${part(r, n)}"/></clipPath>`)).join('')}
    <clipPath id="disc"><circle r="27.6"/></clipPath>
    <linearGradient id="rimlight" x2="0" y2="1"><stop stop-color="#fffdf6"/><stop offset="1" stop-color="#dfd6bf"/></linearGradient>
    <linearGradient id="dome" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".24"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".26"/></linearGradient>
    ${Object.keys(TONE).map(k => `<g id="land-${k}">${land(k)}</g>`).join('')}
    ${Object.entries(FAUNA).map(([k, v]) => `<g id="fauna-${k}" class="fauna">${v}</g>`).join('')}
    <clipPath id="plaque"><rect x="-26" y="-26" width="52" height="52" rx="9"/></clipPath>
    ${MARKS.map((m, t) => `<g id="mark-${t}" class="fauna">${m}</g>`).join('')}
    <g id="star">${STAR}</g>`;

  const E = window.Engine, IVORY = '#fbf8ef';
  const at = (x, y, k) => `transform="translate(${x} ${y}) scale(${f(k)})"`;

  // Фишка: деревянный диск с толщиной, фаской и тёмной обводкой, силуэт чуть приподнят.
  const token = (a, r, x = 0, y = 0) => {
    const n = E.ANIMALS[a], c = COLOR[n], art = (dy, g, d) => `<use href="#fauna-${n}" transform="translate(0 ${dy}) scale(.77)" style="--g:${g};--d:${d}"/>`;
    return `<g ${at(x, y, r / 32)}><circle cy="6.5" r="33" fill="#0d1715" opacity=".16"/><circle cy="4.6" r="32.8" fill="#0d1715" opacity=".3"/>` +
      `<circle cy="2.8" r="32" fill="#b9ae93" stroke="#1a2724" stroke-width="1.6"/><circle r="32" fill="url(#rimlight)" stroke="#1a2724" stroke-width="1.2"/>` +
      `<circle r="28" fill="${c}"/><circle r="28" fill="url(#dome)"/><circle r="28" fill="none" stroke="#0d1715" stroke-opacity=".45" stroke-width="1.3"/>` +
      `<g clip-path="url(#disc)">${art(1.6, '#0d171566', 'transparent')}${art(0, IVORY, c)}</g></g>`;
  };
  // Веха: квадратная табличка, чтобы не путать с круглыми фишками. Тон глубже, чем у ландшафта.
  const mark = (t, r, x = 0, y = 0) => {
    const c = MARK_TONE[t], art = (dy, g, d) => `<use href="#mark-${t}" transform="translate(0 ${dy}) scale(.76)" style="--g:${g};--d:${d}"/>`;
    const box = (n, dy, rx, more) => `<rect x="${-n}" y="${-n + dy}" width="${n * 2}" height="${n * 2}" rx="${rx}" ${more}/>`;
    return `<g ${at(x, y, r / 32)}>${box(30.5, 6, 13, 'fill="#0d1715" opacity=".16"')}${box(30.3, 4.4, 13, 'fill="#0d1715" opacity=".3"')}` +
      box(29.5, 2.8, 12, 'fill="#b9ae93" stroke="#1a2724" stroke-width="1.6"') + box(29.5, 0, 12, 'fill="url(#rimlight)" stroke="#1a2724" stroke-width="1.2"') +
      box(26, 0, 9, `fill="${c}"`) + box(26, 0, 9, 'fill="url(#dome)"') + box(26, 0, 9, 'fill="none" stroke="#0d1715" stroke-opacity=".45" stroke-width="1.3"') +
      `<g clip-path="url(#plaque)">${art(1.5, '#0d171566', 'transparent')}${art(0, IVORY, c)}</g></g>`;
  };
  // Отметка на тайле: светлый кружок с цветным силуэтом. Обратна фишке, чтобы их не путать.
  const hint = (a, r, x = 0, y = 0) => {
    const n = E.ANIMALS[a];
    return `<g ${at(x, y, r / 32)}><circle r="32" fill="${IVORY}" fill-opacity=".9"/><g clip-path="url(#disc)"><use href="#fauna-${n}" transform="scale(.84)" style="--g:${COLOR[n]};--d:${IVORY}"/></g></g>`;
  };
  const star = (x, y, k) => `<g ${at(x, y, k)}><use href="#star" fill="#c98a12" stroke="${IVORY}" stroke-width="5" paint-order="stroke"/></g>`;

  // Клетка: ландшафты по повороту, сверху отметки животных или поставленная фишка.
  function cell(id, rot, placed = null, fx = '', veha) {
    const t = E.tile(id), n = t.animals.length;
    const from = t.split.map((_, i) => (rot + t.split.slice(0, i).reduce((a, b) => a + b, 0)) % 6); // с какой стороны начинается каждая часть
    const parts = t.terr.length === 1 ? `<use href="#land-${E.TERRAINS[t.terr[0]]}"/>`
      : t.terr.map((x, i) => `<use href="#land-${E.TERRAINS[x]}" clip-path="url(#part${t.split[i]}${from[i]})"/>`).join('');
    const seam = t.terr.length === 1 ? '' : `<path class="seam" d="${from.map(r => 'M0 0L' + V[(8 - r) % 6].map(f).join(' ')).join('')}"/>`;
    const spots = n === 1 ? [[0, t.key ? -4 : 0]] : n === 2 ? [[-15, 0], [15, 0]] : [[0, -16], [-15.500, 11], [15.500, 11]];
    const top = veha !== undefined ? `<g class="chip">${mark(veha, 31, 0, -1)}</g>`
      : placed !== null ? `<g class="chip">${token(placed, 31, 0, -1)}</g>`
      : t.animals.map((x, i) => hint(x, n === 1 ? 17 : 13.500, ...spots[i])).join('') + (t.key ? star(0, 28, .95) : '');
    return `<g class="body ${fx}"><g class="land" clip-path="url(#hexclip)">${parts}${seam}</g>${top}</g>`;
  }
  const edge = `<path class="edge" d="${HEX}" transform="translate(0 4)"/>`;

  // Горизонтали для фона поля: замкнутые кривые вокруг двух вершин.
  function contours() {
    const ring = (cx, cy, r, s) => {
      const p = range(0, 47, 1).map(i => {
        const t = i / 48 * Math.PI * 2, k = r * (1 + .13 * Math.sin(2 * t + s) + .08 * Math.sin(3 * t + s * 2.1) + .04 * Math.sin(5 * t + r * .01));
        return [cx + Math.cos(t) * k * 1.25, cy + Math.sin(t) * k];
      });
      const mid = (a, b) => `${f((a[0] + b[0]) / 2)} ${f((a[1] + b[1]) / 2)}`;
      return `M${mid(p[47], p[0])}` + p.map((q, i) => `Q${q.map(f).join(' ')} ${mid(q, p[(i + 1) % 48])}`).join('') + 'Z';
    };
    return range(40, 760, 45).map((r, i) => `<path d="${ring(250, 210, r, .6 + i * .05)}"/>`).join('') ;
  }

  // Гряды холмов для главной: чем ближе, тем темнее.
  function ridgeline(base, amp, seed, rough = 1) {
    const y = x => base - amp * (.55 * Math.sin(x * .0042 + seed) + .3 * Math.sin(x * .0105 + seed * 2.3) + rough * (.13 * Math.sin(x * .027 + seed * 3.7) + .06 * Math.sin(x * .061 + seed * 5.1)));
    return { y, d: `M-20 900L` + range(-20, 1620, 10).map(x => `${x} ${f(y(x))}`).join('L') + 'V900Z' };
  }

  const ico = (d, box = '0 0 24 24') => `<svg class="ui" viewBox="${box}" aria-hidden="true"><path d="${d}"/></svg>`;
  const pic = (inner, box, cls) => `<svg class="${cls}" viewBox="${box}" aria-hidden="true">${inner}</svg>`;
  window.Art = {
    S, W, HEX, hex, color: a => COLOR[E.ANIMALS[a]], centre, cell, token, hint, edge, defs, contours, ridgeline,
    mark: (t, cls = 'ico') => pic(mark(t, 32), '-34 -34 68 74', cls),
    animal: (a, cls = 'ico') => pic(token(a, 32), '-34 -34 68 74', cls),
    land: (t, cls = 'ico') => pic(`<use href="#land-${E.TERRAINS[t]}" clip-path="url(#hexclip)"/>`, '-44 -50 88 100', cls),
    star: (cls = 'ico') => pic('<use href="#star" fill="currentColor" stroke="currentColor" stroke-width="1.5"/>', '-12 -12 24 24', cls),
    tile: id => pic(edge + cell(id, 1), '-46 -52 92 108', 'hex'),
    left: ico('M5 11a7.500 7.500 0 1 1 2 6M4.500 5v6h6'), right: ico('M19 11a7.500 7.500 0 1 0 -2 6M19.500 5v6h-6'),
    plus: ico('M12 5v14M5 12h14'), minus: ico('M5 12h14'), fit: ico('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'), close: ico('M6 6l12 12M18 6L6 18'),
    table: ico('M7.500 3l3.500 2v4l-3.500 2-3.500-2V5zM16.500 3L20 5v4l-3.500 2L13 9V5zM12 11.500l3.500 2v4l-3.500 2-3.500-2v-4z'),
    bell: ico('M12 4a5 5 0 0 0-5 5v4l-2 3h14l-2-3V9a5 5 0 0 0-5-5zM10 19a2 2 0 0 0 4 0'), bellOff: ico('M8 6.200A5 5 0 0 1 17 9v4M7 10v3l-2 3h11M10 19a2 2 0 0 0 4 0M4 4l16 16'),
    past: ico('M4 12a8 8 0 1 0 2.600-5.900M4 4.500v4.300h4.300M12 8v4.300l3 1.800'), say: ico('M5 5h14a1.500 1.500 0 0 1 1.500 1.500v8A1.500 1.500 0 0 1 19 16h-7l-4.500 4v-4H5a1.500 1.500 0 0 1-1.500-1.500v-8A1.500 1.500 0 0 1 5 5zM8 9h8M8 12h5'), cross: ico('M6 6l12 12M18 6L6 18'), check: ico('M5 12.500l4.500 4.500L19 7'),
    bin: ico('M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.9 12.500h9.200L17.500 7M10.300 10.500v5.500M13.700 10.500v5.500'),
    send: ico('M4.500 12h14M12.500 5.500L19 12l-6.500 6.500'),
    spin: '<svg class="spin" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M14 8a6 6 0 0 0-6-6"/></svg>',
    ahead: ico('M9 5l7 7-7 7'), back: ico('M15 5l-7 7 7 7'),
    sun: ico('M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 3v1.800M12 19.200V21M3 12h1.800M19.200 12H21M5.600 5.600l1.300 1.300M17.100 17.100l1.300 1.300M5.600 18.400l1.300-1.300M17.100 6.900l1.300-1.300'),
    moon: ico('M19.500 14.200A8 8 0 0 1 9.800 4.500A8 8 0 1 0 19.500 14.200Z'),
  };
})();
