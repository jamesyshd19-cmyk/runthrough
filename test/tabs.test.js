// Several tabs with the same plan, where each write arrives late at the other tabs.
// This runs the real src/ui/state.js. Only the page, the storage and the clock are fake.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { addRun, changedParts, createItem, createPlan, createQuestion, createStep, deleteRun } from "../src/plan.js";
import { openPlan, planKey } from "../src/storage.js";

mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-01-10T12:00:00.000Z") });

// ---------- A small page ----------

let current = null; // The tab whose code runs now.
const part = () => ({ addEventListener() {}, contains: () => true, hidden: false, textContent: "" });
const field = { matches: () => true, scrollIntoView() {} };
const body = { matches: () => false };
globalThis.document = {
  querySelector: () => null,
  getElementById: (id) => (current ? current.page[id] ??= part() : part()),
  hasFocus: () => true,
  get activeElement() { return current?.isTyping ? field : body; },
};
globalThis.window = { addEventListener() {} };

// ---------- A browser with one process for each tab ----------

/**
 * Chrome gives each process its own copy of the storage. A write changes that copy at once, and goes to the
 * main process. That one puts all writes in one order and tells every tab. While a tab waits for its own
 * write to come back, it does not put writes of others in its copy, but it does get their events.
 */
function createBrowser(delay) {
  const saved = new Map();
  const tabs = [];
  let writes = 0;
  // Messages of one tab stay in order, also when a later one is faster.
  const send = (line, action) => {
    line.last = Math.max(Date.now() + delay(), line.last);
    setTimeout(action, line.last - Date.now());
  };

  function write(source, key, value) {
    source.copy.set(key, value);
    source.waiting.set(key, (source.waiting.get(key) ?? 0) + 1);
    send(source.up, () => {
      const old = saved.get(key) ?? null;
      saved.set(key, value);
      writes += 1;
      for (const tab of tabs) send(tab.down, () => receive(tab, source, key, value, old));
    });
  }

  function receive(tab, source, key, value, old) {
    if (tab === source) {
      tab.waiting.set(key, tab.waiting.get(key) - 1);
      return;
    }
    if (!tab.waiting.get(key)) tab.copy.set(key, value);
    if (value !== old && !tab.isClosed) run(tab, () => tab.listeners.storage?.({ storageArea: tab.storage, key, newValue: value }));
  }

  async function open() {
    const tab = { page: {}, listeners: {}, copy: new Map(saved), waiting: new Map(), up: { last: 0 }, down: { last: 0 } };
    tab.storage = {
      get length() { return tab.copy.size; },
      key: (index) => [...tab.copy.keys()][index] ?? null,
      getItem: (key) => tab.copy.get(key) ?? null,
      setItem: (key, value) => write(tab, key, value),
    };
    window.localStorage = tab.storage;
    window.sessionStorage = { getItem: () => null, setItem() {} };
    window.addEventListener = (type, action) => { tab.listeners[type] = action; };
    current = tab;
    tab.state = await import(`../src/ui/state.js?tab=${count += 1}`);
    tab.state.listenForOtherTabs();
    current = null;
    tabs.push(tab);
    return tab;
  }
  return { open, saved, tabs, countWrites: () => writes };
}
let count = 0;

function run(tab, action) {
  current = tab;
  try {
    return action(tab.state);
  } finally {
    current = null;
  }
}

/** An edit in a field: the page changes the plan, and then saves it. */
const edit = (tab, change) => run(tab, ({ app, changed }) => { change(app.plan); changed(); });
/** An edit that draws the page again, such as a move. */
const replace = (tab, change) => run(tab, ({ app, replacePlan }) => replacePlan(change(app.plan)));
/** One millisecond at a time. In a longer tick, an answer to a message would come too late. */
function wait(ms) {
  for (let tick = 0; tick < ms; tick += 1) mock.timers.tick(1);
}

const step = (id) => createStep({ id, title: id });
function startingPlan() {
  return {
    ...createPlan(),
    name: "Plant Pal",
    steps: ["a", "b", "c"].map(step),
    submission: { dueAt: "", items: ["i", "j"].map((id) => createItem({ id, text: id })) },
    questions: ["p", "q"].map((id) => createQuestion({ id, text: id })),
  };
}

/** Opens tabs that all show the same saved plan. */
async function openTabs(number, delay = () => 10) {
  const browser = createBrowser(delay);
  const plan = startingPlan();
  browser.saved.set(planKey(plan.id), JSON.stringify(plan));
  const tabs = [];
  for (let index = 0; index < number; index += 1) tabs.push(await browser.open());
  return { browser, tabs, id: plan.id };
}

/** Waits until nothing moves. Then all tabs and the storage must have the same plan. Returns it. */
function settle({ browser, tabs, id }, message = "") {
  wait(1000);
  const before = browser.countWrites();
  wait(500);
  assert.equal(browser.countWrites(), before, `The tabs do not stop saving. ${message}`);
  const last = { getItem: (key) => browser.saved.get(key) ?? null };
  const { plan } = openPlan(last, id);
  for (const { state } of tabs) {
    assert.deepEqual(changedParts(state.app.plan, plan), [], `A tab shows another plan. ${message}`);
    assert.deepEqual(state.app.plan.runs.map((run) => run.id), plan.runs.map((run) => run.id), message);
  }
  return plan;
}

const ids = (list) => list.map((entry) => entry.id);
const practice = (id) => ({ id, at: new Date().toISOString(), presenter: "", outcome: "worked", seconds: 60, steps: [], note: id });

// ---------- Edits at the same moment ----------

const move = (plan) => ({ ...plan, steps: [plan.steps[1], plan.steps[0], ...plan.steps.slice(2)] });
const withStep = (id) => (plan) => ({ ...plan, steps: [...plan.steps, step(id)] });
const withoutStep = (id) => (plan) => ({ ...plan, steps: plan.steps.filter((entry) => entry.id !== id) });
const write = (change) => (tab) => edit(tab, change);
const draw = (change) => (tab) => replace(tab, change);

const SAME_MOMENT = {
  "an owner and a move": [
    write((plan) => { plan.steps[0].owner = "Dee"; }), draw(move),
    (plan) => [ids(plan.steps).join(""), plan.steps[1].owner], ["bac", "Dee"],
  ],
  "both backup fields": [
    write((plan) => { plan.backup.trigger = "Theirs"; }), write((plan) => { plan.backup.action = "Ours"; }),
    (plan) => plan.backup, { trigger: "Theirs", action: "Ours" },
  ],
  "two fields of one step": [
    write((plan) => { plan.steps[0].title = "New"; }), write((plan) => { plan.steps[0].notes = "Say it"; }),
    (plan) => [plan.steps[0].title, plan.steps[0].notes], ["New", "Say it"],
  ],
  "two new steps": [draw(withStep("x")), draw(withStep("y")), (plan) => ids(plan.steps).sort(), ["a", "b", "c", "x", "y"]],
  "a deleted step and a new step": [draw(withoutStep("a")), draw(withStep("x")), (plan) => ids(plan.steps), ["b", "c", "x"]],
  "a deleted step and a move": [draw(withoutStep("c")), draw(move), (plan) => ids(plan.steps), ["b", "a"]],
  "a deleted step and new text in it": [
    draw(withoutStep("a")), write((plan) => { plan.steps[0].notes = "Keep me"; }),
    (plan) => plan.steps.find((entry) => entry.id === "a")?.notes, "Keep me",
  ],
  "two deleted steps": [draw(withoutStep("a")), draw(withoutStep("b")), (plan) => ids(plan.steps), ["c"]],
  "a done item and the deadline": [
    write((plan) => { plan.submission.items[0].done = true; }), write((plan) => { plan.submission.dueAt = "2026-01-11T12:00:00.000Z"; }),
    (plan) => [plan.submission.items[0].done, plan.submission.dueAt], [true, "2026-01-11T12:00:00.000Z"],
  ],
  "an answer and the owner of another question": [
    write((plan) => { plan.questions[0].answer = "Yes"; }), write((plan) => { plan.questions[1].owner = "Ben"; }),
    (plan) => [plan.questions[0].answer, plan.questions[1].owner], ["Yes", "Ben"],
  ],
  "two practice runs": [
    draw((plan) => addRun(plan, practice("one"))), draw((plan) => addRun(plan, practice("two"))),
    (plan) => ids(plan.runs).sort(), ["one", "two"],
  ],
  "a practice run and new text": [
    draw((plan) => addRun(plan, practice("one"))), write((plan) => { plan.steps[0].title = "New"; }),
    (plan) => [ids(plan.runs), plan.steps[0].title], [["one"], "New"],
  ],
};

for (const [name, [one, two, look, expected]] of Object.entries(SAME_MOMENT)) {
  test(`edits in two tabs at the same moment both stay: ${name}`, async () => {
    // Each tab goes first once. The second edit comes before the first one arrives.
    for (const gap of [0, 1, 5, 12, 19]) {
      for (const isTyping of [false, true]) {
        for (const swap of [false, true]) {
          const all = await openTabs(2);
          const [a, b] = all.tabs;
          a.isTyping = isTyping;
          const actions = swap ? [() => two(b), () => one(a)] : [() => one(a), () => two(b)];
          actions[0]();
          wait(gap);
          actions[1]();
          wait(100);
          a.isTyping = false;
          a.listeners.blur?.();
          assert.deepEqual(look(settle(all)), expected, JSON.stringify({ gap, isTyping, swap }));
        }
      }
    }
  });
}

test("when two tabs write the same field, the last edit wins in both", async () => {
  for (const gap of [0, 1, 5, 12, 19, 40]) {
    const all = await openTabs(2);
    const [a, b] = all.tabs;
    edit(a, (plan) => { plan.steps[0].title = "First"; });
    wait(gap);
    edit(b, (plan) => { plan.steps[0].title = "Second"; });
    // At the same millisecond there is no last one, but both tabs choose the same.
    if (gap > 0) assert.equal(settle(all).steps[0].title, "Second");
    else assert.match(settle(all).steps[0].title, /^(First|Second)$/);
  }
});

test("an edit is not lost when its tab closes at once, or when the other tab practises", async () => {
  for (const isRunning of [false, true]) {
    const all = await openTabs(2);
    const [a, b] = all.tabs;
    edit(a, (plan) => { plan.steps[0].owner = "Dee"; });
    edit(b, (plan) => { plan.steps[0].title = "New"; });
    a.isClosed = true;
    b.state.app.running = isRunning;
    all.tabs = [b];
    wait(100);
    const { plan } = openPlan({ getItem: (key) => all.browser.saved.get(key) ?? null }, all.id);
    assert.deepEqual([plan.steps[0].title, plan.steps[0].owner], ["New", "Dee"]);
    if (isRunning) assert.equal(b.state.app.plan.steps[0].owner, ""); // the demo does not change during the run
    b.state.app.running = false;
    run(b, ({ catchUp }) => catchUp());
    assert.equal(settle(all).steps[0].owner, "Dee");
  }
});

test("Undo puts a step back in its place, also while another tab saves", async () => {
  for (const gap of [0, 5, 15]) {
    const all = await openTabs(2);
    const [a, b] = all.tabs;
    run(a, ({ app, replaceWithUndo }) => replaceWithUndo(withoutStep("a")(app.plan), "Deleted."));
    wait(100);
    run(a, ({ undoLast }) => undoLast());
    wait(gap);
    edit(b, (plan) => { plan.steps[0].notes = "From B"; });
    const plan = settle(all);
    assert.deepEqual([ids(plan.steps).join(""), plan.steps[1].notes], ["abc", "From B"]);
  }
});

test("the plan of the page never has the marks, and the saved copy has them", async () => {
  const all = await openTabs(2);
  edit(all.tabs[0], (plan) => { plan.steps[0].title = "New"; });
  settle(all);
  for (const { state } of all.tabs) assert.equal("marks" in state.app.plan, false);
  const { marks } = JSON.parse(all.browser.saved.get(planKey(all.id)));
  assert.deepEqual(Object.keys(marks.times), ["steps/a/title"]);
  const later = await all.browser.open();
  assert.equal(later.state.app.plan.steps[0].title, "New");
  assert.equal("marks" in later.state.app.plan, false);
});

test("a tab with an older version of the app cannot make the tabs save forever", async () => {
  const all = await openTabs(3);
  const { browser, tabs: [a, b, old], id } = all;
  // This version has no marks. It writes two old copies in turn, each with the newest time that it got.
  let turn = 0;
  old.listeners.storage = ({ key, newValue }) => {
    if (key !== planKey(id)) return;
    const { marks, ...plan } = JSON.parse(newValue);
    old.storage.setItem(planKey(id), JSON.stringify({ ...plan, steps: ["a", "b"].slice(0, 1 + (turn += 1) % 2).map(step) }));
  };
  edit(a, (plan) => { plan.steps[1].title = "From A"; });
  edit(b, (plan) => { plan.steps[2].title = "From B"; });
  wait(6000);
  const before = browser.countWrites();
  wait(2000);
  assert.equal(browser.countWrites(), before);
  // The next edit is saved again.
  old.isClosed = true;
  all.tabs = [a, b];
  edit(a, (plan) => { plan.steps[0].owner = "Dee"; });
  assert.equal(settle(all).steps[0].owner, "Dee");
});

// ---------- Random edits ----------

const TEXTS = {
  steps: ["title", "owner", "notes"],
  items: ["text", "owner"],
  questions: ["text", "answer", "owner"],
};
const listIn = (plan, name) => (name === "items" ? plan.submission.items : plan[name]);
const withList = (plan, name, list) =>
  (name === "items" ? { ...plan, submission: { ...plan.submission, items: list } } : { ...plan, [name]: list });
const create = { steps: createStep, items: createItem, questions: createQuestion };

/** Writes down what each person did and saw. This decides what must be left at the end, without the rules of the app. */
function createLog() {
  const writes = new Map(); // field → [{ time, value }]
  const deletions = new Map(); // entry → [{ field: value on that screen }]
  const newest = (key) => {
    const all = writes.get(key) ?? [];
    const time = Math.max(0, ...all.map((entry) => entry.time));
    return { time, values: all.filter((entry) => entry.time === time).map((entry) => entry.value) };
  };
  const timeOf = (key, value) => (writes.get(key) ?? []).find((entry) => entry.value === value)?.time ?? 0;
  return {
    write: (key, value) => writes.set(key, [...(writes.get(key) ?? []), { time: Date.now(), value }]),
    remove: (key, entry) => deletions.set(key, [...(deletions.get(key) ?? []), entry]),
    newest,
    /** True if somebody deleted this entry and saw the last text of this field then. If that is so for each field, the entry is gone. */
    isDeleted: (key, field) => (deletions.get(key) ?? []).some((seen) =>
      timeOf(`${key}/${field}`, seen[field]) >= newest(`${key}/${field}`).time),
  };
}

async function playRound(seed) {
  let state = seed;
  const random = (count) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * count);
  };
  const pick = (list) => list[random(list.length)];
  const slowest = pick([5, 40, 200]);
  const all = await openTabs(2 + random(2), () => 1 + random(slowest));
  const { browser, tabs, id } = all;
  const log = createLog();
  const entries = new Map(Object.keys(TEXTS).flatMap((name) =>
    listIn(tabs[0].state.app.plan, name).map((entry) => [`${name}/${entry.id}`, name])));
  const runs = { added: [], deleted: [] };
  let number = 0;
  let lastClose = Date.now();

  const actions = {
    text(tab) {
      const key = pick(["name", "moment", "trigger", "action"]);
      const value = `${key} ${number += 1}`;
      log.write(key, value);
      edit(tab, (plan) => { (key in plan ? plan : plan.backup)[key] = value; });
    },
    entry(tab) {
      const name = pick(Object.keys(TEXTS));
      const list = listIn(tab.state.app.plan, name);
      if (list.length === 0) return;
      const index = random(list.length);
      const field = pick(TEXTS[name]);
      const value = `${field} ${number += 1}`;
      log.write(`${name}/${list[index].id}/${field}`, value);
      edit(tab, (plan) => { listIn(plan, name)[index][field] = value; });
    },
    add(tab) {
      const name = pick(Object.keys(TEXTS));
      if (listIn(tab.state.app.plan, name).length >= 8) return;
      const entry = create[name]({ id: `new${number += 1}` });
      entries.set(`${name}/${entry.id}`, name);
      for (const field of TEXTS[name]) log.write(`${name}/${entry.id}/${field}`, entry[field]);
      replace(tab, (plan) => withList(plan, name, [...listIn(plan, name), entry]));
    },
    remove(tab) {
      const name = pick(Object.keys(TEXTS));
      // The first step always stays. Another test deletes all steps.
      const entry = pick(listIn(tab.state.app.plan, name).filter((other) => other.id !== "a"));
      if (!entry) return;
      log.remove(`${name}/${entry.id}`, structuredClone(entry));
      replace(tab, (plan) => withList(plan, name, listIn(plan, name).filter((other) => other.id !== entry.id)));
    },
    move(tab) {
      if (tab.state.app.plan.steps.length > 1) replace(tab, move);
    },
    practise(tab) {
      runs.added.push(`run${number += 1}`);
      replace(tab, (plan) => addRun(plan, practice(runs.added.at(-1))));
    },
    forget(tab) {
      const old = pick(tab.state.app.plan.runs);
      if (!old) return;
      runs.deleted.push(old.id);
      replace(tab, (plan) => deleteRun(plan, old.id));
    },
    type(tab) { tab.isTyping = true; },
    leave(tab) {
      tab.isTyping = false;
      tab.listeners.blur();
    },
  };

  for (let index = 0; index < 60; index += 1) {
    const position = random(tabs.length);
    const tab = tabs[position];
    // Two tabs that close within one message have nobody left who knows both edits. So close one at a time.
    if (random(25) === 0 && Date.now() - lastClose > 6 * slowest) {
      tab.isClosed = true;
      tabs[position] = await browser.open();
      lastClose = Date.now();
    } else if (tab.state.app.running) {
      tab.state.app.running = false;
      run(tab, ({ catchUp }) => catchUp());
    } else if (random(20) === 0) tab.state.app.running = true;
    else pick([actions.text, actions.entry, actions.entry, ...Object.values(actions)])(tab);
    wait(pick([1, 1, 2, 5, slowest, 3 * slowest]));
  }
  for (const tab of tabs) {
    actions.leave(tab);
    tab.state.app.running = false;
    run(tab, ({ catchUp }) => catchUp());
  }

  const message = `Seed ${seed}`;
  const plan = settle(all, message);
  const check = (key, value) => {
    const { values } = log.newest(key);
    if (values.length > 0) assert.ok(values.includes(value), `${message}: ${key} is "${value}", not "${values}"`);
  };
  for (const key of ["name", "moment"]) check(key, plan[key]);
  for (const key of ["trigger", "action"]) check(key, plan.backup[key]);
  for (const [key, name] of entries) {
    const entry = listIn(plan, name).find((other) => `${name}/${other.id}` === key);
    assert.equal(!entry, TEXTS[name].every((field) => log.isDeleted(key, field)), `${message}: ${key} is ${entry ? "back" : "lost"}`);
    // An entry can stay for a new text in one field, after somebody deleted it with the last text of another field.
    if (entry) for (const field of TEXTS[name].filter((other) => !log.isDeleted(key, other))) check(`${key}/${field}`, entry[field]);
  }
  assert.deepEqual(ids(plan.runs).sort(), runs.added.filter((run) => !runs.deleted.includes(run)).sort(), message);
  return { writes: browser.countWrites(), size: browser.saved.get(planKey(id)).length };
}

// A fixed seed makes a failure come back. For a longer test: TAB_ROUNDS=500 node --test test/tabs.test.js
test("random edits in two or three slow tabs all survive, and the tabs stop saving", async (t) => {
  const rounds = Number(process.env.TAB_ROUNDS ?? 4);
  const first = Number(process.env.TAB_SEED ?? 1);
  let most = 0;
  for (let seed = first; seed < first + rounds; seed += 1) most = Math.max(most, (await playRound(seed)).writes);
  t.diagnostic(`Seeds ${first} to ${first + rounds - 1}. At most ${most} writes for 60 actions.`);
});
