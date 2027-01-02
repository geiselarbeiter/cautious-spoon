import { api, h, icon } from "./ui.js";
import { adminView } from "./admin.js";

const view = document.getElementById("view");
let state;
let cleanup = () => {};

const ENGINES = {
  duckduckgo: ["DuckDuckGo", "https://duckduckgo.com/?q="],
  startpage: ["Startpage", "https://www.startpage.com/sp/search?query="],
  brave: ["Brave", "https://search.brave.com/search?q="],
};
const ACCENTS = {
  blau: ["Blau", "#4c8dff"], tuerkis: ["Türkis", "#35c4c9"], gruen: ["Grün", "#4cc47c"],
  violett: ["Violett", "#a085ff"], orange: ["Orange", "#ff9d4d"],
};
const SIZES = { klein: "Klein", normal: "Normal", gross: "Groß" };

// Einstellungen gelten je Gerät. Manche Browser sperren den Speicher, dann bleibt der Standard.
const pref = {
  get(name, options, fallback) {
    try { return Object.hasOwn(options, localStorage[name]) ? localStorage[name] : fallback; } catch { return fallback; }
  },
  set(name, value) {
    try { localStorage[name] = value; } catch {}
  },
};
const setting = {
  get engine() { return pref.get("engine", ENGINES, "duckduckgo"); },
  get accent() { return pref.get("accent", ACCENTS, "blau"); },
  get cards() { return pref.get("cards", SIZES, "normal"); },
  get history() { return pref.get("history", { on: 1, off: 1 }, "on") === "on"; },
  get blockAds() { return pref.get("blockAds", { on: 1, off: 1 }, "on") === "on"; },
  get performance() { return pref.get("performance", { on: 1, off: 1 }, "on") === "on"; },
};

function applyLook() {
  const root = document.documentElement;
  const color = ACCENTS[setting.accent][1];
  root.style.setProperty("--blue", color);
  root.style.setProperty("--blue-soft", `${color}1f`);
  root.dataset.cards = setting.cards;
}
applyLook();

function recentIds() {
  try {
    const ids = JSON.parse(localStorage.recent ?? "[]");
    return Array.isArray(ids) ? ids : [];
  } catch { return []; }
}

const matches = (query, ...fields) => fields.join(" ").toLowerCase().includes(query.trim().toLowerCase());
const proxyLink = (url) => `#/proxy/${encodeURIComponent(url)}`;
const byViews = (a, b) => b.views - a.views || a.title.localeCompare(b.title, "de");

/** Eingabe zu Adresse: URL, Domain oder Suchbegriff. */
function toUrl(input) {
  const value = input.trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(value)) return `https://${value}`;
  return ENGINES[setting.engine][1] + encodeURIComponent(value);
}

/** Großes Favicon, ersatzweise der Anfangsbuchstabe. */
function siteThumb(s) {
  const letter = s.title[0].toUpperCase();
  const box = h("div", { class: "thumb" }, s.icon ? null : letter);
  if (s.icon) box.append(h("img", { class: "site-icon", src: s.icon, alt: "", onerror: () => box.replaceChildren(letter) }));
  return box;
}

const siteCard = (s) =>
  h("a", { class: "card", href: proxyLink(s.url) },
    siteThumb(s),
    h("div", { class: "meta" }, h("strong", {}, s.title), h("small", {}, s.description)));

/** Vorschaubild, ersatzweise die Anfangsbuchstaben. */
function thumbnail(g) {
  const letters = g.title.slice(0, 2).toUpperCase();
  const box = h("div", { class: "thumb" }, g.thumbnail ? null : letters);
  if (g.thumbnail)
    box.append(h("img", { src: g.thumbnail, alt: "", loading: "lazy", onerror: () => box.replaceChildren(letters) }));
  return box;
}

const gameCard = (g) =>
  h("a", { class: "card", href: `#/game/${g.id}` },
    thumbnail(g),
    h("div", { class: "meta" }, h("strong", {}, g.title),
      h("small", {}, `${g.views.toLocaleString("de-DE")} Aufrufe`)));

function scrollRow(title, iconName, cards, id, extra = "") {
  const row = h("div", { class: `row ${extra}` }, cards);
  const step = (dir) => row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: "smooth" });
  return h("section", { id },
    h("div", { class: "row-head" },
      h("h2", {}, iconName && icon(iconName), title),
      h("div", {},
        h("button", { class: "btn", "aria-label": "Zurück scrollen", onclick: () => step(-1) }, icon("left")),
        h("button", { class: "btn", "aria-label": "Weiter scrollen", onclick: () => step(1) }, icon("right")))),
    row);
}

function recentRow() {
  if (!setting.history) return null;
  const list = recentIds().map((id) => state.games.find((g) => g.id === id)).filter(Boolean);
  return list.length ? scrollRow("Zuletzt gespielt", "reload", list.map(gameCard), "zuletzt") : null;
}

function homeView() {
  const full = Boolean(state.user);
  const sites = h("div");
  const input = h("input", {
    type: "text", autocomplete: "off", "aria-label": "Proxy-Suche",
    placeholder: full ? "Adresse oder Suchbegriff eingeben …" : "Freigegebene Seiten durchsuchen …",
  });
  const filtered = () => state.suggestions.filter((s) => matches(input.value, s.title, s.description, s.url));
  const drawSites = () => {
    const list = full ? state.suggestions : filtered();
    sites.replaceChildren(list.length
      ? scrollRow("Vorgeschlagene Seiten", "shield", list.map(siteCard), "seiten", "sites")
      : h("p", { class: "empty" }, "Keine freigegebene Seite gefunden."));
  };
  input.addEventListener("input", () => full || drawSites());

  const form = h("form", {
    class: "search", role: "search",
    onsubmit: (e) => {
      e.preventDefault();
      if (!input.value.trim()) return;
      const url = full ? toUrl(input.value) : filtered()[0]?.url;
      if (url) location.hash = proxyLink(url);
    },
  }, icon("search"), input, h("button", { class: "btn primary" }, "Öffnen"));

  drawSites();
  const games = state.categories.map((c) => {
    const list = state.games.filter((g) => g.category === c.id).sort(byViews);
    return list.length && scrollRow(c.name, c.id, list.map(gameCard), `kat-${c.id}`);
  });
  view.replaceChildren(
    h("div", { class: "hero" },
      h("h1", {}, "simada.", h("b", {}, "click")),
      form,
      h("p", { class: "hint" }, full
        ? "Du bist angemeldet: Du kannst jede Seite öffnen."
        : "")),
    sites,
    ...[recentRow(), ...games].filter(Boolean));
}

function toolButton(name, label, onclick) {
  return h("button", { class: "btn", title: label, "aria-label": label, onclick }, icon(name));
}

function showReport(text) {
  const area = h("textarea", { readonly: true, "aria-label": "Fehlerbericht", spellcheck: "false" });
  area.value = text;
  const copy = h("button", {
    class: "btn primary",
    onclick: async () => {
      area.select();
      try { await navigator.clipboard.writeText(text); } catch { document.execCommand("copy"); }
      copy.textContent = "Kopiert";
    },
  }, "Kopieren");
  const dialog = h("dialog", { class: "report", onclose: () => dialog.remove() },
    h("h2", {}, "Fehlerbericht"),
    h("p", { class: "hint" }, "Enthält die aufgerufenen Adressen. Prüf ihn, bevor du ihn weitergibst."),
    area,
    h("div", {}, copy, h("button", { class: "btn outline", onclick: () => dialog.close() }, "Schließen")));
  view.append(dialog);
  dialog.showModal();
}

function proxyView(target) {
  const guestAllowed = (url) => {
    try {
      const host = new URL(url).hostname;
      return state.suggestions.some((s) => s.domains.some((d) => host === d || host.endsWith(`.${d}`)));
    } catch { return false; }
  };
  if (!/^https?:\/\//i.test(target) || (!state.user && !guestAllowed(target))) {
    view.replaceChildren(h("div", { class: "panel" },
      h("h1", {}, "Nicht freigegeben"),
      h("p", {}, "Diese Seite ist nur mit Konto erreichbar."),
      h("a", { class: "btn primary", href: "#/login" }, "Anmelden")));
    return;
  }

  const frame = h("iframe", { src: `${state.proxyOrigin}/host.html`, title: "Proxy", allow: "fullscreen; autoplay; gamepad; clipboard-write; screen-wake-lock" });
  const send = (message) => frame.contentWindow?.postMessage(message, state.proxyOrigin);
  const open = (url) => send({
    type: "open", url, wispPath: state.wispPath,
    domains: state.user ? null : state.suggestions.flatMap((s) => s.domains),
    blockAds: setting.blockAds, performance: setting.performance,
  });
  const address = h("input", { value: target, readonly: !state.user, "aria-label": "Adresse", spellcheck: "false" });
  const box = h("div", { class: "viewer" },
    h("div", { class: "toolbar" },
      toolButton("left", "Zurück", () => send({ type: "back" })),
      toolButton("right", "Vorwärts", () => send({ type: "forward" })),
      toolButton("reload", "Neu laden", () => send({ type: "reload" })),
      toolButton("home", "Startseite", () => (location.hash = "#/")),
      h("form", {
        onsubmit: (e) => {
          e.preventDefault();
          if (state.user) open(toUrl(address.value));
        },
      }, address),
      state.user && toolButton("bug", "Fehlerbericht", () => send({ type: "report" })),
      state.user && toolButton("code", "Entwicklerkonsole", () => send({ type: "devtools" })),
      toolButton("full", "Vollbild", () => box.requestFullscreen()),
      toolButton("close", "Schließen", () => (location.hash = "#/"))),
    frame);

  let current = target;
  const onMessage = (event) => {
    if (event.origin !== state.proxyOrigin || event.source !== frame.contentWindow) return;
    const { type, url, blocked } = event.data ?? {};
    if (type === "ready") open(current);
    if (type === "report") showReport(String(event.data.text));
    if (type === "url" && typeof url === "string") {
      if (!blocked) current = url;
      if (document.activeElement !== address) address.value = url;
    }
  };
  window.addEventListener("message", onMessage);
  cleanup = () => window.removeEventListener("message", onMessage);
  view.replaceChildren(box);
}

function gameView(id) {
  const game = state.games.find((g) => g.id === id);
  if (!game) return homeView();
  // Eigene Spiele ("/games/…") laufen auf der Proxy-Adresse, getrennt vom Login.
  const local = game.embed.startsWith("/");
  const frame = h("iframe", {
    title: game.title, allow: "fullscreen; autoplay; gamepad", referrerpolicy: "origin",
    sandbox: "allow-scripts allow-same-origin allow-pointer-lock allow-forms allow-modals",
    src: local ? state.proxyOrigin + game.embed : game.embed,
    onload: () => frame.focus(),
  });
  const box = h("div", { class: "viewer" },
    h("div", { class: "toolbar" },
      toolButton("left", "Zurück", () => (location.hash = "#/")),
      h("span", { class: "title" }, game.title),
      toolButton("reload", "Neu starten", () => (frame.src = frame.src)),
      toolButton("full", "Vollbild", () => box.requestFullscreen())),
    frame);
  view.replaceChildren(box);
  if (setting.history) pref.set("recent", JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 12)));
  api(`/api/games/${encodeURIComponent(id)}/view`, "POST").then((r) => (game.views = r.views)).catch(() => {});
}

function loginView() {
  const error = h("p", { class: "error", role: "alert" });
  const name = h("input", { name: "name", autocomplete: "username", required: true });
  const password = h("input", { type: "password", name: "password", autocomplete: "current-password", required: true });
  view.replaceChildren(h("div", { class: "panel" },
    h("h1", {}, "Anmelden"),
    h("form", {
      class: "stack",
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api("/api/login", "POST", { name: name.value, password: password.value });
          await refresh();
          location.hash = "#/";
        } catch (err) {
          error.textContent = err.message;
        }
      },
    },
      h("label", {}, "Name", name),
      h("label", {}, "Passwort", password),
      error,
      h("button", { class: "btn primary" }, "Anmelden")),
    h("p", { class: "hint" }, "Konten kann nur das Admin-Team anlegen.")));
}

function passwordForm() {
  const message = h("p", { class: "error", role: "status" });
  const field = (autocomplete) => h("input", { type: "password", autocomplete, required: true });
  const current = field("current-password");
  const next = field("new-password");
  const repeat = field("new-password");
  return h("form", {
    class: "stack",
    onsubmit: async (e) => {
      e.preventDefault();
      if (next.value !== repeat.value) return (message.textContent = "Die neuen Passwörter sind verschieden.");
      try {
        await api("/api/password", "POST", { current: current.value, next: next.value });
        e.target.reset();
        message.textContent = "Passwort geändert.";
      } catch (err) {
        message.textContent = err.message;
      }
    },
  },
    h("h2", {}, "Passwort ändern"),
    h("label", {}, "Aktuelles Passwort", current),
    h("label", {}, "Neues Passwort (mind. 8 Zeichen)", next),
    h("label", {}, "Neues Passwort wiederholen", repeat),
    message,
    h("button", { class: "btn primary" }, "Speichern"));
}

/** Löscht die Daten auf der Proxy-Adresse über ein unsichtbares Fenster dorthin. */
function resetProxy() {
  return new Promise((resolve, reject) => {
    const frame = h("iframe", { src: `${state.proxyOrigin}/host.html`, hidden: true, title: "Proxy zurücksetzen" });
    const done = (error) => {
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      frame.remove();
      error ? reject(error) : resolve();
    };
    const onMessage = (event) => {
      if (event.origin !== state.proxyOrigin || event.source !== frame.contentWindow) return;
      if (event.data?.type === "ready") frame.contentWindow.postMessage({ type: "reset" }, state.proxyOrigin);
      if (event.data?.type === "reset-done") done();
    };
    const timer = setTimeout(done, 20000, new Error("Der Proxy antwortet nicht."));
    addEventListener("message", onMessage);
    document.body.append(frame);
  });
}

/** Auswahl aus wenigen Möglichkeiten als Reihe von Knöpfen. */
function choices(label, options, selected, onpick, extra = "") {
  const group = h("div", { class: `choices ${extra}`, role: "group", "aria-label": label });
  const draw = (value) =>
    group.replaceChildren(...options.map(([key, text, color]) => {
      // Per Skript gesetzt: style-Attribute verbietet die Content-Security-Policy.
      const dot = color && h("i");
      if (dot) dot.style.background = color;
      return h("button", {
        type: "button", class: "btn outline", "aria-pressed": String(key === value),
        onclick: () => {
          onpick(key);
          draw(key);
        },
      }, dot, text);
    }));
  draw(selected);
  return h("div", { class: "setting" }, h("span", {}, label), group);
}

function settingsView() {
  const card = (title, ...content) => h("div", { class: "panel" }, h("h2", {}, title), ...content);
  const status = () => h("p", { class: "hint", role: "status" });
  const look = (name) => (value) => {
    pref.set(name, value);
    applyLook();
  };

  const select = h("select", { onchange: () => pref.set("engine", select.value) },
    Object.entries(ENGINES).map(([key, [label]]) => h("option", { value: key }, label)));
  select.value = setting.engine;

  const history = h("input", {
    type: "checkbox", checked: setting.history,
    onchange: () => pref.set("history", history.checked ? "on" : "off"),
  });
  const toggle = (name, label) => {
    const box = h("input", {
      type: "checkbox", checked: setting[name],
      onchange: () => pref.set(name, box.checked ? "on" : "off"),
    });
    return h("label", { class: "check" }, box, label);
  };
  const startNote = status();
  const proxyNote = status();
  const reset = h("button", {
    class: "btn outline",
    onclick: async () => {
      if (!confirm("Proxy zurücksetzen? Anmeldungen auf Webseiten und Spielstände im Proxy gehen verloren.")) return;
      reset.disabled = true;
      proxyNote.textContent = "Wird zurückgesetzt …";
      try {
        await resetProxy();
        proxyNote.textContent = "Der Proxy wurde zurückgesetzt.";
      } catch (error) {
        proxyNote.textContent = error.message;
      }
      reset.disabled = false;
    },
  }, "Proxy zurücksetzen");

  const { user } = state;
  const account = user
    ? card("Konto",
        h("dl", {},
          h("dt", {}, "Name"), h("dd", {}, user.name),
          h("dt", {}, "Rolle"), h("dd", {}, user.role === "admin" ? "Admin" : "Mitglied"),
          h("dt", {}, "Gültig bis"), h("dd", {}, user.expires
            ? new Date(user.expires).toLocaleDateString("de-DE")
            : "unbegrenzt")),
        h("button", {
          class: "btn outline",
          onclick: async () => {
            if (!confirm("Auf allen Geräten abmelden, auch auf diesem?")) return;
            await api("/api/logout", "POST", { all: true });
            await refresh();
            location.hash = "#/";
          },
        }, "Auf allen Geräten abmelden"),
        h("hr"),
        passwordForm())
    : card("Konto",
        h("p", { class: "hint" }, "Du bist nicht angemeldet."),
        h("a", { class: "btn primary", href: "#/login" }, "Anmelden"));

  view.replaceChildren(h("div", { class: "settings" },
    h("h1", {}, "Einstellungen"),
    card("Darstellung",
      choices("Akzentfarbe", Object.entries(ACCENTS).map(([key, [text, color]]) => [key, text, color]),
        setting.accent, look("accent")),
      choices("Größe der Spielekacheln", Object.entries(SIZES), setting.cards, look("cards"))),
    card("Startseite",
      h("label", { class: "check" }, history, "Zuletzt gespielte Spiele anzeigen"),
      h("div", { class: "buttons" },
        h("button", {
          class: "btn outline",
          onclick: () => {
            pref.set("recent", "[]");
            startNote.textContent = "Spielverlauf gelöscht.";
          },
        }, "Spielverlauf löschen"),
        h("button", {
          class: "btn outline",
          onclick: () => {
            pref.set("banners", "[]");
            drawBanners();
            startNote.textContent = "Alle Hinweise werden wieder angezeigt.";
          },
        }, "Geschlossene Hinweise zeigen")),
      startNote),
    card("Proxy",
      toggle("blockAds", "Werbung und Tracker blockieren"),
      toggle("performance", "Leistungsmodus (Spiele in geringerer Auflösung)"),
      h("p", { class: "hint" }, "Beides spart Speicher und Rechenleistung. Schalte es aus, falls eine Seite nicht richtig läuft oder unscharf wirkt."),
      h("label", {}, "Suchmaschine (nur mit Konto)", select),
      h("p", { class: "hint" }, "Wenn Seiten im Proxy dauerhaft nicht laden, hilft Zurücksetzen."),
      reset,
      proxyNote),
    account));
}

function hiddenBanners() {
  try { return JSON.parse(localStorage.banners ?? "[]"); } catch { return []; }
}

function drawBanners() {
  const hidden = hiddenBanners();
  document.getElementById("banners").replaceChildren(...state.banners
    .filter((b) => !hidden.includes(b.id))
    .map((b) => h("div", { class: "banner" }, h("span", {}, b.text),
      h("button", { class: "btn", "aria-label": "Hinweis schließen", onclick: () => {
        try { localStorage.banners = JSON.stringify([...hiddenBanners(), b.id]); } catch {}
        drawBanners();
      } }, icon("close")))));
}

function drawChrome() {
  drawBanners();
  const nav = (href, name, label) => h("a", { class: "btn", href }, icon(name), h("span", {}, label));
  document.getElementById("topnav").replaceChildren(...[
    state.user?.role === "admin" && nav("#/admin", "shield", "Admin"),
    nav("#/settings", "settings", "Einstellungen"),
    state.user
      ? h("button", {
          class: "btn outline",
          onclick: async () => {
            await api("/api/logout", "POST");
            await refresh();
            location.hash = "#/";
            route();
          },
        }, icon("logout"), h("span", {}, "Abmelden"))
      : h("a", { class: "btn primary", href: "#/login" }, icon("user"), h("span", {}, "Anmelden")),
  ].filter(Boolean));

  const jump = (target, name, label) =>
    h("a", { href: "#/", "data-label": label, "aria-label": label, onclick: (e) => {
      e.preventDefault();
      if (location.hash && location.hash !== "#/") { history.pushState(null, "", "#/"); route(); }
      if (target) document.getElementById(target)?.scrollIntoView();
      else scrollTo(0, 0);
    } }, icon(name));
  document.getElementById("sidebar").replaceChildren(
    jump(null, "home", "Start"),
    ...state.categories.map((c) => jump(`kat-${c.id}`, c.id, c.name)));
}

function setupQuickSearch() {
  const input = document.getElementById("quick-input");
  const results = document.getElementById("quick-results");
  const draw = () => {
    const q = input.value.trim();
    const item = (href, label, kind) => h("a", { href }, label, h("small", {}, kind));
    const list = q && [
      ...state.games.filter((g) => matches(q, g.title)).slice(0, 6).map((g) => item(`#/game/${g.id}`, g.title, "Spiel")),
      ...state.suggestions.filter((s) => matches(q, s.title, s.url)).slice(0, 5).map((s) => item(proxyLink(s.url), s.title, "Proxy")),
      state.user && item(proxyLink(toUrl(q)), `„${q}“ im Proxy öffnen`, "Web"),
    ].filter(Boolean);
    results.hidden = !q;
    results.replaceChildren(...(list?.length ? list : [h("a", {}, "Nichts gefunden")]));
  };
  const close = () => { results.hidden = true; input.value = ""; };
  input.addEventListener("input", draw);
  document.getElementById("quick").addEventListener("submit", (e) => {
    e.preventDefault();
    results.querySelector("a[href]")?.click();
  });
  results.addEventListener("click", close);
  document.addEventListener("click", (e) => e.target.closest("#quick") || close());
  document.addEventListener("keydown", (e) => e.key === "Escape" && close());
}

async function refresh() {
  state = await api("/api/state");
  drawChrome();
}

function route() {
  cleanup();
  cleanup = () => {};
  const [, page = "", arg = ""] = location.hash.split("/");
  scrollTo(0, 0);
  if (page === "proxy") proxyView(decodeURIComponent(arg));
  else if (page === "game") gameView(arg);
  else if (page === "login") loginView();
  else if (page === "settings") settingsView();
  else if (page === "admin" && state.user?.role === "admin") adminView(view, arg, () => state, refresh);
  else homeView();
}

// Alles unter Header und Bannern rückt entsprechend nach unten.
new ResizeObserver(([entry]) =>
  document.documentElement.style.setProperty("--banners", `${entry.target.offsetHeight}px`),
).observe(document.getElementById("banners"));
await refresh();
setupQuickSearch();
addEventListener("hashchange", route);
route();
