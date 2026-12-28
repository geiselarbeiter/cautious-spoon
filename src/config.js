import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export function loadConfig(env = process.env) {
  const port = Number(env.PORT || 8080);
  // Zwei getrennte Adressen: proxied Seiten und Spiele dürfen nie an Login-Cookie oder Admin-API kommen.
  const siteOrigin = new URL(env.SITE_ORIGIN || `http://localhost:${port}`).origin;
  const proxyOrigin = new URL(env.PROXY_ORIGIN || `http://127.0.0.1:${port}`).origin;
  if (new URL(siteOrigin).host === new URL(proxyOrigin).host)
    throw new Error("SITE_ORIGIN und PROXY_ORIGIN müssen unterschiedliche Hosts sein.");
  return { port, siteOrigin, proxyOrigin, dataDir: resolve(env.DATA_DIR || `${ROOT}/data`) };
}
