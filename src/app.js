import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";
import { ROOT } from "./config.js";
import { registerApi } from "./api.js";
import { createWispRouter } from "./wisp.js";

const { libcurlPath } = createRequire(import.meta.url)("@mercuryworkshop/libcurl-transport");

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

  const proxy = await build((path) =>
    path === "/host.html" || path.startsWith("/games/") || path.startsWith("/usergames/")
      ? `frame-ancestors ${config.siteOrigin}`
      : null,
  );
  const mount = (prefix, root) =>
    proxy.app.register(fastifyStatic, { root, prefix, decorateReply: false });
  mount("/", join(ROOT, "public/proxy"));
  mount("/scram/", scramjetPath);
  mount("/libcurl/", libcurlPath);
  mount("/baremux/", baremuxPath);
  mount("/games/", join(ROOT, "games"));
  mount("/usergames/", join(config.dataDir, "games"));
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
