import { api, h } from "./ui.js";

// Ablaufdatum gilt bis zum Ende des gewählten Tages (Zeit des Admin-Geräts).
const endOfDay = (date) => (date ? new Date(`${date}T23:59:59`).getTime() : null);
const dayValue = (time) => (time ? new Date(time - new Date(time).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "");
let gameFilter = "";

const TABS = { "": "Übersicht", seiten: "Proxy-Seiten", spiele: "Spiele", banner: "Infobanner", konten: "Konten" };

export async function adminView(view, tab, getState, refresh) {
  if (!(tab in TABS)) tab = "";
  const [users, games] = await Promise.all([api("/api/admin/users"), api("/api/admin/games")]);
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
  const act = async (path, body) => {
    try { await api(path, "POST", body); } catch (e) { alert(e.message); }
    await reload();
  };
  const button = (label, onclick, props = {}) => h("button", { class: "btn outline", type: "button", onclick, ...props }, label);

  const form = (path, fields, submit, prepare = (data) => data) => {
    const error = h("p", { class: "error", role: "alert" });
    const button = h("button", { class: "btn primary" }, submit);
    return h("form", {
      class: "fields",
      onsubmit: async (e) => {
        e.preventDefault();
        button.disabled = true;
        error.textContent = "";
        try {
          await api(path, "POST", prepare(Object.fromEntries(new FormData(e.target))));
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

  function editGame(game) {
    const input = (label, name, value, props = {}) => {
      const el = h("input", { name, ...props });
      el.value = value ?? "";
      return h("label", {}, label, el);
    };
    const kind = select("Kategorie", "category", Object.entries(category));
    kind.querySelector("select").value = game.category;
    const visible = h("input", { type: "checkbox", name: "visible" });
    visible.checked = !game.hidden;
    const error = h("p", { class: "error", role: "alert" });
    const send = async (method, body, action = "") => {
      try {
        await api(`/api/admin/games/${encodeURIComponent(game.id)}${action}`, method, body);
        dialog.close();
        await reload();
      } catch (e) {
        error.textContent = e.message;
      }
    };
    const dialog = h("dialog", { class: "edit", onclose: () => dialog.remove() },
      h("form", {
        class: "stack",
        onsubmit: (e) => {
          e.preventDefault();
          const { visible: shown, ...data } = Object.fromEntries(new FormData(e.target));
          send("POST", { ...data, hidden: !shown });
        },
      },
        h("h2", {}, "Spiel bearbeiten"),
        input("Titel", "title", game.title, { required: true }),
        kind,
        input("Adresse (https:// oder Ordner)", "embed", game.embed, { required: true }),
        input("Vorschaubild (https://, leer = Buchstaben)", "thumbnail", game.thumbnail),
        h("label", { class: "check" }, visible, "Sichtbar auf der Startseite"),
        error,
        h("div", { class: "actions" },
          h("button", { class: "btn primary" }, "Speichern"),
          button("Abbrechen", () => dialog.close()),
          game.edited && button("Original wiederherstellen", () =>
            confirm("Alle Änderungen an diesem Spiel verwerfen?") && send("POST", undefined, "/reset")))));
    view.append(dialog);
    dialog.showModal();
  }

  const status = (u) => {
    if (u.blocked) return h("span", { class: "tag bad" }, "Gesperrt");
    if (u.expires && u.expires <= Date.now()) return h("span", { class: "tag bad" }, "Abgelaufen");
    return h("span", { class: "tag" }, "Aktiv");
  };
  const expiry = (u) => {
    const input = h("input", {
      type: "date", class: "date", "aria-label": `Ablaufdatum von ${u.name}`, min: dayValue(Date.now()),
      onchange: () => act(`/api/admin/users/${encodeURIComponent(u.name)}`, { expires: endOfDay(input.value) }),
    });
    input.value = dayValue(u.expires);
    return input;
  };

  // Zeilen mit dem Griff ziehen (Maus und Finger). Die gezogene Zeile bleibt im Dokument stehen,
  // die anderen wandern um sie herum, sonst verliert der Browser die Berührung.
  function grip(item) {
    const handle = h("button", {
      type: "button", class: "grip", title: "Zum Sortieren ziehen", "aria-label": `${item.title} verschieben (ziehen oder Pfeiltasten)`,
    }, "⠿");
    handle.dataset.id = item.id;
    const save = async (body) => {
      const ids = [...body.querySelectorAll(".grip")].map((el) => el.dataset.id);
      await act("/api/admin/suggestions/order", { ids });
    };
    handle.addEventListener("keydown", async (e) => {
      const row = handle.closest("tr");
      const other = e.key === "ArrowUp" ? row.previousElementSibling : e.key === "ArrowDown" && row.nextElementSibling;
      if (!other) return;
      e.preventDefault();
      if (e.key === "ArrowUp") other.before(row);
      else other.after(row);
      await save(row.parentElement);
      view.querySelector(`.grip[data-id="${item.id}"]`)?.focus();
    });
    handle.addEventListener("pointerdown", (start) => {
      if (start.button) return;
      start.preventDefault();
      const row = handle.closest("tr");
      let y = start.clientY;
      let frame = 0;
      const middle = (el) => el.getBoundingClientRect().top + el.offsetHeight / 2;
      const place = () => {
        while (row.previousElementSibling && y < middle(row.previousElementSibling)) row.after(row.previousElementSibling);
        while (row.nextElementSibling && y > middle(row.nextElementSibling)) row.before(row.nextElementSibling);
      };
      // Am oberen und unteren Rand mitscrollen, je näher am Rand, desto schneller.
      const scroll = () => {
        const edge = 110;
        const over = y < edge + 60 ? y - edge - 60 : y > innerHeight - edge ? y - innerHeight + edge : 0;
        if (over) {
          scrollBy({ top: over / 4, behavior: "instant" });
          place();
        }
        frame = requestAnimationFrame(scroll);
      };
      const move = (e) => {
        y = e.clientY;
        place();
      };
      const stop = async (e) => {
        cancelAnimationFrame(frame);
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", stop);
        removeEventListener("pointercancel", stop);
        row.classList.remove("dragging");
        if (e.type === "pointerup") await save(row.parentElement);
        else await reload();
      };
      row.classList.add("dragging");
      addEventListener("pointermove", move);
      addEventListener("pointerup", stop);
      addEventListener("pointercancel", stop);
      scroll();
    });
    return handle;
  }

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
        h("p", { class: "hint" }, "Zieh eine Seite am Griff ⠿ an ihren Platz. Die Reihenfolge gilt für die Startseite."),
        table(["", "Seite", "Domains"], state.suggestions.map((s) => [
          grip(s),
          h("div", {}, s.icon && h("img", { class: "favicon", src: s.icon, alt: "" }), s.title, h("br"), h("small", {}, s.description)),
          h("small", {}, s.domains.join(", ")),
          remove(`/api/admin/suggestions/${s.id}`, s.title),
        ]))),
    ],

    spiele: () => {
      const list = h("div");
      const removed = games.filter((g) => g.deleted);
      const draw = () => list.replaceChildren(table(["Spiel", "Kategorie", "Aufrufe"],
        games
          .filter((g) => !g.deleted)
          .filter((g) => `${g.title} ${category[g.category]}`.toLowerCase().includes(gameFilter.toLowerCase()))
          .sort((a, b) => b.views - a.views || a.title.localeCompare(b.title, "de"))
          .map((g) => [
            h("div", {}, g.title, " ", g.hidden && h("span", { class: "tag bad" }, "Ausgeblendet"),
              g.edited && !g.hidden && h("span", { class: "tag" }, "Geändert")),
            category[g.category] ?? g.category,
            String(g.views),
            h("div", { class: "actions" },
              button("Bearbeiten", () => editGame(g)),
              remove(`/api/admin/games/${encodeURIComponent(g.id)}`, g.title)),
          ])));
      draw();
      const filter = h("input", {
        class: "filter", type: "search", placeholder: "Filtern …", "aria-label": "Spiele filtern",
        oninput: (e) => { gameFilter = e.target.value; draw(); },
      });
      filter.value = gameFilter;
      return [
        box("Spiel eintragen",
          form("/api/admin/games", [
            field("Titel", "title"),
            select("Kategorie", "category", Object.entries(category)),
            field("https://-Adresse oder Ordner in data/games", "path"),
          ], "Eintragen")),
        box(`Alle Spiele (${games.length - removed.length})`, filter, list),
        removed.length > 0 && box(`Gelöschte Spiele aus games.json (${removed.length})`,
          table(["Spiel"], removed.map((g) => [g.title,
            button("Wiederherstellen", () => act(`/api/admin/games/${encodeURIComponent(g.id)}/reset`))]))),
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
        field("Passwort (mind. 8 Zeichen)", "password", { type: "password", autocomplete: "new-password" }),
        select("Rolle", "role", [["user", "Nutzer"], ["admin", "Admin"]]),
        field("Gültig bis (leer = unbegrenzt)", "expires", { type: "date", required: false, min: dayValue(Date.now()) }),
      ], "Anlegen", (data) => ({ ...data, expires: endOfDay(data.expires) }))),
      box("Konten", table(["Name", "Rolle", "Status", "Gültig bis"], users.map((u) => {
        const self = u.name === state.user.name;
        const path = `/api/admin/users/${encodeURIComponent(u.name)}`;
        return [
          u.name, u.role === "admin" ? "Admin" : "Nutzer", status(u),
          self ? "–" : expiry(u),
          !self && h("div", { class: "actions" },
            button(u.blocked ? "Entsperren" : "Sperren", () => act(path, { blocked: !u.blocked })),
            remove(path, u.name)),
        ];
      }))),
    ],
  };

  view.replaceChildren(h("div", { class: "admin" },
    h("h1", {}, "Admin"),
    h("nav", { class: "tabs" }, Object.entries(TABS).map(([key, label]) =>
      h("a", { href: `#/admin/${key}`, "aria-current": key === tab && "page" }, label))),
    ...pages[tab]().filter(Boolean)));
}
