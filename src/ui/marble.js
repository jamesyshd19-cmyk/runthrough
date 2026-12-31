// The marbles: the face of each person and their AI, and the mascot. Each has a colour and a pattern, because a colour alone does not work for everybody.
// styles.css makes the picture round. Every string here is our own, so no plan can put code into it.
export const COLOURS = 8;

const SKINS = [
  ["#ff4b2b", "#ffb7a3", '<path d="M-2 40q34 16 68 0v30H-2z"/>'],
  ["#2b3bff", "#a7b0ff", '<circle cx="11.5" cy="44" r="4.5"/><circle cx="24" cy="53" r="4.5"/><circle cx="40" cy="53" r="4.5"/><circle cx="52.5" cy="44" r="4.5"/><circle cx="37" cy="8" r="4.5"/><circle cx="50.5" cy="16" r="4.5"/>'],
  ["#00a86b", "#8ce9c0", '<path d="M-2 42q8.5-8 17 0t17 0 17 0 17 0v9q-8.5 8-17 0t-17 0-17 0-17 0z"/>'],
  ["#ff6fbf", "#ffd3ea", '<path d="M32 64Q12 46 10 14L0 20v44zM32 64q20-18 22-50l10 6v44z"/>'],
  ["#ff9f0a", "#ffe2a8", '<path d="M32 0h32v64H32z"/>'],
  ["#12b5cb", "#b5f1f8", '<path d="m0 56 8-14 8 14 8-14 8 14 8-14 8 14 8-14 8 14v8H0z"/>'],
  ["#a96bff", "#e2cfff", '<path fill-rule="evenodd" d="M32 4a28 28 0 1 0 0 56 28 28 0 0 0 0-56zm0 7.5a20.5 20.5 0 1 1 0 41 20.5 20.5 0 0 1 0-41z"/>'],
  ["#8a4a1f", "#eec398", '<path d="M0 17l47 47H37L0 27zM0 35l29 29H18L0 46zM27 0l37 37V26L38 0z"/>'],
];
const NOBODY = ["#a39db0", "#cfcad8", ""];

const EYES = {
  awake: '<g fill="#fff"><ellipse cx="22.5" cy="27" rx="8.5" ry="10"/><ellipse cx="41.5" cy="27" rx="8.5" ry="10"/></g><g class="pupils"><g fill="#1b1430"><circle cx="23.5" cy="28" r="5"/><circle cx="40.5" cy="28" r="5"/></g><g fill="#fff"><circle cx="25.3" cy="26" r="1.6"/><circle cx="42.3" cy="26" r="1.6"/></g></g>',
  asleep: '<path d="M15.5 28q6.5 5 13 0M35.5 28q6.5 5 13 0" fill="none" stroke="#1b1430" stroke-width="3.2" stroke-linecap="round"/>',
  happy: '<path d="M15.5 30q6.5-9 13 0M35.5 30q6.5-9 13 0" fill="none" stroke="#1b1430" stroke-width="3.4" stroke-linecap="round"/>',
};

/** `index` is the number of the colour. `mood` is "awake", "asleep" or "happy". */
export function marble(index, mood = "awake") {
  const [colour, tint, pattern] = SKINS[index] ?? NOBODY;
  const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  picture.setAttribute("viewBox", "0 0 64 64");
  picture.setAttribute("class", `marble is-${mood}`);
  picture.setAttribute("aria-hidden", "true");
  picture.innerHTML = `<path fill="${colour}" d="M0 0h64v64H0z"/><g fill="${tint}">${pattern}</g><path fill="#1b1430" fill-opacity=".14" d="M64 0v64H0C34 62 60 42 64 0Z"/><path d="M9 20Q15 8 28 5.5" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="4" stroke-linecap="round"/><g class="eyes">${EYES[mood]}</g>`;
  return picture;
}

/** The marble at the top looks at the last mouse position in each frame. */
export function followMouse() {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let position;
  function look() {
    const { clientX, clientY } = position;
    position = null;
    if (reduced.matches) return;
    for (const pupils of document.querySelectorAll(".face .pupils")) {
      const { left, top, width, height } = pupils.ownerSVGElement.getBoundingClientRect();
      if (!width) continue;
      const x = clientX - left - width / 2, y = clientY - top - height * 0.42, far = Math.max(Math.hypot(x, y), width);
      pupils.style.transform = `translate(${(x / far) * 2}px, ${(y / far) * 3.2}px)`;
      break; // Only one face is visible at a time.
    }
  }
  addEventListener("pointermove", ({ pointerType, clientX, clientY }) => {
    if (pointerType !== "mouse" || reduced.matches) return;
    if (!position) requestAnimationFrame(look);
    position = { clientX, clientY };
  }, { passive: true });
}
