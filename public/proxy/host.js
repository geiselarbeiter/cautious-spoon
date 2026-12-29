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
  let page = null; // aktuelles Dokument im Hauptfenster: { window, client, run }
  let lastUrl = "";
  let allowed = null; // null = angemeldet, sonst die freigegebenen Domains
  let devtools = false;
  let erudaSource = "";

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
    lastUrl = url;
    const ok = permitted(url);
    // replace() statt src: kein zusätzlicher Verlaufseintrag, „Zurück“ führt zur letzten Seite.
    if (!ok) frame.element.contentWindow.location.replace("about:blank");
    frame.element.hidden = !ok;
    status.hidden = ok;
    status.textContent = ok ? "" : "Diese Seite ist ohne Konto nicht erreichbar. Geh mit „Zurück“ weiter.";
    tell({ type: "url", url, blocked: !ok });
  }

  // Entwicklerkonsole (Eruda) im geöffneten Dokument ein- oder ausblenden.
  function showDevtools() {
    const target = page?.window;
    if (!target) return;
    const apply = () => {
      if (!devtools) return target.eruda?.destroy?.();
      if (target.eruda) return;
      // Die vor den Proxy-Hooks gemerkte Function: Eruda soll nicht umgeschrieben werden.
      page.run(erudaSource).call(target);
      target.eruda.init();
      target.eruda.show();
    };
    if (target.document.readyState === "loading")
      target.document.addEventListener("DOMContentLoaded", apply, { once: true });
    else apply();
  }

  async function activeWorker() {
    const script = `${location.origin}/sw2.js`;
    await navigator.serviceWorker.register(script, { updateViaCache: "none" });
    await navigator.serviceWorker.ready;
    // Nach einem Update übernimmt der neue Worker erst kurz danach.
    while (navigator.serviceWorker.controller?.scriptURL !== script)
      await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
    return navigator.serviceWorker.controller;
  }

  async function start(wispPath) {
    const serviceworker = await activeWorker();
    const { default: LibcurlClient } = await import("/libcurl/index.mjs");
    const transport = new LibcurlClient({ wisp: location.origin.replace(/^http/, "ws") + wispPath });
    const controller = new $scramjetController.Controller({
      serviceworker,
      transport,
      config: {
        scramjetPath: "/scramjet/scramjet.js",
        wasmPath: "/scramjet/scramjet.wasm",
        injectPath: "/controller/controller.inject.js",
      },
    });
    await controller.wait();

    frame = controller.createFrame();
    frame.element.allow = "fullscreen; autoplay; gamepad; clipboard-write";
    // Ohne Pop-ups, damit Gäste die Prüfung nicht über ein neues Fenster verlassen.
    if (allowed) frame.element.sandbox = "allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock";

    const { Tap } = $scramjet;
    const plugin = new $scramjet.Plugin("simada");
    plugin.tap(frame.hooks.init.pre, ({ window: target, client, isTopLevel }) => {
      if (!isTopLevel) return;
      const NativeFunction = target.Function;
      page = { window: target, client, run: (code) => new NativeFunction(code) };
      setTimeout(() => {
        check(client.url.href);
        if (devtools) showDevtools();
      });
    });
    // Seiten, die ihre Adresse ohne Neuladen wechseln (pushState).
    setInterval(() => {
      try {
        const url = page?.client.url.href;
        if (url && url !== lastUrl && !frame.element.hidden) check(url);
      } catch {}
    }, 500);

    document.body.append(frame.element);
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
        } else if (type === "devtools" && frame && !allowed) {
          devtools = !devtools;
          if (devtools && !erudaSource) erudaSource = await (await fetch("/eruda/eruda.js")).text();
          showDevtools();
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
