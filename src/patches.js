import { readFileSync } from "node:fs";
import { join } from "node:path";

// Scramjet 2.1.0 zerlegt srcset mit / .*,/: Einträge gehen verloren und Adressen mit
// Kommas (z. B. Poki-Vorschaubilder) werden zerrissen. Ersatz nach den HTML-Regeln.
// Außerdem fehlt srcset in der Liste der per JavaScript gesetzten Eigenschaften.
const PROPERTIES = /imagesrcset:\[(\w+)\.HTMLLinkElement\]\}/;
const BROKEN = /function (\w+)\((\w+),(\w+),(\w+)\)\{return \2\.split\(\/ \.\*,\/\)[\s\S]*?\(0,(\w+\.\w+)\)\([\s\S]*?\.join\(", "\)\}/;

// Modul-Adressen tragen die anfragende Herkunft ($io). Feste imports schreibt das WASM mit der Herkunft
// der importierenden Datei um, HTML und import() dagegen mit der der Seite. Dieselbe Datei auf fremder
// Domain lief so doppelt (CrazyGames: React bricht ab). Ersatz: bei Modulen die Herkunft der Datei.
const INITIATOR =
  /(\w+)\?\.destination&&(\w+)\.set\((\w+)\.QP\.destination,\1\.destination\),(\w+)\.origin\.origin!==(\w+)\.prefix\.origin&&\2\.set\(\3\.QP\.initiatorOrigin,\4\.origin\.origin\);(?=let \w+="";return \2\.toString\(\)&&\(\w+="\?"\+\2\.toString\(\)\),\5\.prefix\.href\+\5\.interface\.codecEncode\((\w+)\.href\))/;

// `var {location: x} = o` außerhalb von Funktionen: Scramjet hängt `location = <leere Hilfsvariable>`
// an, die Seite spränge nach „undefined“. Eine Zuweisung von undefined wird übergangen.
const EMPTY_NAVIGATION = /return!!(\w+)\.box\.locations\.has\((\w+)\)&&\(\2\.href=(\w+),!0\)/;

// Import-Maps mit Ordner-Einträgen ("three/addons/": "…/"): der umgeschriebene Wert endete nicht
// mehr auf "/", der Browser verwarf ihn. Den Rest, den er anhängt, löst sw2.js auf.
const IMPORTMAP =
  /"string"==typeof (\w+)&&\(\1=(\(0,\w+\.\w+\)\(\1,\w+,\w+,\{isModule:!0\}\)),(\w+)\.imports\[(\w+)\]=\1\)/;

// Jeder Zugriff auf .parent/.top/.location läuft durch diese Prüfung, die dafür vier Fenster-
// Eigenschaften abfragt. Spiele (Szenengraphen) tun das tausendfach je Bild. Zahlen, Texte und
// gewöhnliche Objekte können keines der gesuchten Dinge sein und kommen direkt zurück.
const WRAP =
  /return function\((\w+)\)\{(?=if\(\1===(\w+)\.location\)return \w+\.locationProxy;if\(\1===\2\.eval\)return)/;

export function patchedEngine(scramjetPath) {
  const source = readFileSync(join(scramjetPath, "scramjet.js"), "utf8");
  // Lieber beim Start abbrechen, als nach einem Update still ohne Korrektur zu laufen.
  if (![BROKEN, PROPERTIES, INITIATOR, EMPTY_NAVIGATION, IMPORTMAP, WRAP].every((pattern) => pattern.test(source)))
    throw new Error("Korrekturen passen nicht mehr zu dieser Scramjet-Version");
  return source
    .replace(
      WRAP,
      (all, value, window) =>
        `const plain=${window}.Object.prototype;${all}if(typeof ${value}!=="function"){` +
        `if(${value}===null||typeof ${value}!=="object")return ${value};` +
        `if(Object.getPrototypeOf(${value})===plain)return ${value};}`,
    )
    .replace(IMPORTMAP, '"string"==typeof $1&&($3.imports[$4]=((v)=>$1.endsWith("/")?v.split("?")[0]+"/":v)($2))')
    .replace(EMPTY_NAVIGATION, "return!!$1.box.locations.has($2)&&(void 0===$3||($2.href=$3),!0)")
    .replace(
      INITIATOR,
    (all, options, params, names, meta, context, url) =>
      `${options}?.destination&&${params}.set(${names}.QP.destination,${options}.destination),` +
      `${meta}.origin.origin!==${context}.prefix.origin&&${params}.set(${names}.QP.initiatorOrigin,` +
      `${options}?.isModule&&!${options}.destination?${url}.origin:${meta}.origin.origin);`,
  ).replace(
    PROPERTIES,
    (all, self) => `${all.slice(0, -1)},srcset:[${self}.HTMLImageElement,${self}.HTMLSourceElement]}`,
  ).replace(
    BROKEN,
    (_, name, set, context, meta, rewrite) =>
      `function ${name}(${set},${context},${meta}){return Array.from(${set}.matchAll(/[\\s,]*(\\S*[^,\\s])(,+|\\s+[^,]*)?/g),` +
      `m=>{let u=(0,${rewrite})(m[1],${context},${meta}),d=(m[2]||"").replace(/^,+$/,"").trim();return d?u+" "+d:u}).join(", ")}`,
  );
}
