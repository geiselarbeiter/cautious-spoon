import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { controllerPath } from "@mercuryworkshop/scramjet-controller/path";
import { ROOT } from "./config.js";
import { registerApi } from "./api.js";
import { patchedEngine } from "./patches.js";
import { createWispRouter } from "./wisp.js";

const require = createRequire(import.meta.url);
const libcurlPath = dirname(require.resolve("@mercuryworkshop/libcurl-transport"));
const erudaPath = dirname(require.resolve("eruda"));
const fontPath = join(dirname(require.resolve("@fontsource/barlow/package.json")), "files");

export async function createApp(config, store, options = {}) {
  const wispRouter = createWispRouter(store, options);
  const siteHost = new URL(config.siteOrigin).host;
  const proxyHost = new URL(config.proxyOrigin).host;

  // Ein Prozess, zwei Hosts: je ein eigener Fastify-Server hinter derselben Weiche.
  async function build(csp) {
    let handler;
    const app = Fastify({
      trustProxy: true,
      bodyLimit: 16 * 1024,
      serverFactory: (h) => ((handler = h), createServer(h)),
    });
    app.addHook("onSend", async (req, reply) => {
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Referrer-Policy", "no-referrer");
      const policy = csp(req.url.split("?")[0]);
      if (policy) reply.header("Content-Security-Policy", policy);
    });
    return { app, handler: () => handler };
  }

  const site = await build(
    () =>
      `default-src 'self'; img-src 'self' data: https:; frame-src ${config.proxyOrigin} https:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  );
  registerApi(site.app, { config, store, wispRouter, getMeta: options.getMeta });
  site.app.register(fastifyStatic, { root: join(ROOT, "public/site") });
  // Schrift selbst ausliefern: keine Anfragen an Google, und die CSP bleibt bei 'self'.
  site.app.register(fastifyStatic, { root: fontPath, prefix: "/fonts/", decorateReply: false });

  const proxy = await build((path) =>
    path === "/host.html" || path.startsWith("/games/") || path.startsWith("/usergames/")
      ? `frame-ancestors ${config.siteOrigin}`
      : null,
  );
  const mount = (prefix, root) =>
    proxy.app.register(fastifyStatic, { root, prefix, decorateReply: false });
  mount("/", join(ROOT, "public/proxy"));
  // Nicht "/scramjet/": den Pfad fängt der alte Worker der ersten Version noch ab.
  mount("/engine/", scramjetPath);
  const engine = patchedEngine(scramjetPath);
  proxy.app.get("/engine/scramjet.js", (req, reply) =>
    reply.type("text/javascript; charset=utf-8").header("Cache-Control", "no-cache").send(engine),
  );
  mount("/controller/", controllerPath);
  mount("/eruda/", erudaPath);
  mount("/fonts/", fontPath);
  mount("/libcurl/", libcurlPath);
  mount("/games/", join(ROOT, "games"));
  mount("/usergames/", join(config.dataDir, "games"));
  // Proxy-Adressen beantwortet der Service Worker. Kommt eine hier an, baut sich die Seite neu auf.
  proxy.app.get("/~/sj/*", (req, reply) =>
    reply.code(503).header("Cache-Control", "no-store").type("text/html; charset=utf-8")
      .send('<!doctype html><meta charset="utf-8"><p>Proxy wird neu verbunden …</p><script src="/lost.js"></script>'),
  );
  proxy.app.get("/config.json", async () => ({ siteOrigin: config.siteOrigin }));

  await site.app.ready();
  await proxy.app.ready();

  const server = createServer((req, res) => {
    const host = req.headers.host;
    if (host === siteHost) return site.handler()(req, res);
    if (host === proxyHost) return proxy.handler()(req, res);
    res.writeHead(421, { "Content-Type": "text/plain; charset=utf-8" }).end("Unbekannter Host");
  });
  server.on("upgrade", (req, socket, head) => {
    if (req.headers.host !== proxyHost || req.headers.origin !== config.proxyOrigin)
      return socket.destroy();
    socket.on("error", () => {});
    wispRouter.upgrade(req, socket, head);
  });
  return server;
}
