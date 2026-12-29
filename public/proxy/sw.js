importScripts("/idb.js", "/scram/scramjet.all.js");

// Muss vor dem Scramjet-Worker stehen: der öffnet die Datenbank sonst selbst und leer.
ensureScramjetDb();

const { ScramjetServiceWorker } = $scramjetLoadWorker();
const scramjet = new ScramjetServiceWorker();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Nur Proxy-Adressen abfangen, alles andere lädt der Browser normal.
self.addEventListener("fetch", (event) => {
  const { pathname } = new URL(event.request.url);
  // Die .wasm-Datei liefert Scramjet in proxied Seiten als Skript verpackt aus.
  if (!pathname.startsWith("/scramjet/") && pathname !== "/scram/scramjet.wasm.wasm") return;
  event.respondWith(
    (async () => {
      await scramjet.loadConfig();
      return scramjet.route(event) ? scramjet.fetch(event) : fetch(event.request);
    })(),
  );
});
