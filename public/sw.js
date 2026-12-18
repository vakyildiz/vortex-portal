/* Vortex servis çalışanı: yalnız telefon bildirimi. Önbellek tutmaz;
   portal her zaman sunucudan güncel gelir. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let v = {};
  try { v = e.data ? e.data.json() : {}; } catch { v = { metin: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(v.baslik || 'Vortex', {
    body: v.metin || '', tag: v.etiket, renotify: true,
    icon: '/simge-192.png', badge: '/simge-192.png', data: { url: v.url || '/' },
  }));
});

// Bildirime dokununca: açık portal varsa ona geç ve talebi aç, yoksa yeni pencere
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const acik = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of acik) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        c.postMessage({ tur: 'ac', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
