importScripts("/controller/controller.sw.js");

// Manche Seiten (beobachtet: CrazyGames in Safari) rufen eine bereits umgeschriebene
// Adresse erneut über den Proxy auf. Scramjet bricht dann ab, also eine Schicht entfernen.
function doubleWrapped(request) {
  const match = /^\/~\/sj\/[^/]+\/[^/]+\/([^/]+)$/.exec(new URL(request.url).pathname);
  if (!match) return null;
  try {
    const inner = decodeURIComponent(match[1]);
    return inner.startsWith(`${self.location.origin}/~/sj/`) ? inner : null;
  } catch {
    return null;
  }
}

// Nach einem Neustart (auf Handys häufig) kennt der Worker seine Tabs nicht mehr. Dann
// bei den Seiten nachfragen und warten, statt die Anfrage zum Server durchzulassen (404).
async function handle(event) {
  if (!$scramjetController.shouldRoute(event)) {
    for (const client of await self.clients.matchAll({ includeUncontrolled: true }))
      client.postMessage({ $controller$swrevive: {} });
    for (let i = 0; i < 100 && !$scramjetController.shouldRoute(event); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    if (!$scramjetController.shouldRoute(event))
      return new Response("Der Proxy wurde neu gestartet. Bitte die Seite neu laden.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
  }
  const inner = doubleWrapped(event.request);
  return inner ? Response.redirect(inner, 307) : $scramjetController.route(event);
}

// Nur Proxy-Adressen abfangen, alles andere lädt der Browser normal.
self.addEventListener("fetch", (event) => {
  if (new URL(event.request.url).pathname.startsWith("/~/sj/")) event.respondWith(handle(event));
});
