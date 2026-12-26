// The rules for a team that builds together, each person with their own AI agent.
// Pure functions: each takes the team's project and gives back a new one, or throws a TeamError
// with a sentence that an agent or a person can act on. Nothing here reads a clock, a file or Git.
import { TeamError } from "./team-error.js";
export { TeamError };

export const TEAM_LIMITS = { people: 8, tasks: 60, files: 20, needs: 10, messages: 300, decisions: 12, name: 40, title: 120, text: 2000, checked: 500, minutes: 600 };
const TASK_NUMBER = /^[A-Z][A-Z0-9]{0,5}$/;
const SMALLEST_TASK = 5;
const DEFAULT_MINUTES = 30;
const MINUTE = 60_000;
const TOO_HIGH = 1e9; // No team ever writes this many messages.

export const NAME_TAKEN = "name-taken";
const refuse = (message, code) => { throw new TeamError(message, code); };

// ---------- Reading what a person or an AI wrote ----------

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** One line without control characters, so that a name or a title can never look like another line of the board. */
const line = (value, limit) => (typeof value === "string" || typeof value === "number" ? String(value) : "")
  .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, limit).trim();
/** A file name can have a line break too, and everyone who can push can choose it. */
export const fileName = (file) => line(file, 300);
const block = (value, limit = TEAM_LIMITS.text) => (typeof value === "string" ? value : "")
  .replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, "").trim().slice(0, limit).trim();
/** A list or an object where a name belongs is a mistake. An empty name would mean "nobody" or "everyone". */
const nameOf = (value) => value !== null && typeof value === "object" ? refuse("Write each name as plain text.") : line(value, TEAM_LIMITS.name);
/** A name without its capital letters, its wide letters, and the letters that nobody can see. They make no new name. */
const plain = (name) => name.normalize("NFKC").replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, "").trim().toLowerCase();
const same = (a, b) => plain(a) === plain(b);
/** An AI could take a message from one of these for the words of its own user, or of Runthrough. */
const NO_NAME = /^(?:(?:the |your |my )?user|you|system|assistant|runthrough.*)$/;
export const list = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * A place in the repository: one file ("server/api.js") or a whole folder ("server/").
 * No patterns such as "*.js": two patterns can overlap in a way that nobody sees.
 */
export function readPlace(value) {
  const parts = line(value, 300).replaceAll("\\", "/").replace(/\/\*\*?$/, "/").split("/").map((part) => part.trim());
  // "./src/./x" and "src//x" are "src/x". Two names for one place would hide a crossing. An empty first part is the "/" of a full path.
  const raw = parts.filter((part, index) => part !== "." && (part || index === 0 || index === parts.length - 1)).join("/");
  if (!raw || raw === "/" || raw === "*") refuse("Name the files or folders of each task. The whole repository is too much for one task.");
  // Square brackets are fine: some frameworks have files such as app/[id]/page.js.
  if (/[*?{}]/.test(raw)) refuse(`Use a file or a folder such as "server/" and not the pattern "${raw}".`);
  if (raw.startsWith("/") || /^[a-z]:/i.test(raw) || raw.split("/").includes("..")) refuse(`"${raw}" is not inside the repository. Start from its main folder.`);
  if (raw.toLowerCase().split("/").includes(".git")) refuse(`"${raw}" is in the private folder of Git. Name the files or folders of your own work.`);
  return raw;
}

/** Case does not count, because "Server/" and "server/" are the same folder on most laptops. */
export function placesMeet(a, b) {
  const [x, y] = [a, b].map((place) => place.toLowerCase().replace(/\/$/, ""));
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/** The files or folders of the task that are not among these files. */
export function absentOf(task, files) {
  const there = files.map((file) => file.toLowerCase());
  return task.files.filter((place) => {
    const wanted = place.toLowerCase(), folder = wanted.replace(/\/?$/, "/");
    return !there.some((file) => file === wanted || file.startsWith(folder));
  });
}

export const isFileOf = (task, file) => task.files.some((place) => placesMeet(file, place));

// ---------- The plan ----------

export const emptyTeam = (name = "") => ({ runthroughTeam: 1, name: line(name, TEAM_LIMITS.title), goal: "", people: [], tasks: [], messages: [], planned: 0, highest: 0, dueAt: 0 });

export function findPerson(team, name) {
  const wanted = line(name, TEAM_LIMITS.name);
  return team.people.find((person) => same(person.name, wanted))
    ?? refuse(`${wanted || "This person"} is not in the team. The team has ${list(team.people.map((person) => person.name)) || "nobody yet"}.`);
}

export function findTask(team, id) {
  return team.tasks.find((task) => same(task.id, line(id, 10)))
    ?? refuse(`There is no task ${line(id, 10) || "with that number"}. The tasks are ${list(team.tasks.map((task) => task.id)) || "not planned yet"}.`);
}

/** Adds a person, or changes which AI they use. */
export function join(team, value) {
  const { name, agent = "" } = value ?? {};
  const clean = line(name, TEAM_LIMITS.name);
  if (!plain(clean)) refuse("Say who you are, for example Maya.");
  // The name goes into the Git settings, where "-e" is a command.
  if (clean.startsWith("-")) refuse(`Start the name with a letter, and not with "-".`);
  if (same(clean, "everyone")) refuse(`"Everyone" is the word for the whole team. Use another name.`);
  if (NO_NAME.test(plain(clean).replace(/[^\p{L}\p{N}]+/gu, " ").trim())) refuse(`An AI could take "${clean}" for somebody else. Use your own name, for example Maya.`);
  const known = team.people.some((person) => same(person.name, clean));
  if (!known && team.people.length >= TEAM_LIMITS.people) refuse(`A team has at most ${TEAM_LIMITS.people} people.`);
  const kind = line(agent, TEAM_LIMITS.name);
  return {
    ...team,
    people: known
      ? team.people.map((person) => (same(person.name, clean) ? { ...person, agent: kind || person.agent } : person))
      : [...team.people, { name: clean, agent: kind }],
  };
}

/**
 * Refuses a name that somebody in the team has, so that nobody becomes another person by mistake.
 * `before` is the name that this copy of the repository had. `again` is true when the person says that it is them.
 */
export function checkName(team, name, { before = "", again = false } = {}) {
  const clean = line(name, TEAM_LIMITS.name);
  const known = team.people.find((person) => same(person.name, clean))?.name;
  if (!known || again === true || same(known, before)) return;
  const free = [..."BCDEFGHIJ"].map((letter) => `${known.slice(0, TEAM_LIMITS.name - 2)} ${letter}`).find((other) => !team.people.some((person) => same(person.name, other)));
  refuse(`${known} is in the team already. If you are ${known} on another computer, say so. If not, use another name, for example ${free}.`, NAME_TAKEN);
}

/** Takes out a person who has no tasks, for example a name with a typing mistake. */
export function leave(team, name) {
  const person = findPerson(team, name);
  const [open, done] = [false, true].map((isDone) => team.tasks.filter((task) => same(task.owner, person.name) && (task.state === "done") === isDone).map((task) => task.id));
  if (done.length) refuse(`${person.name} finished ${list(done)}, so this name stays in the team.${open.length ? ` You can give ${list(open)} to other people.` : ""}`);
  if (open.length) refuse(`${person.name} has ${list(open)}. Give ${open.length === 1 ? "this task" : "these tasks"} to other people first.`);
  return { ...team, people: team.people.filter((other) => other !== person) };
}

function readTask(value, index, ids) {
  if (!isObject(value)) refuse(`Task ${index + 1} is not a task.`);
  const title = line(value.title, TEAM_LIMITS.title);
  if (!title) refuse(`Task ${index + 1} has no title.`);
  const files = Array.isArray(value.files) ? value.files.map(readPlace) : [];
  if (files.length > TEAM_LIMITS.files) refuse(`"${title}" names ${files.length} places. Use folders, at most ${TEAM_LIMITS.files}.`);
  if (!files.length) refuse(`"${title}" does not say which files or folders it changes. Without them, nobody can see if two tasks cross. For work without code, name its own file, such as slides.md, and finish the task with withoutCode.`);
  const done = block(value.done);
  if (!done) refuse(`"${title}" does not say when it is done. Write a check that anyone can do.`);
  const minutes = ["number", "string"].includes(typeof value.minutes) ? Math.round(Number(value.minutes)) : NaN;
  if (value.needs != null && !Array.isArray(value.needs)) refuse(`Write the needs of "${title}" as a list, for example ["T1"].`);
  const needs = (Array.isArray(value.needs) ? value.needs : []).map((need) => {
    const id = ids.find((known) => same(known, line(need, 10)));
    return id ?? refuse(`"${title}" needs ${line(need, 10) || "a task without a number"}, but the plan has no such task.`);
  });
  if (needs.length > TEAM_LIMITS.needs) refuse(`"${title}" needs ${needs.length} tasks. The most is ${TEAM_LIMITS.needs}.`);
  return {
    id: ids[index], title, owner: nameOf(value.owner), files: [...new Set(files)], needs: [...new Set(needs)],
    done, details: block(value.details),
    minutes: Number.isFinite(minutes) && minutes > 0 ? Math.min(Math.max(minutes, SMALLEST_TASK), TEAM_LIMITS.minutes) : DEFAULT_MINUTES,
    state: "todo", starters: [], branch: "", commit: "", note: "", startedAt: 0, finishedAt: 0,
  };
}

/** Every task that must be finished before this one, however far back. */
export function before(tasks, id, seen = new Set()) {
  for (const need of tasks.find((task) => task.id === id)?.needs ?? []) {
    if (!seen.has(need)) before(tasks, need, seen.add(need));
  }
  return seen;
}

/** Two tasks that can run at the same time, by different people, in the same place. With `ids`, only the pairs with one of these tasks. */
export function crossings(tasks, ids = []) {
  const found = [];
  tasks.forEach((a, index) => tasks.slice(index + 1).forEach((b) => {
    if (ids.length && !ids.includes(a.id) && !ids.includes(b.id)) return;
    if (same(a.owner, b.owner)) return;
    const place = a.files.find((x) => b.files.some((y) => placesMeet(x, y)));
    if (place && !before(tasks, a.id).has(b.id) && !before(tasks, b.id).has(a.id)) found.push({ a: a.id, b: b.id, place });
  }));
  return found;
}

/**
 * Gives each task without an owner to a person, so that everyone gets about the same minutes.
 * The longest tasks go first, each to the person with the least work. If two people are equal,
 * it goes to the one who already works in the same place or on a task before it.
 */
export function divide(tasks, names) {
  if (!names.length) refuse("Nobody is in the team yet. Each person joins first.");
  const load = new Map(names.map((name) => [name, 0]));
  const result = tasks.map((task) => {
    const owner = names.find((name) => same(name, task.owner));
    if (task.owner && !owner) refuse(`"${task.title}" is for ${task.owner}, who is not in the team. The team has ${list(names)}.`);
    if (owner) load.set(owner, load.get(owner) + task.minutes);
    return { ...task, owner: owner ?? "" };
  });
  const near = (task, name) => result.filter((other) => other.owner === name
    && (task.needs.includes(other.id) || other.needs.includes(task.id) || task.files.some((x) => other.files.some((y) => placesMeet(x, y))))).length;
  for (const task of result.filter((item) => !item.owner).sort((a, b) => b.minutes - a.minutes)) {
    task.owner = [...names].sort((a, b) => load.get(a) - load.get(b) || near(task, b) - near(task, a))[0];
    load.set(task.owner, load.get(task.owner) + task.minutes);
  }
  return result;
}

export const minutesOf = (team, name) => team.tasks.filter((task) => same(task.owner, name)).reduce((sum, task) => sum + task.minutes, 0);

/**
 * Reads a plan for the whole team, divides it, and refuses one in which the work crosses. It takes the place of the old plan.
 * Nobody may work at that moment, because a task in progress would go from the board together with the way to save it.
 */
export function setPlan(team, value) {
  if (!isObject(value) || !Array.isArray(value.tasks) || !value.tasks.length) refuse("The plan has no tasks.");
  if (value.tasks.length > TEAM_LIMITS.tasks) refuse(`A plan has at most ${TEAM_LIMITS.tasks} tasks.`);
  const busy = team.tasks.filter((task) => task.state === "doing");
  if (busy.length) refuse(`The team works on this plan now: ${list(busy.map((task) => `${task.id} (${task.owner})`))}. For a small change, add or change single tasks. For a completely new plan, each of them first pushes their work, and then finishes the task or puts it back. If a person is away, ask the team before you put their task back: work that is not pushed is only on the computer of that person.`);
  const ids = numbersOf(value.tasks);
  const twice = ids.find((id, index) => ids.indexOf(id) !== index);
  if (twice) refuse(`Two tasks have the number ${twice}.`);
  // No "-" in a number: the branch is the number, a "-" and the title, and two tasks may never get the same branch.
  const odd = ids.find((id) => !TASK_NUMBER.test(id));
  if (odd) refuse(`"${odd}" is not a task number. Start with a letter and use only letters and numbers, at most 6, for example T1.`);

  const tasks = divide(value.tasks.map((task, index) => readTask(task, index, ids)), team.people.map((person) => person.name));
  const circle = tasks.find((task) => before(tasks, task.id).has(task.id));
  if (circle) refuse(`${circle.id} waits for itself through the tasks that it needs. Remove one of the needs.`);
  refuseCrossing(tasks);
  // An old session can still know a number of the old plan. So after the first start, each new task gets a new number.
  // The same for a third plan, and after somebody removed a task: then there are fewer tasks than numbers.
  const first = highestNumber(team, team.tasks) + 1, renew = (id) => `T${first + ids.indexOf(id)}`;
  const isNew = team.planned > 1 || team.tasks.length !== team.highest || team.tasks.some((task) => task.branch || task.state !== "todo");
  if (isNew) for (const task of tasks) Object.assign(task, { id: renew(task.id), needs: task.needs.map(renew) });
  return { ...team, name: line(value.name, TEAM_LIMITS.title) || team.name, goal: block(value.goal) || team.goal, tasks, planned: team.planned + 1, highest: highestNumber(team, tasks) };
}

/** The numbers that the tasks of a plan have before they come to a team. */
export const numbersOf = (tasks) => tasks.map((task, index) => line(task?.id, 10).toUpperCase() || `T${index + 1}`);

/** The highest number that a task of this team ever had. A new task never gets an old number, because the old branch can still exist. */
const highestNumber = (team, tasks) => Math.max(team.highest, ...tasks.map((task) => Number(/^T(\d+)$/.exec(task.id)?.[1] ?? 0)));

/** Adds one task to a plan that the team already works on. `merged` has the commits that are in the main branch. */
export function addTask(team, value, merged = []) {
  if (team.tasks.length >= TEAM_LIMITS.tasks) refuse(`A plan has at most ${TEAM_LIMITS.tasks} tasks.`);
  const highest = highestNumber(team, team.tasks) + 1;
  const ids = [...team.tasks.map((task) => task.id), `T${highest}`];
  const task = readTask(value, ids.length - 1, ids);
  if (task.needs.includes(task.id)) refuse("A task cannot need itself.");
  const tasks = divide([...team.tasks, task], team.people.map((person) => person.name));
  // Without this, people remove the started task to divide it, and the new tasks begin without its work.
  const busy = [...new Set(crossedWork(tasks, [task.id], merged).flatMap(({ a, b }) => [a, b]))].filter((id) => tasks.find((other) => other.id === id).state === "doing");
  const it = busy.length === 1 ? "it" : "one of them";
  refuseCrossing(tasks, [task.id], merged, busy.length ? ` ${list(busy)} ${busy.length === 1 ? "is" : "are"} in progress. To divide ${it}: if its check passes already, push and finish it, and add a task for each other part that needs the finished one. If the check does not pass yet, leave ${it} with its owner. Do not remove ${it}, because a new task starts without its work.` : "");
  return { ...team, tasks, highest, planned: Math.max(team.planned, 1) }; // A first task is a first plan, too.
}

/** Removes a task that nobody has started and that no other task needs. */
export function removeTask(team, id) {
  const task = findTask(team, id);
  if (task.state !== "todo") refuse(`${task.id} is ${task.state === "done" ? "done" : "in progress"}. Only a task that nobody started can go.`);
  const needed = team.tasks.filter((other) => other.needs.includes(task.id));
  if (needed.length) refuse(`${list(needed.map((other) => other.id))} still needs ${task.id}.`);
  // Never lower than the number of tasks, so that a new plan sees the removal, also of an own number such as A1.
  return { ...team, tasks: team.tasks.filter((other) => other.id !== task.id), highest: Math.max(highestNumber(team, team.tasks), team.tasks.length) };
}

/**
 * True when the work of this task is in the main branch. It looks at the exact commit, because
 * somebody can open the task again between the look at GitHub and the change.
 */
const isIn = (merged, task) => task.state === "done" && (!task.commit || merged?.includes(task.commit));

/**
 * The crossings of these tasks, or of all tasks. A finished task still counts until its work is in the
 * main branch. Until then, a new task in the same place must need it, or it starts from old code.
 */
function crossedWork(tasks, ids = [], merged = []) {
  // The search needs all tasks, because a merged task can be the link between two others.
  const free = new Set(tasks.filter((task) => isIn(merged, task)).map((task) => task.id));
  return crossings(tasks, ids).filter(({ a, b }) => !free.has(a) && !free.has(b));
}

const crossWords = (crossed) => `The work crosses. ${crossed.slice(0, 5).map(({ a, b, place }) => `${a} and ${b} both change “${place.replace(/[“”]/g, '"')}”.`).join(" ")}`;

function refuseCrossing(tasks, ids, merged, more = "") {
  const crossed = crossedWork(tasks, ids, merged);
  if (!crossed.length) return;
  const finished = tasks.filter((task) => task.state === "done" && crossed.some(({ a, b }) => a === task.id || b === task.id)).map((task) => task.id);
  if (finished.length && merged === null) refuse(`${crossWords(crossed)} Runthrough cannot confirm the default branch on GitHub. Check it for ${list(finished)}, then try again.`);
  refuse(`${crossWords(crossed)} ${finished.length ? `${list(finished)} ${finished.length === 1 ? "is" : "are"} finished but not in the main branch. Merge ${list(finished)} first, or: ` : ""}Give both to one person, split the files, or let one need the other.${more}`);
}

/**
 * Reads the shared project as another laptop wrote it. Every teammate can write to it,
 * so nothing in it is trusted: wrong parts are refused, texts are made short and plain.
 */
export function readTeam(value) {
  if (!isObject(value) || value.runthroughTeam !== 1 || !["people", "tasks", "messages"].every((key) => Array.isArray(value[key]))) {
    refuse("The team's shared project cannot be read. Perhaps a newer version of Runthrough wrote it.");
  }
  const people = value.people.slice(0, TEAM_LIMITS.people).filter(isObject)
    .map((person) => ({ name: line(person.name, TEAM_LIMITS.name), agent: line(person.agent, TEAM_LIMITS.name) })).filter((person) => person.name && !person.name.startsWith("-"));
  const raw = value.tasks.slice(0, TEAM_LIMITS.tasks).filter(isObject);
  const ids = raw.map((task) => line(task.id, 10));
  if (ids.some((id, index) => !/^[A-Z0-9]+$/.test(id) || ids.indexOf(id) !== index)) refuse("The team's shared project has a wrong task number, so it cannot be read.");
  const matches = (value, pattern) => (typeof value === "string" && pattern.test(value) ? value : "");
  const time = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
  const tasks = raw.map((task, index) => ({
    ...readTask(task, index, ids),
    state: ["todo", "doing", "done"].includes(task.state) ? task.state : "todo",
    ...(matches(task.workId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/) && { workId: task.workId }),
    starters: (Array.isArray(task.starters) ? task.starters : []).slice(0, TEAM_LIMITS.people).map((name) => line(name, TEAM_LIMITS.name)).filter(Boolean),
    branch: matches(task.branch, /^[a-z0-9][a-z0-9-]{0,47}$/),
    commit: matches(task.commit, /^[0-9a-f]{40,64}$/),
    note: block(task.note), startedAt: time(task.startedAt), finishedAt: time(task.finishedAt),
  }));
  const messages = value.messages.slice(-TEAM_LIMITS.messages).filter((message) => isObject(message) && Number.isSafeInteger(message.number) && message.number > 0 && message.number < TOO_HIGH).map((message) => ({
    number: message.number, from: line(message.from, TEAM_LIMITS.name), to: line(message.to, TEAM_LIMITS.name), text: block(message.text),
    task: line(message.task, 10), at: time(message.at), seen: (Array.isArray(message.seen) ? message.seen : []).slice(0, TEAM_LIMITS.people).map((name) => line(name, TEAM_LIMITS.name)),
    ...(message.decision === true && !message.to && { decision: true }),
  }));
  return { ...emptyTeam(value.name), goal: block(value.goal), people, tasks, messages, planned: Math.max(time(value.planned), tasks.length ? 1 : 0), highest: Number.isSafeInteger(value.highest) && value.highest > 0 && value.highest < 1e6 ? value.highest : 0, dueAt: value.dueAt < Date.UTC(2100, 0) ? time(value.dueAt) : 0 };
}

// ---------- Doing the work ----------

const change = (team, id, values) => ({ ...team, tasks: team.tasks.map((task) => (task.id === id ? { ...task, ...values } : task)) });
export const waitsFor = (team, task) => task.needs.filter((id) => findTask(team, id).state !== "done");
/** From the second plan on, the number of the plan comes first. A new plan never continues on a branch of an old one. */
export const branchOf = ({ id, title }, plan = 1) => `${plan > 1 || /^\d/.test(id) ? `${plan}-` : ""}${id}-${title}`.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").slice(0, 48).replace(/^-+|-+$/g, "");

/**
 * Refuses a task whose branch in the shared project is the one of another task. The assistant would push into the work of that
 * person. Runthrough never writes this, so a task with its own name on the branch always passes.
 */
export function checkBranch(team, id) {
  const task = findTask(team, id), nameOn = (item) => branchOf(item, team.planned);
  if (!task.branch || task.branch === nameOn(task)) return;
  const other = team.tasks.find((item) => item.id !== task.id && (item.branch || nameOn(item)) === task.branch);
  if (other) refuse(`${task.branch} is the branch of ${other.id} (${other.owner}), so ${task.id} cannot use it. Ask your team to add a new task.`);
}

/** What this person does now: the task they are on, or the first of their tasks that is free to start. */
export function nextTask(team, name) {
  const person = findPerson(team, name);
  const mine = team.tasks.filter((task) => same(task.owner, person.name));
  return mine.find((task) => task.state === "doing") ?? mine.find((task) => task.state === "todo" && !waitsFor(team, task).length) ?? null;
}

/** The task that a person can really wait for: they can start nothing now, and somebody works on each task that this one still needs. */
export const worthWaiting = (team, name) => (nextTask(team, name) ? null : team.tasks.find((task) => same(task.owner, name) && task.state === "todo"
  && waitsFor(team, task).every((id) => findTask(team, id).state === "doing")) ?? null);

/** Every task is done, and the main branch has all the code. `merged` has the numbers of the merged tasks. */
export const isAllMerged = (team, merged = []) => team.tasks.length > 0 && team.tasks.every((task) => task.state === "done" && (!task.commit || merged.includes(task.id)));

/** Nobody has worked on this plan. A task that somebody put back is not started any more, but its branch says that there can be work. */
export const nobodyStarted = (team) => team.tasks.every((task) => task.state === "todo" && !task.branch);

/** Who started a task until now. An older Runthrough in the team drops the names. A branch without a start time still says that somebody put the task back. */
export const startersOf = (task) => (task.branch && !task.starters.length && !task.startedAt ? ["another person"] : task.starters);

/** A started task that takes much longer than planned. Sleep and pauses count too, so this is a question and never a fault. */
export const isLate = ({ state, startedAt, minutes }, now) => state === "doing" && startedAt > 0 && now - startedAt > Math.max(2 * minutes, minutes + 20) * MINUTE;

const QUIET = 45;
/** Minutes since the start or the newest task commit on GitHub. Zero means no new commit in `pushed`, and a missing key means we do not know. */
export function quietFor(task, pushed = {}, now) {
  if (task.state !== "doing" || !task.startedAt || !Object.hasOwn(pushed, task.id)) return 0;
  const minutes = Math.floor((now - Math.max(pushed[task.id], task.startedAt)) / MINUTE);
  return minutes >= QUIET ? minutes : 0;
}

/** The same check tells the board and the AI why another task cannot start yet. */
export const inProgress = (team, name) => team.tasks.find((other) => other.state === "doing" && same(other.owner, name));

/** One task at a time, only your own, and only when the work before it is done. */
export function start(team, name, id, now, workId) {
  const person = findPerson(team, name);
  const task = findTask(team, id);
  if (!same(task.owner, person.name)) refuse(`${task.id} is ${task.owner}'s task. Do not do it. Send ${task.owner} a message if you need it.`);
  if (task.state === "done") refuse(`${task.id} is done.`);
  if (task.state === "doing") refuse(`${task.id} has already been started. Another session of ${person.name} may be on it.`);
  const open = inProgress(team, person.name);
  const waits = waitsFor(team, task);
  if (open) refuse(`Finish ${open.id} first. Each person does one task at a time.${waits.length ? "" : ` If ${task.id} is urgent, for example because others wait for a repair, ask the user. Then push the work on ${open.id}, use put_back for ${open.id}, and start ${task.id}.`}`);
  if (waits.length) refuse(`${task.id} waits for ${list(waits.map((need) => `${need} (${findTask(team, need).owner})`))}.`);
  // The last one is the present one. The others stay, because their work can still be only on their own computer.
  const starters = [...startersOf(task).filter((other) => !same(other, person.name)), person.name].slice(-TEAM_LIMITS.people);
  return change(team, task.id, { state: "doing", starters, startedAt: now, branch: task.branch || branchOf(task, team.planned), ...(workId && { workId }) });
}

/**
 * The finished tasks whose code a person needs under this one: the tasks that it needs,
 * and their own earlier tasks. Otherwise their next task would not have their own last work.
 */
export function under(team, id) {
  const task = findTask(team, id);
  const needed = before(team.tasks, task.id);
  return team.tasks.filter((other) => other.id !== task.id && other.state === "done" && other.branch && (needed.has(other.id) || same(other.owner, task.owner)));
}

/**
 * Files that this task changed outside its own places. `taken` has the ones that belong to another person's task now, `others` the
 * ones that this task may change although they are in another task, and `unplanned` the ones in no task. A finished task still owns its files until its commit is in the main branch (`merged` has those commits).
 */
export function strayFiles(team, id, changed, merged = []) {
  const task = findTask(team, id);
  const needed = before(team.tasks, task.id);
  const outside = changed.filter((file) => !isFileOf(task, file));
  const taken = outside.flatMap((file) => {
    const other = team.tasks.find((item) => !same(item.owner, task.owner) && !needed.has(item.id) && !isIn(merged, item) && isFileOf(item, file));
    return other ? [{ file, id: other.id, owner: other.owner }] : [];
  });
  const names = new Set(taken.map((item) => item.file));
  const free = outside.filter((file) => !names.has(file)).map((file) => ({ file, other: team.tasks.find((item) => item !== task && isFileOf(item, file)) }));
  return {
    taken, others: free.flatMap(({ file, other }) => (other ? [{ file, id: other.id, owner: other.owner }] : [])),
    unplanned: free.filter(({ other }) => !other).map(({ file }) => file),
  };
}

/** The files that name the packages of a project. An install changes them, also when nobody thinks of it. */
const PACKAGE_FILES = ["package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb", "requirements.txt", "pyproject.toml", "poetry.lock", "uv.lock", "pipfile", "pipfile.lock", "environment.yml", "cargo.toml", "cargo.lock", "go.mod", "go.sum", "gemfile", "gemfile.lock", "composer.json", "composer.lock", "pubspec.yaml", "pubspec.lock", "podfile", "podfile.lock"];
export const isPackageFile = (file) => PACKAGE_FILES.includes(file.split("/").at(-1).toLowerCase());

/** The package files that belong to tasks of other people, for a person who starts this task. `files` has the ones that the project has already. */
export function packagesOfOthers(team, id, files = [], merged = []) {
  const places = team.tasks.flatMap((task) => task.files).filter(isPackageFile);
  return strayFiles(team, id, [...new Set([...places, ...files])], merged).taken;
}

/**
 * What the next person must know, and under it how the work was checked. It is one text in the field `note`, because
 * an older Runthrough in the team drops a field that it does not know when it saves. A long note gives way, and not the check.
 */
function noteWith(note, checked) {
  const how = block(checked, TEAM_LIMITS.checked);
  return how ? block(`${block(note, TEAM_LIMITS.text - how.length - 10)}\nChecked: ${how}`) : block(note);
}

export function finish(team, name, id, { note = "", checked = "", changed = [], merged = [], commit = "", seen = team }, now) {
  const person = findPerson(team, name);
  const task = findTask(team, id);
  if (!same(task.owner, person.name)) refuse(`${task.id} is ${task.owner}'s task.${task.starters.some((name) => same(name, person.name)) ? ` ${person.name} worked on it before. Do not go on with it. If this folder has work on ${task.id} that is not on GitHub, tell the user to open the Build page and then ${task.id} on it: it shows how to save the work for ${task.owner}. Call team_status for the messages.` : ""}`);
  if (task.state !== "doing") refuse(task.state === "done" ? `${task.id} is done already.` : `Start ${task.id} before you finish it.`);
  const { taken } = strayFiles(team, id, changed, merged);
  const shared = taken.find(({ file }) => isPackageFile(file));
  const crossed = `This branch changes files of other people: ${taken.slice(0, 5).map(({ file, id: other, owner }) => `${fileName(file)} (${other}, ${owner})`).join(", ")}.`;
  const keep = " But if these changes came with commits of a teammate, do not delete or revert them, because that also removes their work from the main branch. Make the branch again from the main branch with only your own commits, with git switch -C and git cherry-pick.";
  // The other task cannot add the package first if it waits for this one.
  if (shared && before(team.tasks, shared.id).has(task.id)) refuse(`${crossed} Undo those changes, commit, push, and finish ${task.id} again. If your work needs a package, tell ${shared.owner} its name with send_message, and write it in the note. ${shared.id} waits for ${task.id}, so ${shared.owner} adds the package there. Tell the user that the work runs only after that.${keep}`);
  if (shared) refuse(`${crossed} Undo those changes, and commit. But do not finish without a package that your work needs. Ask ${shared.owner} to add it and to finish ${shared.id}. If ${shared.id} is done already, add a new task for ${fileName(shared.file)} that needs ${shared.id}. Then merge the finished branch that has the package into yours, look if your work runs, push, and finish ${task.id} again.${keep}`);
  if (taken.length) refuse(`${crossed} Undo those changes. Then ask the owner to make them, or add a task for them that needs the task of the owner.${keep}`);
  // The look at GitHub takes time. Meanwhile somebody can put the task back or replace the plan. Then the work belongs to another task.
  const old = findTask(seen, task.id);
  if (seen.planned !== team.planned || old.branch !== task.branch || old.startedAt !== task.startedAt || old.workId !== task.workId) refuse(`Somebody changed ${task.id} or the plan at this moment. Look at team_status, then try again.`);
  return change(team, task.id, { state: "done", starters: commit ? [person.name] : [], finishedAt: now, commit, note: noteWith(note, checked) });
}

/** Opens a finished task again, for example when its check failed. */
export function reopen(team, id, note = "", merged = []) {
  const task = findTask(team, id);
  if (task.state !== "done") refuse(`${task.id} is not done.`);
  const later = team.tasks.filter((other) => other.state !== "todo" && before(team.tasks, other.id).has(task.id));
  if (later.length) refuse(`${list(later.map((other) => other.id))} already ${later.length === 1 ? "builds" : "build"} on ${task.id}. Add a new task for the change.`);
  const next = change(team, task.id, { state: "todo", finishedAt: 0, note: block(note) });
  refuseCrossing(next.tasks, [task.id], merged);
  return next;
}

/** Puts a started task back, for example when a laptop is gone. Without a new note, the old one stays. `starters` and the branch stay too, so the next person hears whose work it is. */
export function release(team, id, note = "") {
  const task = findTask(team, id);
  if (task.state !== "doing") refuse(`${task.id} is not in progress.`);
  return change(team, task.id, { state: "todo", startedAt: 0, note: block(note) || task.note });
}

/** A person can start and put back the same task twice with the same branch and note. The work ID survives both the stop and a change of owner. */
export const seenTask = (team, { id, owner, state, startedAt, branch, note, workId, finishedAt, commit }) => ({
  id, owner, state, startedAt, branch, note, workId, planned: team.planned,
  ...(state === "done" && { finishedAt, commit }), // A task can be reopened and finished again while a person reads it.
});

/**
 * A person decides with the board that they see. `seen` has the tasks as they were on it (`seenTask`). If one is different now,
 * or comes from another plan, the decision is old: it could stop or remove work that began after it. Without `seen`, for example from an AI, nothing is compared.
 */
export function checkSeen(team, seen = []) {
  for (const old of seen) {
    const task = team.tasks.find((item) => item.id === old.id);
    const now = task ? seenTask(team, task) : {};
    if (now.workId && !old.workId) {
      // A page open during an update can read the board but cannot return the new work ID.
      refuse(`${old.id} changed in the meantime, so nothing is saved. Check the task again. If this keeps happening, copy your note and reload the page.`, "TASK_CHANGED");
    }
    const fields = Object.keys(seenTask(team, {}));
    for (const key of ["finishedAt", "commit"]) if (key in old) fields.push(key); // Older pages send neither.
    if (!task || fields.some((key) => old[key] !== now[key])) refuse(`${old.id} changed in the meantime, so nothing is saved. Look at the board, and decide again.`, "TASK_CHANGED");
  }
}

/** A page reviews one task or all open tasks of one owner. Check the same choice on every Git attempt. */
export function checkTaskChoice(team, from, { task, seen, reviewedBy, allOpen, to, fromPage }) {
  // A name typed in a command can be approximate. A choice from a list must still be on that list.
  if ((reviewedBy !== undefined || fromPage) && to !== undefined && !team.people.some(person => person.name === to)) {
    refuse("That person is no longer on the board. Choose who should get the work.", "TASK_CHANGED");
  }
  if (reviewedBy === undefined) return checkSeen(team, seen); // The AI and earlier pages have no reviewer field.
  if (reviewedBy !== from || !team.people.some(({ name }) => name === from)) {
    refuse("Your name on this board changed. Check the team before you try again.", "TASK_CHANGED");
  }
  const ids = new Set([task].flat());
  if (!Array.isArray(seen) || !seen.length || seen.length !== ids.size || !seen.every((old) => isObject(old) && ids.delete(old.id))) {
    refuse("The tasks do not match your selection. Check the board again.", "TASK_CHANGED");
  }
  checkSeen(team, seen);
  if (!allOpen) return;
  const owner = seen[0].owner;
  const open = team.tasks.filter((item) => item.owner === owner && item.state !== "done");
  if (open.length !== seen.length || seen.some((item) => item.owner !== owner || item.state === "done")) {
    refuse(`The open tasks for ${owner} changed. Check the list before you give them to someone else.`, "TASK_CHANGED");
  }
}

const give = (team, ids, owner, note = "") => ids.reduce((next, id) => change(next, id, { owner, note: note || findTask(next, id).note }), team);

/**
 * These tasks and the other open tasks of the same people that must move with them, because they have the same files.
 * Empty if that is not enough, for example because a finished task is in the way too.
 */
function movesTogether(team, ids, name, merged) {
  const owners = ids.map((id) => findTask(team, id).owner);
  const all = new Set(ids);
  for (;;) {
    const more = crossedWork(give(team, [...all], name).tasks, [...all], merged).flatMap(({ a, b }) => [a, b]).filter((id) => !all.has(id));
    if (!more.length) return team.tasks.map((task) => task.id).filter((id) => all.has(id));
    if (more.some((id) => findTask(team, id).state === "done" || !owners.includes(findTask(team, id).owner))) return [];
    more.forEach((id) => all.add(id));
  }
}

/**
 * Another person takes a task that nobody has started, or several in one step. The new split may not cross, after
 * all of them have moved. Without a new note, the old one stays.
 */
export function hand(team, ids, name, merged = [], note = "") {
  const tasks = [...new Set([ids].flat().map((id) => findTask(team, id)))];
  if (!tasks.length) refuse("Say which task, for example T2.");
  const person = findPerson(team, name);
  for (const task of tasks) {
    if (task.state !== "todo") refuse(`${task.id} is ${task.state === "done" ? "done" : "in progress"}, so it stays with ${task.owner}.${task.state === "doing" ? " If the work stopped, put it back first." : ""}`);
    if (same(task.owner, person.name)) refuse(`${task.id} is ${person.name}'s task already.`);
  }
  const moved = tasks.map((task) => task.id);
  const next = give(team, moved, person.name, block(note));
  const together = movesTogether(team, moved, person.name, merged);
  if (together.length > moved.length) {
    const doing = together.filter((id) => findTask(team, id).state === "doing");
    refuse(`${crossWords(crossedWork(next.tasks, moved, merged))} These tasks can move together. Give ${list(together)} to ${person.name} in one step.${doing.length ? ` ${list(doing)} ${doing.length === 1 ? "is" : "are"} in progress. If that work stopped, put it back first.` : ""}`);
  }
  refuseCrossing(next.tasks, moved, merged);
  return next;
}

/** Tasks of others that this person could get now: nobody started them, and the work would not cross. The ones that are ready come first. `merged` has the numbers of the finished tasks that are in the main branch. */
export function spareTasks(team, name, merged = []) {
  const commits = team.tasks.filter((task) => merged.includes(task.id)).map((task) => task.commit);
  const fits = (task) => { try { return Boolean(hand(team, task.id, name, commits)); } catch { return false; } };
  const waits = (task) => (waitsFor(team, task).length ? 1 : 0);
  return team.tasks.filter((task) => task.state === "todo" && !same(task.owner, name) && fits(task)).sort((a, b) => waits(a) - waits(b));
}

/** The tasks that people start with at once, if they have no details. The people of these tasks cannot know which names their parts share. */
const silentTasks = (team) => team.people.flatMap(({ name }) => team.tasks.find((task) => same(task.owner, name) && !task.needs.length) ?? []).filter((task) => !task.details);

/** What is weak in a division, although no work crosses: uneven time, many tasks for one person, people who cannot start, and parts that do not say what they share. People decide if it is good. */
export function weakPoints(team) {
  const rows = team.people.map(({ name }) => ({ name, minutes: minutesOf(team, name), tasks: team.tasks.filter((task) => same(task.owner, name)) })).filter(({ tasks }) => tasks.length);
  if (team.people.length < 2 || !rows.length) return []; // A person alone has every task. The assistant says that in other words.
  const byTime = [...rows].sort((a, b) => a.minutes - b.minutes), least = byTime[0], most = byTime.at(-1);
  const many = rows.filter(({ tasks }) => tasks.length > 2), late = rows.filter(({ tasks }) => tasks.every((task) => task.needs.length)), silent = silentTasks(team);
  return [
    ...(most.minutes - least.minutes >= 30 && most.minutes > least.minutes * 1.5 ? [`The time is not even: ${most.name} has ${most.minutes} minutes, and ${least.name} has ${least.minutes}.`] : []),
    ...(many.length ? [`${list(many.map(({ name, tasks }) => `${name} has ${tasks.length} tasks`))}. One or two for each person are easier to follow.`] : []),
    ...(late.length ? [`${list(late.map(({ name }) => name))} cannot start at once, because each of their tasks waits for another one.`] : []),
    ...(silent.length > 1 ? [`${list(silent.map(({ id, owner }) => `${id} (${owner})`))} start at the same time, but their details do not say which names they share. If these parts talk to each other, write the same address, field names, units and one example answer into the details of each.`] : []),
  ];
}

/** The shortest time for the open tasks, in minutes of the plan: the longest chain of tasks that wait for each other, or all tasks of the person with the most. */
export function shortestTime(team, now) {
  const left = new Map(team.tasks.map((task) => [task.id, task.state === "done" ? 0 : task.state === "doing" ? Math.max(0, task.minutes - Math.floor((now - task.startedAt) / MINUTE)) : task.minutes]));
  const ends = new Map(), end = (id) => ends.get(id) ?? ends.set(id, left.get(id) + Math.max(0, ...findTask(team, id).needs.map(end))).get(id);
  return Math.max(0, ...team.tasks.map(({ id }) => end(id)), ...team.people.map(({ name }) => team.tasks.filter((task) => same(task.owner, name)).reduce((sum, { id }) => sum + left.get(id), 0)));
}

/** Finished branches that are not in the main branch. Work that others need comes first, then the order in which they ended, because the clocks of two computers can differ. `inside` has the tasks whose work is in the branch of another open task, so nobody merges them one by one. */
export function openToMerge(team, merged = [], inside = []) {
  const left = team.tasks.filter((task) => task.state === "done" && task.commit && !merged.includes(task.id) && !inside.includes(task.id)).sort((a, b) => a.finishedAt - b.finishedAt);
  const order = [];
  while (left.length) order.push(...left.splice(left.findIndex((task) => { const needed = before(team.tasks, task.id); return !left.some((other) => needed.has(other.id)); }), 1));
  return order;
}

const FRESH = 15 * MINUTE;
/** The task became ready a moment ago, and its owner has time for it. They only waited for this. The clocks of two computers can differ a little. */
const isForOwner = (team, task, now) => task.needs.some((id) => Math.abs(now - findTask(team, id).finishedAt) < FRESH)
  && !team.tasks.some((other) => other.state === "doing" && same(other.owner, task.owner));

/** What a person who waits or is finished can offer to do: spare tasks that are ready. Before the first start, the plan is still new, and nobody needs help. */
export const helpTasks = (team, name, merged, now) => (team.tasks.every((task) => task.state === "todo") ? []
  : spareTasks(team, name, merged).filter((task) => !waitsFor(team, task).length && !isForOwner(team, task, now)));

/** 0 clears the deadline. An editor can send the exact time it saw, including 0. */
export function setDue(team, at, now, seenDue) {
  const dueAt = at || 0;
  if (dueAt === team.dueAt) return team;
  if (seenDue !== undefined && seenDue !== team.dueAt) refuse("The deadline changed. Check the current deadline before you save.", "DEADLINE_CHANGED");
  if (!Number.isSafeInteger(dueAt) || dueAt < 0) refuse("Say when the project is due, with the day and the time.");
  if (dueAt && dueAt <= now) refuse("This deadline is in the past. Look at the day and the time.");
  if (dueAt > now + 366 * 24 * 60 * MINUTE) refuse("This deadline is more than a year away. Look at the year.");
  return { ...team, dueAt };
}

// ---------- Talking ----------

/** A message to one person, or to everyone when `to` is empty. A decision is for everyone, and each AI sees it again at the start of each task. */
export function say(team, value, now) {
  const { from, to = "", text, task = "", decision = false } = value ?? {};
  const sender = findPerson(team, from).name;
  const wanted = nameOf(to);
  const receiver = !wanted || same(wanted, "everyone") ? "" : findPerson(team, wanted).name;
  const words = block(text);
  if (!words) refuse("The message is empty.");
  if (decision === true && receiver) refuse("A decision is for the whole team. Send it to everyone.");
  const next = (messages) => 1 + Math.max(0, ...messages.map((message) => message.number));
  // A reader drops a number that is too high. So the messages get new numbers before that, or nobody would see this one.
  const old = next(team.messages) < TOO_HIGH ? team.messages : team.messages.map((message, index) => ({ ...message, number: index + 1 }));
  const message = { number: next(old), from: sender, to: receiver, text: words, task: task ? findTask(team, task).id : "", at: now, seen: [sender], ...(decision === true && { decision: true }) };
  // Only the newest ones stay. The last decisions stay too, because each AI must see them at the start of each task.
  const all = [...old, message], decided = new Set(all.filter((one) => one.decision).slice(-TEAM_LIMITS.decisions));
  const others = new Set(all.filter((one) => !decided.has(one)).slice(decided.size - TEAM_LIMITS.messages));
  return { ...team, messages: all.filter((one) => decided.has(one) || others.has(one)) };
}

/** What the team decided, the newest last. A wrong one goes away when a newer one says so, because people change their minds in words. */
export const decisions = (team) => team.messages.filter((message) => message.decision).slice(-TEAM_LIMITS.decisions);

export const inbox = (team, name) => {
  const person = findPerson(team, name).name;
  return team.messages.filter((message) => (!message.to || message.to === person) && !message.seen.includes(person));
};

/** Marks the messages that this person was shown as read. It does not look at their numbers, because they can change in the meantime. */
export function markSeen(team, name, shown) {
  const person = findPerson(team, name).name;
  const keyOf = ({ at, from, to, task, text }) => JSON.stringify([at, from, to, task, text]), known = new Set(shown.map(keyOf));
  const isNew = (message) => known.has(keyOf(message)) && (!message.to || message.to === person) && !message.seen.includes(person);
  return { ...team, messages: team.messages.map((message) => (isNew(message) ? { ...message, seen: [...message.seen, person] } : message)) };
}
