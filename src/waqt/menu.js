// HAFIZUL WAQT menus: the site menu groups and the tabs on top of each section.

/** The routine menu, shared by the site menu and the tabs on top of every routine page. */
export const ROUTINE_MENU = [
  { to: "/routine", end: true, bn: "ড্যাশবোর্ড", en: "Dashboard" },
  { to: "/routine/schedule", bn: "আমার রুটিন", en: "My routine" },
  { to: "/routine/timeline", bn: "টাইমলাইন", en: "Timeline" },
  { to: "/routine/analytics", bn: "রিপোর্ট", en: "Reports" },
  { to: "/routine/history", bn: "ইতিহাস", en: "History" },
  { to: "/routine/notifications", bn: "রিমাইন্ডার", en: "Reminders" },
  { to: "/routine/settings", bn: "সেটিংস", en: "Settings" },
];

/** The prayer pages (the existing portal), grouped under "নামাজ". */
export const PRAYER_MENU = [
  { to: "/namaz", end: true, key: "navNamazText", bn: "আজকের সময়", en: "Today" },
  { to: "/namaz/calendar", key: "navCalendarText", bn: "ওয়াক্তের ক্যালেন্ডার", en: "Prayer calendar" },
  { to: "/namaz/jamaat", key: "navJamaatText", bn: "জামাতের ক্যালেন্ডার", en: "Jamaat calendar" },
  { to: "/namaz/my-mosque", key: "navMosqueText", bn: "আমার মসজিদ", en: "My mosque" },
  { to: "/namaz/tracker", key: "navTrackerText", bn: "হাজিরা", en: "Attendance" },
  { to: "/namaz/dashboard", key: "navDashboardText", bn: "ড্যাশবোর্ড", en: "Dashboard" },
  { to: "/namaz/report", key: "navReportText", bn: "রিপোর্ট", en: "Report" },
  { to: "/namaz/notifications", key: "navRemindersText", bn: "নামাজের রিমাইন্ডার", en: "Prayer reminders" },
];
