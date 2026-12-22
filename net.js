/* Швиль — связь с Supabase. Только вызовы шести функций shvil_*, без библиотек. */
(function () {
  'use strict';
  const cfg = window.SHVIL_CONFIG || {};
  const url = String(cfg.url || '').trim().replace(/\/+$/, ''), apikey = String(cfg.key || '').trim();

  // Секретный ключ на открытой странице дал бы полный доступ к базе, поэтому с ним не работаем.
  const isSecret = apikey.startsWith('sb_secret_') || (() => {
    try { return JSON.parse(atob(apikey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role'; }
    catch { return false; }
  })();

  async function rpc(name, body) {
    const headers = { 'Content-Type': 'application/json', apikey };
    if (apikey.startsWith('eyJ')) headers.Authorization = 'Bearer ' + apikey;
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

  window.Net = {
    ready: /^https?:\/\//.test(url) && !!apikey && !isSecret,
    isSecret,
    create: name => rpc('create', { p_name: name }),
    join: (code, name) => rpc('join', { p_code: code, p_name: name }),
    get: (code, since) => rpc('get', { p_code: code, p_since: since }),
    seat: (code, token) => rpc('seat', { p_code: code, p_token: token }),
    close: (code, token) => rpc('close', { p_code: code, p_token: token }),
    act: (code, token, idx, action) => rpc('act', { p_code: code, p_token: token, p_idx: idx, p_action: action }),
  };
})();
