"use strict";
// Läuft auf der Proxy-Adresse und wird von der Hauptseite per postMessage gesteuert.
(async () => {
  const status = document.getElementById("status");
  const { siteOrigin } = await (await fetch("/config.json")).json();
  if (window.parent === window) {
    status.textContent = "Bitte über die Hauptseite öffnen.";
    return;
  }
  const tell = (message) => window.parent.postMessage({ simada: true, ...message }, siteOrigin);
  let frame;
  let allowed = null; // null = angemeldet, sonst die freigegebenen Domains

  const permitted = (url) => {
    if (!allowed) return true;
    try {
      const host = new URL(url).hostname;
      return allowed.some((d) => host === d || host.endsWith(`.${d}`));
    } catch {
      return false;
    }
  };

  // Gilt nur für das, was im Hauptfenster angesteuert wird, nicht für nachgeladene Inhalte.
  function check(url) {
    if (url.startsWith("about:")) return;
    const ok = permitted(url);
    // replace() statt src: kein zusätzlicher Verlaufseintrag, „Zurück“ führt zur letzten Seite.
    if (!ok) frame.frame.contentWindow.location.replace("about:blank");
    frame.frame.hidden = !ok;
    status.hidden = ok;
    status.textContent = ok ? "" : "Diese Seite ist ohne Konto nicht erreichbar. Geh mit „Zurück“ weiter.";
    tell({ type: "url", url, blocked: !ok });
  }

  // Eine schon leer angelegte Datenbank löschen und neu aufbauen.
  async function repairDatabase() {
    if (await ensureScramjetDb()) return;
    const deleted = new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase("$scramjet");
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
      setTimeout(() => reject(new Error("Bitte alle Tabs der Seite schließen und neu öffnen.")), 15000);
    });
    // Ein alter Worker hält die Datenbank offen. Ein neuer (andere Adresse) löst ihn ab und gibt sie frei.
    await navigator.serviceWorker.register(`/sw.js?fix=${Date.now()}`);
    await deleted;
    await ensureScramjetDb();
  }

  async function start(wispPath) {
    await repairDatabase();
    const { ScramjetController } = $scramjetLoadController();
    const scramjet = new ScramjetController({
      prefix: "/scramjet/",
      files: {
        wasm: "/scram/scramjet.wasm.wasm",
        all: "/scram/scramjet.all.js",
        sync: "/scram/scramjet.sync.js",
      },
    });
    await scramjet.init();
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));

    const connection = new BareMux.BareMuxConnection("/baremux/worker.js");
    const websocket = location.origin.replace(/^http/, "ws") + wispPath;
    await connection.setTransport("/libcurl/index.mjs", [{ websocket }]);

    frame = scramjet.createFrame();
    frame.addEventListener("urlchange", (e) => check(String(e.url)));
    // Ohne Pop-ups, damit Gäste die Prüfung nicht über ein neues Fenster verlassen.
    if (allowed) frame.frame.sandbox = "allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock";
    document.body.append(frame.frame);
    status.hidden = true;
  }

  let queue = Promise.resolve();
  window.addEventListener("message", (event) => {
    if (event.origin !== siteOrigin || event.source !== window.parent) return;
    const { type, url, wispPath, domains } = event.data ?? {};
    queue = queue.then(async () => {
      try {
        if (type === "open") {
          allowed = domains ?? null;
          if (!frame) await start(wispPath);
          if (permitted(url)) frame.go(url);
          check(url);
        } else if (frame && ["back", "forward", "reload"].includes(type)) frame[type]();
      } catch (error) {
        console.error(error);
        status.hidden = false;
        status.textContent = "Der Proxy konnte nicht gestartet werden: " + error.message;
      }
    });
  });
  tell({ type: "ready" });
})();
