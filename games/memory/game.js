const grid = document.querySelector(".grid"), info = document.getElementById("info");
let open, moves, found, locked;
function reset() {
  open = []; moves = found = 0; locked = false;
  const deck = [..."ABCDEFGH", ..."ABCDEFGH"];
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [deck[i], deck[j]] = [deck[j], deck[i]]; }
  info.textContent = "Finde alle Paare";
  grid.replaceChildren(...deck.map((letter) => {
    const el = document.createElement("button");
    el.className = "cell";
    el.onclick = () => {
      if (locked || el.textContent) return;
      el.textContent = letter; open.push(el);
      if (open.length < 2) return;
      moves++;
      const [a, b] = open; open = [];
      if (a.textContent === b.textContent) { a.style.color = b.style.color = "#4c8dff"; found++; }
      else { locked = true; setTimeout(() => { a.textContent = b.textContent = ""; locked = false; }, 700); }
      info.textContent = found === 8 ? `Geschafft in ${moves} Zügen!` : `Züge: ${moves}`;
    };
    return el;
  }));
}
document.getElementById("neu").onclick = reset;
reset();
