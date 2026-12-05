/* eslint-disable react-refresh/only-export-components, react/prop-types */
// HAFIZUL WAQT — "আমার ২৪ ঘণ্টা": the personal routine module. It lives inside
// the same portal frame as the prayer pages (same header, theme and pop-ups).
import { Suspense, lazy } from "react";
import { Navigate, NavLink, Outlet } from "react-router-dom";
import PortalLayout from "../namaz/components/PortalLayout";
import { Spinner } from "../namaz/components/ui";
import RequireUser from "./components/RequireUser";
import { WaqtProvider } from "./context/WaqtContext";
import { useL } from "./lib/useL";
import { ROUTINE_MENU } from "./menu";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Schedule = lazy(() => import("./pages/Schedule"));
const Timeline = lazy(() => import("./pages/Timeline"));
const CheckIn = lazy(() => import("./pages/CheckIn"));
const Analytics = lazy(() => import("./pages/Analytics"));
const History = lazy(() => import("./pages/History"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Settings = lazy(() => import("./pages/Settings"));

const S = ({ children }) => <Suspense fallback={<div className="py-16 text-center"><Spinner /></div>}>{children}</Suspense>;


function RoutineTabs() {
  const { L } = useL();
  return (
    <nav aria-label={L("আমার ২৪ ঘণ্টা মেনু", "My 24 hours menu")} className="-mt-1 flex gap-1 overflow-x-auto pb-1">
      {ROUTINE_MENU.map((m) => (
        <NavLink key={m.to} to={m.to} end={m.end}
          className={({ isActive }) => `whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${isActive ? "bg-primary text-white" : "bg-white text-gray-700 hover:bg-gray-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"}`}>
          {L(m.bn, m.en)}
        </NavLink>
      ))}
    </nav>
  );
}

function RoutineShell() {
  return (
    <RequireUser>
      <WaqtProvider>
        <RoutineTabs />
        <S><Outlet /></S>
      </WaqtProvider>
    </RequireUser>
  );
}

export const routineRoute = {
  path: "routine",
  element: <PortalLayout />,
  children: [
    {
      element: <RoutineShell />,
      children: [
        { index: true, element: <Dashboard /> },
        { path: "schedule", element: <Schedule /> },
        { path: "timeline", element: <Timeline /> },
        { path: "checkin/:id", element: <CheckIn /> },
        { path: "analytics", element: <Analytics /> },
        { path: "history", element: <History /> },
        { path: "notifications", element: <Notifications /> },
        { path: "settings", element: <Settings /> },
        { path: "*", element: <Navigate to="/routine" replace /> },
      ],
    },
  ],
};
