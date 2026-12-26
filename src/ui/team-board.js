// Draws the team: one lane for each person with their tasks, the plan to read, the order to merge, and the messages.
// Every word here comes from other people and their AIs, so `make` always sets it as text.
import { repositoryName } from "../invite.js";
import { openToMerge } from "../team.js";
import { $, keepFocus, make } from "./dom.js";
import { marble } from "./marble.js";
import { paint, teamColours } from "./people.js";
import { ago, count, duration, stateOf, unread } from "./team-words.js";

const FEW_MESSAGES = 5;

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

// ---------- People ----------

/** Everyone with a colour. Your own lane comes first. */
export function everyone({ team, me }) {
  // A person can be missing only if somebody wrote the shared file by hand. Their tasks must not disappear.
  const missing = [...new Set(team.tasks.map((task) => task.owner))].filter((name) => !team.people.some((person) => person.name === name));
  const people = [...team.people, ...missing.map((name) => ({ name, agent: "" }))];
  return {
    colours: teamColours(people.map((person) => person.name)),
    people: [...people.filter((person) => person.name === me), ...people.filter((person) => person.name !== me)],
  };
}

const tasksOf = (team, name) => team.tasks.filter((task) => task.owner === name);

/** Open eyes for a person who has something to do, closed eyes for one who waits, and a smile for one who is ready. It never says that an AI is running. */
export function moodOf({ team, waits = {} }, name) {
  const tasks = tasksOf(team, name);
  if (tasks.some((task) => task.state === "doing" || (task.state === "todo" && !waits[task.id]?.length))) return "awake";
  return tasks.length && tasks.every((task) => task.state === "done") ? "happy" : "asleep";
}

function drawName(view, { name, agent }, colour, mood) {
  return make("div", { className: "person-name" }, [
    make("span", { className: "person-face" }, [marble(colour, mood)]),
    make("div", {}, [
      make("h3", { text: name || "Unassigned" }, name && name === view.me ? [" ", make("span", { className: "you", text: "You" })] : []),
      ...(agent ? [make("p", { text: agent })] : []),
    ]),
  ]);
}

/** Who is in the team, before there is a plan. */
export function drawPeople(view) {
  const { people, colours } = everyone(view);
  $("team-joined").replaceChildren(...people.map(({ name, agent }) => make("li", {}, [
    marble(colours.get(name)),
    make("div", {}, [
      make("b", { text: name }, name === view.me ? [make("span", { className: "visually-hidden", text: " (you)" })] : []),
      ...(agent ? [make("span", {}, [make("span", { className: "visually-hidden", text: ", with " }), agent])] : []),
    ]),
  ])));
}

// ---------- The lanes ----------

function drawTask(view, task, onOpen) {
  const { kind } = stateOf(view, task, Date.now());
  const button = make("button", { type: "button", id: `open-${task.id}` }, [
    make("b", { className: "task-number", text: task.id }), " ",
    make("span", { className: "task-title", text: task.title }), " ",
    moving("board", make("span", { className: "task-state" }), (now) => stateOf(view, task, now).text),
  ]);
  button.addEventListener("click", () => onOpen(task.id));
  return make("li", { className: `task is-${kind}` }, [button]);
}

let inMain = null; // The tasks that were in the main branch at the last look. A new one rolls in.

/** `onOpen` gets the number of the task that a person wants to see. */
export function drawBoard(view, onOpen) {
  const { people, colours } = everyone(view), { team, merged = [] } = view;
  lines.board = [];
  keepFocus(() => $("team-people").replaceChildren(...people.map((person) => {
    const tasks = tasksOf(team, person.name);
    return paint(make("li", { className: "person" }, [
      drawName(view, person, colours.get(person.name), moodOf(view, person.name)),
      tasks.length ? make("ul", { className: "tasks" }, tasks.map((task) => drawTask(view, task, onOpen))) : make("p", { className: "tasks no-tasks", text: `No task yet.${view.me && view.me !== person.name && team.tasks.some(({ state }) => state === "todo") ? ` To give ${person.name} one, open a task that nobody started.` : ""}` }),
    ]), person.name, colours.get(person.name));
  })), ["team-build", "team-verdict"]);
  // One place for each task. It gets its marble when the work is in the main branch.
  const isIn = (task) => merged.includes(task.id) || (task.state === "done" && !task.commit);
  $("team-tube").replaceChildren(...[...team.tasks].sort((a, b) => isIn(b) - isIn(a)).map((task) => {
    if (!isIn(task)) return make("i");
    const picture = marble(colours.get(task.owner), "happy");
    if (inMain && !inMain.has(task.id)) picture.classList.add("rolls-in");
    return picture;
  }));
  inMain = new Set(team.tasks.filter(isIn).map(({ id }) => id));
}

/** As soon as finished work is not in the main branch: which branch comes first. The page of GitHub does the merge. */
export function drawMerge(view) {
  const { team, merged = [], inside = [], repository } = view, { colours } = everyone(view);
  const open = openToMerge(team, merged, inside);
  if (!open.length) return keepFocus(() => $("merge-list").replaceChildren(), ["team-build", "team-verdict"]);
  const place = repositoryName(repository);
  keepFocus(() => $("merge-list").replaceChildren(...open.map((task) => make("li", {}, [
    marble(colours.get(task.owner)),
    make("div", {}, [make("b", { text: task.title }), make("code", { text: task.branch })]),
    ...(place && task.branch ? [make("a", { id: `merge-${task.id}`, className: "button", target: "_blank", rel: "noopener", href: `https://github.com/${place}/compare/${task.branch.split("/").map(encodeURIComponent).join("/")}?expand=1` }, [
      "Open on GitHub", make("span", { className: "visually-hidden", text: `: ${task.id}, ${task.title} (opens a new tab)` }),
    ])] : []),
  ]))), ["team-build", "team-verdict"]);
}

// ---------- The plan to read ----------

const fact = (name, value) => make("div", {}, [make("dt", { text: name }), make("dd", {}, [value].flat())]);

/** What a person wants to know about one task. */
export function taskFacts(team, task) {
  const needs = task.needs.map((id) => team.tasks.find((item) => item.id === id)).filter(Boolean);
  return [
    fact("Done when", task.done),
    ...(task.note ? [fact("Note", task.note)] : []),
    ...(needs.length ? [fact("After", needs.map(({ id, title, owner }) => `${id}, ${title} (${owner})`).join("\n"))] : []),
    fact("Files", task.files.map((file) => make("code", { text: file }))),
    ...(task.branch ? [fact("Branch", make("code", { text: task.branch }))] : []),
  ];
}

export function drawPlan(view, onOpen) {
  const { people, colours } = everyone(view), { team } = view;
  $("plan-goal").textContent = team.goal || "What we build";
  keepFocus(() => $("plan-people").replaceChildren(...people.filter(({ name }) => tasksOf(team, name).length).map((person) => {
    const tasks = tasksOf(team, person.name), done = tasks.filter(({ state }) => state === "done").length;
    return paint(make("li", {}, [
      drawName(view, person, colours.get(person.name), "awake"),
      make("p", { className: "plan-time", text: `${count(tasks.length, "task")}, ${done ? `${done} done, ` : ""}${duration(tasks.reduce((sum, task) => sum + task.minutes, 0))}` }),
      make("ul", {}, tasks.map((task) => {
        const more = make("button", { type: "button", id: `plan-${task.id}`, className: "link", text: task.title });
        more.addEventListener("click", () => onOpen(task.id));
        const isDone = task.state === "done";
        return make("li", isDone ? { className: "is-over" } : {}, [make("h4", {}, [more]), make("span", { text: isDone ? "Done" : duration(task.minutes) }), make("p", {}, [make("b", { className: "task-number", text: task.id }), " ", task.done])]);
      })),
    ]), person.name, colours.get(person.name));
  })), ["plan-goal", "team-verdict"]);
}

// ---------- Messages ----------

function drawMessage(message, { me, colours, news }) {
  return paint(make("li", { className: `message-row${message.from === me ? " is-mine" : ""}` }, [
    marble(colours.get(message.from)),
    make("div", {}, [
      make("p", { className: "message-top" }, [
        make("b", { text: message.from }),
        make("span", { text: `to ${message.to ? (message.to === me ? "you" : message.to) : "everyone"}` }),
        ...(message.task ? [make("span", { text: message.task })] : []),
        ...(message.decision ? [make("span", { className: "decision", text: "Decision" })] : []),
        moving("messages", make("span", {}), (now) => ago(message.at, now)),
        ...(news.has(message.number) ? [make("span", { className: "new", text: "New" })] : []),
      ]),
      make("p", { className: "message-words", text: message.text }),
      make("i", { "data-message": `${message.number} ${message.at}` }), // The end of the message. When it was on the screen, the person saw the message.
    ]),
  ]), message.from, colours.get(message.from));
}

/** Newest first. */
export function drawMessages(view, { showAll, newFrom }) {
  const { team, me } = view, { colours } = everyone(view);
  const all = [...team.messages].reverse();
  const news = new Set(unread(view, newFrom).map((message) => message.number));
  lines.messages = [];
  const few = Math.max(FEW_MESSAGES, all.findLastIndex(({ number }) => news.has(number)) + 1); // A new message is never behind the button.
  $("messages").replaceChildren(...(showAll ? all : all.slice(0, few)).map((message) => drawMessage(message, { me, colours, news })));
  $("no-messages").hidden = all.length > 0;
  $("messages-older").hidden = showAll || all.length <= few;
}
