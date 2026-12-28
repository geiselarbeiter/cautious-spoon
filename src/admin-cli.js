// Erstes Admin-Konto anlegen: npm run admin -- <name>
// Nur bei gestopptem Server ausführen (er hält die Daten im Speicher).
import { randomBytes } from "node:crypto";
import { loadConfig } from "./config.js";
import { openStore } from "./store.js";
import { createUser } from "./auth.js";

const name = process.argv[2];
if (!name) {
  console.error("Aufruf: npm run admin -- <name>");
  process.exit(1);
}
const password = randomBytes(12).toString("base64url");
await createUser(openStore(loadConfig().dataDir), name, password, "admin");
console.log(`Admin "${name.toLowerCase()}" angelegt.\nPasswort (wird nur jetzt angezeigt): ${password}`);
