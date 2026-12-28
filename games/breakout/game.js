const cv = document.querySelector("canvas"), c = cv.getContext("2d"), info = document.getElementById("info");
let paddle = 200, ball, bricks, lives;
const serve = () => (ball = { x: 240, y: 280, dx: 3, dy: -3 });
const reset = () => {
  lives = 3; serve();
  bricks = [];
  for (let r = 0; r < 4; r++) for (let i = 0; i < 8; i++) bricks.push({ x: i * 58 + 10, y: r * 22 + 30 });
};
const move = (e) => (paddle = (e.clientX - cv.getBoundingClientRect().left) * (480 / cv.clientWidth) - 40);
addEventListener("pointermove", move);
addEventListener("pointerdown", (e) => { move(e); if (!lives || !bricks.length) reset(); });
addEventListener("keydown", (e) => { paddle += e.key === "ArrowLeft" ? -40 : e.key === "ArrowRight" ? 40 : 0; });
function step() {
  requestAnimationFrame(step);
  paddle = Math.max(0, Math.min(400, paddle));
  if (lives && bricks.length) {
    ball.x += ball.dx; ball.y += ball.dy;
    if (ball.x < 6 || ball.x > 474) ball.dx *= -1;
    if (ball.y < 6) ball.dy *= -1;
    if (ball.dy > 0 && ball.y > 328 && ball.y < 340 && ball.x > paddle && ball.x < paddle + 80) {
      ball.dy *= -1; ball.dx = (ball.x - paddle - 40) / 9;
    }
    const hit = bricks.findIndex((b) => ball.x > b.x && ball.x < b.x + 52 && ball.y > b.y && ball.y < b.y + 16);
    if (hit >= 0) { bricks.splice(hit, 1); ball.dy *= -1; }
    if (ball.y > 366) { lives--; serve(); }
  }
  c.clearRect(0, 0, 480, 360);
  c.fillStyle = "#4c8dff"; bricks.forEach((b) => c.fillRect(b.x, b.y, 52, 16));
  c.fillStyle = "#e8e9ec"; c.fillRect(paddle, 336, 80, 8);
  c.beginPath(); c.arc(ball.x, ball.y, 6, 0, 7); c.fill();
  info.textContent = !bricks.length ? "Gewonnen! Klick für neu" : !lives ? "Vorbei! Klick für neu" : `Leben: ${lives}`;
}
reset(); step();
