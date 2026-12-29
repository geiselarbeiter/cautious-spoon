import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { loadConfig } from "../src/config.js";
import { openStore } from "../src/store.js";
import { createApp } from "../src/app.js";
import { createUser } from "../src/auth.js";
import { isPublicIp } from "../src/wisp.js";
import { parseHead } from "../src/meta.js";

test("nur öffentliche IPs, Metadaten", () => {
  for (const ip of ["127.0.0.1", "10.0.0.5", "172.17.0.1", "192.168.1.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1", "0.0.0.0"])
    assert.equal(isPublicIp(ip), false, ip);
  assert.equal(isPublicIp("93.184.216.34"), true);
  const head = parseHead('<title>Lang &amp; breit</title><meta name="description" content="Gr&uuml;n"><link rel="shortcut icon" href="/i.png">');
  assert.deepEqual(head, { title: "Lang & breit", description: "Grün", icons: ["/i.png"] });
});

test("Konten, Rechte und Herkunftsprüfung", async (t) => {
  const config = loadConfig({ PORT: "18431", DATA_DIR: mkdtempSync(join(tmpdir(), "simada-")) });
  const store = openStore(config.dataDir);
  await createUser(store, "chef", "sehr-geheim-123", "admin");
  await createUser(store, "gast1", "sehr-geheim-123");
  const server = await createApp(config, store, {
    getMeta: async (url) => ({ title: "Auto", description: "Text", icon: "", finalUrl: url }),
  });
  await new Promise((r) => server.listen(config.port, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });

  const call = (path, { method = "GET", body, cookie, origin = config.siteOrigin, host = "localhost:18431" } = {}) =>
    new Promise((resolve, reject) => {
      const headers = { host, origin, ...(cookie && { cookie }), ...(body && { "content-type": "application/json" }) };
      const req = request({ host: "127.0.0.1", port: config.port, path, method, headers }, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, data }));
      });
      req.on("error", reject);
      req.end(body && JSON.stringify(body));
    });
  const login = async (name) =>
    (await call("/api/login", { method: "POST", body: { name, password: "sehr-geheim-123" } })).headers["set-cookie"][0].split(";")[0];
  const state = async (cookie) => JSON.parse((await call("/api/state", { cookie })).data);

  assert.equal((await state()).wispPath, "/wisp/");
  assert.equal((await call("/api/admin/users")).status, 403);
  const user = await login("gast1");
  assert.equal((await call("/api/admin/users", { cookie: user })).status, 403);
  assert.match((await state(user)).wispPath, /^\/wisp\/[\w-]{43}\/$/);
  const chef = await login("chef");
  assert.equal((await call("/api/admin/users", { cookie: chef })).status, 200);
  const evil = await call("/api/admin/users", { method: "POST", cookie: chef, origin: config.proxyOrigin, body: { name: "boese", password: "sehr-geheim-123" } });
  assert.equal(evil.status, 403);
  assert.equal((await call("/api/state", { host: "127.0.0.1:18431" })).status, 404);
  const lib = await state();
  assert.ok(lib.games.length > 50);
  for (const g of lib.games) {
    assert.ok(lib.categories.some((c) => c.id === g.category), g.id);
    assert.match(g.embed, /^(https:\/\/|\/games\/)[^"<\s]+$/, g.id);
  }
  assert.equal(new Set(lib.games.map((g) => g.id)).size, lib.games.length);
  const change = (current, next) => call("/api/password", { method: "POST", cookie: user, body: { current, next } });
  assert.equal((await change("falsch", "neues-passwort-1")).status, 400);
  assert.equal((await change("sehr-geheim-123", "kurz")).status, 400);
  assert.equal((await change("sehr-geheim-123", "neues-passwort-1")).status, 200);
  const post = (path, body) => call(path, { method: "POST", cookie: chef, body });
  assert.equal((await post("/api/admin/suggestions", { url: "www.example.org" })).status, 200);
  const added = (await state()).suggestions.at(-1);
  assert.deepEqual([added.title, added.description, added.domains], ["Auto", "Text", ["example.org"]]);
  assert.equal((await post("/api/admin/banners", { text: "Wartung heute" })).status, 200);
  assert.equal((await state()).banners[0].text, "Wartung heute");
  assert.equal((await call("/api/admin/banners", { method: "POST", cookie: user, body: { text: "x" } })).status, 403);
  await call("/api/logout", { method: "POST", cookie: user });
  assert.equal((await state(user)).user, null);
  for (const path of ["/host.html", "/scramjet/scramjet.js", "/scramjet/scramjet.wasm", "/controller/controller.api.js", "/controller/controller.sw.js", "/libcurl/index.mjs", "/eruda/eruda.js", "/sw2.js", "/games/games.json"])
    assert.equal((await call(path, { host: "127.0.0.1:18431" })).status, 200, path);
  assert.equal((await call("/usergames/..%2fdb.json", { host: "127.0.0.1:18431" })).status >= 400, true);
});
