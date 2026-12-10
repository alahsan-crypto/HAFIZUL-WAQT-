import AOS from "aos";
import "aos/dist/aos.css";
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

const MainLayout = () => {
  const { pathname } = useLocation();
  const { user, supabase } = useNamaz();
  // Al Ahsan Messenger fills the screen under the portal navbar (like an app), without the footer.
  const messenger = pathname === "/messages" || pathname.startsWith("/messages/");

  // Installable PWA + keep this device's push subscription fresh on every page, so
  // messages ring and pop up even when the site is closed (browsers rotate subscriptions).
  // Also repairs devices subscribed with an old VAPID key or on the old /namaz worker.
  useEffect(() => {
    if (!pushSupported()) return;
    registerServiceWorker().then(async () => {
      if (!user || !supabase || Notification.permission !== "granted" || pushTurnedOff()) return;
      // Permission is granted: make sure this device has a live subscription saved for this user.
      // (Earlier only an existing subscription was re-saved, so a phone whose subscription the
      // browser dropped stayed silent until the user found the settings button again.)
      await subscribePush(supabase, user.id);
    }).catch(() => {});
  }, [user, supabase]);

  useEffect(() => {
    AOS.init({
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700,
      easing: "ease-out-cubic",
      once: true,
      offset: 40,
    });
  }, []);

  // New page: start at the top and let AOS pick up the new sections.
  useEffect(() => {
    if (!messenger) window.scrollTo(0, 0);
    const id = requestAnimationFrame(() => AOS.refresh());
    return () => cancelAnimationFrame(id);
  }, [pathname, messenger]);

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
          <AppSetupPrompt />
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
          <AppSetupPrompt />
        </div>
      )}
    </CallProvider>
  );
};

export default MainLayout;
