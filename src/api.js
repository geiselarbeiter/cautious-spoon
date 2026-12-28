import { randomUUID } from "node:crypto";
import { createSession, createUser, dropSessions, sessionFromSid, verifyLogin } from "./auth.js";

const DOMAIN = /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
const text = (value, max, label) => {
  const out = String(value ?? "").trim();
  if (!out || out.length > max) throw new Error(`${label} fehlt oder ist zu lang`);
  return out;
};

function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return (key) => {
    const n = (hits.get(key) ?? 0) + 1;
    hits.set(key, n);
    return n <= max;
  };
}

export function registerApi(app, { config, store, wispRouter }) {
  const secure = config.siteOrigin.startsWith("https:");
  const COOKIE = secure ? "__Host-sid" : "sid";
  const cookie = (value, maxAge) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  const readSid = (req) =>
    new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? "")?.[1];
  const me = (req) => sessionFromSid(store, readSid(req));
  const loginLimit = limiter(10, 15 * 60 * 1000);
  const viewLimit = limiter(1, 10 * 60 * 1000);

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
      categories: store.db.categories,
      games: store.db.games,
    };
  });

  app.post("/api/login", async (req, reply) => {
    if (!loginLimit(req.ip)) return fail(reply, 429, "Zu viele Versuche, bitte später nochmal");
    const name = String(req.body?.name ?? "").trim().toLowerCase();
    if (!(await verifyLogin(store, name, req.body?.password ?? "")))
      return fail(reply, 401, "Name oder Passwort falsch");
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

  app.post("/api/games/:id/view", async (req, reply) => {
    const game = store.db.games.find((g) => g.id === req.params.id);
    if (!game) return fail(reply, 404, "Unbekanntes Spiel");
    if (viewLimit(`${req.ip} ${game.id}`)) {
      game.views++;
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
      const url = new URL(text(req.body?.url, 500, "Adresse"));
      if (url.protocol !== "https:") throw new Error("Adresse muss mit https:// beginnen");
      const extra = String(req.body?.domains ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
      const domains = [...new Set([url.hostname.replace(/^www\./, ""), ...extra])];
      const bad = domains.find((d) => !DOMAIN.test(d));
      if (bad) throw new Error(`Ungültige Domain: ${bad}`);
      store.db.suggestions.push({
        id: randomUUID(),
        title: text(req.body?.title, 60, "Titel"),
        description: String(req.body?.description ?? "").trim().slice(0, 120),
        url: url.href,
        domains,
      });
      store.save();
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
  });

  app.delete("/api/admin/suggestions/:id", admin, async (req) => {
    store.db.suggestions = store.db.suggestions.filter((s) => s.id !== req.params.id);
    store.save();
    return { ok: true };
  });

  app.post("/api/admin/games", admin, async (req, reply) => {
    try {
      const path = text(req.body?.path, 200, "Ordner");
      if (!/^[\w-]+(\/[\w.-]+)*$/.test(path) || path.includes(".."))
        throw new Error("Ordner: z. B. mein-spiel oder mein-spiel/start.html");
      const category = text(req.body?.category, 40, "Kategorie");
      if (!store.db.categories.some((c) => c.id === category)) throw new Error("Unbekannte Kategorie");
      const file = path.endsWith(".html") ? path : `${path}/index.html`;
      store.db.games.push({
        id: randomUUID(),
        title: text(req.body?.title, 60, "Titel"),
        category,
        path: `/usergames/${file}`,
        views: 0,
      });
      store.save();
      return { ok: true };
    } catch (error) {
      return fail(reply, 400, error.message);
    }
  });

  app.delete("/api/admin/games/:id", admin, async (req) => {
    store.db.games = store.db.games.filter((g) => g.id !== req.params.id);
    store.save();
    return { ok: true };
  });
}
