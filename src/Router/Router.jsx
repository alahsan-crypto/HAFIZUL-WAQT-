import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";
import MainLayout from "../layouts/MainLayout";
import NotFound from "../Pages/NotFound";
import AdminRoute from "./AdminRoute";
import { namazRoute } from "../namaz/routes";
import { routineRoute } from "../waqt/routes";
import { messagesRoute } from "../messages/routes";
import { NamazProvider } from "../namaz/context/NamazContext";

// The site content editor is only for the admin; load it on demand.
const AdminSettings = lazy(() => import("../Pages/AdminSettings"));
// Public pages (sliders, FAQ) load on demand so the portal starts faster.
const Home = lazy(() => import("../Pages/Home"));
const AboutUs = lazy(() => import("../Pages/AboutUs"));
const Contact = lazy(() => import("../Pages/Contact"));
// HAFIZUL WAQT AI voice call screen (opened by the incoming-call watcher or the call notification).
const AiCallScreen = lazy(() => import("../aicall/AiCallScreen"));

const Loading = () => (
  <div className="flex min-h-[40vh] items-center justify-center">
    <span className="loading loading-dots loading-lg text-primary"></span>
  </div>
);

// Old addresses from the donation website and the removed password login keep working.
const redirect = (path, to) => ({ path, element: <Navigate to={to} replace /> });

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <NamazProvider><MainLayout /></NamazProvider>,
      errorElement: <NotFound />,
      children: [
        { path: "/", element: <Suspense fallback={<Loading />}><Home /></Suspense> },
        { path: "about", element: <Suspense fallback={<Loading />}><AboutUs /></Suspense> },
        { path: "contact", element: <Suspense fallback={<Loading />}><Contact /></Suspense> },
        {
          path: "admin",
          element: (
            <AdminRoute>
              <Suspense fallback={<Loading />}>
                <AdminSettings />
              </Suspense>
            </AdminRoute>
          ),
        },
        redirect("login", "/namaz/login"),
        redirect("register", "/namaz/register"),
        redirect("forgot-password", "/namaz/forgot-password"),
        redirect("profile", "/namaz/profile"),
        redirect("update-profile", "/namaz/profile"),
        redirect("dashboard", "/namaz/profile"),
        redirect("campaigns", "/namaz/calendar"),
        redirect("donate", "/namaz"),
        redirect("how-to-help", "/namaz"),
        redirect("details/:id", "/namaz"),
        redirect("how-it-works", "/"),
        redirect("namaz/jamaat-calendar", "/namaz/jamaat"),
        redirect("qibla", "/namaz/jamaat"),
        namazRoute,
        routineRoute,
        messagesRoute,
        { path: "call/ai/:id", element: <Suspense fallback={<Loading />}><AiCallScreen /></Suspense> },
        redirect("app", "/routine"),
        redirect("app/*", "/routine"),
        { path: "*", element: <NotFound embedded /> },
      ],
    },
  ],
  {
    future: {
      v7_startTransition: true,
      v7_relativeSplatPath: true,
      v7_fetcherPersist: true,
      v7_normalizeFormMethod: true,
      v7_partialHydration: true,
      v7_skipActionErrorRevalidation: true,
    },
  }
);

export default router;
