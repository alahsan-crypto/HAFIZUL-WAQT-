/* eslint-disable react-refresh/only-export-components, react/prop-types */
import { Suspense, lazy } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { useNamaz } from "./context/NamazContext";
import PortalLayout from "./components/PortalLayout";
import { Spinner } from "./components/ui";

// Portal pages are code-split so the donation site does not download them.
const Today = lazy(() => import("./pages/Today"));
const Calendar = lazy(() => import("./pages/Calendar"));
const Tracker = lazy(() => import("./pages/Tracker"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Inbox = lazy(() => import("./pages/Inbox"));
const JamaatRespond = lazy(() => import("./pages/JamaatRespond"));
const RuleAction = lazy(() => import("./pages/RuleAction"));
const Report = lazy(() => import("./pages/Report"));
const JamaatCalendar = lazy(() => import("./pages/JamaatCalendar"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const MyMosque = lazy(() => import("./pages/MyMosque"));
const AdminDashboard = lazy(() => import("./admin/AdminDashboard"));

export const S = ({ children }) => <Suspense fallback={<div className="py-16 text-center"><Spinner /></div>}>{children}</Suspense>;

/** Redirect that keeps ?query and #hash (password-reset tokens arrive in the hash). */
export function KeepQuery({ to }) {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}
function InboxRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/inbox/${id}${search}`} replace />;
}
export const InboxPage = Inbox;

/** Signed-in super admin only (role from the database, enforced again by RLS). */
function RequireAdmin({ children }) {
  const { ready, user, userLoaded, isAdmin } = useNamaz();
  if (!ready || (user && !userLoaded)) return <div className="py-16 text-center"><Spinner /></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (!isAdmin) return <Navigate to="/namaz" replace />;
  return children;
}

// Inside the HAFIZUL WAQT app frame (AppShell), as its own module.
export const namazRoute = {
  path: "namaz",
  element: <PortalLayout />,
  children: [
    { index: true, element: <S><Today /></S> },
    { path: "calendar", element: <S><Calendar /></S> },
    // The Qibla compass was removed; old links open the jamaat calendar instead.
    { path: "qibla", element: <Navigate to="/namaz/jamaat" replace /> },
    { path: "tracker", element: <S><Tracker /></S> },
    { path: "report", element: <S><Report /></S> },
    { path: "jamaat", element: <S><JamaatCalendar /></S> },
    { path: "dashboard", element: <S><Dashboard /></S> },
    { path: "my-mosque", element: <S><MyMosque /></S> },
    // Location now lives on the Reminders page (district + mosque); old links still work.
    { path: "settings", element: <Navigate to="/namaz/notifications" replace /> },
    { path: "notifications", element: <S><Notifications /></S> },
    { path: "inbox", element: <Navigate to="/inbox" replace /> },
    { path: "inbox/:id", element: <InboxRedirect /> },
    { path: "respond", element: <S><JamaatRespond /></S> },
    { path: "action", element: <S><RuleAction /></S> },
    // Sign-in and the profile moved to the app level; old links keep working.
    { path: "login", element: <KeepQuery to="/login" /> },
    { path: "register", element: <KeepQuery to="/register" /> },
    { path: "forgot-password", element: <KeepQuery to="/forgot-password" /> },
    { path: "reset-password", element: <KeepQuery to="/reset-password" /> },
    { path: "profile", element: <Navigate to="/app/settings" replace /> },
    { path: "admin/*", element: <RequireAdmin><S><AdminDashboard /></S></RequireAdmin> },
  ],
};
