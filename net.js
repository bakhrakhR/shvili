/* Швиль — связь с Supabase. Только вызовы функций shvil_*, без библиотек. */
(function () {
  'use strict';
  const cfg = window.SHVIL_CONFIG || {};
  const url = String(cfg.url || '').trim().replace(/\/+$/, ''), apikey = String(cfg.key || '').trim();

  // Секретный ключ на открытой странице дал бы полный доступ к базе, поэтому с ним не работаем.
  const isSecret = apikey.startsWith('sb_secret_') || (() => {
    try { return JSON.parse(atob(apikey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role'; }
    catch { return false; }
  })();

  const headers = { 'Content-Type': 'application/json', apikey };
  if (apikey.startsWith('eyJ')) headers.Authorization = 'Bearer ' + apikey;
  const pushUrl = `${url}/functions/v1/shvil-push`;

  async function rpc(name, body) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 12000);
    let res, data;
    try {
      res = await fetch(`${url}/rest/v1/rpc/shvil_${name}`, { method: 'POST', headers, body: JSON.stringify(body), signal: stop.signal });
      data = await res.json();
    } catch { throw Object.assign(new Error('network'), { code: 'network' }); }
    finally { clearTimeout(timer); }
    if (!res.ok) {
      const code = data && data.code === 'P0001' ? data.message : res.status === 404 ? 'setup' : 'server';
      throw Object.assign(new Error(code), { code });
    }
    return data;
  }

  // Кто в сети и уведомления появились позже. Пока в базе прежний supabase.sql, играем без них.
  let old = 0; // 1: в базе ещё нет чата, 2: нет и того, кто за столом
  async function get(code, since, token, chat) {
    for (;;) {
      const as = old, body = { p_code: code, p_since: since };
      if (as < 2) body.p_token = token || null;
      if (as < 1) body.p_chat = chat || 0;
      try { return await rpc('get', body); } catch (e) { if (e.code !== 'setup' || as === 2) throw e; old = Math.max(old, as + 1); }
    }
  }
  // Вдогонку, без ответа: страница при этом может уже закрываться.
  const shoot = (to, body) => { fetch(to, { method: 'POST', headers, body: JSON.stringify(body), keepalive: true }).catch(() => {}); };

  window.Net = {
    ready: /^https?:\/\//.test(url) && !!apikey && !isSecret,
    isSecret,
    create: name => rpc('create', { p_name: name }),
    join: (code, name) => rpc('join', { p_code: code, p_name: name }),
    get, // с token сервер отмечает, что игрок здесь
    away: (code, token) => { if (old < 2) shoot(`${url}/rest/v1/rpc/shvil_get`, { p_code: code, p_since: 1e6, p_token: token, p_here: false }); },
    seat: (code, token) => rpc('seat', { p_code: code, p_token: token }),
    close: (code, token) => rpc('close', { p_code: code, p_token: token }),
    act: (code, token, idx, action) => rpc('act', { p_code: code, p_token: token, p_idx: idx, p_action: action }),
    bell: (code, token, sub, on) => rpc('bell', { p_code: code, p_token: token, p_sub: sub, p_on: on }),
    pushKey: async () => { const res = await fetch(pushUrl, { headers: { apikey }, signal: AbortSignal.timeout(12000) }); if (!res.ok) throw new Error('push'); return (await res.json()).key; },
    pick: (code, token, idx, tile, chip) => rpc('pick', { p_code: code, p_token: token, p_idx: idx, p_tile: tile, p_chip: chip }), // какую пару держу: подсветят остальным
    chat: (code, token, text, key) => rpc('chat_send', { p_code: code, p_token: token, p_text: text, p_key: key }), // key: повтор того же сообщения сервер узнает
    me: { // связанные устройства; ключ устройства знает только оно само
      pair: (key, label) => rpc('me_pair', { p_key: key, p_label: label }),
      peek: (code, key) => rpc('me_peek', { p_code: code, p_key: key }),
      join: (code, key, label) => rpc('me_join', { p_code: code, p_key: key, p_label: label }),
      sync: body => rpc('me_sync', body),
      leave: (key, id) => rpc('me_leave', { p_key: key, p_id: id }),
    },
    nudge: async (code, token, seat, idx) => (await fetch(pushUrl, { method: 'POST', headers, body: JSON.stringify({ code, token, seat, idx, nudge: true }), signal: AbortSignal.timeout(12000) })).json(), // поторопить того, кто вышел
    poke: (code, token, seat, idx) => shoot(pushUrl, { code, token, seat, idx }), // позвать того, чей теперь ход
  };
})();
