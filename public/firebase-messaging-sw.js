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
      // When payload.notification is present, FCM displays the notification natively via webpush.notification.
      // Only show manually here for data-only messages to prevent duplicate OS notifications.
      if (payload.notification) return;

      const data = payload.data || {};
      const title = data.title || 'MaSaRi';
      const body = data.body || 'Queue update';
      const targetUrl =
        data.url ||
        (data.ticketId && data.businessId
          ? `/ticket-status?ticket=${encodeURIComponent(data.ticketId)}&biz=${encodeURIComponent(data.businessId)}`
          : '/customer-dashboard');

      return self.registration.showNotification(title, {
        body,
        tag: data.notificationId || data.ticketId || 'masari-queue-update',
        renotify: true,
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
  const targetUrl = (event.notification.data && event.notification.data.url) || '/customer-dashboard';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if ('navigate' in client) {
            return client.navigate(targetUrl).then(() => client.focus()).catch(() => client.focus());
          }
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
