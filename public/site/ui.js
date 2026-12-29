const PATHS = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  arcade: "M6 9h12a4 4 0 014 4v1a3 3 0 01-5.5 1.6L15 14H9l-1.5 1.6A3 3 0 012 14v-1a4 4 0 014-4zM7 11v3M5.5 12.5h3M16 12h.01M12 9V5",
  puzzle: "M10 4a2 2 0 014 0v2h5v5h-2a2 2 0 000 4h2v5h-5v-2a2 2 0 00-4 0v2H5v-5h2a2 2 0 000-4H5V6h5z",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  brain: "M12 5a3 3 0 00-6 1 3 3 0 00-2 5 3 3 0 002 5 3 3 0 006 1zm0 0a3 3 0 016 1 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-6 1",
  game: "M8 5l11 7-11 7z",
  action: "M13 2L4 14h7l-1 8 9-12h-7z",
  shooter: "M12 19a7 7 0 100-14 7 7 0 000 14zM12 2v6M12 16v6M2 12h6M16 12h6",
  rennen: "M5 21V4M5 4h13l-3 4.5 3 4.5H5",
  strategie: "M6 21h12M8 21l1-9M16 21l-1-9M7 12h10M7 12V4h3v3h4V4h3v8",
  sport: "M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  multiplayer: "M9 11a4 4 0 100-8 4 4 0 000 8zM2 21a7 7 0 0114 0M16 3.5a4 4 0 010 7.5M18 15a7 7 0 014 6",
  "simada-originals": "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  shield: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z",
  logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H9",
  search: "M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  reload: "M20 11a8 8 0 10-2 6M20 4v7h-7",
  full: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  close: "M6 6l12 12M18 6L6 18",
  bug: "M9 9h6a1 1 0 011 1v4a4 4 0 01-8 0v-4a1 1 0 011-1zM9 9a3 3 0 016 0M4 10l4 2M4 18l4-3M20 10l-4 2M20 18l-4-3M3 14h5M16 14h5",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14",
};

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", PATHS[name] ?? PATHS.game);
  svg.append(path);
  return svg;
}

/** Baut DOM-Elemente; Texte landen immer als Text, nie als HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el && typeof value !== "string") el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

export async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}
