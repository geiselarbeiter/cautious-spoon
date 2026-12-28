import { loadConfig } from "./config.js";
import { openStore } from "./store.js";
import { createApp } from "./app.js";

const config = loadConfig();
const store = openStore(config.dataDir);
const server = await createApp(config, store);

server.listen(config.port, "0.0.0.0", () =>
  console.log(`simada läuft: ${config.siteOrigin} (Proxy: ${config.proxyOrigin})`),
);

for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    store.flush();
    process.exit(0);
  });
