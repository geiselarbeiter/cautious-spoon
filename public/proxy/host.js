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
  let lowRes = true; // Leistungsmodus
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

  // Links und window.open, die einen neuen Tab wollen, bleiben im Proxy-Fenster. Ein neuer Tab
  // zeigte nur die nackte Proxy-Adresse ohne Leiste. Echte Pop-ups (mit Größenangabe, etwa zum
  // Anmelden) bleiben, weil sie mit der öffnenden Seite sprechen müssen.
  function keepInWindow(target) {
    const newTab = (name) => !name || String(name).toLowerCase() === "_blank";
    const redirect = (element) => {
      const name = element.getAttribute("target") ?? element.ownerDocument.querySelector("base[target]")?.getAttribute("target");
      if (name && newTab(name)) element.setAttribute("target", "_self");
    };
    // Erst in der Bubble-Phase: Hat die Seite den Klick selbst behandelt, bleibt alles wie es ist.
    for (const type of ["click", "auxclick"])
      target.addEventListener(type, (event) => {
        const link = event.target.closest?.("a[href], area[href]");
        if (link && !event.defaultPrevented) redirect(link);
      });
    target.addEventListener("submit", (event) => {
      if (!event.defaultPrevented) redirect(event.target);
    });
    const { open } = target;
    target.open = function (url, name, features) {
      const popup = String(features ?? "").split(",").some((f) => f.trim() && !/^no(opener|referrer)\b/i.test(f.trim()));
      if (url && String(url) !== "about:blank" && newTab(name) && !popup) return open.call(this, url, "_self");
      return open.apply(this, arguments);
    };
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

  // Beim Ersetzen des Dienstes bekommt er eine neue Adresse, sonst belebt Safari den alten wieder.
  function workerUrl() {
    let version = 0;
    try { version = Number(localStorage.swVersion) || 0; } catch {}
    return version ? `/sw2.js?v=${version}` : "/sw2.js";
  }

  // Wartet höchstens so lange. Ein hängender Schritt darf den Start nicht für immer aufhalten.
  const atMost = (ms, promise) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))]);

  let stage = "";
  const progress = (text) => {
    stage = text;
    status.textContent = `Proxy wird gestartet … (${text})`;
  };

  async function activeWorker() {
    progress("Hintergrunddienst anmelden");
    const registration = await navigator.serviceWorker.register(workerUrl(), { updateViaCache: "none" });
    // Möglichst auf ein anstehendes Update warten, sonst bindet sich der Tab an den alten Worker.
    await atMost(4000, registration.update().catch(() => {}));
    const pending = registration.installing || registration.waiting;
    if (pending) {
      progress("Hintergrunddienst aktualisieren");
      // Hängt beim alten Worker noch eine Anfrage, wird der neue nicht aktiv. Dann vorerst mit
      // dem alten weiterarbeiten; übernimmt der neue später, meldet sich der Tab bei ihm an.
      await atMost(5000, new Promise((resolve) => {
        const done = () => ["activated", "redundant"].includes(pending.state) && resolve();
        pending.addEventListener("statechange", done);
        done();
      }));
    }
    progress("Hintergrunddienst übernehmen");
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      // Nach hartem Neuladen steuert der Dienst die Seite nicht, bis er darum gebeten wird.
      const changed = new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
      registration.active?.postMessage({ simada: "claim" });
      await atMost(4000, changed);
    }
    if (!navigator.serviceWorker.controller) throw new Error("Der Hintergrunddienst übernimmt nicht");
    return navigator.serviceWorker.controller;
  }

  // Fragt den Dienst, ob er läuft. Das weckt ihn zugleich und hält ihn wach.
  function ping() {
    return new Promise((resolve) => {
      const worker = navigator.serviceWorker.controller;
      if (!worker) return resolve(false);
      const channel = new MessageChannel();
      const done = (ok) => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(ok);
      };
      const timer = setTimeout(done, 2000, false);
      channel.port1.onmessage = () => done(true);
      worker.postMessage({ simada: "ping" }, [channel.port2]);
    });
  }

  // Dienst abmelden; beim nächsten Laden wird er frisch eingerichtet. Daten bleiben erhalten.
  async function dropWorker() {
    for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
    try { localStorage.swVersion = Date.now(); } catch {}
  }

  // Alles auf der Proxy-Adresse löschen, auch Anmeldungen und Spielstände.
  async function wipe() {
    // Safari lässt einzelne Schritte gelegentlich hängen, deshalb jeweils mit Zeitlimit.
    const attempt = (job) =>
      Promise.race([job().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))]);
    await attempt(dropWorker);
    await attempt(async () => {
      for (const key of await caches.keys()) await caches.delete(key);
    });
    await attempt(async () =>
      Promise.all((await indexedDB.databases()).map(({ name }) => new Promise((resolve) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = request.onerror = request.onblocked = resolve;
      }))),
    );
    try {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.swVersion = Date.now();
    } catch {}
  }

  // Stand der Selbstreparatur, übersteht das Neuladen dieser Seite.
  const repair = {
    read() {
      try { return JSON.parse(sessionStorage.repair); } catch { return { step: 0, times: [] }; }
    },
    write(value) {
      try { sessionStorage.repair = JSON.stringify(value); } catch {}
    },
    // Nächste Stufe. Häufen sich Ausfälle trotz Erfolgen, ebenfalls abbrechen statt endlos zu laden.
    next() {
      const times = this.read().times.filter((t) => Date.now() - t < 120000);
      const step = times.length ? this.read().step + 1 : 1;
      times.push(Date.now());
      this.write({ step, times });
      return times.length > 8 ? 4 : step;
    },
    succeeded() {
      const value = this.read();
      if (value.step) this.write({ ...value, step: 0 });
    },
  };

  function giveUp(reason = "Der Proxy ließ sich nicht automatisch reparieren.") {
    if (frame) frame.element.hidden = true;
    status.hidden = false;
    const button = document.createElement("button");
    button.textContent = "Proxy zurücksetzen";
    button.onclick = async () => {
      button.disabled = true;
      await wipe();
      location.reload();
    };
    status.replaceChildren(
      `${reason} Beim Zurücksetzen gehen Anmeldungen und Spielstände im Proxy verloren. `,
      button,
    );
  }

  // Startet den Proxy. Bleibt das hängen oder schlägt fehl: 1. neu laden, 2. Dienst ersetzen, 3. nachfragen.
  async function startSafely(wispPath) {
    let timer;
    try {
      await Promise.race([
        start(wispPath),
        new Promise((_, reject) => (timer = setTimeout(reject, 20000, new Error("Zeitüberschreitung")))),
      ]);
      return true;
    } catch (error) {
      note("ERROR", `Start (${stage}): ${describe(error)}`);
      const step = repair.next();
      if (step === 1) location.reload();
      else if (step === 2) {
        await atMost(3000, dropWorker().catch(() => {}));
        location.reload();
      } else giveUp(`Der Proxy startet nicht (${stage}: ${error.message}).`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  // Eine Proxy-Adresse ist am Dienst vorbei beim Server gelandet. Stufenweise reparieren:
  // 1. nur das Fenster neu laden, 2. den ganzen Proxy, 3. den Dienst ersetzen, 4. nachfragen.
  async function recover() {
    const step = repair.next();
    const inner = frame.element.contentWindow;
    // Die gewünschte Adresse merken, damit das Neuladen dort weitermacht.
    try {
      const url = decodeURIComponent(inner.location.pathname.split("/").pop());
      if (/^https?:/.test(url) && permitted(url)) tell({ type: "url", url });
    } catch {}
    if (step === 1 && (await ping())) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      inner.location.reload();
    } else if (step <= 2) {
      location.reload();
    } else if (step === 3) {
      await dropWorker();
      location.reload();
    } else giveUp();
  }

  async function start(wispPath) {
    const serviceworker = await activeWorker();
    progress("Verbindung laden");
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
    progress("Verbindung zum Hintergrunddienst");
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
      // Spiele richten ihre Zeichenfläche nach der Pixeldichte. Mit 1 statt 2 oder 3 rechnen
      // sie nur ein Viertel bis ein Neuntel der Pixel.
      if (lowRes) {
        try {
          Object.defineProperty(target, "devicePixelRatio", { configurable: true, get: () => 1, set() {} });
        } catch {}
      }
      try {
        watch(target, client.url.href);
      } catch {}
      if (!isTopLevel) return;
      repair.succeeded();
      const NativeFunction = target.Function;
      page = { window: target, client, run: (code) => new NativeFunction(code) };
      setTimeout(() => {
        check(client.url.href);
        if (devtools) showDevtools();
      });
    });
    plugin.tap(frame.hooks.init.post, ({ window: target }) => {
      for (const fix of [fixModuleOrder, fixRenamedLocation, fixAddressSelectors, keepInWindow]) {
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

    // Safari beendet untätige Dienste; ein gelegentliches Anklopfen beugt Ausfällen vor.
    const keepAwake = () => document.hidden || ping();
    setInterval(keepAwake, 20000);
    document.addEventListener("visibilitychange", keepAwake);
  }

  // Meldung von lost.js, siehe recover().
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || !frame || event.source !== frame.element.contentWindow) return;
    if (event.data?.simadaLost) recover().catch(() => giveUp());
  });

  // Dem Dienst mitteilen, ob Werbung durchgelassen wird.
  async function setAds(allow) {
    try {
      const cache = await caches.open("simada-settings");
      if (allow) await cache.put("/werbung-erlauben", new Response("1"));
      else await cache.delete("/werbung-erlauben");
      navigator.serviceWorker.controller?.postMessage({ simada: "ads" });
    } catch {}
  }

  let queue = Promise.resolve();
  window.addEventListener("message", (event) => {
    if (event.origin !== siteOrigin || event.source !== window.parent) return;
    const { type, url, wispPath, domains, blockAds, performance: fast } = event.data ?? {};
    queue = queue.then(async () => {
      try {
        if (type === "open") {
          allowed = domains ?? null;
          lowRes = fast !== false;
          if (!frame && !(await startSafely(wispPath))) return;
          await setAds(blockAds === false);
          await ping();
          if (permitted(url)) frame.go(url);
          check(url);
        } else if (type === "reset") {
          await wipe();
          tell({ type: "reset-done" });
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
