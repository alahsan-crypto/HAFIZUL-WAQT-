/* Older installs registered the worker at /namaz-sw.js (scope /namaz).
 * The app now uses /sw.js at scope "/"; this file loads the same code so an
 * older registration keeps working until the app moves the device over. */
self.importScripts("/sw.js");
