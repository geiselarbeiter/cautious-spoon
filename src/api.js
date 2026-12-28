import { randomUUID } from "node:crypto";
import { changePassword, createSession, createUser, dropSessions, sessionFromSid, verifyLogin } from "./auth.js";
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
  const allGames = () =>
    [...library.games, ...store.db.custom].map((g) => ({ ...g, views: store.db.views[g.id] ?? 0 }));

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
      user: user && { name: user.name, role: user.role },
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
    const { sid, maxAge } = createSession(store, name);
    reply.header("Set-Cookie", cookie(sid, maxAge));
    return { ok: true };
  });

  app.post("/api/logout", async (req, reply) => {
    const user = me(req);
    if (user) dropSessions(store, (key) => key === user.key);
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
    Object.entries(store.db.users).map(([name, u]) => ({ name, role: u.role })),
  );

  app.post("/api/admin/users", admin, async (req, reply) => {
    try {
      await createUser(store, req.body?.name, req.body?.password, req.body?.role);
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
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

  app.post("/api/admin/games", admin, async (req, reply) => {
    try {
      const path = text(req.body?.path, 500, "Ordner oder Adresse");
      let embed;
      if (path.startsWith("https://")) embed = new URL(path).href;
      else if (/^[\w-]+(\/[\w.-]+)*$/.test(path) && !path.includes(".."))
        embed = `/usergames/${path.endsWith(".html") ? path : `${path}/index.html`}`;
      else throw new Error("https://-Adresse oder Ordner, z. B. mein-spiel");
      const category = text(req.body?.category, 40, "Kategorie");
      if (!library.categories.some((c) => c.id === category)) throw new Error("Unbekannte Kategorie");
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

  app.delete("/api/admin/games/:id", admin, async (req) => {
    store.db.custom = store.db.custom.filter((g) => g.id !== req.params.id);
    store.save();
    return { ok: true };
  });
}
