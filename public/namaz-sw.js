/* HAFIZUL WAQT service worker: Web Push + notification clicks. Scope: / (whole site)
 * Carries both the prayer reminders and the personal 24-hour routine reminders
 * (module "waqt": "হ্যাঁ, শুরু করেছি", "পরে মনে করান", "রিপোর্ট লিখুন") and messages between
 * users (module "chat": opens the conversation at /messages/<id>) and Al Ahsan Messenger
 * incoming calls (module "call": "ধরুন" / "কেটে দিন", opens /messages/call/<id>) and the
 * reminder AI voice calls (module "aicall": opens /call/ai/<id>).
 * Works the same in the browser and in the installed app (PWA): the server sends the
 * push, so reminders arrive even when the app is closed. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const toBn = (s) => String(s || "").replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]);

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  // Official account messages show the sender (HAFIZUL WAQT) in front of the title.
  const rawTitle = data.title || "HAFIZUL WAQT";
  const title = data.sender && !String(rawTitle).startsWith(data.sender) ? `${data.sender} · ${rawTitle}` : rawTitle;
  const waqt = data.module === "waqt";
  const chat = data.module === "chat";
  const call = data.module === "call";
  // Tell an open portal window right away, so it shows the pop-up (and plays the adhan) without waiting.
  const tellWindows = self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((all) => all.forEach((c) => c.postMessage({ type: data.module === "aicall" ? "aicall-push" : call ? "call-push" : chat ? "chat-push" : waqt ? "hw-push" : "namaz-push", module: data.module || "namaz", adhan: Boolean(data.adhan), attendance: Boolean(data.attendance), url: data.url || "/namaz" })))
    .catch(() => {});
  // Delivery receipt (signed by the server): tells the Notification Center it reached this phone.
  const r = data.receipt;
  const receipt = r && r.url && r.j && r.s
    ? fetch(r.url, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ j: r.j, s: r.s }), keepalive: true }).catch(() => {})
    : Promise.resolve();
  event.waitUntil(Promise.all([tellWindows, receipt, self.registration.showNotification(title, {
    // Brand line (and "২/৫" for repeated reminders) under the message text.
    body: [data.body || "", [data.brand, typeof data.step === "string" ? toBn(data.step) : ""].filter(Boolean).join(" · ")].filter(Boolean).join("\n"),
    icon: "/namaz-icon-192.png",
    badge: "/namaz-icon-192.png",
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    requireInteraction: Boolean(data.requireInteraction),
    vibrate: Array.isArray(data.vibrate) ? data.vibrate : undefined,
    // The user's per-category sound switch (Messenger > Settings > Notification sounds).
    silent: Boolean(data.silent),
    timestamp: data.sent_at ? new Date(data.sent_at).getTime() || undefined : undefined,
    actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : undefined,
    data: {
      url: data.url || "/namaz", respond: data.respond || null, call_id: data.call_id || null, ai_call_id: data.ai_call_id || null,
      category: data.category || null, conversation_id: data.conversation_id || null, message_id: data.message_id || null,
      // Admin-rule messages: button links ("আজান শুনুন", custom links) and one-tap answers ("পড়েছি", "পরে মনে করান").
      links: data.links || null, respond_url: data.respond_url || null, respond_map: data.respond_map || null,
    },
  })]));
});

const openUrl = async (target) => {
  const url = new URL(target || "/namaz", self.location.origin).href;
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of all) {
    if (c.url.startsWith(self.location.origin) && "focus" in c) {
      try { await c.navigate(url); } catch { /* a window outside the worker's scope can't be navigated; focus it anyway */ }
      return c.focus();
    }
  }
  return self.clients.openWindow(url);
};

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  const data = n.data || {};
  n.close();
  // HAFIZUL WAQT AI voice call: answer / decline on the call screen (the app holds the session).
  if (data.ai_call_id) {
    const q = event.action === "aicall-decline" ? "?decline=1" : event.action === "aicall-answer" ? "?answer=1" : "";
    event.waitUntil(openUrl(`/call/ai/${data.ai_call_id}${q}`));
    return;
  }
  // Incoming Messenger call: answer or decline in the app (the app holds the signed-in session).
  if (data.call_id) {
    const base = `/messages/call/${data.call_id}`;
    event.waitUntil(openUrl(event.action === "call-decline" ? `${base}?decline=1` : `${base}?answer=${event.action === "call-answer" ? 1 : 0}`));
    return;
  }
  // Admin-rule buttons that open a page ("আজান শুনুন" opens the portal and plays the adhan).
  if (event.action && data.links && data.links[event.action]) {
    event.waitUntil(openUrl(data.links[event.action]));
    return;
  }
  // Admin-rule one-tap answers: "পড়েছি" marks the prayer in the tracker, "পড়ে নিব" starts the
  // follow-ups, "পরে মনে করান" snoozes, "ইফতার করেছি" stops the day's Iftar messages.
  if (event.action && data.respond_url && data.respond_map && data.respond_map[event.action]) {
    event.waitUntil((async () => {
      try {
        const res = await fetch(data.respond_url, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data.respond_map[event.action]),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.ok) throw new Error(String(res.status));
        const head = out.title || { prayed: "আলহামদুলিল্লাহ", done: "আলহামদুলিল্লাহ", att_prayed: "আলহামদুলিল্লাহ হাজিরা সংরক্ষিত", att_not_prayed: "হাজিরা সংরক্ষিত — সময় থাকতে পড়ে নিন", att_qada: "কাজা আদায়ের হাজিরা সংরক্ষিত" }[event.action] || "ঠিক আছে";
        await self.registration.showNotification(head, {
          body: out.message || "", icon: "/namaz-icon-192.png", badge: "/namaz-icon-192.png", tag: n.tag || undefined,
        });
      } catch {
        await openUrl(data.url);
      }
    })());
    return;
  }
  // Jamaat reminder action buttons ("preparing" / "going" / "later"): answer without opening the app.
  if (event.action && data.respond && data.respond.url) {
    event.waitUntil((async () => {
      try {
        const res = await fetch(data.respond.url, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...data.respond.body, r: event.action }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const bn = !/^en/i.test(self.navigator.language || "");
        const msg = {
          going: [bn ? "জাযাকাল্লাহু খাইরান" : "JazakAllahu khairan", bn ? "ট্র্যাকারে জামাতে নামাজ হিসেবে লেখা হয়েছে।" : "Marked as prayed in jamaat in your tracker."],
          preparing: [bn ? "মাশাআল্লাহ, জামাতে দেখা হবে" : "MashaAllah, see you at the jamaat", bn ? "আর বারবার মনে করাব না; জামাত শুরুর সময় একবার জানাব।" : "No more repeats; we'll call once when the jamaat starts."],
          later: [bn ? "ঠিক আছে, পরে পড়ে নিতে ভুলবেন না" : "OK, don't forget to pray", bn ? "পড়ার পর ট্র্যাকারে চিহ্ন দিন।" : "Mark it in your tracker after you pray."],
        }[event.action] || [bn ? "ধন্যবাদ" : "Thank you", ""];
        await self.registration.showNotification(msg[0], {
          body: msg[1],
          icon: "/namaz-icon-192.png", badge: "/namaz-icon-192.png", tag: n.tag || undefined,
        });
      } catch {
        await openUrl(data.url); // fall back to the answer page in the app
      }
    })());
    return;
  }
  event.waitUntil(openUrl(data.url));
});

// Rotated subscriptions are re-registered by the worker itself, so the phone keeps receiving even if the
// site is not opened again. The page stores { endpoint, auth, renew_url, key } here after each save
// (rememberPushIdentity in src/namaz/lib/push.js); the old endpoint + its auth secret prove ownership.
const IDENTITY_CACHE = "hw-push-identity-v1";
const IDENTITY_KEY = "/__hw_push_identity";
const readIdentity = () => caches.open(IDENTITY_CACHE)
  .then((c) => c.match(IDENTITY_KEY)).then((r) => (r ? r.json() : null)).catch(() => null);
const writeIdentity = (v) => caches.open(IDENTITY_CACHE)
  .then((c) => c.put(IDENTITY_KEY, new Response(JSON.stringify(v), { headers: { "Content-Type": "application/json" } }))).catch(() => {});
const b64urlToBytes = (s) => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

self.addEventListener("message", (event) => {
  const d = event.data || {};
  if (d.type === "push-identity" && d.endpoint && d.auth && d.renew_url) {
    event.waitUntil(writeIdentity({ endpoint: d.endpoint, auth: d.auth, renew_url: d.renew_url, key: d.key || null }));
  }
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const id = await readIdentity();
    const oldKey = event.oldSubscription && event.oldSubscription.options && event.oldSubscription.options.applicationServerKey;
    const key = oldKey || (id && id.key ? b64urlToBytes(id.key) : null);
    if (!key) return;
    const sub = event.newSubscription || await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    const oldEndpoint = (event.oldSubscription && event.oldSubscription.endpoint) || (id && id.endpoint);
    if (id && id.renew_url && oldEndpoint && id.auth) {
      const res = await fetch(id.renew_url, {
        method: "POST", headers: { "Content-Type": "text/plain" }, keepalive: true,
        body: JSON.stringify({ action: "renew", old_endpoint: oldEndpoint, old_auth: id.auth, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }),
      }).catch(() => null);
      if (res && res.ok) await writeIdentity({ ...id, endpoint: j.endpoint, auth: j.keys.auth });
    }
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    all.forEach((c) => c.postMessage({ type: "push-resubscribed" }));
  })().catch(() => {}));
});
