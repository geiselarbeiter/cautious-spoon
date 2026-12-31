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

  // Mitschrift für den Fehlerbericht: alle Fenster, auch eingebettete.
  const log = [];
  const note = (kind, text) => {
    log.push(`${new Date().toISOString().slice(11, 19)} ${kind} ${String(text).slice(0, 900)}`);
    if (log.length > 300) log.shift();
  };
  // Spiele melden teils in jedem Bild etwas. Das Aufbereiten kostet Zeit, also höchstens
  // 30 Konsolenmeldungen je Sekunde mitschreiben.
  let second = 0;
  let count = 0;
  const busy = () => {
    const now = Math.floor(performance.now() / 1000);
    if (now !== second) [second, count] = [now, 0];
    return ++count > 30;
  };
  const describe = (value) => {
    try {
      // Mit den ersten Zeilen des Aufrufstapels, sonst ist der Auslöser nicht zu finden.
      if (value instanceof Error || value?.stack)
        return `${value.name}: ${value.message} @ ${String(value.stack).split("\n").slice(0, 6).join(" | ")}`;
      return typeof value === "object" ? JSON.stringify(value) : String(value);
    } catch {
      return "(nicht darstellbar)";
    }
  };
  // Proxy-Adressen auf die echte Adresse zurückführen.
  const readable = (text) =>
    String(text).replace(
      /https?:\/\/[^\s"')]*\/~\/sj\/\w+\/\w+\/([^\s"')?:]+)(?:\?[^\s"')]*?)?((?::\d+){0,2})(?=[\s"')|]|$)/g,
      (all, url, position) => {
        try { return decodeURIComponent(url) + position; } catch { return url + position; }
      },
    );

  // Code an der Fehlerstelle. Zeile und Spalte gelten für das umgeschriebene Skript, deshalb wird
  // genau das aufgehoben, was der Browser bekommen hat. Das kostet Arbeitsspeicher (Safari beendet
  // dann den Tab), deshalb nur, solange die Entwicklerkonsole eingeschaltet ist.
  const scripts = new Map();
  let scriptSize = 0;
  const shown = new Set();
  function keepScript(url, body) {
    if (!devtools || !body || !(typeof body === "string" || body.byteLength !== undefined)) return;
    const size = body.length ?? body.byteLength;
    scriptSize += size - (scripts.get(url)?.size ?? 0);
    scripts.delete(url);
    scripts.set(url, { body, size });
    for (const [old, entry] of scripts) {
      if (scriptSize <= 20e6) break;
      scripts.delete(old);
      scriptSize -= entry.size;
    }
  }
  function excerpt(value) {
    try {
      const found = /(https?:\/\/[^\s"'()|@]+?):(\d+):(\d+)/.exec(readable(value?.stack ?? ""));
      if (!found || shown.has(found[0]) || shown.size >= 8) return;
      const [place, url, line, column] = found;
      const body = scripts.get(url)?.body;
      if (!body) return;
      const text = typeof body === "string" ? body : new TextDecoder().decode(body);
      const code = text.split("\n")[line - 1]?.slice(Math.max(0, column - 500), Number(column) + 200);
      if (!code) return;
      shown.add(place);
      note("CODE", `${url.split("/").pop()}:${line}:${column} → ${code}`);
    } catch {}
  }

  function watch(target, url) {
    note("FENSTER", url);
    target.addEventListener("error", (e) => {
      const source = e.target?.src || e.target?.href;
      if (e.target !== target) note("FEHLER", `lädt nicht: <${e.target.localName}> ${readable(source || e.target.outerHTML)}`);
      else {
        note("FEHLER", `${e.message} (${readable(e.filename)}:${e.lineno}) ${e.error ? readable(describe(e.error)) : ""}`);
        excerpt(e.error);
      }
    }, true);
    target.addEventListener("unhandledrejection", (e) => {
      note("PROMISE", readable(describe(e.reason)));
      excerpt(e.reason);
    });
    for (const level of ["error", "warn"]) {
      const original = target.console[level];
      target.console[level] = function (...args) {
        if (!busy()) {
          note(level.toUpperCase(), readable(args.map(describe).join(" ")));
          if (level === "error") args.forEach(excerpt);
        }
        return original.apply(this, args);
      };
    }
  }

  // Scramjet entscheidet beim Setzen von src, ob es ein Modul ist. Kommt type="module" erst
  // danach, entsteht eine zweite Adresse und das Modul läuft doppelt (CrazyGames: React bricht ab).
  function fixModuleOrder(target) {
    const script = target.HTMLScriptElement.prototype;
    const element = target.Element.prototype;
    const rewriteAgain = (el, type) => {
      if (String(type).toLowerCase() === "module" && !el.isConnected && el.hasAttribute("src")) el.src = el.src;
    };
    const type = Object.getOwnPropertyDescriptor(script, "type");
    Object.defineProperty(script, "type", {
      ...type,
      set(value) {
        type.set.call(this, value);
        rewriteAgain(this, value);
      },
    });
    const { setAttribute } = element;
    element.setAttribute = function (name, value) {
      setAttribute.call(this, name, value);
      if (this instanceof target.HTMLScriptElement && String(name).toLowerCase() === "type") rewriteAgain(this, value);
    };
  }

  // Aus `var {location: x} = o` macht Scramjet einen Zugriff auf "$scramjet__$scramjet$temploc"
  // statt auf location (React Router bricht ab). Der falsche Name wird auf den richtigen umgeleitet.
  function fixRenamedLocation(target) {
    Object.defineProperty(target.Object.prototype, "$scramjet__$scramjet$temploc", {
      configurable: true,
      get() {
        return this.$scramjet__location;
      },
      set(value) {
        this.$scramjet__location = value;
      },
    });
  }

  // Seiten suchen Elemente über Teile ihrer Adresse (script[src*="…"]). Im Dokument steht aber die
  // umgeschriebene. Ohne Treffer wird mit der ursprünglichen verglichen, die getAttribute liefert.
  function fixAddressSelectors(target) {
    const pattern = /^\s*([a-z]+)\[(src|href)([*^$]?)=(["'])(.*?)\4\]\s*$/i;
    const tests = { "*": "includes", "^": "startsWith", $: "endsWith", "": "" };
    for (const proto of [target.Document.prototype, target.Element.prototype]) {
      const original = proto.querySelector;
      proto.querySelector = function (selector) {
        const result = original.call(this, selector);
        const found = !result && pattern.exec(selector);
        if (!found) return result;
        const [, tag, attribute, operator, , wanted] = found;
        const test = tests[operator];
        return (
          Array.from(this.getElementsByTagName(tag)).find((element) => {
            const value = element.getAttribute(attribute);
            return value !== null && (test ? value[test](wanted) : value === wanted);
          }) ?? null
        );
      };
    }
  }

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
    const registration = await navigator.serviceWorker.register("/sw2.js", { updateViaCache: "none" });
    // Erst auf ein anstehendes Update warten, sonst bindet sich der Tab an den alten Worker.
    await registration.update().catch(() => {});
    const pending = registration.installing || registration.waiting;
    if (pending)
      await new Promise((resolve) => {
        const done = () => ["activated", "redundant"].includes(pending.state) && resolve();
        pending.addEventListener("statechange", done);
        done();
      });
    await navigator.serviceWorker.ready;
    while (navigator.serviceWorker.controller !== registration.active)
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
        scramjetPath: "/engine/scramjet.js",
        wasmPath: "/engine/scramjet.wasm",
        injectPath: "/controller/controller.inject.js",
      },
    });
    await controller.wait();
    // Übernimmt ein neuer Worker, muss sich dieser Tab bei ihm neu anmelden.
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      controller.serviceWorkerController = navigator.serviceWorker.controller;
      controller.setupMessagePort();
    });

    frame = controller.createFrame();
    frame.element.allow = "fullscreen; autoplay; gamepad; clipboard-write; screen-wake-lock";
    // Ohne Pop-ups, damit Gäste die Prüfung nicht über ein neues Fenster verlassen.
    if (allowed) frame.element.sandbox = "allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock";

    const { Tap } = $scramjet;
    const plugin = new $scramjet.Plugin("simada");
    plugin.tap(frame.hooks.init.pre, ({ window: target, client, isTopLevel }) => {
      // Scramjet benutzt diese Hilfsvariable stellenweise, ohne sie anzulegen (z. B. in
      // `return ({location} = o)`). Strenger Code bricht dann ab (TikTok-Anmeldung).
      if (!("$scramjet$temploc" in target)) target.$scramjet$temploc = undefined;
      try {
        watch(target, client.url.href);
      } catch {}
      if (!isTopLevel) return;
      const NativeFunction = target.Function;
      page = { window: target, client, run: (code) => new NativeFunction(code) };
      setTimeout(() => {
        check(client.url.href);
        if (devtools) showDevtools();
      });
    });
    plugin.tap(frame.hooks.init.post, ({ window: target }) => {
      for (const fix of [fixModuleOrder, fixRenamedLocation, fixAddressSelectors]) {
        try {
          fix(target);
        } catch (error) {
          note("ERROR", `Korrektur ${fix.name}: ${describe(error)}`);
        }
      }
    });
    const requests = new $scramjet.Plugin("simada-log");
    requests.tap(frame.hooks.fetch.response, ({ parsed }, { response }) => {
      if (/\.m?js(\?|$)/.test(parsed.url.href)) keepScript(parsed.url.href, response.body);
      if (response.status >= 400) note(`HTTP ${response.status}`, parsed.url.href);
    });
    requests.tap(frame.hooks.error.request, ({ rawrequest, error }) =>
      note("NETZ", `${readable(rawrequest.rawUrl)} – ${describe(error)}`),
    );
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

  // Eine Proxy-Adresse ist am Worker vorbei beim Server gelandet (siehe lost.js).
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || !frame || event.source !== frame.element.contentWindow) return;
    if (!event.data?.simadaLost) return;
    // Einmal neu aufbauen; klappt das nicht, keine Endlosschleife.
    if (Date.now() - Number(sessionStorage.getItem("lost") || 0) > 30000) {
      sessionStorage.setItem("lost", Date.now());
      location.reload();
      return;
    }
    frame.element.hidden = true;
    status.hidden = false;
    status.textContent = `Der Hintergrunddienst des Proxys übernimmt nicht (aktiv: ${event.data.controlled ? "ja" : "nein"}). ` +
      "Bitte die Website-Daten dieser Seite im Browser löschen.";
  });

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
        } else if (type === "report" && !allowed) {
          tell({ type: "report", text: [navigator.userAgent, `Seite: ${lastUrl}`, ...log].join("\n") });
        } else if (type === "devtools" && frame && !allowed) {
          devtools = !devtools;
          if (!devtools) {
            scripts.clear();
            scriptSize = 0;
          }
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
