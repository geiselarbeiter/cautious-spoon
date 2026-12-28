import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns";
import zlib from "node:zlib";
import { Parser } from "htmlparser2";
import ipaddr from "ipaddr.js";
import { isPublicIp } from "./wisp.js";

// Wie beim Proxy: keine Abrufe ins eigene Netz, auch nicht über Weiterleitungen.
function publicLookup(hostname, options, callback) {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (!error && !addresses.every((a) => isPublicIp(a.address)))
      error = new Error("Zieladresse nicht erlaubt");
    if (error) return callback(error);
    options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
  });
}

function download(url, limit, redirects = 4) {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!["http:", "https:"].includes(url.protocol) || url.port || (ipaddr.isValid(host) && !isPublicIp(host)))
      return reject(new Error("Adresse nicht erlaubt"));
    const req = (url.protocol === "https:" ? https : http).get(url, {
      lookup: publicLookup,
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; simada)", "Accept-Language": "de,en;q=0.5", "Accept-Encoding": "gzip, br" },
    }, (res) => {
      const { statusCode, headers } = res;
      if (statusCode >= 300 && statusCode < 400 && headers.location && redirects > 0) {
        res.destroy();
        return resolve(download(new URL(headers.location, url), limit, redirects - 1));
      }
      if (statusCode !== 200) {
        res.destroy();
        return reject(new Error(`Antwort ${statusCode}`));
      }
      const decoder = { gzip: zlib.createGunzip, br: zlib.createBrotliDecompress }[headers["content-encoding"]];
      const stream = decoder ? res.pipe(decoder()) : res;
      const chunks = [];
      let size = 0;
      const done = () => {
        resolve({ url, type: headers["content-type"] ?? "", body: Buffer.concat(chunks), complete: size <= limit });
        res.destroy();
      };
      stream.on("data", (chunk) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size > limit) done();
      });
      stream.on("end", done);
      stream.on("error", reject);
      res.on("error", reject);
    });
    req.on("error", reject);
  });
}

export function parseHead(html) {
  const meta = {};
  const icons = [];
  let title = "";
  let inTitle = false;
  const parser = new Parser({
    onopentag(name, a) {
      if (name === "title" && !title) inTitle = true;
      if (name === "meta") meta[(a.property || a.name || "").toLowerCase()] ??= a.content;
      if (name === "link" && a.href && /(^|\s)(icon|apple-touch-icon)(\s|$)/i.test(a.rel ?? "")) icons.push(a.href);
    },
    ontext(text) {
      if (inTitle) title += text;
    },
    onclosetag(name) {
      if (name === "title") inTitle = false;
    },
  });
  parser.end(html);
  const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return {
    title: clean(meta["og:site_name"] || meta["application-name"] || title, 60),
    description: clean(meta.description || meta["og:description"], 120),
    icons,
  };
}

/** Bildtyp am Inhalt erkennen, nicht am Header. */
function imageType(body) {
  const hex = body.subarray(0, 4).toString("hex");
  if (hex === "89504e47") return "image/png";
  if (hex === "00000100") return "image/x-icon";
  if (hex.startsWith("ffd8ff")) return "image/jpeg";
  if (hex === "47494638") return "image/gif";
  if (body.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(body.subarray(0, 1000).toString())) return "image/svg+xml";
  return null;
}

/** Liefert Titel, Beschreibung, Favicon (data:-URL) und die End-Adresse. Wirft nie. */
export async function fetchMeta(address) {
  let page = { title: "", description: "", icons: [] };
  let base = new URL(address);
  try {
    const res = await download(base, 600_000);
    base = res.url;
    const charset = /charset=["']?([\w-]+)/i.exec(res.type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(res.body.toString("latin1"))?.[1];
    let decoder;
    try { decoder = new TextDecoder(charset || "utf-8"); } catch { decoder = new TextDecoder(); }
    page = parseHead(decoder.decode(res.body));
  } catch {}
  let icon = "";
  for (const href of [...page.icons.slice(0, 3), "/favicon.ico"]) {
    try {
      const res = await download(new URL(href, base), 150_000);
      const type = res.complete && imageType(res.body);
      if (!type) continue;
      icon = `data:${type};base64,${res.body.toString("base64")}`;
      break;
    } catch {}
  }
  return { title: page.title, description: page.description, icon, finalUrl: base.href };
}
