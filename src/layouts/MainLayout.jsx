import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Footer from "../components/Footer";
import Navbar from "../components/Navbar";
import { CallProvider } from "../messages/calls/CallProvider";
import InboxLiveAlert from "../namaz/components/InboxLiveAlert";
import AiCallWatcher from "../aicall/AiCallWatcher";
import AppSetupPrompt from "../aicall/AppSetupPrompt";
import { useNamaz } from "../namaz/context/NamazContext";
import { pushSupported, pushTurnedOff, registerServiceWorker, subscribePush } from "../namaz/lib/push";
import { ensureNativeLinked, isNativeApp } from "../native/nativeApp";
import { useScrollReveal } from "../motion/scrollReveal";

const MainLayout = () => {
  const { pathname } = useLocation();
  const { user, supabase } = useNamaz();
  // Al Ahsan Messenger fills the screen under the portal navbar (like an app), without the footer.
  const messenger = pathname === "/messages" || pathname.startsWith("/messages/");

  // Installable PWA + keep this device's push subscription fresh on every page, so
  // messages ring and pop up even when the site is closed (browsers rotate subscriptions).
  // Also repairs devices subscribed with an old VAPID key or on the old /namaz worker.
  const native = isNativeApp();

  // Inside the Android apps (own WebView): notifications come through Firebase to the native code. Link the
  // phone to the signed-in account automatically (no code to type) and keep it linked after account changes.
  useEffect(() => {
    if (!native || !user || !supabase) return;
    ensureNativeLinked(supabase, user).catch(() => {});
    const again = () => { if (document.visibilityState === "visible") ensureNativeLinked(supabase, user).catch(() => {}); };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [native, user, supabase]);

  useEffect(() => {
    if (native || !pushSupported()) return;
    registerServiceWorker().then(async () => {
      if (!user || !supabase || Notification.permission !== "granted" || pushTurnedOff()) return;
      // Permission is granted: make sure this device has a live subscription saved for this user.
      // (Earlier only an existing subscription was re-saved, so a phone whose subscription the
      // browser dropped stayed silent until the user found the settings button again.)
      await subscribePush(supabase, user.id);
    }).catch(() => {});
  }, [user, supabase, native]);

  // New page: start at the top; sections fade in and rise as they scroll into view.
  useEffect(() => {
    if (!messenger) window.scrollTo(0, 0);
  }, [pathname, messenger]);
  useScrollReveal(pathname, messenger);

  return (
    <CallProvider>
      {messenger ? (
        <div className="flex h-[100dvh] flex-col overflow-hidden bg-slate-50 dark:bg-slate-950">
          <nav className="hidden w-11/12 mx-auto py-2 md:block">
            <Navbar />
          </nav>
          <main className="min-h-0 flex-1 md:pb-4">
            <div className="mx-auto h-full max-w-7xl md:w-11/12">
              <Outlet />
            </div>
          </main>
          <InboxLiveAlert />
          <AiCallWatcher />
          {!native && <AppSetupPrompt />}
        </div>
      ) : (
        <div className="min-h-screen flex flex-col bg-slate-50">
          <nav className="w-11/12 mx-auto py-2">
            <Navbar />
          </nav>
          <main className="flex-1 bg-gray-50 py-5">
            <div className="w-11/12 mx-auto max-w-6xl">
              <Outlet />
            </div>
          </main>
          <Footer />
          {/* New message on any page: pops up at the top with a sound (adhan for adhan time). */}
          <InboxLiveAlert />
          <AiCallWatcher />
          {!native && <AppSetupPrompt />}
        </div>
      )}
    </CallProvider>
  );
};

export default MainLayout;
