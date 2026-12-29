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

// Nur Proxy-Adressen abfangen, alles andere lädt der Browser normal.
self.addEventListener("fetch", (event) => {
  if (!$scramjetController.shouldRoute(event)) return;
  const inner = doubleWrapped(event.request);
  event.respondWith(inner ? Response.redirect(inner, 307) : $scramjetController.route(event));
});
