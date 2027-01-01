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

// Aus einem Ordner-Eintrag einer Import-Map baut der Browser "<umgeschriebener Ordner>/<Datei>".
// Daraus wird die normale Adresse. Module bekommen eine Weiterleitungsdatei auf genau die Adresse,
// die auch ein fester import benutzt, damit nichts doppelt läuft.
function fromImportMap(request) {
  const url = new URL(request.url);
  const match = /^(\/~\/sj\/[^/]+\/[^/]+\/)([^/]+%2F)\/(.*)$/i.exec(url.pathname);
  if (!match) return null;
  const [, prefix, folder, rest] = match;
  let target;
  try {
    target = new URL(rest + url.search, decodeURIComponent(folder));
  } catch {
    return null;
  }
  const address = url.origin + prefix + encodeURIComponent(target.href);
  if (request.destination !== "script") return Response.redirect(address, 307);
  const real = JSON.stringify(`${address}?%24module=module&%24io=${encodeURIComponent(target.origin)}`);
  return new Response(`import * as m from ${real};\nexport * from ${real};\nexport default m.default;\n`, {
    headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" },
  });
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
  const mapped = fromImportMap(event.request);
  if (mapped) return mapped;
  const inner = doubleWrapped(event.request);
  if (inner) return Response.redirect(inner, 307);
  // Antwortet der Tab nie (geschlossen, eingefroren), bliebe die Anfrage offen, und solange
  // wird kein neuer Worker aktiv.
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(new Response("Zeitüberschreitung im Proxy", { status: 504 })), 120000);
  });
  return Promise.race([$scramjetController.route(event), timeout]).finally(() => clearTimeout(timer));
}

// Anklopfen von der Proxy-Seite (siehe host.js).
self.addEventListener("message", (event) => {
  if (event.data?.simada === "ping") event.ports[0]?.postMessage("pong");
  if (event.data?.simada === "claim") event.waitUntil(self.clients.claim());
});

// Nur Proxy-Adressen abfangen, alles andere lädt der Browser normal.
self.addEventListener("fetch", (event) => {
  if (new URL(event.request.url).pathname.startsWith("/~/sj/")) event.respondWith(handle(event));
});
