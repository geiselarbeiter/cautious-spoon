const feld = document.getElementById("feld"), info = document.getElementById("info");
let phase = "idle", timer, start, best = Infinity;
feld.addEventListener("click", () => {
  if (phase === "idle") {
    phase = "wait"; feld.textContent = "Warte auf Blau …";
    timer = setTimeout(() => { phase = "go"; start = performance.now(); feld.style.background = "#4c8dff"; feld.textContent = "Jetzt!"; }, 1000 + Math.random() * 3000);
  } else if (phase === "wait") {
    clearTimeout(timer); phase = "idle"; feld.textContent = "Zu früh! Nochmal klicken";
  } else {
    const ms = Math.round(performance.now() - start);
    best = Math.min(best, ms); phase = "idle"; feld.style.background = "";
    feld.textContent = `${ms} ms · nochmal klicken`; info.textContent = `Bestzeit: ${best} ms`;
  }
});
