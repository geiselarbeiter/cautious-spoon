// Admin anlegen oder Passwort zurücksetzen: npm run admin -- <name>
// Nur bei gestopptem Server ausführen (er hält die Daten im Speicher).
import { randomInt } from "node:crypto";
import { loadConfig } from "./config.js";
import { openStore } from "./store.js";
import { changePassword, createUser, dropSessions } from "./auth.js";

const name = process.argv[2]?.toLowerCase();
if (!name) {
  console.error("Aufruf: npm run admin -- <name>");
  process.exit(1);
}
// Ohne leicht verwechselbare Zeichen (0/o, 1/l/i), in Vierergruppen.
const ABC = "abcdefghjkmnpqrstuvwxyz23456789";
const group = () => Array.from({ length: 4 }, () => ABC[randomInt(ABC.length)]).join("");
const password = [group(), group(), group(), group()].join("-");

const store = openStore(loadConfig().dataDir);
if (Object.hasOwn(store.db.users, name)) {
  await changePassword(store, name, password);
  delete store.db.users[name].blocked; // Notausgang: macht das Konto wieder nutzbar
  delete store.db.users[name].expires;
  store.save();
  dropSessions(store, (_, s) => s.user === name);
  console.log(`Passwort für "${name}" zurückgesetzt.`);
} else {
  await createUser(store, name, password, "admin");
  console.log(`Admin "${name}" angelegt.`);
}
console.log(`Passwort (wird nur jetzt angezeigt): ${password}`);
