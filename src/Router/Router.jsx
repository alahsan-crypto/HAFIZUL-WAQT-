/* eslint-disable react-refresh/only-export-components */
import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";
import MainLayout from "../layouts/MainLayout";
import AboutUs from "../Pages/AboutUs";
import Contact from "../Pages/Contact";
import NotFound from "../Pages/NotFound";
import AdminRoute from "./AdminRoute";
import { InboxPage, KeepQuery, S, namazRoute } from "../namaz/routes";
import { NamazProvider } from "../namaz/context/NamazContext";
import AppShell from "../waqt/components/AppShell";
import AuthLayout from "../waqt/components/AuthLayout";
import RequireUser from "../waqt/components/RequireUser";
import Landing from "../waqt/pages/Landing";

// HAFIZUL WAQT pages load on demand.
const AdminSettings = lazy(() => import("../Pages/AdminSettings"));
const Dashboard = lazy(() => import("../waqt/pages/Dashboard"));
const Schedule = lazy(() => import("../waqt/pages/Schedule"));
const Timeline = lazy(() => import("../waqt/pages/Timeline"));
const CheckIn = lazy(() => import("../waqt/pages/CheckIn"));
const Analytics = lazy(() => import("../waqt/pages/Analytics"));
const History = lazy(() => import("../waqt/pages/History"));
const Notifications = lazy(() => import("../waqt/pages/Notifications"));
const Settings = lazy(() => import("../waqt/pages/Settings"));
const auth = (name) => lazy(() => import("../namaz/pages/Auth").then((m) => ({ default: m[name] })));
const Login = auth("NamazLogin");
const Register = auth("NamazRegister");
const Forgot = auth("NamazForgotPassword");
const Reset = auth("NamazResetPassword");

const Loading = () => (
  <div className="flex min-h-[40vh] items-center justify-center">
    <span className="loading loading-dots loading-lg text-primary"></span>
  </div>
);

const redirect = (path, to) => ({ path, element: <Navigate to={to} replace /> });
const app = (el) => <RequireUser><S>{el}</S></RequireUser>;

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <NamazProvider><Outlet /></NamazProvider>,
      errorElement: <NotFound />,
      children: [
        { index: true, element: <Landing /> },

        // Sign-in
        {
          element: <AuthLayout />,
          children: [
            { path: "login", element: <S><Login /></S> },
            { path: "register", element: <S><Register /></S> },
            { path: "forgot-password", element: <S><Forgot /></S> },
            { path: "reset-password", element: <S><Reset /></S> },
          ],
        },

        // The app: personal 24-hour schedule + the prayer module + inbox
        {
          element: <AppShell />,
          children: [
            {
              path: "app",
              children: [
                { index: true, element: app(<Dashboard />) },
                { path: "schedule", element: app(<Schedule />) },
                { path: "timeline", element: app(<Timeline />) },
                { path: "checkin/:id", element: app(<CheckIn />) },
                { path: "analytics", element: app(<Analytics />) },
                { path: "history", element: app(<History />) },
                { path: "notifications", element: app(<Notifications />) },
                { path: "settings", element: app(<Settings />) },
                { path: "*", element: <Navigate to="/app" replace /> },
              ],
            },
            { path: "inbox", element: <S><InboxPage /></S> },
            { path: "inbox/:id", element: <S><InboxPage /></S> },
            namazRoute,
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
          ],
        },

        // Foundation pages
        {
          element: <MainLayout />,
          children: [
            { path: "about", element: <AboutUs /> },
            { path: "contact", element: <Contact /> },
          ],
        },

        // Old addresses keep working.
        redirect("profile", "/app/settings"),
        redirect("update-profile", "/app/settings"),
        redirect("dashboard", "/app"),
        redirect("campaigns", "/namaz/calendar"),
        redirect("donate", "/namaz"),
        redirect("how-to-help", "/namaz"),
        redirect("details/:id", "/namaz"),
        redirect("how-it-works", "/"),
        redirect("namaz/jamaat-calendar", "/namaz/jamaat"),
        redirect("qibla", "/namaz/jamaat"),
        { path: "signin", element: <KeepQuery to="/login" /> },
        { path: "*", element: <NotFound /> },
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
