/* Shows notifications and sets the icon badge. No offline caching. */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data.json();
  } catch {}
  const jobs = [
    self.registration.showNotification(data.title || 'The Writing Desk', {
      body: data.body || 'Something new on the desk.',
      icon: 'icon-192.png',
      badge: 'icon-192.png',
      tag: 'desk',
      renotify: true,
    }),
  ];
  if (typeof data.badge === 'number' && self.navigator.setAppBadge) {
    jobs.push(data.badge ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge());
  }
  event.waitUntil(Promise.all(jobs).catch(() => {}));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if ('focus' in c) return c.focus();
      return self.clients.openWindow('./');
    }),
  );
});
