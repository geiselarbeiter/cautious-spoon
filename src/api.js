import { randomUUID } from "node:crypto";
import {
  changePassword, checkExpiry, createSession, createUser, dropSessions, isActive, sessionFromSid, verifyLogin,
} from "./auth.js";
import { loadLibrary } from "./library.js";
import { fetchMeta } from "./meta.js";

const DOMAIN = /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
const text = (value, max, label) => {
  const out = String(value ?? "").trim();
  if (!out || out.length > max) throw new Error(`${label} fehlt oder ist zu lang`);
  return out;
};

function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  const check = (key) => {
    const n = (hits.get(key) ?? 0) + 1;
    hits.set(key, n);
    return n <= max;
  };
  check.reset = (key) => hits.delete(key);
  return check;
}

export function registerApi(app, { config, store, wispRouter, getMeta = fetchMeta }) {
  const secure = config.siteOrigin.startsWith("https:");
  const COOKIE = secure ? "__Host-sid" : "sid";
  const cookie = (value, maxAge) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  const readSid = (req) =>
    new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? "")?.[1];
  const me = (req) => sessionFromSid(store, readSid(req));
  const loginLimit = limiter(10, 15 * 60 * 1000);
  const viewLimit = limiter(1, 10 * 60 * 1000);

  const library = loadLibrary();
  const everyGame = () => [
    ...library.games.map((g) => ({ ...g, ...store.db.edits[g.id], own: false, edited: Boolean(store.db.edits[g.id]) })),
    ...store.db.custom.map((g) => ({ ...g, own: true, edited: false })),
  ].map((g) => ({ ...g, views: store.db.views[g.id] ?? 0 }));
  const allGames = () =>
    everyGame().filter((g) => !g.hidden && !g.deleted).map(({ own, edited, hidden, deleted, ...game }) => game);

  const checkCategory = (value) => {
    const category = text(value, 40, "Kategorie");
    if (!library.categories.some((c) => c.id === category)) throw new Error("Unbekannte Kategorie");
    return category;
  };
  const gameAddress = (value) => {
    const path = text(value, 500, "Ordner oder Adresse");
    if (path.startsWith("https://")) return new URL(path).href;
    if (!path.includes("..")) {
      if (/^\/(user)?games\/[\w./-]+$/.test(path)) return path;
      if (/^[\w-]+(\/[\w.-]+)*$/.test(path)) return `/usergames/${path.endsWith(".html") ? path : `${path}/index.html`}`;
    }
    throw new Error("https://-Adresse oder Ordner, z. B. mein-spiel");
  };
  const imageAddress = (value) => {
    const path = String(value ?? "").trim();
    if (!path) return "";
    if (path.length > 1000 || !path.startsWith("https://")) throw new Error("Vorschaubild: https://-Adresse");
    return new URL(path).href;
  };
  // Abgelaufene Konten auch ohne neue Anfrage abmelden und ihre Verbindungen trennen.
  const dropInactive = () => {
    dropSessions(store, (_, s) => !store.db.users[s.user] || !isActive(store.db.users[s.user]));
    wispRouter.prune();
  };
  setInterval(() => {
    const stale = Object.values(store.db.sessions).some((s) => store.db.users[s.user] && !isActive(store.db.users[s.user]));
    if (stale) dropInactive();
  }, 60_000).unref();

  const fail = (reply, code, error) => reply.code(code).send({ error });
  const admin = {
    preHandler: async (req, reply) => {
      if (me(req)?.role !== "admin") return fail(reply, 403, "Nur für Admins");
    },
  };

  // CSRF-Schutz: schreibende Anfragen nur von der eigenen Seite.
  app.addHook("onRequest", async (req, reply) => {
    if (req.url.startsWith("/api/") && req.method !== "GET" && req.headers.origin !== config.siteOrigin)
      return fail(reply, 403, "Falsche Herkunft");
  });

  app.get("/api/state", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const user = me(req);
    return {
      proxyOrigin: config.proxyOrigin,
      user: user && { name: user.name, role: user.role, expires: store.db.users[user.name].expires ?? null },
      wispPath: user ? `/wisp/${user.proxyToken}/` : "/wisp/",
      suggestions: store.db.suggestions,
      categories: library.categories,
      games: allGames(),
      banners: store.db.banners,
    };
  });

  app.post("/api/login", async (req, reply) => {
    if (!loginLimit(req.ip)) return fail(reply, 429, "Zu viele Versuche, bitte später nochmal");
    const name = String(req.body?.name ?? "").trim().toLowerCase();
    if (!(await verifyLogin(store, name, req.body?.password ?? "")))
      return fail(reply, 401, "Name oder Passwort falsch");
    loginLimit.reset(req.ip); // nur Fehlversuche in Folge sollen sperren
    // Erst nach richtigem Passwort verraten, dass es das Konto gibt.
    const account = store.db.users[name];
    if (!isActive(account))
      return fail(reply, 403, account.blocked ? "Dieses Konto ist gesperrt" : "Dieses Konto ist abgelaufen");
    const { sid, maxAge } = createSession(store, name);
    reply.header("Set-Cookie", cookie(sid, maxAge));
    return { ok: true };
  });

  app.post("/api/logout", async (req, reply) => {
    const user = me(req);
    // Auf Wunsch alle Geräte, sonst nur dieses.
    if (user) dropSessions(store, (key, s) => (req.body?.all === true ? s.user === user.name : key === user.key));
    wispRouter.prune();
    reply.header("Set-Cookie", cookie("", 0));
    return { ok: true };
  });

  app.post("/api/password", async (req, reply) => {
    const user = me(req);
    if (!user) return fail(reply, 401, "Bitte anmelden");
    if (!loginLimit(req.ip)) return fail(reply, 429, "Zu viele Versuche, bitte später nochmal");
    if (!(await verifyLogin(store, user.name, req.body?.current ?? "")))
      return fail(reply, 400, "Aktuelles Passwort ist falsch");
    try {
      await changePassword(store, user.name, req.body?.next);
    } catch (error) {
      return fail(reply, 400, error.message);
    }
    loginLimit.reset(req.ip);
    dropSessions(store, (key, s) => s.user === user.name && key !== user.key); // andere Geräte abmelden
    wispRouter.prune();
    return { ok: true };
  });

  app.post("/api/games/:id/view", async (req, reply) => {
    const game = allGames().find((g) => g.id === req.params.id);
    if (!game) return fail(reply, 404, "Unbekanntes Spiel");
    if (viewLimit(`${req.ip} ${game.id}`)) {
      store.db.views[game.id] = ++game.views;
      store.saveSoon();
    }
    return { views: game.views };
  });

  app.get("/api/admin/users", admin, async () =>
    Object.entries(store.db.users).map(([name, u]) => ({
      name, role: u.role, blocked: Boolean(u.blocked), expires: u.expires ?? null,
    })),
  );

  app.post("/api/admin/users", admin, async (req, reply) => {
    try {
      await createUser(store, req.body?.name, req.body?.password, req.body?.role, req.body?.expires);
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
  });

  // Sperren, entsperren, Ablaufdatum ändern.
  app.post("/api/admin/users/:name", admin, async (req, reply) => {
    const { name } = req.params;
    if (!Object.hasOwn(store.db.users, name)) return fail(reply, 404, "Unbekanntes Konto");
    if (name === me(req).name) return fail(reply, 400, "Das eigene Konto kann nicht gesperrt werden");
    const user = store.db.users[name];
    try {
      const { blocked, expires } = req.body ?? {};
      if (expires !== undefined) user.expires = checkExpiry(expires);
      if (blocked !== undefined) user.blocked = blocked === true;
    } catch (error) {
      return fail(reply, 400, error.message);
    }
    store.save();
    dropInactive();
    return { ok: true };
  });

  app.delete("/api/admin/users/:name", admin, async (req, reply) => {
    const { name } = req.params;
    if (name === me(req).name) return fail(reply, 400, "Das eigene Konto kann nicht gelöscht werden");
    delete store.db.users[name];
    dropSessions(store, (_, s) => s.user === name);
    wispRouter.prune();
    return { ok: true };
  });

  app.post("/api/admin/suggestions", admin, async (req, reply) => {
    try {
      let input = text(req.body?.url, 500, "Adresse");
      if (!/^[a-z]+:\/\//i.test(input)) input = `https://${input}`;
      const url = new URL(input);
      if (url.protocol !== "https:") throw new Error("Adresse muss mit https:// beginnen");
      const meta = await getMeta(url.href);
      // Leitet die Seite auf eine andere Domain weiter, ist diese mit freigegeben.
      const hosts = [url, new URL(meta.finalUrl ?? url)].map((u) => u.hostname.replace(/^www\./, ""));
      const extra = String(req.body?.domains ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
      const domains = [...new Set([...hosts, ...extra])];
      const bad = domains.find((d) => !DOMAIN.test(d));
      if (bad) throw new Error(`Ungültige Domain: ${bad}`);
      const own = (value, max) => String(value ?? "").trim().slice(0, max);
      store.db.suggestions.push({
        id: randomUUID(),
        title: own(req.body?.title, 60) || meta.title || hosts[0],
        description: own(req.body?.description, 120) || meta.description,
        icon: meta.icon,
        url: url.href,
        domains,
      });
      store.save();
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
  });

  app.post("/api/admin/banners", admin, async (req, reply) => {
    try {
      store.db.banners.push({ id: randomUUID(), text: text(req.body?.text, 300, "Text") });
      store.save();
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
  });

  app.delete("/api/admin/banners/:id", admin, async (req) => {
    store.db.banners = store.db.banners.filter((b) => b.id !== req.params.id);
    store.save();
    return { ok: true };
  });

  app.delete("/api/admin/suggestions/:id", admin, async (req) => {
    store.db.suggestions = store.db.suggestions.filter((s) => s.id !== req.params.id);
    store.save();
    return { ok: true };
  });

  // Neue Reihenfolge auf der Startseite: alle IDs in der gewünschten Folge.
  app.post("/api/admin/suggestions/order", admin, async (req, reply) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const byId = new Map(store.db.suggestions.map((s) => [s.id, s]));
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || !ids.every((id) => byId.has(id)))
      return fail(reply, 400, "Die Liste hat sich geändert, bitte neu laden");
    store.db.suggestions = ids.map((id) => byId.get(id));
    store.save();
    return { ok: true };
  });

  app.get("/api/admin/games", admin, async () => everyGame());

  app.post("/api/admin/games/:id", admin, async (req, reply) => {
    const current = everyGame().find((g) => g.id === req.params.id);
    if (!current || current.deleted) return fail(reply, 404, "Unbekanntes Spiel");
    try {
      const body = req.body ?? {};
      // Unveränderte Werte nicht neu prüfen, so bleiben Einträge aus games.json, wie sie sind.
      const keep = (value, old, check) => (value === undefined || value === (old ?? "") ? old : check(value));
      const next = {
        title: keep(body.title, current.title, (v) => text(v, 60, "Titel")),
        category: keep(body.category, current.category, checkCategory),
        embed: keep(body.embed, current.embed, gameAddress),
        thumbnail: keep(body.thumbnail, current.thumbnail, imageAddress),
        hidden: body.hidden === undefined ? Boolean(current.hidden) : body.hidden === true,
      };
      if (current.own) {
        Object.assign(store.db.custom.find((g) => g.id === current.id), next);
      } else {
        // Nur Abweichungen speichern, damit spätere Änderungen an games.json weiter wirken.
        const original = library.games.find((g) => g.id === current.id);
        const changes = Object.entries(next).filter(([key, value]) =>
          key === "hidden" ? value : (value ?? "") !== (original[key] ?? ""));
        if (changes.length) store.db.edits[current.id] = Object.fromEntries(changes);
        else delete store.db.edits[current.id];
      }
      store.save();
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
  });

  app.post("/api/admin/games/:id/reset", admin, async (req) => {
    delete store.db.edits[req.params.id]; // zurück zum Stand aus games.json
    store.save();
    return { ok: true };
  });

  app.post("/api/admin/games", admin, async (req, reply) => {
    try {
      const embed = gameAddress(req.body?.path);
      const category = checkCategory(req.body?.category);
      store.db.custom.push({
        id: randomUUID(),
        title: text(req.body?.title, 60, "Titel"),
        category,
        embed,
      });
      store.save();
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
  });

  // Eigene Spiele werden entfernt. Spiele aus games.json werden nur als gelöscht vermerkt,
  // die Datei bleibt unberührt und das Spiel lässt sich wiederherstellen.
  app.delete("/api/admin/games/:id", admin, async (req) => {
    const { id } = req.params;
    store.db.custom = store.db.custom.filter((g) => g.id !== id);
    if (library.games.some((g) => g.id === id)) store.db.edits[id] = { ...store.db.edits[id], deleted: true };
    store.save();
    return { ok: true };
  });
}
