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

  async function start(wispPath) {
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
    frame.addEventListener("urlchange", (e) => tell({ type: "url", url: String(e.url) }));
    document.body.append(frame.frame);
    status.hidden = true;
  }

  let queue = Promise.resolve();
  window.addEventListener("message", (event) => {
    if (event.origin !== siteOrigin || event.source !== window.parent) return;
    const { type, url, wispPath } = event.data ?? {};
    queue = queue.then(async () => {
      try {
        if (type === "open") {
          if (!frame) await start(wispPath);
          frame.go(url);
          tell({ type: "url", url });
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
