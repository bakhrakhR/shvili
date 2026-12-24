/* Швиль — работает и при закрытой игре: принимает уведомления и хранит последнюю копию сайта на случай, если нет сети.
   Пока сеть есть, всё берётся с сайта, поэтому обновления видны сразу. */
const BOX = 'shvil', HOME = new URL('./', self.registration.scope).href;

// Копия всегда цельная: страница попадает в неё, только когда сохранены все её файлы.
async function keep(page) {
  const box = await caches.open(BOX), html = await page.clone().text();
  const files = [...html.matchAll(/(?:src|href)="([^":#]+)"/g)].map(m => new URL(m[1], HOME).href);
  await Promise.all(files.map(async f => {
    if (/\?v=/.test(f) && await box.match(f)) return;
    const res = await fetch(f);
    if (!res.ok) throw new Error(f);
    await box.put(f, res);
  }));
  await box.put(HOME, page);
  for (const old of await box.keys()) if (old.url !== HOME && !files.includes(old.url)) await box.delete(old);
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(fetch(HOME).then(res => res.ok ? keep(res) : null).catch(() => {})); // не вышло сейчас, сохранится при следующем открытии
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const { request: q } = e, page = q.mode === 'navigate';
  if (q.method !== 'GET' || !q.url.startsWith(HOME)) return; // база и чужие адреса идут мимо
  e.respondWith((async () => {
    try {
      const res = await fetch(q);
      if (page && res.ok && !res.redirected && new URL(q.url).pathname === new URL(HOME).pathname) {
        const copy = res.clone();
        e.waitUntil(keep(copy).catch(() => {}));
      }
      return res;
    } catch (err) {
      const saved = await (await caches.open(BOX)).match(page ? HOME : q);
      if (saved) return saved;
      throw err;
    }
  })());
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { /* пустое уведомление тоже значит «ваш ход» */ }
  const code = /^[A-Z0-9]{5}$/.test(d.code) ? d.code : '';
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Ваш ход', {
      body: d.body || 'Вас ждут за столом.', icon: 'icon-192.png', badge: 'badge.png',
      tag: 'shvil-' + code, renotify: true, data: { code },
    }),
    self.navigator.setAppBadge ? self.navigator.setAppBadge(1).catch(() => {}) : null,
  ]));
});

self.addEventListener('notificationclick', e => {
  const { code } = e.notification.data || {};
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = open.find(c => c.url.endsWith('#' + code)) || open[0];
    if (!page) return self.clients.openWindow(code ? './#' + code : './');
    await page.focus();
    if (code) page.postMessage({ open: code });
  })());
});
