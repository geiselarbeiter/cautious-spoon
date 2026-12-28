const grid = document.querySelector(".grid"), info = document.getElementById("info");
let cells, score;
const add = () => {
  const free = cells.flatMap((v, i) => (v ? [] : [i]));
  if (free.length) cells[free[Math.random() * free.length | 0]] = Math.random() < 0.9 ? 2 : 4;
};
const lines = (dir) => [0, 1, 2, 3].map((n) => [0, 1, 2, 3].map((k) =>
  dir === "Left" ? n * 4 + k : dir === "Right" ? n * 4 + 3 - k : dir === "Up" ? k * 4 + n : (3 - k) * 4 + n));
function move(dir) {
  let changed = false;
  for (const line of lines(dir)) {
    const values = line.map((i) => cells[i]).filter(Boolean), out = [];
    for (let i = 0; i < values.length; i++) {
      if (values[i] === values[i + 1]) { out.push(values[i] * 2); score += values[i] * 2; i++; }
      else out.push(values[i]);
    }
    line.forEach((cell, i) => { if (cells[cell] !== (out[i] || 0)) changed = true; cells[cell] = out[i] || 0; });
  }
  if (changed) { add(); draw(); }
}
function draw() {
  grid.replaceChildren(...cells.map((v) => {
    const el = document.createElement("button");
    el.className = "cell"; el.textContent = v || "";
    if (v) el.style.background = `hsl(217 ${Math.min(90, Math.log2(v) * 10)}% ${22 + Math.log2(v) * 3}%)`;
    return el;
  }));
  info.textContent = `Punkte: ${score} · Pfeiltasten oder wischen`;
}
const reset = () => { cells = Array(16).fill(0); score = 0; add(); add(); draw(); };
addEventListener("keydown", (e) => { if (e.key.startsWith("Arrow")) { e.preventDefault(); move(e.key.slice(5)); } });
let start;
grid.style.touchAction = "none";
grid.addEventListener("pointerdown", (e) => { start = [e.clientX, e.clientY]; grid.setPointerCapture(e.pointerId); });
grid.addEventListener("pointerup", (e) => {
  const x = e.clientX - start[0], y = e.clientY - start[1];
  if (Math.max(Math.abs(x), Math.abs(y)) > 20) move(Math.abs(x) > Math.abs(y) ? (x > 0 ? "Right" : "Left") : y > 0 ? "Down" : "Up");
});
document.getElementById("neu").onclick = reset;
reset();
