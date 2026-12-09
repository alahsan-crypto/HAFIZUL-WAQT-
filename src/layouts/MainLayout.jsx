import AOS from "aos";
import "aos/dist/aos.css";
import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Footer from "../components/Footer";
import Navbar from "../components/Navbar";
import InboxLiveAlert from "../namaz/components/InboxLiveAlert";
import { useNamaz } from "../namaz/context/NamazContext";
import { currentSubscription, pushSupported, pushWasMoved, registerServiceWorker, subscribePush } from "../namaz/lib/push";

const MainLayout = () => {
  const { pathname } = useLocation();
  const { user, supabase } = useNamaz();

  // Installable PWA + keep this device's push subscription fresh on every page, so
  // messages ring and pop up even when the site is closed (browsers rotate subscriptions).
  // Also repairs devices subscribed with an old VAPID key or on the old /namaz worker.
  useEffect(() => {
    if (!pushSupported()) return;
    registerServiceWorker().then(async () => {
      if (!user || !supabase || Notification.permission !== "granted") return;
      if ((await currentSubscription()) || pushWasMoved()) await subscribePush(supabase, user.id);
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
    window.scrollTo(0, 0);
    const id = requestAnimationFrame(() => AOS.refresh());
    return () => cancelAnimationFrame(id);
  }, [pathname]);

  return (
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
    </div>
  );
};

export default MainLayout;
