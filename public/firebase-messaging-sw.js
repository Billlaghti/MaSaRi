/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.6.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.6.0/firebase-messaging-compat.js');

let messagingInitialized = false;

async function initMessagingFromConfig() {
  if (messagingInitialized) return;
  try {
    const res = await fetch('/firebase-config.json');
    if (!res.ok) return;
    const config = await res.json();
    if (!config || !config.apiKey || !config.messagingSenderId) return;

    if (!firebase.apps.length) {
      firebase.initializeApp(config);
    }
    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      const data = payload.data || {};
      const title = (payload.notification && payload.notification.title) || data.title || 'MaSaRi';
      const body = (payload.notification && payload.notification.body) || data.body || 'Queue update';
      const targetUrl = data.url || (data.ticketId && data.businessId
        ? `/ticket-status?ticket=${encodeURIComponent(data.ticketId)}&biz=${encodeURIComponent(data.businessId)}`
        : '/');

      self.registration.showNotification(title, {
        body,
        tag: data.notificationId || data.ticketId || 'masari-queue-update',
        renotify: false,
        data: { url: targetUrl },
      });
    });
    messagingInitialized = true;
  } catch {
    // Silent fallback if config is unavailable in preview
  }
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([self.clients.claim(), initMessagingFromConfig()]));
});

initMessagingFromConfig();

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
