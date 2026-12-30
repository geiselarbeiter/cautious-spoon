import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import { NodeTCPSocket } from "../node_modules/@mercuryworkshop/wisp-js/src/server/net.mjs";
import { lookup, Resolver } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { sessionFromProxyToken } from "./auth.js";

logging.set_level(logging.NONE);
Object.assign(wisp.options, {
  allow_udp_streams: false,
  port_whitelist: [80, 443],
  stream_limit_total: 1000, // Spieleportale öffnen sehr viele Verbindungen
});

// Familienfilter von Cloudflare: liefert für Schadsoftware- und Erwachsenenseiten 0.0.0.0.
const familyDns = new Resolver({ timeout: 3000, tries: 2 });
familyDns.setServers(["1.1.1.3", "1.0.0.3"]);

/** Nur öffentliche Adressen: kein localhost, kein internes Netz, keine Cloud-Metadaten. */
export function isPublicIp(ip) {
  return ipaddr.isValid(ip) && ipaddr.process(ip).range() === "unicast";
}

async function defaultResolve(hostname) {
  const { address } = await lookup(hostname);
  if (!isPublicIp(address)) throw new Error("Zieladresse nicht erlaubt");
  return address;
}

async function guestResolve(hostname) {
  if (ipaddr.isValid(hostname)) throw new Error("Direkte IP-Adressen nur mit Konto");
  const addresses = await familyDns.resolve4(hostname).catch(() => familyDns.resolve6(hostname));
  if (!isPublicIp(addresses[0])) throw new Error("Vom Schutzfilter gesperrt");
  return addresses[0];
}

// Die Warteschlange von wisp-js (0.4.1) wirft beim Schließen alles weg, was noch nicht an den Browser
// weitergereicht ist, und lässt den Strom dann offen. Bei langsamer Leitung enden große Downloads so nie.
class StreamQueue {
  max_size = 128;
  items = [];
  closed = false;
  wake = null;
  get size() {
    return this.items.length;
  }
  put(data) {
    this.items.push(data);
    this.wake?.();
  }
  close() {
    this.closed = true;
    this.wake?.();
  }
  async get() {
    while (!this.items.length && !this.closed) await new Promise((resolve) => (this.wake = resolve));
    return this.items.shift() ?? null;
  }
}

export function createWispRouter(store, { resolve = defaultResolve, resolveGuest = guestResolve } = {}) {
  const open = new Map(); // Sitzung -> offene Verbindungen, damit Abmelden sofort wirkt

  function socketClass(token) {
    return class extends NodeTCPSocket {
      constructor(hostname, port) {
        super(hostname, port);
        this.data_queue = new StreamQueue();
      }
      // Nach dem Ende der Gegenstelle gibt es keinen Socket mehr, den man bremsen oder beschreiben könnte.
      pause() {
        if (this.socket) super.pause();
      }
      async send(data) {
        if (this.socket) await super.send(data);
      }
      async connect() {
        // Gäste: Seiten dürfen alles nachladen (CDNs usw.), aber nur über den Schutzfilter.
        // Wohin Gäste navigieren dürfen, prüft die Proxy-Seite im Browser.
        if (token && !sessionFromProxyToken(store, token)) throw new Error("Sitzung abgelaufen");
        // Geprüfte IP direkt verwenden (schützt vor DNS-Rebinding).
        this.hostname = await (token ? resolve : resolveGuest)(this.hostname);
        return super.connect();
      }
    };
  }

  return {
    upgrade(req, socket, head) {
      // /wisp/ = Gast, /wisp/<token>/ = angemeldet
      const match = /^\/wisp\/(?:([\w-]{43})\/)?$/.exec(req.url);
      if (!match) return socket.destroy();
      const token = match[1];
      if (token) {
        const session = sessionFromProxyToken(store, token);
        if (!session) return socket.destroy();
        const set = open.get(session.key) ?? new Set();
        open.set(session.key, set.add(socket));
        socket.on("close", () => set.delete(socket));
      }
      wisp.routeRequest(req, socket, head, { TCPSocket: socketClass(token) });
    },
    /** Verbindungen beendeter Sitzungen trennen. */
    prune() {
      for (const [key, sockets] of open) {
        if (store.db.sessions[key]) continue;
        for (const socket of sockets) socket.destroy();
        open.delete(key);
      }
    },
  };
}
