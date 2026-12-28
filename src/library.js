import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.js";

/** games/games.json ist die Quelle für Kategorien und Spiele. */
export function loadLibrary() {
  const file = join(ROOT, "games/games.json");
  const { categories, games } = JSON.parse(readFileSync(file, "utf8"));
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.label })),
    games: games
      .filter((g) => !g.deactivated)
      .map((g) => ({ id: g.id, title: g.name, category: g.cat, thumbnail: g.thumbnail, embed: g.embed })),
  };
}
