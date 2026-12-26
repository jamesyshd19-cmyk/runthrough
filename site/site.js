// Small things on the page. The marble run comes last, and the page does not wait for it.

// ---------- One plan for a team of any size ----------

// The longest first, in minutes.
const TASKS = [["Send the alert", 30], ["Read the sensor", 30], ["Build the page", 30], ["Save the values", 30], ["Add a chart", 15], ["Test the alarm", 15], ["Draw a logo", 15], ["Film a backup", 15]];
const TEAM = [["Ana", "red"], ["Ben", "blue"], ["Chloe", "green"], ["Dev", "pink"], ["Eli", "amber"], ["Fay", "teal"]];
const svg = (name) => {
  const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg"), use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  picture.setAttribute("class", "marble");
  picture.setAttribute("aria-hidden", "true");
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
      const words = document.createElement("span"); // Keep a task together when there is space.
      words.textContent = task + (i < tasks.length - 1 ? "," : "");
      what.append(words, " ");
    });
    time.textContent = `${minutes} min`;
    row.append(svg(colour), who, what, time);
    return row;
  }));
}
for (const [id, step] of [["fewer", -1], ["more", 1]]) {
  document.getElementById(id).hidden = false;
  document.getElementById(id).addEventListener("click", ({ currentTarget }) => {
    if (currentTarget.getAttribute("aria-disabled") === "true") return;
    split(people + step);
    dispatchEvent(new CustomEvent("team", { detail: people })); // The run gets one lane for each friend.
  });
}
split(people);

// ---------- "It broke" shows the backup in its place ----------

const line = document.getElementById("line"), words = line.textContent, broke = document.createElement("button");
const speaker = document.getElementById("speaker");
let isBroken = false;
broke.type = "button";
broke.className = "button broke";
broke.textContent = "It broke";
broke.addEventListener("click", () => {
  isBroken = !isBroken;
  speaker.replaceChildren(svg(isBroken ? "blue" : "green"), isBroken ? "Ben" : "Chloe");
  line.classList.toggle("backup", isBroken);
  line.textContent = isBroken ? "Plan B: Ben plays the video." : words;
  broke.textContent = isBroken ? "It works again" : "It broke";
});
document.getElementById("broke").replaceWith(broke); // Without JavaScript, the link to the example stays.
broke.id = "broke";

// ---------- A phone sends the link to a computer ----------

const send = document.getElementById("send");
send.addEventListener("click", (event) => {
  if (!navigator.share) return; // The link goes to the app, and its window has a button that copies the link.
  event.preventDefault();
  navigator.share({ title: "Runthrough", url: send.href }).catch((error) => { if (error.name !== "AbortError") location.assign(send.href); });
});

// Start 3D after the page shows its words. Until the first picture, the drawn track stays in place.
requestAnimationFrame(() => setTimeout(() => {
  import("./run.js").catch(() => { /* The drawings stay in place if the run cannot start. */ });
}));
