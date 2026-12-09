// Message portal Notification Center (/messages/notifications): every HAFIZUL WAQT
// notification (five daily prayers, schedule alerts, routine/task/time reminders, progress,
// system updates, admin notices) for the signed-in user's own Customer ID, with history,
// read/star/trash and per-notification delivery status. Replaces the old site bell.
import { Helmet } from "react-helmet";
import Inbox from "../namaz/pages/Inbox";
import { useNamaz } from "../namaz/context/NamazContext";

export default function NotificationCenter() {
  const { unread = 0 } = useNamaz();
  return (
    <div className="messenger h-full overflow-y-auto bg-white p-3 text-slate-800 shadow-sm sm:p-4 md:rounded-3xl md:border md:border-slate-200 dark:bg-slate-900 dark:text-slate-100">
      <Helmet><title>{unread ? `(${unread}) ` : ""}Notifications · Message · HAFIZUL WAQT</title></Helmet>
      <Inbox />
    </div>
  );
}
