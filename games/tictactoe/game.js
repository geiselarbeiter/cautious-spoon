const grid = document.querySelector(".grid"), info = document.getElementById("info");
const WINS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
let board, done;
const winner = () => WINS.map(([a, b, c]) => board[a] && board[a] === board[b] && board[a] === board[c] && board[a]).find(Boolean);
function computer() {
  const free = board.flatMap((v, i) => (v ? [] : [i]));
  const finishing = (p) => free.find((i) => { board[i] = p; const w = winner(); board[i] = ""; return w; });
  const pick = finishing("O") ?? finishing("X") ?? (board[4] ? free[Math.random() * free.length | 0] : 4);
  if (pick !== undefined) board[pick] = "O";
}
function draw() {
  const w = winner();
  done = Boolean(w) || board.every(Boolean);
  info.textContent = w ? (w === "X" ? "Du gewinnst!" : "Computer gewinnt") : done ? "Unentschieden" : "Du bist X";
  grid.replaceChildren(...board.map((v, i) => {
    const el = document.createElement("button");
    el.className = "cell"; el.textContent = v;
    el.onclick = () => { if (done || v) return; board[i] = "X"; if (!winner()) computer(); draw(); };
    return el;
  }));
}
const reset = () => { board = Array(9).fill(""); draw(); };
document.getElementById("neu").onclick = reset;
reset();
