// Uygulama kabuğunu önbellekte tutar; ntfy.sh'ten gelen Web Push'u çözüp bildirim gösterir.
importScripts("data.js?v=1", "store.js?v=1");
const CACHE = "fisilti-v1";
const SHELL = ["./", "index.html", "tokens.css?v=1", "components.css?v=1", "data.js?v=1", "store.js?v=1", "app.js?v=1", "manifest.webmanifest", "icons/touch-180.png", "icons/app-192.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(SHELL.map(u => fetch(u, { cache: "no-cache" }).then(r => r.ok && c.put(u, r)))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.hostname === "ntfy.sh") return;
  const own = url.origin === location.origin, nav = e.request.mode === "navigate";
  // İkonlara ve manifeste karışma: iOS "Ana Ekrana Ekle" sırasında bunları doğrudan alsın.
  if (own && !nav && !/\.(css|js)$/.test(url.pathname)) return;
  // Önce ağ (güncel sürüm), ağ yoksa önbellek. Kendi dosyalarda HTTP önbelleğini atla.
  const net = own ? fetch(url.href, { cache: "no-cache" }) : fetch(e.request);
  e.respondWith(
    net.then(r => {
      if (r.ok && (own || url.hostname.endsWith("gstatic.com") || url.hostname.endsWith("googleapis.com"))) {
        const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return r;
    }).catch(() => caches.match(e.request).then(r => r || (nav ? caches.match("./") : Response.error())))
  );
});

const tellClients = msg => self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => cs.forEach(c => c.postMessage(msg)));

// ntfy.sh Web Push yükü: { event: "message", message: {...} } veya { event: "subscription_expiring" }
// iOS her push'ta bildirim ister; göstermezsek aboneliği iptal edebilir. Bu yüzden her durumda bir bildirim gösterilir.
async function handlePush(d) {
  const home = self.registration.scope;
  let body = "Yeni bir fısıltı var", tag, url = home;
  try {
    if (d.event === "message" && d.message) {
      const m = d.message;
      if ((m.tags || []).includes("k_join")) {
        const cfg = await completePair(m);
        body = `${cfg?.nameB || m.title} Fısıltı'ya bağlandı 🎉 İlk soru hazır.`;
      } else {
        const key = await metaGet("key"), ev = await unseal(m.message, key);
        if (ev && ev.id) {
          tag = ev.id;
          if (ev.t !== "have" && ev.t !== "test") await eventsPut([ev]);
          const cfg = (await metaGet("cfg")) || {};
          body = notifText(ev, reduce(await eventsAll()), cfg);
          url = home + (ev.cid ? "#c" : "#q");
        }
      }
    } else if (d.event === "subscription_expiring") {
      body = "Bildirimler kapanmak üzere. Tazelemek için Fısıltı'yı bir kez aç.";
    }
  } catch (err) { /* metin genel kalır */ }
  await tellClients({ type: "ev" });
  return self.registration.showNotification("Fısıltı", { body, tag, data: { url }, icon: "icons/app-192.png", badge: "icons/app-192.png" });
}
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) {}
  e.waitUntil(handlePush(d));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = e.notification.data?.url || self.registration.scope;
  const tab = url.endsWith("#c") ? "c" : "q";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    const c = cs.find(c => c.url.startsWith(self.registration.scope));
    if (c) { c.postMessage({ type: "tab", tab }); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
