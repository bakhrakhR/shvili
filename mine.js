/* Швиль — мои устройства: партии, соло и имя общие у телефона и компьютера одного человека.
   У каждого устройства свой секретный ключ, связывает их одноразовый код (QR). Пока связи нет, в сеть отсюда ничего не уходит. */
(function () {
  'use strict';
  const { Net } = window;

  /* ---------- Правила слияния, без сети и экрана ---------- */

  const stamp = log => log && log.length ? `${log[0].seed}|${log.length}|${log[log.length - 1].at}` : ''; // чтобы заметить, что соло изменилось
  const sameGame = (a, b) => a.length > 0 && b.length > 0 && a[0].seed === b[0].seed && a[0].at === b[0].at;
  const starts = (a, b) => a.length <= b.length && a.every((e, i) => e.seed === b[i].seed); // a — начало b: зерно у каждого действия своё, случайное
  // Какое соло оставить. Одну партию продолжили: где больше ходов. Разошлись или партии разные: та, где ходили последней.
  function newer(a, b) {
    if (!a.length || !b.length) return a.length ? a : b;
    if (sameGame(a, b)) { if (starts(a, b)) return b; if (starts(b, a)) return a; }
    return b[b.length - 1].at > a[a.length - 1].at ? b : a;
  }
  // Список комнат на устройстве после обмена. up: когда о комнате узнала связка; была там и пропала, значит, её убрали на другом устройстве.
  function merge(rooms, remote, sent, keep) {
    const out = {}, added = [];
    for (const [c, r] of Object.entries(rooms)) {
      const x = remote.find(y => y.code === c);
      if (x) out[c] = { ...r, up: Math.max(x.ts, sent[c] || 0, r.up || 0), ts: Math.max(r.ts, x.ts) }; // своё место здесь остаётся, даже если там другое
      else if (!r.up || c === keep) out[c] = r;
    }
    for (const x of remote) if (!rooms[x.code]) {
      out[x.code] = { token: x.token, seat: x.seat, ts: x.ts, up: x.ts, names: x.names, state: x.started ? 'game' : 'lobby' };
      added.push(x.code);
    }
    return { rooms: out, added };
  }

  const PAIR = /(?:^|#me-|\s)([A-HJ-NP-Z2-9]{4})[\s-]?([A-HJ-NP-Z2-9]{4})\s*$/i; // код из восьми знаков, с чёрточкой или ссылкой
  const code = text => { const m = PAIR.exec(String(text).trim()); return m ? (m[1] + m[2]).toUpperCase() : null; };

  function label(nav, home) { // как устройство назовёт себя в списке
    const ua = nav.userAgent, touch = nav.maxTouchPoints > 1;
    const what = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && touch) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Телефон Android' : 'Планшет Android')
      : /Windows/.test(ua) ? 'Компьютер Windows' : /Macintosh/.test(ua) ? 'Компьютер Mac' : 'Компьютер';
    const app = home ? 'с экрана «Домой»' : /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /YaBrowser/.test(ua) ? 'Яндекс' : /SamsungBrowser/.test(ua) ? 'Samsung' : /OPR|OPT/.test(ua) ? 'Opera' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
    return app ? `${what}, ${app}` : what;
  }

  /* ---------- Обмен ---------- */

  let store, tell, open; // хранилище, что сообщить экрану, код открытой комнаты
  const EMPTY = { key: '', id: '', on: false, rev: -1, name: '', solo: '', gone: [], devices: [] };
  const read = () => ({ ...EMPTY, ...store.get('me', {}) });
  const write = part => store.set('me', { ...read(), ...part });
  const key = () => { // ключ создаётся, когда устройство впервые связывают
    const me = read();
    if (!me.key) write({ key: me.key = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('') });
    return me.key;
  };
  const my = () => label(navigator, window.Bell && window.Bell.home);

  async function once() {
    const me = read(), rooms = store.get('rooms', {}), solo = store.get('solo', []), name = store.get('name', '').trim();
    const fresh = Object.entries(rooms).filter(([, r]) => r.token && (!r.up || r.ts > r.up)), moved = !!solo.length && stamp(solo) !== me.solo;
    const d = await Net.me.sync({ p_key: me.key, p_me: me.id || null, p_rooms: fresh.map(([c, r]) => ({ code: c, token: r.token, ts: r.ts })), p_gone: me.gone,
      p_name: me.id && name && name !== me.name ? name : null, p_rev: me.rev, p_solo: moved ? solo : null });
    if (read().key !== me.key) return; // пока ждали ответа, устройство отвязали
    if (!d) { // отвязали с другого устройства
      const was = me.on;
      store.set('me', {});
      if (was) tell({ left: true });
      return;
    }
    if (d.id !== me.id) { // связка новая: сверяемся с ней с нуля, прежние отметки ничего не значат
      const all = store.get('rooms', {});
      for (const x of Object.values(all)) delete x.up;
      store.set('rooms', all);
      write({ id: d.id, rev: -1, solo: '', gone: [], name: d.name || '' });
      if (d.name && d.name !== name) { store.set('name', d.name); tell({ name: d.name }); }
      more = true;
      return;
    }
    const now = read(), news = {}, part = { rev: d.rev, name: d.name || '', on: d.devices.length > 1, devices: d.devices, gone: now.gone.filter(c => !me.gone.includes(c)) };
    // Комнаты: за время запроса список мог измениться, поэтому читаем его заново.
    const here = store.get('rooms', {}), remote = d.rooms.filter(x => !part.gone.includes(x.code));
    const m = merge(here, remote, Object.fromEntries(fresh.map(([c, r]) => [c, r.ts])), open());
    if (JSON.stringify(m.rooms) !== JSON.stringify(here)) { store.set('rooms', m.rooms); news.rooms = m.added; }
    if (d.name && d.name !== name && store.get('name', '').trim() === name) { store.set('name', d.name); news.name = d.name; }
    // Соло
    if (d.took) part.solo = stamp(solo);
    else if (d.solo) {
      const cur = store.get('solo', []), win = stamp(cur) === now.solo ? d.solo : newer(cur, d.solo); // здесь не ходили: берём то, что пришло
      if (win === d.solo) { part.solo = stamp(win); if (stamp(cur) !== part.solo) { store.set('solo', win); news.solo = win; } } else more = true; // наше новее: отправим ещё раз с новым номером
    } else if (moved) more = true; // в связке соло ещё нет
    if (me.on !== part.on || me.devices.length !== d.devices.length) news.devices = d.devices;
    write(part);
    if (Object.keys(news).length) tell(news);
  }
  let running = null, more = false, later = 0;
  function sync(force) { // force: код уже показан, второе устройство вот-вот присоединится
    if (!Net.ready || !(read().on || (force && read().key))) return Promise.resolve();
    clearTimeout(later); later = 0;
    if (running) { more = true; return running; }
    running = (async () => {
      let turns = 0;
      do { more = false; await once(); } while (more && ++turns < 4);
    })().finally(() => { running = null; });
    return running;
  }
  const soon = (ms = 400) => { if (read().on) { clearTimeout(later); later = setTimeout(() => sync().catch(() => { /* нет связи: догоним при следующем обмене */ }), ms); } };

  const Mine = {
    stamp, newer, merge, code, label, sync, soon,
    init(o) { ({ store, tell, open } = o); },
    get on() { return read().on; },
    get devices() { return read().devices; },
    drop: c => { if (read().on) { write({ gone: [...read().gone, c] }); soon(); } }, // комнату убрали из списка на этом устройстве
    pair: () => Net.me.pair(key(), my()),
    peek: c => Net.me.peek(c, key()),
    async join(c) {
      const had = read().devices.length;
      try { await Net.me.join(c, key(), my()); } catch (e) {
        if (e.code !== 'network' && e.code !== 'pair') throw e;
        const d = await Net.me.sync({ p_key: key() }).catch(() => null); // ответ мог потеряться уже после связи, а код при этом сгорел
        if (!d || d.devices.length <= Math.max(1, had)) throw e;
      }
      write({ on: true });
      await sync(true).catch(() => { /* связаны, а список догонит при следующем обмене */ });
      soon(3000); // второе устройство могло ещё не отдать своё
    },
    async leave(id) { // без номера: это устройство
      await Net.me.leave(read().key, id || null);
      if (id) return sync(true);
      store.set('me', {});
    },
  };
  window.Mine = Mine;
  if (typeof module !== 'undefined') module.exports = Mine;
})();
