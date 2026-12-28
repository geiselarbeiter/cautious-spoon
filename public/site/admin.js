import { api, h } from "./ui.js";

const TABS = { "": "Übersicht", seiten: "Proxy-Seiten", spiele: "Spiele", banner: "Infobanner", konten: "Konten" };

export async function adminView(view, tab, getState, refresh) {
  if (!(tab in TABS)) tab = "";
  const users = await api("/api/admin/users");
  if (!location.hash.startsWith("#/admin")) return; // inzwischen weggeklickt
  const state = getState();
  const reload = async () => {
    await refresh();
    await adminView(view, tab, getState, refresh);
  };

  const remove = (path, label) =>
    h("button", {
      class: "btn outline",
      onclick: async () => {
        if (!confirm(`„${label}“ wirklich löschen?`)) return;
        try { await api(path, "DELETE"); await reload(); } catch (e) { alert(e.message); }
      },
    }, "Löschen");

  const box = (title, ...content) => h("section", { class: "box" }, h("h2", {}, title), ...content);
  const form = (path, fields, submit) => {
    const error = h("p", { class: "error", role: "alert" });
    const button = h("button", { class: "btn primary" }, submit);
    return h("form", {
      class: "fields",
      onsubmit: async (e) => {
        e.preventDefault();
        button.disabled = true;
        error.textContent = "";
        try {
          await api(path, "POST", Object.fromEntries(new FormData(e.target)));
          await reload();
        } catch (err) {
          error.textContent = err.message;
          button.disabled = false;
        }
      },
    }, fields, button, error);
  };
  const field = (label, name, props = {}) => h("label", {}, label, h("input", { name, required: true, ...props }));
  const select = (label, name, options) =>
    h("label", {}, label, h("select", { name }, options.map(([value, text]) => h("option", { value }, text))));
  const table = (heads, rows) =>
    rows.length
      ? h("div", { class: "table" }, h("table", {},
          h("thead", {}, h("tr", {}, [...heads, ""].map((t) => h("th", {}, t)))),
          h("tbody", {}, rows.map((cells) => h("tr", {}, cells.map((c) => h("td", {}, c)))))))
      : h("p", { class: "empty" }, "Noch nichts vorhanden.");

  const category = Object.fromEntries(state.categories.map((c) => [c.id, c.name]));

  const pages = {
    "": () => [h("div", { class: "tiles" },
      [
        ["seiten", state.suggestions.length, "Proxy-Seiten"],
        ["spiele", state.games.length, "Spiele"],
        ["spiele", state.games.reduce((sum, g) => sum + g.views, 0).toLocaleString("de-DE"), "Spielaufrufe"],
        ["banner", state.banners.length, "Aktive Banner"],
        ["konten", users.length, "Konten"],
      ].map(([to, value, label]) => h("a", { class: "tile", href: `#/admin/${to}` }, h("strong", {}, String(value)), label)))],

    seiten: () => [
      box("Seite freigeben",
        form("/api/admin/suggestions", [
          field("Adresse", "url", { placeholder: "z. B. wikipedia.org" }),
          field("Titel (leer = automatisch)", "title", { required: false }),
          field("Beschreibung (leer = automatisch)", "description", { required: false }),
          field("Weitere ansteuerbare Domains", "domains", { required: false }),
        ], "Freigeben")),
      box("Freigegebene Seiten",
        table(["Seite", "Domains"], state.suggestions.map((s) => [
          h("div", {}, s.icon && h("img", { class: "favicon", src: s.icon, alt: "" }), s.title, h("br"), h("small", {}, s.description)),
          h("small", {}, s.domains.join(", ")),
          remove(`/api/admin/suggestions/${s.id}`, s.title),
        ]))),
    ],

    spiele: () => {
      const list = h("div");
      const draw = (query = "") => list.replaceChildren(table(["Spiel", "Kategorie", "Aufrufe"],
        state.games
          .filter((g) => `${g.title} ${category[g.category]}`.toLowerCase().includes(query.toLowerCase()))
          .sort((a, b) => b.views - a.views || a.title.localeCompare(b.title, "de"))
          .map((g) => [g.title, category[g.category] ?? g.category, String(g.views),
            // Einträge aus games.json werden in der Datei gepflegt, nicht hier.
            g.id.length === 36 ? remove(`/api/admin/games/${g.id}`, g.title) : h("small", {}, "games.json")])));
      draw();
      return [
        box("Spiel eintragen",
          form("/api/admin/games", [
            field("Titel", "title"),
            select("Kategorie", "category", Object.entries(category)),
            field("https://-Adresse oder Ordner in data/games", "path"),
          ], "Eintragen")),
        box(`Alle Spiele (${state.games.length})`,
          h("input", { class: "filter", type: "search", placeholder: "Filtern …", "aria-label": "Spiele filtern", oninput: (e) => draw(e.target.value) }),
          list),
      ];
    },

    banner: () => [
      box("Neues Banner", form("/api/admin/banners", [
        field("Text (erscheint für alle unter dem Header)", "text", { maxlength: "300" }),
      ], "Veröffentlichen")),
      box("Aktive Banner", table(["Text"], state.banners.map((b) => [b.text, remove(`/api/admin/banners/${b.id}`, b.text)]))),
    ],

    konten: () => [
      box("Konto anlegen", form("/api/admin/users", [
        field("Name", "name", { autocomplete: "off" }),
        field("Passwort (mind. 10 Zeichen)", "password", { type: "password", autocomplete: "new-password" }),
        select("Rolle", "role", [["user", "Nutzer"], ["admin", "Admin"]]),
      ], "Anlegen")),
      box("Konten", table(["Name", "Rolle"], users.map((u) => [
        u.name, u.role === "admin" ? "Admin" : "Nutzer",
        u.name !== state.user.name && remove(`/api/admin/users/${encodeURIComponent(u.name)}`, u.name),
      ]))),
    ],
  };

  view.replaceChildren(h("div", { class: "admin" },
    h("h1", {}, "Admin"),
    h("nav", { class: "tabs" }, Object.entries(TABS).map(([key, label]) =>
      h("a", { href: `#/admin/${key}`, "aria-current": key === tab && "page" }, label))),
    ...pages[tab]()));
}
