/* HAFIZUL WAQT (حَافِظُ الْوَقْتِ) service worker — scope "/".
 * Real device notifications: the server sends a Web Push and this worker shows it,
 * even when the app or browser tab is closed (subject to browser/OS permission).
 * Handles personal activity reminders ("Yes, started", "Remind me later",
 * "Write report") and the prayer module's reminders (adhan, jamaat, attendance). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const ICON = "/hw-icon-192.png";
const BADGE = "/hw-badge-96.png";
const toBn = (s) => String(s || "").replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]);
const isBn = () => !/^en/i.test(self.navigator.language || "");

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || "HAFIZUL WAQT";
  // Tell an open app window right away (it plays a chime, or the adhan for adhan messages).
  const tellWindows = self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((all) => all.forEach((c) => c.postMessage({
      // Prayer pop-ups listen for "namaz-push"; personal activity reminders use "hw-push".
      type: data.module === "waqt" ? "hw-push" : "namaz-push", module: data.module || "namaz", adhan: Boolean(data.adhan), attendance: Boolean(data.attendance), url: data.url || "/app",
      silent: Boolean(data.silent),
    })))
    .catch(() => {});
  const step = typeof data.step === "string" && data.step ? (data.module === "waqt" && !isBn() ? data.step : toBn(data.step)) : "";
  event.waitUntil(Promise.all([tellWindows, self.registration.showNotification(title, {
    body: [data.body || "", [data.brand, step].filter(Boolean).join(" · ")].filter(Boolean).join("\n"),
    icon: ICON,
    badge: BADGE,
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    requireInteraction: Boolean(data.requireInteraction),
    vibrate: Array.isArray(data.vibrate) ? data.vibrate : undefined,
    silent: Boolean(data.silent),
    timestamp: Date.now(),
    actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : undefined,
    data: {
      url: data.url || "/app", respond: data.respond || null,
      links: data.links || null, respond_url: data.respond_url || null, respond_map: data.respond_map || null,
    },
  })]));
});

const openUrl = async (target) => {
  const url = new URL(target || "/app", self.location.origin).href;
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of all) {
    if (c.url.startsWith(self.location.origin) && "focus" in c) {
      try { await c.navigate(url); } catch { /* cross-scope navigate can fail; focus anyway */ }
      return c.focus();
    }
  }
  return self.clients.openWindow(url);
};

const PRAYER_HEADS = {
  prayed: "আলহামদুলিল্লাহ", done: "আলহামদুলিল্লাহ", att_prayed: "আলহামদুলিল্লাহ হাজিরা সংরক্ষিত",
  att_not_prayed: "হাজিরা সংরক্ষিত — সময় থাকতে পড়ে নিন", att_qada: "কাজা আদায়ের হাজিরা সংরক্ষিত",
};

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  const data = n.data || {};
  n.close();
  // Buttons that open a page ("Write report", "আজান শুনুন").
  if (event.action && data.links && data.links[event.action]) {
    event.waitUntil(openUrl(data.links[event.action]));
    return;
  }
  // One-tap answers signed by the server ("Yes, started", "Remind me later", "নামাজ পড়েছি" …).
  if (event.action && data.respond_url && data.respond_map && data.respond_map[event.action]) {
    event.waitUntil((async () => {
      try {
        const res = await fetch(data.respond_url, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data.respond_map[event.action]),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.ok) throw new Error(String(res.status));
        const head = out.title || PRAYER_HEADS[event.action] || (isBn() ? "সংরক্ষিত" : "Saved");
        await self.registration.showNotification(head, { body: out.message || "", icon: ICON, badge: BADGE, tag: n.tag || undefined });
      } catch {
        await openUrl(data.url);
      }
    })());
    return;
  }
  // Jamaat reminder buttons ("preparing" / "going" / "later"): answer without opening the app.
  if (event.action && data.respond && data.respond.url) {
    event.waitUntil((async () => {
      try {
        const res = await fetch(data.respond.url, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...data.respond.body, r: event.action }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const bn = isBn();
        const msg = {
          going: [bn ? "জাযাকাল্লাহু খাইরান" : "JazakAllahu khairan", bn ? "ট্র্যাকারে জামাতে নামাজ হিসেবে লেখা হয়েছে।" : "Marked as prayed in jamaat in your tracker."],
          preparing: [bn ? "মাশাআল্লাহ, জামাতে দেখা হবে" : "MashaAllah, see you at the jamaat", bn ? "আর বারবার মনে করাব না; জামাত শুরুর সময় একবার জানাব।" : "No more repeats; we'll call once when the jamaat starts."],
          later: [bn ? "ঠিক আছে, পরে পড়ে নিতে ভুলবেন না" : "OK, don't forget to pray", bn ? "পড়ার পর ট্র্যাকারে চিহ্ন দিন।" : "Mark it in your tracker after you pray."],
        }[event.action] || [bn ? "ধন্যবাদ" : "Thank you", ""];
        await self.registration.showNotification(msg[0], { body: msg[1], icon: ICON, badge: BADGE, tag: n.tag || undefined });
      } catch {
        await openUrl(data.url);
      }
    })());
    return;
  }
  event.waitUntil(openUrl(data.url));
});

// When the browser rotates the subscription, the app re-subscribes on the next visit.
self.addEventListener("pushsubscriptionchange", () => {});
