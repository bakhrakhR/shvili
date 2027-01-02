/* Функция уведомлений: шифрование, подпись, отказы. Нужен Node 22.18+, он понимает .ts. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const b64 = b => Buffer.from(b).toString('base64url');
const hkdf = (salt, key, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, n));

// Браузер игрока: ключи подписки и расшифровка, независимая от кода функции.
function browser(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'), auth = crypto.randomBytes(16);
  ecdh.generateKeys();
  return {
    sub: { endpoint, keys: { p256dh: b64(ecdh.getPublicKey()), auth: b64(auth) } },
    open(body) {
      const salt = body.subarray(0, 16), size = body.readUInt32BE(16), n = body[20], from = body.subarray(21, 21 + n), data = body.subarray(21 + n);
      assert.ok(data.length <= size);
      const secret = hkdf(auth, ecdh.computeSecret(from), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), from]), 32);
      const key = hkdf(salt, secret, 'Content-Encoding: aes128gcm\0', 16), iv = hkdf(salt, secret, 'Content-Encoding: nonce\0', 12);
      const d = crypto.createDecipheriv('aes-128-gcm', key, iv);
      d.setAuthTag(data.subarray(-16));
      const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
      assert.equal(plain.at(-1), 2, 'последняя запись отмечена двойкой');
      return JSON.parse(plain.subarray(0, -1).toString());
    },
  };
}

// База и службы уведомлений понарошку.
const db = { keys: null, take: null, dropped: [], asked: [] }, sent = [], status = {};
global.fetch = async (url, o = {}) => {
  url = String(url);
  if (url.startsWith('https://base.test/rest/v1/rpc/')) {
    assert.equal(o.headers.apikey, 'sb_secret_test');
    const name = url.split('shvil_')[1], a = JSON.parse(o.body);
    db.asked.push([name, a]);
    if (name === 'push_keys') { if (a.p_pub && !db.keys) db.keys = { pub: a.p_pub, priv: a.p_priv }; return Response.json(db.keys); }
    if (name === 'push_take') return a.p_token === 'bad' ? Response.json({ code: 'P0001', message: 'token' }, { status: 400 }) : Response.json(db.take);
    if (name === 'push_drop') { db.dropped.push(a.p_endpoint); return new Response(null, { status: 204 }); }
  }
  sent.push({ url, ...o });
  return new Response(null, { status: status[url] || 201 });
};
let handler;
global.Deno = { env: { get: k => ({ SUPABASE_URL: 'https://base.test', SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}' })[k] }, serve: h => { handler = h; } };
const ready = import(path.join(__dirname, '../supabase/functions/shvil-push/index.ts'));
const post = async body => { await ready; const r = await handler(new Request('https://x.test/', { method: 'POST', body: JSON.stringify(body) })); return [r.status, await r.json()]; };
const turn = { code: 'ABCDE', token: 'good', seat: 1, idx: 7 };

test('ключ подписи создаётся один раз и не выдаёт секретную часть', async () => {
  await ready;
  const get = async () => (await handler(new Request('https://x.test/'))).json();
  const a = await get(), b = await get();
  assert.deepEqual(a, b);
  assert.deepEqual(Object.keys(a), ['key']);
  assert.equal(Buffer.from(a.key, 'base64url').length, 65);
  assert.equal(db.asked.filter(([n, x]) => n === 'push_keys' && x.p_pub).length, 1);
});

test('уведомление расшифровывается браузером, подпись верна', async () => {
  const phone = browser('https://web.push.apple.com/abc'), laptop = browser('https://fcm.googleapis.com/fcm/send/xyz');
  db.take = { subs: [phone.sub, laptop.sub] };
  sent.length = 0;
  assert.deepEqual(await post(turn), [200, { sent: 2, of: 2 }]);
  assert.deepEqual(db.asked.at(-1), ['push_take', { p_code: 'ABCDE', p_token: 'good', p_seat: 1, p_idx: 7 }]);
  for (const [i, dev] of [phone, laptop].entries()) {
    const m = sent.find(x => x.url === dev.sub.endpoint);
    assert.deepEqual(dev.open(Buffer.from(m.body)), { code: 'ABCDE', title: 'Ваш ход', body: 'Вас ждут за столом, комната ABCDE.' });
    assert.equal(m.headers['Content-Encoding'], 'aes128gcm');
    assert.match(m.headers.Topic, /^[A-Za-z0-9_-]{1,32}$/);
    const [, jwt, k] = /^vapid t=(\S+), k=(\S+)$/.exec(m.headers.Authorization), [h, c, sig] = jwt.split('.');
    assert.equal(k, db.keys.pub);
    const claims = JSON.parse(Buffer.from(c, 'base64url'));
    assert.equal(claims.aud, ['https://web.push.apple.com', 'https://fcm.googleapis.com'][i]);
    assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400, 'срок не больше суток');
    assert.match(claims.sub, /^https:/);
    const point = Buffer.from(k, 'base64url'), key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } });
    assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + c), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  }
});

test('отписавшееся устройство забываем, остальным приходит', async () => {
  const gone = browser('https://updates.push.services.mozilla.com/gone'), fine = browser('https://fcm.googleapis.com/fcm/send/ok');
  status[gone.sub.endpoint] = 410;
  db.take = { subs: [gone.sub, fine.sub] };
  assert.deepEqual(await post(turn), [200, { sent: 1, of: 2 }]);
  assert.deepEqual(db.dropped, [gone.sub.endpoint]);
});

test('поторопить: имя зовущего в заголовке, отказы понятны игре', async () => {
  const phone = browser('https://fcm.googleapis.com/fcm/send/nudge');
  db.take = { from: 'Лёва', subs: [phone.sub] };
  sent.length = 0;
  assert.deepEqual(await post({ ...turn, nudge: true }), [200, { sent: 1, of: 1 }]);
  assert.deepEqual(db.asked.at(-1), ['push_take', { p_code: 'ABCDE', p_token: 'good', p_seat: 1, p_idx: 7, p_nudge: true }]);
  assert.equal(phone.open(Buffer.from(sent[0].body)).title, 'Лёва: «Давай ходи»');
  for (const skip of ['here', 'soon']) { db.take = { skip }; assert.deepEqual(await post({ ...turn, nudge: true }), [200, { sent: 0, skip }]); }
  db.take = { from: 'Лёва', subs: [] };
  assert.deepEqual(await post({ ...turn, nudge: true }), [200, { sent: 0, of: 0 }]);
});

test('чужой ключ, пустой ответ и посторонние адреса', async () => {
  assert.deepEqual(await post({ ...turn, token: 'bad' }), [403, { error: 'token' }]);
  assert.deepEqual(await post({ ...turn, seat: '1' }), [400, { error: 'action' }]);
  db.take = null;
  assert.deepEqual(await post(turn), [200, { sent: 0 }]);
  sent.length = 0;
  for (const url of ['https://evil.test/x', 'https://evil.test/fcm.googleapis.com/', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com@evil.test/', 'http://fcm.googleapis.com/x']) {
    db.take = { subs: [browser(url).sub] };
    assert.deepEqual(await post(turn), [200, { sent: 0, of: 1 }], url);
  }
  assert.equal(sent.length, 0, 'на посторонний адрес сервер не ходит');
  const pre = await handler(new Request('https://x.test/', { method: 'OPTIONS' }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), '*');
});
