// Several tabs with the same plan, where each write arrives late at the other tabs.
// This runs the real src/ui/state.js. Only the page, the storage and the clock are fake.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { addRun, changedParts, createItem, createPlan, createQuestion, createStep, deleteRun, fingerprint, keepRuns, versionsFor } from "../src/plan.js";
import { fromFile, toFile } from "../src/share.js";
import { lastKey, loadRunInProgress, openPlan, planKey, saveRunInProgress } from "../src/storage.js";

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
  let pending = 0;
  // Messages of one tab stay in order, also when a later one is faster.
  const send = (line, action) => {
    line.last = Math.max(Date.now() + (line.delay ?? delay()), line.last);
    pending += 1;
    setTimeout(() => {
      pending -= 1;
      action();
    }, line.last - Date.now());
  };

  function write(source, key, value) {
    // Count when a tab asks to save. Delivery can fall in the quiet period.
    writes += 1;
    source.copy.set(key, value);
    source.waiting.set(key, (source.waiting.get(key) ?? 0) + 1);
    send(source.up, () => {
      const old = saved.get(key) ?? null;
      saved.set(key, value);
      for (const tab of tabs) send(tab.down, () => receive(tab, source, key, value, old));
    });
  }

  function receive(tab, source, key, value, old) {
    if (tab === source) {
      tab.waiting.set(key, tab.waiting.get(key) - 1);
      return;
    }
    if (!tab.waiting.get(key)) tab.copy.set(key, value);
    if (value !== old && !tab.isClosed) run(tab, () => tab.listeners.storage?.({ storageArea: tab.storage, key, oldValue: old, newValue: value }));
  }

  async function open() {
    const tab = { page: {}, listeners: {}, copy: new Map(saved), waiting: new Map(), up: { last: 0 }, down: { last: 0 } };
    tab.storage = {
      get length() { return tab.copy.size; },
      key: (index) => [...tab.copy.keys()][index] ?? null,
      getItem: (key) => tab.copy.get(key) ?? null,
      setItem: (key, value) => write(tab, key, value),
      removeItem: (key) => write(tab, key, null),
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
  return { open, saved, tabs, countWrites: () => writes, countPending: () => pending };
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
  assert.equal(browser.countPending(), 0, `Storage messages are still in flight. ${message}`);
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

test("one edit reads storage before each merge but parses identical text only once", async (t) => {
  const { tabs: [tab], id } = await openTabs(1);
  const key = planKey(id);
  const text = tab.copy.get(key);
  const get = t.mock.method(tab.storage, "getItem");
  const parse = t.mock.method(JSON, "parse");
  edit(tab, plan => { plan.name = "New"; });
  assert.equal(get.mock.calls.filter(call => call.arguments[0] === key).length, 3);
  assert.equal(parse.mock.calls.filter(call => call.arguments[0] === text).length, 1);
  assert.equal(JSON.parse(tab.copy.get(key)).name, "New");
});

test("typing after a switch preserves practice without copying the run history on each letter", async (t) => {
  const all = await openTabs(1);
  const [tab] = all.tabs;
  const plan = addRun(startingPlan(), practice("run"));
  run(tab, ({ switchTo }) => switchTo(plan, "", { saveNow: true }));
  const clone = t.mock.method(globalThis, "structuredClone");
  edit(tab, copy => { copy.steps[0].notes = "First"; });
  edit(tab, copy => { copy.steps[0].notes += " line"; });
  assert.ok(!clone.mock.calls.some(call => call.arguments[0]?.runs?.length));
  const saved = settle({ ...all, id: plan.id });
  assert.equal(saved.steps[0].notes, "First line");
  assert.deepEqual(saved.runs, plan.runs);
});

test("a change in another tab still counts on either later read of a save", async () => {
  for (const at of [2, 3]) {
    const { tabs: [tab], id } = await openTabs(1);
    const key = planKey(id);
    const { getItem } = tab.storage;
    const other = JSON.parse(getItem(key));
    other.moment = "From the other tab";
    other.edited.moment = Date.now();
    let reads = 0;
    tab.storage.getItem = name => {
      if (name === key && ++reads === at) tab.copy.set(key, JSON.stringify(other));
      return getItem(name);
    };
    edit(tab, plan => { plan.name = "Local"; });
    const saved = JSON.parse(getItem(key));
    assert.deepEqual([saved.name, saved.moment], ["Local", other.moment]);
  }
});

test("a bad final read cannot reuse an earlier copy to overwrite unreadable storage", async () => {
  const { tabs: [tab], id } = await openTabs(1);
  const key = planKey(id);
  const { getItem } = tab.storage;
  let reads = 0;
  tab.storage.getItem = name => {
    if (name === key && ++reads === 3) tab.copy.set(key, "{");
    return getItem(name);
  };
  edit(tab, plan => { plan.name = "Still here"; });
  assert.equal(getItem(key), "{");
  assert.equal(tab.state.app.plan.name, "Still here");
  assert.match(tab.page["message-text"].textContent, /cannot be read/);
});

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

async function closeAfterOwnerEdit() {
  const all = await openTabs(2);
  const [a, b] = all.tabs;
  edit(a, (plan) => { plan.steps[0].owner = "Dee"; });
  wait(1);
  edit(b, (plan) => { plan.steps[0].title = "New"; });
  a.isClosed = true;
  all.tabs = [b];
  wait(14); // Both writes reached storage, but the first event is still on its way.
  const { steps } = JSON.parse(all.browser.saved.get(planKey(all.id)));
  assert.deepEqual([steps[0].title, steps[0].owner], ["New", ""]);
  return all;
}

for (const blocked of [false, true]) {
  const name = blocked ? "a blocked read of a late save keeps the closed tab's edit"
    : "an edit is not lost when its tab closes at once, or when the other tab practises";
  test(name, async () => {
    for (const isRunning of [false, true]) {
      const all = await closeAfterOwnerEdit();
      const [b] = all.tabs;
      b.state.app.running = isRunning;
      const get = b.storage.getItem;
      if (blocked) b.storage.getItem = (key) => {
        if (key !== planKey(all.id)) return get(key);
        b.storage.getItem = get;
        throw new Error("Blocked while receiving the other tab's edit");
      };
      wait(100);
      assert.equal(b.storage.getItem, get);
      const { plan } = openPlan({ getItem: (key) => all.browser.saved.get(key) ?? null }, all.id);
      assert.deepEqual([plan.steps[0].title, plan.steps[0].owner], ["New", "Dee"]);
      if (isRunning) assert.equal(b.state.app.plan.steps[0].owner, ""); // the demo does not change during the run
      b.state.app.running = false;
      run(b, ({ catchUp }) => catchUp());
      assert.equal(settle(all).steps[0].owner, "Dee");
      assert.equal((await all.browser.open()).state.app.plan.steps[0].owner, "Dee");
    }
  });
}

function blockPlanRead(tab, id, problem = "blocked") {
  const get = tab.storage.getItem;
  tab.storage.getItem = (key) => {
    if (key !== planKey(id)) return get(key);
    if (problem === "blocked") throw new Error("Blocked");
    return "{";
  };
  return () => { tab.storage.getItem = get; };
}

test("late edits wait for a readable plan and survive the next save", async () => {
  for (const problem of ["blocked", "unreadable"]) {
    const all = await openTabs(3);
    const [a, b, c] = all.tabs;
    edit(a, plan => { plan.steps[0].owner = "Dee"; });
    edit(b, plan => { plan.steps[0].notes = "Show the graph"; });
    edit(c, plan => { plan.steps[0].title = "New"; });
    a.isClosed = true;
    b.isClosed = true;
    all.tabs = [c];
    const key = planKey(all.id);
    const restore = blockPlanRead(c, all.id, problem);
    const { setItem } = c.storage;
    const writes = [];
    c.storage.setItem = (name, value) => { writes.push(name); setItem(name, value); };
    wait(100);
    assert.deepEqual(writes, []);
    assert.equal(JSON.parse(all.browser.saved.get(key)).steps[0].owner, "");
    restore();
    edit(c, plan => { plan.name = "After recovery"; });
    const plan = settle(all);
    assert.equal(plan.name, "After recovery");
    const { title, owner, notes } = plan.steps[0];
    assert.deepEqual([title, owner, notes], ["New", "Dee", "Show the graph"], problem);
  }
});

async function keepWithoutStorage({ fresh = false } = {}) {
  const all = await openTabs(2);
  if (fresh) {
    const plan = startingPlan();
    all.id = plan.id;
    for (const tab of all.tabs) run(tab, ({ switchTo }) => switchTo(structuredClone(plan), "", { fresh: true }));
  }
  const [a] = all.tabs;
  const put = a.storage.setItem;
  a.storage.setItem = (key, value) => {
    if (key === planKey(all.id)) throw new Error("Full");
    put(key, value);
  };
  const result = practice("first");
  run(a, ({ keepFinishedRun }) => keepFinishedRun(result));
  assert.equal(a.state.planForRun().unsaved, true);
  return { all, result, restore: () => { a.storage.setItem = put; } };
}

test("a first save cannot restore a matching run deleted before the plan was saved", async () => {
  for (const full of [true, false]) for (const different of [true, false]) {
    const { all, result, restore } = await keepWithoutStorage({ fresh: true });
    const [a, b] = all.tabs;
    assert.equal(all.browser.saved.has(planKey(all.id)), false);
    if (!full) restore();
    run(a, ({ deleteResult, app }) => deleteResult(all.id, app.plan.runs[0]));
    assert.deepEqual(a.state.app.plan.runs, []);
    if (different) result.note = "Other notes";
    assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(result)), "");
    wait(100);
    restore();
    run(a, ({ catchUp }) => catchUp());
    assert.deepEqual(settle(all).runs.map(run => run.note), different ? ["Other notes"] : [], JSON.stringify({ full, different }));
  }
});

test("a saved duplicate clears the warning even if the first tab still cannot write", async () => {
  const { all, result } = await keepWithoutStorage();
  const [a, b] = all.tabs;
  assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(result)), "");
  assert.deepEqual(ids(settle(all).runs), ["first"]);
  assert.equal(a.state.planForRun().unsaved, false);
  run(a, ({ catchUp }) => catchUp());
  assert.equal(a.state.planForRun().unsaved, false);
  assert.equal(await run(a, ({ readyToLeave }) => readyToLeave()), true);
  assert.equal(run(a, ({ saveFinishedRun }) => saveFinishedRun(result)), "");

  // The same storage failure must still warn about a real deletion.
  replace(a, (plan) => deleteRun(plan, "first"));
  assert.equal(a.state.planForRun().unsaved, true);
  assert.deepEqual(ids(JSON.parse(all.browser.saved.get(planKey(all.id))).runs), ["first"]);
});

test("when writes recover, a file saved before the duplicate cannot restore a deleted run", async () => {
  for (const recoverEarly of [true, false]) {
    const { all, result, restore } = await keepWithoutStorage();
    const [a, b] = all.tabs;
    const file = fromFile(toFile(a.state.app.plan));
    const copyId = file.runs[0].id;
    if (recoverEarly) restore();
    assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(result)), "");
    wait(100);
    if (!recoverEarly) restore();
    replace(b, plan => deleteRun(plan, "first"));
    const saved = settle(all);
    assert.ok(saved.deletedRuns.includes(copyId));
    const next = await all.browser.open();
    run(next, ({ joinWithUndo }) => joinWithUndo(file, "Opened"));
    assert.deepEqual(next.state.app.plan.runs, []);
  }
});

async function deleteDuringPractice({ renameFirst }) {
  const { all, result, restore } = await keepWithoutStorage();
  const [a, b] = all.tabs;
  run(a, ({ beginRun }) => beginRun());
  if (renameFirst) edit(b, plan => { plan.name = "New name"; });
  assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(result)), "");
  wait(100);
  replace(b, plan => deleteRun(plan, "first"));
  if (!renameFirst) edit(b, plan => { plan.name = "New name"; });
  wait(100);
  return { a, all, restore };
}

test("a recovery copy keeps the practised text but leaves out deleted duplicates", async () => {
  for (const renameFirst of [false, true]) {
    const { a } = await deleteDuringPractice({ renameFirst });
    const { plan } = a.state.planForRun();
    assert.equal(plan.name, "Plant Pal");
    assert.deepEqual(plan.runs, [], `renameFirst = ${renameFirst}`);
  }
});

for (const finish of [false, true]) {
  test(`a separate plan after ${finish ? "Finish" : "Stop"} leaves out the deleted duplicate`, async () => {
    const { a, all, restore } = await deleteDuringPractice({ renameFirst: true });
    restore();
    if (finish) assert.equal(run(a, ({ saveFinishedRun }) => saveFinishedRun(practice("second"))), "");
    a.state.app.running = false;
    if (!finish) run(a, ({ catchUp }) => catchUp());
    wait(100);
    const id = a.state.app.plan.id;
    assert.notEqual(id, all.id);
    const saved = JSON.parse(all.browser.saved.get(planKey(id)));
    assert.equal(saved.name, "Plant Pal");
    assert.deepEqual(ids(saved.runs), finish ? ["second"] : []);
    assert.deepEqual(JSON.parse(all.browser.saved.get(planKey(all.id))).runs, []);
  });
}

for (const action of ["Stop", "Finish", "reload"]) {
  test(`${action} remembers a deleted duplicate when reads failed during both events`, async () => {
    for (const different of [false, true]) {
      const { all, result, restore } = await keepWithoutStorage();
      const [a, b] = all.tabs;
      run(a, ({ beginRun }) => beginRun());
      const allowReads = blockPlanRead(a, all.id);
      if (different) result.note = "Other notes";
      assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(result)), "");
      wait(100);
      replace(b, plan => deleteRun(plan, "first"));
      wait(100);
      const expected = different ? ["first"] : [];
      const notes = plan => plan.runs.map(run => run.note);
      if (action === "reload") assert.deepEqual(notes(a.state.planForRun().plan), expected);
      allowReads();
      restore();
      if (action === "Finish") {
        assert.equal(run(a, ({ saveFinishedRun }) => saveFinishedRun(practice("second"))), "");
        expected.push("second");
      }
      a.state.app.running = false;
      run(a, ({ catchUp }) => catchUp());
      assert.deepEqual(notes(settle(all)), expected);
    }
  });
}

for (const action of ["idle", "Stop", "Finish"]) {
  test(`deleting one of two identical kept results stays effective at ${action}`, async () => {
    for (const first of [true, false]) for (const blocked of [false, true]) {
      for (const change of [{}, { note: "Different" }, { seconds: 61 }]) {
        const { all, result, restore } = await keepWithoutStorage();
        const [a, b] = all.tabs;
        const at = new Date(Date.parse(result.at) + (first ? 100 : -100)).toISOString();
        run(b, ({ keepFinishedRun }) => keepFinishedRun({ ...result, at, ...change }));
        const id = b.state.app.plan.runs[0].id;
        if (action !== "idle") run(a, ({ beginRun }) => beginRun());
        const read = blocked ? blockPlanRead(a, all.id) : null;
        edit(b, plan => { plan.name = "New name"; });
        wait(100);
        replace(b, plan => deleteRun(plan, id));
        wait(100);
        if (!blocked && action === "idle" && !Object.keys(change).length) {
          assert.equal(a.state.planForRun().unsaved, false, "The other tab already saved the deletion");
        }
        if (read) read();
        restore();
        if (action === "Finish") assert.equal(run(a, ({ saveFinishedRun }) => saveFinishedRun(practice("second"))), "");
        a.state.app.running = false;
        run(a, ({ catchUp }) => catchUp());
        wait(100);
        const active = a.state.app.plan.id;
        const saved = id => JSON.parse(all.browser.saved.get(planKey(id)));
        const local = Object.keys(change).length ? ["first"] : [];
        const note = run => run.note;
        const context = JSON.stringify({ first, blocked, change });
        if (active !== all.id) assert.deepEqual(saved(all.id).runs, [], context);
        assert.deepEqual(saved(active).runs.map(note), action === "Finish" ? [...local, "second"] : local, context);
      }
    }
  });
}

test("deleting a kept run while its identical copy is on the way also removes that copy", async () => {
  for (const close of ["neither", "a", "b"]) for (const change of [{}, { note: "Different" }, { seconds: 61 }]) {
    const { all, result, restore } = await keepWithoutStorage();
    const [a, b] = all.tabs;
    const earlier = a.state.app.plan.runs[0];
    const at = new Date(Date.parse(result.at) + 100).toISOString();
    run(b, ({ keepFinishedRun }) => keepFinishedRun({ ...result, at, ...change }));
    const displayed = b.state.app.plan.runs[0];
    restore();
    edit(b, plan => { plan.name = "New name"; });
    wait(20); // A sees B's save. Its earlier copy wins, but B has not seen it yet.
    edit(a, plan => { plan.steps[0].owner = "Dee"; });
    wait(10);
    const different = Object.keys(change).length > 0;
    assert.deepEqual(ids(a.state.app.plan.runs), different ? [earlier.id, displayed.id] : [earlier.id]);
    assert.deepEqual(ids(b.state.app.plan.runs), [displayed.id]);
    run(b, ({ deleteResult }) => deleteResult(all.id, displayed));
    if (close === "a") a.isClosed = true;
    if (close === "b") b.isClosed = true;
    all.tabs = all.tabs.filter(tab => !tab.isClosed);
    const saved = settle(all, JSON.stringify({ close, change }));
    assert.deepEqual(ids(saved.runs), different ? [earlier.id] : []);
    assert.equal(saved.deletedCopies[displayed.id], result.id);
    assert.equal(saved.steps[0].owner, "Dee");
  }
});

for (const remove of ["original", "kept copy"]) {
  test(`deleting the ${remove} before the other save arrives removes only identical results`, async () => {
    for (const close of [false, true]) for (const change of [{}, { note: "Different" }, { seconds: 61 }, { id: "another" }]) {
      const { all, result, restore } = await keepWithoutStorage();
      const [a, b] = all.tabs;
      restore();
      assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun({ ...result, ...change })), "");
      if (remove === "original") edit(a, plan => { plan.name = "New name"; });
      const [here, other] = remove === "original" ? [b, a] : [a, b];
      const displayed = here.state.app.plan.runs[0];
      const incoming = other.state.app.plan.runs[0];
      wait(10); // The browser has received the save, but the tab with the question has not.
      run(here, ({ deleteResult }) => deleteResult(all.id, displayed));
      assert.deepEqual(here.state.app.plan.runs, []);
      if (close) {
        other.isClosed = true;
        all.tabs = [here];
      }
      const context = JSON.stringify({ remove, close, change });
      const saved = settle(all, context);
      assert.deepEqual(ids(saved.runs), Object.keys(change).length ? [incoming.id] : [], context);
      assert.ok(saved.deletedRuns.includes(displayed.id), context);
    }
  });
}

test("a duplicate never clears the warning for a separate edit or a real deletion", async () => {
  for (const action of ["rename", "delete", "different notes"]) {
    const { all, result, restore } = await keepWithoutStorage();
    const [a, b] = all.tabs;
    const localId = a.state.app.plan.runs[0].id;
    if (action === "rename") edit(a, plan => { plan.name = "Only here"; });
    if (action === "delete") replace(a, plan => deleteRun(plan, localId));
    if (action === "different notes") result.note = "New notes";
    assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(result)), "");
    wait(100);
    assert.equal(a.state.planForRun().unsaved, true, action);
    restore();
    run(a, ({ catchUp }) => catchUp());
    const saved = settle(all);
    assert.equal(a.state.planForRun().unsaved, false);
    if (action === "rename") assert.equal(saved.name, "Only here");
    if (action === "delete") assert.equal(saved.deletedCopies[localId], "first");
    if (action === "different notes") assert.deepEqual(saved.runs.map(run => run.note).sort(), ["New notes", "first"]);
  }
});

test("a blocked read still reports a different result sent by another tab", async () => {
  const all = await openTabs(2);
  const [a, b] = all.tabs;
  const restore = blockPlanRead(b, all.id);
  replace(a, (plan) => addRun(plan, practice("one")));
  wait(100);
  const mine = { ...practice("one"), note: "Mine" };
  assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(mine)), "different");
  assert.equal(run(b, ({ keepFinishedRun }) => keepFinishedRun(mine)), "different");
  restore();
  run(b, ({ catchUp }) => catchUp());
  assert.deepEqual(settle(all).runs.map(result => result.note), ["one"]);
});

test("a late edit cannot restore a plan deleted while reads were blocked", async () => {
  const all = await openTabs(2);
  const [a, b] = all.tabs;
  const key = planKey(all.id);
  const restore = blockPlanRead(b, all.id);
  edit(a, plan => { plan.steps[0].owner = "Dee"; });
  replace(a, plan => addRun(plan, practice("other")));
  wait(100);
  a.storage.removeItem(key);
  a.isClosed = true;
  wait(100);
  restore();
  run(b, ({ catchUp }) => catchUp());
  wait(100);
  assert.equal(all.browser.saved.get(key), null);
  edit(b, plan => { plan.name = "Save what I can see"; });
  wait(100);
  const plan = JSON.parse(all.browser.saved.get(key));
  assert.equal(plan.name, "Save what I can see");
  assert.equal(plan.steps[0].owner, "");
  assert.deepEqual(plan.runs, []);
});

test("an edit waiting for storage survives finishing a run or leaving the plan", async () => {
  for (const finish of [false, true]) {
    const all = await closeAfterOwnerEdit();
    const [b] = all.tabs;
    b.state.app.running = finish;
    const restore = blockPlanRead(b, all.id);
    wait(100);
    restore();
    if (finish) {
      assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(practice("one"))), "");
      b.state.app.running = false;
    } else {
      assert.equal(await run(b, ({ readyToLeave }) => readyToLeave()), true);
    }
    const plan = settle(all);
    assert.deepEqual([plan.steps[0].title, plan.steps[0].owner], ["New", "Dee"]);
    assert.deepEqual(ids(plan.runs), finish ? ["one"] : []);
  }
});

test("Delete and Undo keep edits that arrived while the saved plan was unavailable", async () => {
  const all = await closeAfterOwnerEdit();
  const [b] = all.tabs;
  const restore = blockPlanRead(b, all.id);
  wait(100);
  restore();
  run(b, ({ deletePlan }) => deletePlan(all.id, "Plant Pal"));
  wait(100);
  assert.equal(all.browser.saved.get(planKey(all.id)), null);
  run(b, ({ undoLast }) => undoLast());
  const plan = settle(all);
  assert.deepEqual([plan.steps[0].title, plan.steps[0].owner], ["New", "Dee"]);
});

test("a separate rehearsal plan leaves the late edit in the original plan", async () => {
  for (const finish of [false, true]) {
    const all = await closeAfterOwnerEdit();
    const [b] = all.tabs;
    const restore = blockPlanRead(b, all.id);
    wait(100);
    edit(b, (plan) => { plan.steps[0].notes = "Only in the run"; });
    run(b, ({ beginRun }) => beginRun());
    restore();
    if (finish) assert.equal(run(b, ({ saveFinishedRun }) => saveFinishedRun(practice("one"))), "");
    b.state.app.running = false;
    if (!finish) run(b, ({ catchUp }) => catchUp());
    wait(100);
    const id = b.state.app.plan.id;
    assert.notEqual(id, all.id);
    const original = JSON.parse(all.browser.saved.get(planKey(all.id)));
    const practised = JSON.parse(all.browser.saved.get(planKey(id)));
    assert.deepEqual([original.steps[0].owner, original.steps[0].notes], ["Dee", ""]);
    assert.deepEqual([practised.steps[0].owner, practised.steps[0].notes], ["", "Only in the run"]);
    assert.deepEqual(ids(practised.runs), finish ? ["one"] : []);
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

test("the newest decision about the runs wins in all tabs, and Undo goes away when another tab changes the demo", async () => {
  const all = await openTabs(2);
  const [a, b] = all.tabs;
  replace(a, (plan) => addRun(plan, practice("one")));
  const from = fingerprint(settle(all));
  edit(a, (plan) => { plan.steps[0].title = "Fixed"; });
  const to = fingerprint(settle(all));
  const decide = (plan, isYes) => keepRuns(plan, { from, to }, isYes);
  const isKept = () => versionsFor(settle(all)).has(from) && all.tabs.every(({ state }) => versionsFor(state.app.plan).has(from));
  const undo = () => run(a, ({ undoLast }) => undoLast());
  run(a, ({ decideWithUndo }) => decideWithUndo(decide, "Kept."));
  assert.equal(isKept(), true);
  undo();
  assert.equal(isKept(), false);
  undo();
  assert.equal(isKept(), true);
  // The other tab changes something that is not the demo. Undo stays.
  edit(b, (plan) => { plan.name = "New name"; });
  assert.equal(isKept(), true);
  undo();
  assert.equal(isKept(), false);
  // Now it changes the demo.
  undo();
  edit(b, (plan) => { plan.limitSeconds = 120; });
  settle(all);
  assert.equal(a.page.undo.hidden, true);
  undo();
  assert.equal(versionsFor(settle(all), to).has(from), true);
});

/** The rule of version 0.3.0, which has no marks: the newest edit wins for a whole part, and at the same time the larger text. */
function joinAsOldVersion(plan, other) {
  const isNewer = (part) => {
    const [ours, theirs] = [plan.edited[part] ?? 0, other.edited[part] ?? 0];
    return theirs > ours || (theirs === ours && ours > 0 && JSON.stringify(other[part]) > JSON.stringify(plan[part]));
  };
  const joined = { ...plan, edited: { ...plan.edited } };
  for (const part of ["name", "moment", "limitSeconds", "backup", "steps", "submission", "questions"].filter(isNewer)) {
    joined[part] = other[part];
    joined.edited[part] = other.edited[part];
  }
  return joined;
}

/** Makes `tab` a tab that still has version 0.3.0. Returns a function for an edit in it. */
function makeOld(tab, id) {
  const read = (text) => {
    const { marks, savedAt, ...plan } = JSON.parse(text);
    return plan;
  };
  let plan = read(tab.storage.getItem(planKey(id)));
  const sync = (other) => {
    const stored = read(tab.storage.getItem(planKey(id)));
    plan = [stored, other].reduce(joinAsOldVersion, plan);
    if (JSON.stringify(joinAsOldVersion(stored, plan)) !== JSON.stringify(stored)) tab.storage.setItem(planKey(id), JSON.stringify(plan));
  };
  tab.listeners.storage = ({ key, newValue }) => { if (key === planKey(id)) sync(read(newValue)); };
  return (change) => {
    plan = structuredClone(plan);
    change(plan);
    plan.edited.steps = Date.now();
    sync(plan);
  };
}

test("two new tabs and one with an older version stop saving, and say so if an edit may be lost", async () => {
  // How long a message of each tab takes, to and from the main process. With the last ones, the tabs never stopped by themselves.
  for (const delays of [[[1, 1], [1, 1], [1, 1]], [[10, 10], [10, 10], [10, 10]], [[4, 8], [2, 3], [6, 3]]]) {
    const all = await openTabs(3);
    const { browser, tabs, tabs: [old, a, b], id } = all;
    tabs.forEach((tab, index) => { [tab.up.delay, tab.down.delay] = delays[index]; });
    const editOld = makeOld(old, id);
    editOld((plan) => { plan.steps[0].title = "From the old tab"; });
    wait(1);
    edit(a, (plan) => { plan.steps[1].owner = "From A"; });
    wait(4);
    edit(b, (plan) => { plan.steps[2].notes = "From B"; });
    wait(4000);
    const writes = browser.countWrites();
    assert.ok(writes < 500, `${writes} writes`);
    wait(2000);
    assert.equal(browser.countWrites(), writes);

    const checkOnePlan = () => {
      assert.deepEqual(new Set(browser.saved.keys()), new Set([planKey(id), lastKey()]));
      assert.equal(browser.saved.get(lastKey()), id);
      const saved = openPlan({ getItem: (key) => browser.saved.get(key) ?? null }, id).plan;
      for (const tab of [a, b]) {
        assert.equal(tab.state.app.plan.id, id);
        // A tab with an edit that is not in the storage must say so.
        if (changedParts(tab.state.app.plan, saved).length > 0) assert.match(tab.page["message-text"].textContent, /older version/);
      }
    };
    checkOnePlan();
    // A later event from the old tab must not create another plan either.
    editOld((plan) => { plan.steps[0].title = "Later from the old tab"; });
    wait(2000);
    const laterWrites = browser.countWrites();
    assert.ok(laterWrites > writes && laterWrites < 500, `${laterWrites} writes`);
    wait(1000);
    assert.equal(browser.countWrites(), laterWrites);
    checkOnePlan();
    // The next edit is saved again.
    old.isClosed = true;
    all.tabs = [a, b];
    edit(a, (plan) => { plan.steps[0].owner = "Dee"; });
    assert.equal(settle(all).steps[0].owner, "Dee");
    checkOnePlan();
  }
});

// ---------- A reload during a practice run ----------

/** What src/ui/stage.js does: it remembers the run, the page loads again, and the user goes on and saves the run. */
async function reloadDuringRun(all, tab, between) {
  const saved = new Map();
  const session = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  tab.state.app.running = true;
  const plan = run(tab, ({ planWithMarks }) => planWithMarks());
  const time = { index: 0, spent: plan.steps.map(() => 0), since: null, broke: false };
  assert.ok(saveRunInProgress(session, { planId: all.id, plan, runId: "one", session: time, savedAt: new Date().toISOString() }));
  between();
  tab.isClosed = true;
  const next = await all.browser.open();
  all.tabs[all.tabs.indexOf(tab)] = next;
  const last = loadRunInProgress(session, Date.now());
  run(next, ({ switchTo }) => switchTo({ ...last.plan, id: last.planId }, ""));
  assert.equal("marks" in next.state.app.plan, false);
  run(next, ({ beginRun }) => beginRun({ resumed: true }));
  wait(100);
  assert.equal(run(next, ({ saveFinishedRun }) => saveFinishedRun(practice("one"))), "");
  next.state.app.running = false;
}

test("a reload during a run keeps the edits of another tab, also with times from a clock that is ahead", async () => {
  const all = await openTabs(2);
  const [a, b] = all.tabs;
  const file = structuredClone(a.state.app.plan);
  file.steps[0].owner = "Dee";
  file.edited.steps = Date.now() + 120_000;
  run(a, ({ joinWithUndo }) => joinWithUndo(file, "Joined."));
  wait(100);
  await reloadDuringRun(all, a, () => {
    edit(b, (plan) => { plan.steps[1].notes = "From B"; });
    wait(100);
  });
  const plan = settle(all);
  assert.deepEqual([plan.steps[0].owner, plan.steps[1].notes, ids(plan.runs)], ["Dee", "From B", ["one"]]);
});

test("a reload during a run keeps an edit that the screen did not show before the run", async () => {
  const all = await openTabs(2);
  const [a, b] = all.tabs;
  a.isTyping = true;
  edit(b, (plan) => { plan.steps[1].notes = "From B"; });
  wait(100);
  edit(a, (plan) => { plan.steps[0].title = "From A"; });
  assert.equal(a.state.app.plan.steps[1].notes, "");
  a.isTyping = false;
  await reloadDuringRun(all, a, () => wait(100));
  const plan = settle(all);
  assert.deepEqual([plan.steps[0].title, plan.steps[1].notes], ["From A", "From B"]);
});

test("an edit after a time that is far in the future is still saved", async () => {
  for (const time of [Number.MAX_SAFE_INTEGER, 8.64e15, Date.now() + 40 * 86_400_000]) {
    const all = await openTabs(2);
    const [a, b] = all.tabs;
    const file = fromFile(toFile({ ...a.state.app.plan, name: "File", edited: { name: time } }));
    run(a, ({ joinWithUndo }) => joinWithUndo(file, "Joined."));
    wait(100);
    for (const [tab, name] of [[a, "From A"], [b, "From B"]]) {
      edit(tab, (plan) => { plan.name = name; });
      assert.equal(settle(all, String(time)).name, name);
    }
  }
  // The same in the storage. Only somebody who changes it by hand can write such a time there.
  for (const time of [Number.MAX_SAFE_INTEGER, 8.64e15, 8.64e15 - 1, 8.64e15 - 2]) {
    for (const marks of [undefined, { base: {}, times: { name: time, "steps/a/title": time }, gone: {} }]) {
      const all = await openTabs(0);
      all.browser.saved.set(planKey(all.id), JSON.stringify({ ...startingPlan(), id: all.id, edited: { name: time, steps: time }, marks }));
      all.tabs.push(await all.browser.open(), await all.browser.open());
      const [a, b] = all.tabs;
      edit(a, (plan) => { plan.name = "From A"; });
      edit(b, (plan) => { plan.steps[0].title = "From B"; });
      const plan = settle(all, `${time} ${Boolean(marks)}`);
      assert.deepEqual([plan.name, plan.steps[0].title], ["From A", "From B"]);
    }
  }
});

test("when two tabs delete the last steps, a deleted step comes back only if there is no other step", async () => {
  const start = async (number) => {
    const all = await openTabs(number);
    replace(all.tabs[0], withoutStep("c"));
    wait(100);
    return all;
  };
  const three = await start(3);
  replace(three.tabs[0], withoutStep("a"));
  wait(1);
  replace(three.tabs[1], withoutStep("b"));
  wait(1);
  replace(three.tabs[2], withStep("z"));
  assert.deepEqual(ids(settle(three).steps), ["z"]);

  // Without the third tab, one step stays. It does not go away when a user who sees it adds a step or writes in it.
  for (const next of [draw(withStep("z")), write((plan) => { plan.steps[0].notes = "Keep me"; })]) {
    const two = await start(2);
    replace(two.tabs[0], withoutStep("a"));
    replace(two.tabs[1], withoutStep("b"));
    const [left, ...others] = settle(two).steps;
    assert.equal(others.length, 0);
    next(two.tabs[1]);
    assert.equal(settle(two).steps[0].id, left.id);
    replace(two.tabs[0], withStep("y"));
    assert.equal(settle(two).steps[0].id, left.id);
  }

  // One tab writes in that step, and the other one adds a step before it can see the text. Both stay.
  const late = await start(2);
  replace(late.tabs[0], withoutStep("a"));
  replace(late.tabs[1], withoutStep("b"));
  const [{ id }] = settle(late).steps;
  wait(1000);
  write((plan) => { plan.steps[0].title = "Written"; })(late.tabs[1]);
  wait(3);
  draw(withStep("z"))(late.tabs[0]);
  const { steps } = settle(late);
  assert.deepEqual([ids(steps).sort(), steps.find((step) => step.id === id).title], [[id, "z"], "Written"]);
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

test("a save made before the quiet period can reach storage during it", async () => {
  // At 831 ms the tab sends its last save. With this delay it reaches storage at 1024 ms.
  await playRound(1522);
});

// A fixed seed makes a failure come back. For a longer test: TAB_ROUNDS=500 node --test test/tabs.test.js
test("random edits in two or three slow tabs all survive, and the tabs stop saving", async (t) => {
  const rounds = Number(process.env.TAB_ROUNDS ?? 4);
  const first = Number(process.env.TAB_SEED ?? 1);
  let most = 0;
  for (let seed = first; seed < first + rounds; seed += 1) most = Math.max(most, (await playRound(seed)).writes);
  t.diagnostic(`Seeds ${first} to ${first + rounds - 1}. At most ${most} writes for 60 actions.`);
});
