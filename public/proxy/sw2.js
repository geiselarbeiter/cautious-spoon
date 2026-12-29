importScripts("/controller/controller.sw.js");

// Nur Proxy-Adressen abfangen, alles andere lädt der Browser normal.
self.addEventListener("fetch", (event) => {
  if ($scramjetController.shouldRoute(event)) event.respondWith($scramjetController.route(event));
});
