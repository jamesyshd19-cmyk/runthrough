// Small things on the page. The marble run is a large file, so it comes last and the page does not wait for it.
const button = document.getElementById("copy");
button.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById("command").textContent);
    button.textContent = "Copied";
  } catch {
    getSelection().selectAllChildren(document.getElementById("command")); // The browser said no, so the visitor can copy the selected text.
    button.textContent = "Select and copy";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 2000);
});

// ---------- One plan for a team of any size ----------

const TASKS = ["Read the sensor", "Send the message", "Build the page", "Save the values", "Draw the chart", "Record the backup"];
const TEAM = [["Ana", "red"], ["Ben", "blue"], ["Chloe", "green"], ["Dev", "pink"], ["Eli", "amber"], ["Fay", "teal"]];
const MINUTES = 30;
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
  document.getElementById("fewer").disabled = people === 2;
  document.getElementById("more").disabled = people === TEAM.length;
  document.getElementById("split").replaceChildren(...TEAM.slice(0, people).map(([name, colour], i) => {
    const tasks = TASKS.filter((_, task) => task % people === i), row = document.createElement("li");
    row.className = colour;
    const [who, what, time] = ["b", "span", "i"].map((tag) => document.createElement(tag));
    who.textContent = name;
    what.textContent = tasks.join(", ");
    time.textContent = `${tasks.length * MINUTES} min`;
    row.append(svg(colour), who, what, time);
    return row;
  }));
}
for (const [id, step] of [["fewer", -1], ["more", 1]]) {
  document.getElementById(id).addEventListener("click", () => {
    split(people + step);
    dispatchEvent(new CustomEvent("team", { detail: people })); // The run gets one lane for each friend.
  });
}
split(people);

// Without 3D in the browser, the large file stays away, and one marble looks at the visitor.
const test = document.createElement("canvas").getContext("webgl2");
test?.getExtension("WEBGL_lose_context")?.loseContext();
(test ? import("./run.js") : Promise.reject()).catch(() => { document.getElementById("still").removeAttribute("hidden"); });
