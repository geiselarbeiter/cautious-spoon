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

// Werbebörsen, Cookie-Abgleich und Tracker. Jedes ihrer Fenster lädt die Proxy-Technik mit und
// kostet Arbeitsspeicher. Die Werbe-Bibliotheken selbst (z. B. für Videos vor Spielen) bleiben,
// weil manche Seiten auf sie warten.
const BLOCKED = new RegExp(
  "(^|\\.)(" +
    [
      "pubmatic.com", "rubiconproject.com", "criteo.com", "criteo.net", "openx.net", "gumgum.com",
      "onetag-sys.com", "amazon-adsystem.com", "casalemedia.com", "adnxs.com", "smartadserver.com",
      "33across.com", "sharethrough.com", "richaudience.com", "yieldmo.com", "connectad.io", "media.net",
      "presage.io", "deepintent.com", "bidr.io", "zeotap.com", "rlcdn.com", "btloader.com", "id5-sync.com",
      "liadm.com", "taboola.com", "outbrain.com", "adsafeprotected.com", "scorecardresearch.com",
      "hotjar.com", "google-analytics.com", "googletagmanager.com", "cm.g.doubleclick.net",
      "safeframe.googlesyndication.com", "tpc.googlesyndication.com", "adtrafficquality.google",
    ].join("|").replaceAll(".", "\\.") +
    ")$",
);
let allowAds = null; // wird aus dem Cache gelesen, übersteht so einen Neustart des Workers

async function blocked(request) {
  const match = /^\/~\/sj\/[^/]+\/[^/]+\/([^/]+)$/.exec(new URL(request.url).pathname);
  let host;
  try {
    host = new URL(decodeURIComponent(match[1])).hostname;
  } catch {
    return null;
  }
  if (!BLOCKED.test(host)) return null;
  allowAds ??= Boolean(await caches.match("/werbung-erlauben"));
  if (allowAds) return null;
  // Leere Antwort in der erwarteten Art, damit die Seite nicht auf einen Fehler läuft.
  const types = { script: "text/javascript", iframe: "text/html", frame: "text/html", style: "text/css" };
  const type = types[request.destination];
  return type
    ? new Response("", { headers: { "Content-Type": `${type}; charset=utf-8` } })
    : new Response(null, { status: 204 });
}

// Nach einem Neustart (auf Handys häufig) kennt der Worker seine Tabs nicht mehr. Dann
// bei den Seiten nachfragen und warten, statt die Anfrage zum Server durchzulassen (404).
async function handle(event) {
  const empty = await blocked(event.request);
  if (empty) return empty;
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
  if (event.data?.simada === "ads") allowAds = null; // neu lesen
  if (event.data?.simada === "claim") event.waitUntil(self.clients.claim());
});

// Nur Proxy-Adressen abfangen, alles andere lädt der Browser normal.
self.addEventListener("fetch", (event) => {
  if (new URL(event.request.url).pathname.startsWith("/~/sj/")) event.respondWith(handle(event));
});
