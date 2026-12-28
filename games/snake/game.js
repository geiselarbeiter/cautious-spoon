const c = document.querySelector("canvas").getContext("2d"), info = document.getElementById("info");
let snake, dir, next, food, dead;
const place = () => { do food = [Math.random() * 20 | 0, Math.random() * 20 | 0]; while (snake.some(([x, y]) => x === food[0] && y === food[1])); };
const reset = () => { snake = [[10, 10], [9, 10]]; dir = next = [1, 0]; dead = false; place(); };
const turn = (x, y) => { if (dead) return reset(); if (x !== -dir[0] || y !== -dir[1]) next = [x, y]; };
addEventListener("keydown", (e) => {
  const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  if (d) { e.preventDefault(); turn(...d); }
});
let start;
addEventListener("pointerdown", (e) => (start = [e.clientX, e.clientY]));
addEventListener("pointerup", (e) => {
  const x = e.clientX - start[0], y = e.clientY - start[1];
  Math.abs(x) > Math.abs(y) ? turn(Math.sign(x), 0) : turn(0, Math.sign(y) || -1);
});
function step() {
  if (!dead) {
    dir = next;
    const head = [snake[0][0] + dir[0], snake[0][1] + dir[1]];
    if (head.some((v) => v < 0 || v > 19) || snake.slice(0, -1).some(([x, y]) => x === head[0] && y === head[1])) dead = true;
    else {
      snake.unshift(head);
      if (head[0] === food[0] && head[1] === food[1]) place(); else snake.pop();
    }
  }
  c.clearRect(0, 0, 400, 400);
  c.fillStyle = "#ff8b8b"; c.fillRect(food[0] * 20 + 3, food[1] * 20 + 3, 14, 14);
  c.fillStyle = "#4c8dff"; snake.forEach(([x, y]) => c.fillRect(x * 20 + 1, y * 20 + 1, 18, 18));
  info.textContent = dead ? "Vorbei! Taste oder Wischen zum Neustart" : `Punkte: ${snake.length - 2}`;
}
reset(); setInterval(step, 120);
