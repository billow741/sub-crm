const CACHE_NAME = 'sunnybridge-pwa-v4'; // v4: 绑定链接竞态修复，升版清旧缓存

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // 清掉旧版本缓存，避免旧 index.html 卡住新代码；页面本身走 network-first 不入缓存
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // 导航/HTML 一律 network-first（不缓存页面），保证绑定链接等新代码立即生效；
  // 其余请求同样直连网络，离线才回落提示。PWA minimal offline support to pass Chrome WebAPK validation
  event.respondWith(
    fetch(event.request).catch(() => {
      return new Response('目前处于离线状态 / You are offline', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: new Headers({ 'Content-Type': 'text/plain; charset=utf-8' })
      });
    })
  );
});

// --- Push Notification Handlers ---
self.addEventListener('push', function(event) {
  if (event.data) {
    try {
      const data = event.data.json();
      const title = data.title || 'SunnyBridge 通知';
      const options = {
        body: data.body || '您有一条新通知',
        icon: '/logo.png',
        badge: '/badge.png',
        data: data.url || '/'
      };
      event.waitUntil(self.registration.showNotification(title, options));
    } catch (e) {
      // Fallback if not JSON
      event.waitUntil(self.registration.showNotification('SunnyBridge 通知', { body: event.data.text() }));
    }
  }
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const urlToOpen = event.notification.data || '/';
  
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(windowClients) {
      // Check if there is already a window/tab open with the target URL
      for (let i = 0; i < windowClients.length; i++) {
        let client = windowClients[i];
        if (client.url.includes(urlToOpen) && 'focus' in client) {
          return client.focus();
        }
      }
      // If not, open a new window
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});
