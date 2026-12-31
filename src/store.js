import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.js";

/** Kleine JSON-Datenbank: reicht für wenige Konten und braucht keine nativen Module. */
export function openStore(dataDir) {
  mkdirSync(join(dataDir, "games"), { recursive: true });
  const file = join(dataDir, "db.json");
  let db;
  try {
    db = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    // Eine kaputte Datei darf nie still durch eine leere ersetzt werden.
    if (error.code !== "ENOENT") throw error;
    db = { users: {}, sessions: {}, ...JSON.parse(readFileSync(join(ROOT, "src/seed.json"), "utf8")) };
  }

  db.views ??= {};
  db.banners ??= [];
  db.custom ??= []; // im Admin-Bereich eingetragene Spiele
  db.edits ??= {}; // Änderungen an Spielen aus games.json (die Datei selbst bleibt unberührt)
  delete db.games; // Platzhalter der ersten Version
  delete db.categories;

  let timer = null;
  function save() {
    clearTimeout(timer);
    timer = null;
    writeFileSync(`${file}.tmp`, JSON.stringify(db, null, 2), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }
  save();

  return {
    db,
    save,
    saveSoon() {
      timer ??= setTimeout(save, 2000).unref();
    },
    flush() {
      if (timer) save();
    },
  };
}
