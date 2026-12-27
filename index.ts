// Швиль: функция shvil-push для Supabase Edge Functions. Зовёт игрока, когда подошла его очередь.
// Секретов в коде нет: ключи подписи функция создаёт сама и хранит в закрытой таблице shvil_keys.
//
// GET  -> {key}: открытый ключ, с ним браузер подписывается на уведомления.
// POST {code, token, seat, idx} -> после хода номер idx позвать игрока на месте seat.
// То же с nudge: true -> поторопить его ещё раз, если он вышел из игры.

const env = (k: string) => Deno.env.get(k) || '';
const BASE = env('SUPABASE_URL');
const SECRET = (() => { try { return JSON.parse(env('SUPABASE_SECRET_KEYS')).default; } catch { return ''; } })() || env('SUPABASE_SERVICE_ROLE_KEY');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function rpc(name: string, body: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey: SECRET };
  if (SECRET.startsWith('eyJ')) headers.Authorization = 'Bearer ' + SECRET;
  const res = await fetch(`${BASE}/rest/v1/rpc/shvil_${name}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text(), data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || 'rpc ' + res.status);
  return data;
}

/* ---------- Шифрование по стандарту Web Push: RFC 8291, 8188, 8292 ---------- */

type Bytes = Uint8Array<ArrayBuffer>;
const utf = (s: string) => new TextEncoder().encode(s) as Bytes;
const b64 = (a: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(a as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const raw = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const join = (...parts: Bytes[]): Bytes => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, size: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, size * 8));
}
const ECDH = { name: 'ECDH', namedCurve: 'P-256' }, ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };

export async function seal(text: string, keys: { p256dh: string; auth: string }) {
  const theirs = raw(keys.p256dh), mine = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']) as CryptoKeyPair;
  const mineRaw = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, ECDH, false, []) }, mine.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const secret = await hkdf(raw(keys.auth), shared, join(utf('WebPush: info\0'), theirs, mineRaw), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, utf('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, utf('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(utf(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mineRaw.length]), mineRaw, body);
}

export async function sign(endpoint: string, pub: string, priv: JsonWebKey) {
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: BASE };
  const head = b64(utf(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' + b64(utf(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey('jwk', priv, ECDSA, false, ['sign']);
  return `vapid t=${head}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf(head)))}, k=${pub}`;
}

let cached: { pub: string; priv: JsonWebKey } | null = null;
async function signingKeys() {
  cached ||= await rpc('push_keys', {});
  if (!cached) {
    const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']) as CryptoKeyPair;
    const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
    cached = await rpc('push_keys', { p_pub: b64(await crypto.subtle.exportKey('raw', pair.publicKey)), p_priv: { kty, crv, x, y, d } });
  }
  return cached!;
}

/* ---------- Запросы ---------- */

const KNOWN = /^https:\/\/((fcm|android)\.googleapis\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))\//;

async function call(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, code: string, text: string) {
  if (!KNOWN.test(sub.endpoint)) return false;
  const { pub, priv } = await signingKeys();
  const res = await fetch(sub.endpoint, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000), body: await seal(text, sub.keys),
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: '86400', Urgency: 'high', Topic: 'shvil-' + code, Authorization: await sign(sub.endpoint, pub, priv) },
  });
  await res.body?.cancel();
  if (res.status === 404 || res.status === 410) await rpc('push_drop', { p_endpoint: sub.endpoint });
  if (!res.ok) console.warn('push', new URL(sub.endpoint).host, res.status);
  return res.ok;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    if (req.method === 'GET') { cached = null; return reply({ key: (await signingKeys()).pub }); } // подписка всегда на тот ключ, что сейчас в базе
    const { code, token, seat, idx, nudge } = await req.json();
    if (typeof code !== 'string' || typeof token !== 'string' || !Number.isInteger(seat) || !Number.isInteger(idx)) return reply({ error: 'action' }, 400);
    const who = await rpc('push_take', { p_code: code, p_token: token, p_seat: seat, p_idx: idx, ...(nudge === true ? { p_nudge: true } : {}) });
    if (!who || who.skip) return reply({ sent: 0, skip: who?.skip });
    const text = JSON.stringify({ code, title: nudge === true ? `${who.from}: «Давай ходи»` : 'Ваш ход', body: `Вас ждут за столом, комната ${code}.` });
    const done = await Promise.allSettled(who.subs.map((s: Parameters<typeof call>[0]) => call(s, code, text)));
    return reply({ sent: done.filter(d => d.status === 'fulfilled' && d.value).length, of: who.subs.length });
  } catch (e) {
    const code = (e as Error).message;
    return reply({ error: code === 'token' ? code : 'server' }, code === 'token' ? 403 : 500);
  }
});
