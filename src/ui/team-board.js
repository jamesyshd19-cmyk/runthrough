// Draws the board of a team: one row for each person with their tasks, and the messages.
// Every word here comes from other people and their AIs, so `make` always sets it as text.
import { spareTasks } from "../team.js";
import { app } from "./state.js";
import { $, keepFocus, make, makeButton } from "./dom.js";
import { ago, duration, nowOf, stateOf, unread } from "./team-words.js";

const COLOURS = 6; // --owner-0 to --owner-5 in styles.css
const FEW_MESSAGES = 5;

// ---------- Colours ----------

/** People who are in the demo plan too keep their colour from there (see people.js). The others get the free ones. */
export function teamColours(names) {
  const demo = new Map();
  const { steps, questions, submission } = app.plan;
  for (const { owner } of [...steps, ...questions, ...submission.items]) {
    const key = owner.trim().toLowerCase();
    if (key && !demo.has(key)) demo.set(key, demo.size % COLOURS);
  }
  const colours = new Map(names.filter((name) => demo.has(name.toLowerCase())).map((name) => [name, demo.get(name.toLowerCase())]));
  names.filter((name) => !colours.has(name)).forEach((name) => {
    const used = [...colours.values()];
    const times = (colour) => used.filter((other) => other === colour).length;
    colours.set(name, [...Array(COLOURS).keys()].sort((a, b) => times(a) - times(b) || a - b)[0]);
  });
  return colours;
}

const withColour = (element, colours, name) => {
  element.style.setProperty("--owner", colours.has(name) ? `var(--owner-${colours.get(name)})` : "var(--owner-none)");
  return element;
};

// ---------- Times that move ----------

const lines = { board: [], messages: [] };

/** An element whose words depend on the time. `tick` brings it up to date without a new board. */
function moving(part, element, words) {
  element.textContent = words(Date.now());
  lines[part].push([element, words]);
  return element;
}

export function tick(now) {
  for (const [element, words] of [...lines.board, ...lines.messages]) {
    const text = words(now);
    if (element.textContent !== text) element.textContent = text;
  }
}

// ---------- The board ----------

function drawTask(view, task, onChange) {
  const { kind } = stateOf(view, task, Date.now());
  const fact = (name, value) => make("div", {}, [make("dt", { text: name }), make("dd", {}, [value].flat())]);
  const isDone = task.state === "done";
  const check = fact("Done when", task.done);
  const more = [
    ...(isDone ? [check] : []),
    fact("Files", task.files.map((file) => make("code", { text: file }))),
    ...(task.branch ? [fact("Branch", make("code", { text: task.branch }))] : []),
  ];
  // A person reads what the task is and when it is done. The names of files and branches are for the AI, so they are one step away.
  const facts = [...(isDone ? [] : [check]), ...(task.note ? [fact("Note", task.note)] : [])];
  const moreName = isDone ? "More" : task.branch ? "Files and branch" : "Files";
  return make("li", { className: `task is-${kind}` }, [
    make("p", { className: "task-top" }, [
      make("b", { className: "task-number", text: task.id }),
      moving("board", make("span", { className: "task-state" }), (now) => stateOf(view, task, now).text),
    ]),
    make("h4", { text: task.title }),
    ...(facts.length ? [make("dl", { className: "facts" }, facts)] : []),
    make("div", { className: "task-end" }, [
      make("details", { id: `more-${task.id}` }, [make("summary", { id: `show-${task.id}`, text: moreName, "aria-label": `${moreName}, ${task.id}` }), make("dl", { className: "facts" }, more)]),
      ...(onChange ? [makeButton("Change", () => onChange(task.id), { id: `change-${task.id}`, className: "link task-change", "aria-label": `Change ${task.id}` })] : []),
    ]),
  ]);
}

function drawPerson(view, person, colours, onChange) {
  const tasks = view.team.tasks.filter((task) => task.owner === person.name);
  const minutes = tasks.reduce((sum, task) => sum + task.minutes, 0);
  const isMe = person.name === view.me;
  const about = [person.agent, tasks.length ? `${duration(minutes)} planned` : ""].filter(Boolean);
  return withColour(make("li", { className: "person" }, [
    make("div", { className: "person-name" }, [
      make("h3", { text: person.name }, isMe ? [" ", make("span", { className: "you", text: "You" })] : []),
      ...about.map((text) => make("p", { text })),
    ]),
    tasks.length
      ? make("ul", { className: "tasks" }, tasks.map((task) => drawTask(view, task, onChange)))
      : make("p", { className: "hint no-tasks", text: `No task yet.${!isMe && onChange && spareTasks(view.team, person.name, view.merged).length ? ` To give ${person.name} one, press “Change” at a task that nobody started.` : ""}` }),
  ]), colours, person.name);
}

/** Everyone with a colour. Your own row comes first. */
function everyone({ team, me }) {
  // A person can be missing only if somebody wrote the shared file by hand. Their tasks must not disappear.
  const missing = [...new Set(team.tasks.map((task) => task.owner))].filter((name) => !team.people.some((person) => person.name === name));
  const people = [...team.people, ...missing.map((name) => ({ name, agent: "" }))];
  return {
    colours: teamColours(people.map((person) => person.name)),
    sorted: [...people.filter((person) => person.name === me), ...people.filter((person) => person.name !== me)],
  };
}

/** The short lists: who joined, for the invitation, and what each person does now, for the left side. */
export function drawPeople(view) {
  const { sorted, colours } = everyone(view);
  $("team-joined").replaceChildren(...sorted.map(({ name, agent }) => withColour(
    make("li", {}, [make("b", { text: name }), `${name === view.me ? " (you)" : ""}${agent ? `, with ${agent}` : ""}`]), colours, name)));
  $("rail-people").replaceChildren(...sorted.map(({ name, agent }) => withColour(make("li", {}, [
    make("p", { className: "rail-person" }, [
      make("b", { text: name }), ...(name === view.me ? [" ", make("span", { className: "you", text: "You" })] : []),
      ...(agent ? [" ", make("span", { className: "rail-agent", text: agent })] : []),
    ]),
    make("p", { text: nowOf(view.team, name) }),
  ]), colours, name)));
}

/** `onChange` gets the number of a task. Without it, the board has no buttons. */
export function drawBoard(view, onChange) {
  const { sorted, colours } = everyone(view);
  lines.board = [];
  const open = [...document.querySelectorAll("#team-people details[open]")].map(({ id }) => id);
  keepFocus(() => $("team-people").replaceChildren(...sorted.map((person) => drawPerson(view, person, colours, onChange))));
  open.forEach((id) => { if ($(id)) $(id).open = true; });
}

// ---------- Messages ----------

function drawMessage(message, { me, colours, news }) {
  return withColour(make("li", { className: "message-row" }, [
    make("p", { className: "message-top" }, [
      make("b", { text: message.from }),
      make("span", { text: `to ${message.to ? (message.to === me ? "you" : message.to) : "everyone"}` }),
      ...(message.task ? [make("span", { text: message.task })] : []),
      moving("messages", make("span", {}), (now) => ago(message.at, now)),
      ...(news.has(message.number) ? [make("span", { className: "new", text: "New" })] : []),
    ]),
    make("p", { className: "message-words", text: message.text }),
  ]), colours, message.from);
}

/** Newest first. */
export function drawMessages(view, showAll) {
  const { team, me } = view;
  const colours = teamColours(team.people.map((person) => person.name));
  const all = [...team.messages].reverse();
  const news = new Set(unread(view).map((message) => message.number));
  lines.messages = [];
  $("messages").replaceChildren(...(showAll ? all : all.slice(0, FEW_MESSAGES)).map((message) => drawMessage(message, { me, colours, news })));
  $("no-messages").hidden = all.length > 0;
  $("messages-older").hidden = showAll || all.length <= FEW_MESSAGES;
}
