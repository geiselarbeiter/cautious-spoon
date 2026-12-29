import { readFileSync } from "node:fs";
import { join } from "node:path";

// Scramjet 2.1.0 zerlegt srcset mit / .*,/: Einträge gehen verloren und Adressen mit
// Kommas (z. B. Poki-Vorschaubilder) werden zerrissen. Ersatz nach den HTML-Regeln.
// Außerdem fehlt srcset in der Liste der per JavaScript gesetzten Eigenschaften.
const PROPERTIES = /imagesrcset:\[(\w+)\.HTMLLinkElement\]\}/;
const BROKEN = /function (\w+)\((\w+),(\w+),(\w+)\)\{return \2\.split\(\/ \.\*,\/\)[\s\S]*?\(0,(\w+\.\w+)\)\([\s\S]*?\.join\(", "\)\}/;

export function patchedEngine(scramjetPath) {
  const source = readFileSync(join(scramjetPath, "scramjet.js"), "utf8");
  // Lieber beim Start abbrechen, als nach einem Update still ohne Korrektur zu laufen.
  if (!BROKEN.test(source) || !PROPERTIES.test(source)) throw new Error("srcset-Korrektur passt nicht mehr zu dieser Scramjet-Version");
  return source.replace(
    PROPERTIES,
    (all, self) => `${all.slice(0, -1)},srcset:[${self}.HTMLImageElement,${self}.HTMLSourceElement]}`,
  ).replace(
    BROKEN,
    (_, name, set, context, meta, rewrite) =>
      `function ${name}(${set},${context},${meta}){return Array.from(${set}.matchAll(/[\\s,]*(\\S*[^,\\s])(,+|\\s+[^,]*)?/g),` +
      `m=>{let u=(0,${rewrite})(m[1],${context},${meta}),d=(m[2]||"").replace(/^,+$/,"").trim();return d?u+" "+d:u}).join(", ")}`,
  );
}
