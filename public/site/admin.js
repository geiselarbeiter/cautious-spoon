import { api, h } from "./ui.js";

export async function adminView(view, state, refresh) {
  const users = await api("/api/admin/users");
  const reload = async () => {
    await refresh();
    const fresh = await api("/api/state");
    Object.assign(state, fresh);
    await adminView(view, state, refresh);
  };
  const remove = (path, label) =>
    h("button", {
      class: "btn outline",
      onclick: async () => {
        if (!confirm(`„${label}“ wirklich löschen?`)) return;
        try { await api(path, "DELETE"); await reload(); } catch (e) { alert(e.message); }
      },
    }, "Löschen");

  const form = (path, fields, submit) => {
    const error = h("p", { class: "error", role: "alert" });
    return h("form", {
      class: "stack",
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api(path, "POST", Object.fromEntries(new FormData(e.target)));
          await reload();
        } catch (err) {
          error.textContent = err.message;
        }
      },
    }, fields, error, h("button", { class: "btn primary" }, submit));
  };
  const field = (name, placeholder, props = {}) =>
    h("input", { name, placeholder, "aria-label": placeholder, required: true, ...props });
  const panel = (title, rows, formEl) =>
    h("div", { class: "panel wide" }, h("h2", {}, title), h("ul", { class: "list" }, rows), formEl);
  const row = (title, detail, button) => h("li", {}, h("div", {}, title, " ", h("small", {}, detail)), button);
  const select = (name, options) =>
    h("select", { name, "aria-label": name }, options.map(([value, label]) => h("option", { value }, label)));

  view.replaceChildren(
    panel("Konten",
      users.map((u) => row(u.name, u.role === "admin" ? "Admin" : "Nutzer",
        u.name !== state.user.name && remove(`/api/admin/users/${encodeURIComponent(u.name)}`, u.name))),
      form("/api/admin/users", [
        field("name", "Name", { autocomplete: "off" }),
        field("password", "Passwort (mind. 10 Zeichen)", { type: "password", autocomplete: "new-password" }),
        select("role", [["user", "Nutzer"], ["admin", "Admin"]]),
      ], "Konto anlegen")),
    panel("Geprüfte Proxy-Seiten",
      state.suggestions.map((s) => row(s.title, s.domains.join(", "), remove(`/api/admin/suggestions/${s.id}`, s.title))),
      form("/api/admin/suggestions", [
        field("title", "Titel"),
        field("description", "Kurze Beschreibung", { required: false }),
        field("url", "https://…", { type: "url" }),
        field("domains", "Weitere Domains, z. B. CDN (optional)", { required: false }),
      ], "Seite freigeben")),
    panel("Spiele",
      state.games.map((g) => row(g.title, `${g.views} Aufrufe`,
        // Einträge aus games.json werden in der Datei gepflegt, nicht hier.
        g.id.length === 36 && remove(`/api/admin/games/${g.id}`, g.title))),
      form("/api/admin/games", [
        field("title", "Titel"),
        select("category", state.categories.map((c) => [c.id, c.name])),
        field("path", "https://-Adresse oder Ordner in data/games"),
      ], "Spiel eintragen")));
}
