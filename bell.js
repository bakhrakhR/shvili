/* Швиль — колокольчик: уведомления о ходе. Настоящий пуш приходит и в закрытую игру, для него нужна
   функция shvil-push в Supabase. Без неё страница зовёт сама, пока вкладка с игрой открыта. */
(function () {
  'use strict';
  const nav = navigator, { Net } = window;
  const ios = /iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const home = matchMedia('(display-mode: standalone)').matches || nav.standalone === true; // открыто с иконки на экране «Домой»
  const able = 'serviceWorker' in nav && 'Notification' in window && window.isSecureContext;

  const wanted = {
    get() { try { return localStorage.getItem('shvil.bell') === 'true'; } catch { return this.now; } },
    set(v) { this.now = v; try { localStorage.setItem('shvil.bell', v); } catch { /* только до закрытия страницы */ } },
    now: false,
  };
  // ios: сначала нужна иконка на экране «Домой»; none: браузер не умеет; denied: запрещено в настройках; off, on
  const state = () => able ? Notification.permission === 'denied' ? 'denied' : Notification.permission === 'granted' && wanted.get() ? 'on' : 'off'
    : ios && !home ? 'ios' : 'none';

  let worker = null;
  const ready = () => worker ||= nav.serviceWorker.register('sw.js').then(() => nav.serviceWorker.ready).catch(e => { worker = null; throw e; });
  const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const text = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  // Подписать это устройство на комнату. push: позовём всегда, tab: только пока вкладка открыта.
  async function attach(r) {
    if (state() !== 'on' || !r || r.local || !r.token) return null;
    try {
      const reg = await ready(), key = r.push || await Net.pushKey();
      let sub = await reg.pushManager.getSubscription();
      if (sub && sub.options.applicationServerKey && text(sub.options.applicationServerKey) !== key) { await sub.unsubscribe(); sub = null; }
      sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      await Net.bell(r.code, r.token, sub.toJSON(), true);
      return 'push';
    } catch { return 'tab'; }
  }
  // Вызывать прямо из нажатия: иначе браузер не покажет вопрос о разрешении.
  async function enable() {
    if (await Notification.requestPermission() !== 'granted') return false;
    wanted.set(true);
    return true;
  }
  async function disable(r) {
    wanted.set(false);
    try {
      const reg = await nav.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
      if (!sub) return;
      if (r && r.token) await Net.bell(r.code, r.token, sub.toJSON(), false).catch(() => {});
      await sub.unsubscribe();
    } catch { /* подписки и не было */ }
  }
  async function ring(code) { // зовёт сама страница
    try { (await ready()).showNotification('Ваш ход', { body: `Вас ждут за столом, комната ${code}.`, tag: 'shvil-' + code, renotify: true, icon: 'icon-192.png', badge: 'badge.png', data: { code } }); } catch { /* останется заголовок вкладки */ }
  }
  async function hush(code) { // игрок уже здесь, звать незачем
    try {
      const reg = able && await nav.serviceWorker.getRegistration();
      if (reg) for (const n of await reg.getNotifications({ tag: 'shvil-' + code })) n.close();
      if (nav.clearAppBadge) await nav.clearAppBadge();
    } catch { /* нечего убирать */ }
  }
  window.Bell = { state, attach, enable, disable, ring, hush, home };
})();
