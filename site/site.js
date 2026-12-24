// Small things on the page. The marble run is a large file, so it comes last and the page does not wait for it.

// ---------- One plan for a team of any size ----------

// The longest first, in minutes.
const TASKS = [["Send the message", 45], ["Read the sensor", 45], ["Build the page", 30], ["Save the values", 30], ["Draw the chart", 15], ["Film a backup", 15]];
const TEAM = [["Ana", "red"], ["Ben", "blue"], ["Chloe", "green"], ["Dev", "pink"], ["Eli", "amber"], ["Fay", "teal"]];
const svg = (name) => {
  const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg"), use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  picture.setAttribute("class", "marble");
  use.setAttribute("href", `#m-${name}`);
  picture.append(use);
  return picture;
};
let people = 4;

function split(count) {
  people = count;
  document.getElementById("people").textContent = people;
  // Not "disabled", because then the keyboard loses its place on the page.
  document.getElementById("fewer").setAttribute("aria-disabled", people === 2);
  document.getElementById("more").setAttribute("aria-disabled", people === TEAM.length);
  const team = TEAM.slice(0, people).map(([name, colour]) => ({ name, colour, tasks: [], minutes: 0 }));
  for (const [task, minutes] of TASKS) {
    const friend = team.reduce((least, one) => (one.minutes < least.minutes ? one : least)); // Who has the least time gets the next task.
    friend.tasks.push(task);
    friend.minutes += minutes;
  }
  document.getElementById("split").replaceChildren(...team.map(({ name, colour, tasks, minutes }) => {
    const row = document.createElement("li");
    row.className = colour;
    const [who, what, time] = ["b", "span", "i"].map((tag) => document.createElement(tag));
    who.textContent = name;
    tasks.forEach((task, i) => {
      const words = document.createElement("span"); // A line can end between two tasks, but not in one.
      words.textContent = task + (i < tasks.length - 1 ? "," : "");
      what.append(words, " ");
    });
    time.textContent = `${minutes} min`;
    row.append(svg(colour), who, what, time);
    return row;
  }));
}
for (const [id, step] of [["fewer", -1], ["more", 1]]) {
  document.getElementById(id).addEventListener("click", ({ currentTarget }) => {
    if (currentTarget.getAttribute("aria-disabled") === "true") return;
    split(people + step);
    dispatchEvent(new CustomEvent("team", { detail: people })); // The run gets one lane for each friend.
  });
}
split(people);

// ---------- "It broke" shows the backup in its place ----------

const line = document.getElementById("line"), words = line.textContent, broke = document.createElement("button");
let isBroken = false;
broke.type = "button";
broke.className = "button broke";
broke.textContent = "It broke";
broke.addEventListener("click", () => {
  isBroken = !isBroken;
  line.classList.toggle("backup", isBroken);
  line.textContent = isBroken ? "Plan B: Ben plays the video." : words;
  broke.textContent = isBroken ? "It works again" : "It broke";
});
document.getElementById("broke").replaceWith(broke); // Without JavaScript, the link to the example stays.
broke.id = "broke";

// Without 3D in the browser, the large file stays away, and one marble looks at the visitor. The run uses the same context.
const has3D = document.getElementById("run").getContext("webgl2");
// Both files at once, because the run asks for the large one only when it is here.
(has3D ? Promise.all([import("./run.js"), import("./vendor/three.js")]) : Promise.reject()).catch(() => { document.getElementById("still").removeAttribute("hidden"); });
