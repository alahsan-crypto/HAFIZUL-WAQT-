/* eslint-disable react-refresh/only-export-components */
// HAFIZUL WAQT Messenger: /messages (chat list) and /messages/:id (one conversation).
// Same portal frame as the prayer and routine pages; signed-in users only.
import { Suspense, lazy } from "react";
import { Outlet } from "react-router-dom";
import PortalLayout from "../namaz/components/PortalLayout";
import { Spinner } from "../namaz/components/ui";
import RequireUser from "../waqt/components/RequireUser";

const Messages = lazy(() => import("./Messages"));

function MessagesShell() {
  return (
    <RequireUser>
      <Suspense fallback={<div className="py-16 text-center"><Spinner /></div>}><Outlet /></Suspense>
    </RequireUser>
  );
}

export const messagesRoute = {
  path: "messages",
  element: <PortalLayout />,
  children: [
    {
      element: <MessagesShell />,
      children: [
        { index: true, element: <Messages /> },
        { path: ":id", element: <Messages /> },
      ],
    },
  ],
};
