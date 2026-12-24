/* Швиль — принимает уведомления, когда игра закрыта. Файлы игры не кеширует: обновления сайта видны сразу. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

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
