/* eslint-disable react-refresh/only-export-components */
// Al Ahsan Messenger routes. Uses the portal's sign-in (RequireUser): no separate account,
// and signing out of HAFIZUL WAQT ends Messenger access.
//   /messages              chats, calls, contacts, settings
//   /messages/:id          one conversation
//   /messages/join/:code   group invite link
//   /messages/call/:id     opened by a call notification (?answer=1 / ?decline=1)
//   /messages/support      admin support inbox (HAFIZUL WAQT official account)
//   /messages/notifications[/:nid]  Notification Center (all portal notifications; replaces the bell)
import { Suspense, lazy, useEffect } from "react";
import { Navigate, Outlet, useParams, useSearchParams } from "react-router-dom";
import { Spinner } from "../namaz/components/ui";
import RequireUser from "../waqt/components/RequireUser";
import { useCalls } from "./calls/CallProvider";

const Messenger = lazy(() => import("./Messenger"));
const JoinGroup = lazy(() => import("./JoinGroup"));
const SupportInbox = lazy(() => import("./SupportInbox"));
const NotificationCenter = lazy(() => import("./NotificationCenter"));

function MessagesShell() {
  return (
    <RequireUser>
      <Suspense fallback={<div className="py-16 text-center"><Spinner /></div>}><Outlet /></Suspense>
    </RequireUser>
  );
}

/** A call notification was tapped: answer / decline it, then show the chats. */
function CallLink() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const calls = useCalls();
  const answer = params.get("answer") === "1";
  const decline = params.get("decline") === "1";
  useEffect(() => {
    if (!calls || !id) return;
    if (answer) calls.accept(id);
    else if (decline) calls.decline(id);
    // Otherwise the ringing call shows up by itself (incoming call screen).
  }, [calls?.accept, calls?.decline, id, answer, decline]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Navigate to="/messages?tab=calls" replace />;
}

export const messagesRoute = {
  path: "messages",
  element: <MessagesShell />,
  children: [
    { index: true, element: <Messenger /> },
    { path: "support", element: <SupportInbox /> },
    { path: "notifications", element: <NotificationCenter /> },
    { path: "notifications/:id", element: <NotificationCenter /> },
    { path: "join/:code", element: <JoinGroup /> },
    { path: "call/:id", element: <CallLink /> },
    { path: ":id", element: <Messenger /> },
  ],
};
