import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import { NodeTCPSocket } from "../node_modules/@mercuryworkshop/wisp-js/src/server/net.mjs";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { sessionFromProxyToken } from "./auth.js";

logging.set_level(logging.NONE);
Object.assign(wisp.options, {
  allow_udp_streams: false,
  port_whitelist: [80, 443],
  stream_limit_total: 200,
});

/** Nur öffentliche Adressen: kein localhost, kein internes Netz, keine Cloud-Metadaten. */
export function isPublicIp(ip) {
  return ipaddr.isValid(ip) && ipaddr.process(ip).range() === "unicast";
}

export function hostAllowed(hostname, domains) {
  const host = String(hostname).toLowerCase().replace(/\.$/, "");
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

async function defaultResolve(hostname) {
  const { address } = await lookup(hostname);
  if (!isPublicIp(address)) throw new Error("Zieladresse nicht erlaubt");
  return address;
}

export function createWispRouter(store, { resolve = defaultResolve } = {}) {
  const open = new Map(); // Sitzung -> offene Verbindungen, damit Abmelden sofort wirkt

  function socketClass(token) {
    return class extends NodeTCPSocket {
      async connect() {
        // Bei jedem Stream neu prüfen, damit Änderungen der Admins direkt gelten.
        if (token) {
          if (!sessionFromProxyToken(store, token)) throw new Error("Sitzung abgelaufen");
        } else {
          const domains = store.db.suggestions.flatMap((s) => s.domains);
          if (!hostAllowed(this.hostname, domains)) throw new Error("Seite nicht freigegeben");
        }
        // Geprüfte IP direkt verwenden (schützt vor DNS-Rebinding).
        this.hostname = await resolve(this.hostname);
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
