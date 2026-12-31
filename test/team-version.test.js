// Two independent clients and a local bare remote. Inspect the file itself, including fields this client cannot display.
import assert from "node:assert/strict";
import { chmodSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inbox, markSeen } from "../src/team.js";
import { RUNTHROUGH, startWords } from "../src/invite.js";
import { openRepository } from "../scripts/team/git.mjs";
import { openSession } from "../scripts/team/session.mjs";
import { readState, writeState } from "../scripts/team/state.mjs";
import { projectKey, serve } from "../scripts/serve.mjs";
import { ref, refused, repo, task } from "./git-team.js";

async function teammates() {
  const { a, bare, clone, remote } = await repo(), b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  await a.plan({ tasks: [task("Ana", "a")] });
  const head = () => bare("rev-parse", ref);
  const raw = async () => JSON.parse(await bare("show", ref + ":team.json"));

  // Act as a newer writer, without passing its data through the reader under test.
  const git = openRepository(remote);
  async function change(edit, otherFile = false) {
    const parent = await head(), state = await raw();
    edit(state);
    const blob = await git(["hash-object", "-w", "--stdin"], { input: JSON.stringify(state) });
    const entry = "100644 blob " + blob + "\t";
    const tree = await git(["mktree"], { input: entry + "team.json\n" + (otherFile ? entry + "settings.json\n" : "") });
    const commit = await git(["commit-tree", tree, "-p", parent, "-m", "A later client"]);
    await bare("update-ref", ref, commit, parent);
    return commit;
  }
  return { a, b, raw, change, head, bare };
}

function changeRelease(person, ref = "v99.0.0") {
  const [command, ...args] = startWords(RUNTHROUGH + "#" + ref);
  person.write(".mcp.json", JSON.stringify({ mcpServers: { runthrough: { command, args } } }));
}

test("unreadable settings stop a team write instead of erasing the pin check", async () => {
  const { b, head } = await teammates(), before = await head();
  const blocked = async () => {
    await refused(b.act("say", { text: "Do not send" }), /cannot read.*(?:\.mcp\.json|\.codex\/config\.toml).*check/i);
    assert.equal(await head(), before);
  };
  if (process.platform !== "win32") {
    const file = join(b.folder, ".mcp.json");
    if (process.getuid()) {
      changeRelease(b);
      chmodSync(file, 0);
      try { await blocked(); } finally { chmodSync(file, 0o600); unlinkSync(file); }
    }
    symlinkSync("missing-settings", file);
    try { await blocked(); } finally { unlinkSync(file); }
  }
  b.write(".codex", "Cannot read config.toml through a file");
  await blocked();
});

test("a bare session stops on a changed project commit during a retry, without running that commit", async () => {
  const { a, b, head } = await teammates();
  changeRelease(b, "a".repeat(40));
  const session = openSession(b.folder);
  await session.read();
  await a.act("say", { text: "Keep the winning commit" });
  const winner = await head();
  let attempts = 0;
  await refused(session.update(team => {
    if (++attempts === 2) changeRelease(b, "b".repeat(40));
    return { ...team, goal: "Do not save" };
  }, "Change the goal"), /version.*changed.*restart/i);
  assert.equal(attempts, 2);
  assert.equal(await head(), winner);
});

test("a bare board remembers a project commit without putting it in commands or accepting a different one", async t => {
  const { b, head } = await teammates(), before = await head();
  changeRelease(b, "a".repeat(40));
  const { server, url } = await serve(0, b.folder);
  t.after(() => server.close());
  for (const page of ["", "api/app"]) assert.ok(!(await (await fetch(url + page)).text()).includes("a".repeat(40)));
  changeRelease(b, "b".repeat(40));
  const answer = await (await fetch(url + "api/team", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Runthrough": "1", "X-Runthrough-Project": projectKey(b.folder) },
    body: JSON.stringify({ do: "say", text: "This must not be sent", reviewedBy: "Ben", to: "" }),
  })).json();
  assert.equal(answer.ok, false);
  assert.match(answer.problem, /version.*changed.*restart/i);
  assert.equal(await head(), before);
});

test("a release change during wait_for_team stops the read mark and tells the AI how to recover", async t => {
  const { a, b, raw } = await teammates();
  await a.plan({ tasks: [task("Ana", "a"), task("Ben", "b", ["T1"])] });
  await a.startTask("T1");
  process.env.RUNTHROUGH_REPOSITORY = b.folder;
  t.after(() => { delete process.env.RUNTHROUGH_REPOSITORY; });
  const { callTeamTool, WAIT } = await import("../scripts/mcp/team-tools.mjs?waiting");
  Object.assign(WAIT, { every: 50, limit: 10_000 });
  const waiting = callTeamTool("wait_for_team");
  changeRelease(b);
  await a.act("say", { text: "Please check the plan" });
  const reply = await waiting;
  assert.equal(reply.isError, true, reply.content[0].text);
  assert.match(reply.content[0].text, /different versions.*setup/is);
  assert.deepEqual((await raw()).messages.at(-1).seen, ["Ana"]);
});

test("a release change before a retried push leaves the other writer's commit untouched", async () => {
  const { a, b, head } = await teammates();
  await b.read();
  await a.act("say", { text: "Keep this message" });
  const winner = await head();
  let attempts = 0;
  await refused(b.update(team => {
    if (++attempts === 2) changeRelease(b);
    return { ...team, goal: "Do not save" };
  }, "Change the goal"), /different versions.*setup/is);
  assert.equal(attempts, 2);
  assert.equal(await head(), winner);
});

test("a status read marks the decision once without exposing or erasing optional fields", async t => {
  const { a, b, change, raw, bare } = await teammates();
  const dueAt = Date.now() + 3600_000;
  await a.act("due", { at: dueAt });
  await a.act("say", { text: "Use cents", decision: true });
  const extra = JSON.parse('{"__proto__":{"future":true},"constructor":1,"items":[false,null,{"future":"kept"}]}');
  await change(state => {
    state.future = extra;
    state.serial = JSON.rawJSON("1234567890123456789");
    state.people[1].future = "member";
    state.tasks[0].future = { name: "task" };
    state.tasks[0].workId = "invalid";
    state.messages.at(-1).future = ["decision"];
  });

  const { server, url } = await serve(0, b.folder);
  t.after(() => server.close());
  const view = await (await fetch(url + "api/team")).json();
  assert.equal(view.ok, true);
  assert.doesNotMatch(JSON.stringify(view), /future/);
  process.env.RUNTHROUGH_REPOSITORY = b.folder;
  t.after(() => { delete process.env.RUNTHROUGH_REPOSITORY; });
  const { callTeamTool } = await import("../scripts/mcp/team-tools.mjs");
  const first = await callTeamTool("team_status");
  assert.equal(first.isError, false);
  assert.match(first.content[0].text, /Use cents/);
  assert.doesNotMatch(first.content[0].text, /future/);
  const second = await callTeamTool("team_status"); // Waits for the read marks.
  assert.equal(second.isError, false);
  assert.doesNotMatch(second.content[0].text, /New messages from the team/);
  const saved = await raw();
  assert.deepEqual(saved.future, extra);
  assert.match(await bare("show", ref + ":team.json"), /"serial":\s*1234567890123456789/);
  assert.equal(saved.people[1].future, "member");
  assert.deepEqual(saved.tasks[0].future, { name: "task" });
  assert.equal("workId" in saved.tasks[0], false);
  assert.equal(saved.dueAt, dueAt);
  assert.equal(saved.messages.at(-1).decision, true);
  assert.deepEqual(saved.messages.at(-1).future, ["decision"]);
  assert.deepEqual(saved.messages.at(-1).seen, ["Ana", "Ben"]);
});

test("a stale write retries with the winner's fields, including deletions, through repeated starts and stops", async () => {
  const { a, b, change, raw } = await teammates();
  await a.act("say", { text: "In cents", decision: true });
  await change(state => {
    state.future = "before";
    state.tasks[0].retired = true;
  });
  const shown = inbox(await b.read(), "Ben");
  await change(state => {
    state.future = "after";
    delete state.tasks[0].retired;
    state.tasks[0].future = 7;
    state.messages[0].future = "keep";
  });
  let attempts = 0;
  await b.update(team => { attempts++; return markSeen(team, "Ben", shown); }, "Read messages");
  assert.ok(attempts >= 2);
  await refused(b.startTask("T1"), /Ana's task/);
  const first = await a.startTask("T1");
  await a.act("release", { task: "T1" });
  const next = await a.startTask("T1");
  assert.notEqual(first.task.workId, next.task.workId);
  await a.act("release", { task: "T1" });
  const dueAt = Date.now() + 7200_000;
  await Promise.all([a.act("due", { at: dueAt }), b.act("say", { text: "Ready" })]);
  const saved = await raw();
  assert.equal(saved.future, "after");
  assert.equal(saved.tasks[0].future, 7);
  assert.equal("retired" in saved.tasks[0], false);
  assert.equal(saved.tasks[0].workId, next.task.workId);
  assert.equal(saved.tasks[0].owner, "Ana");
  assert.equal(saved.tasks[0].state, "todo");
  assert.equal(saved.dueAt, dueAt);
  assert.equal(saved.messages.filter(m => m.text === "Ready").length, 1);
  assert.equal(saved.messages[0].future, "keep");
  assert.equal(saved.messages[0].decision, true);
  assert.deepEqual(saved.messages[0].seen, ["Ana", "Ben"]);
});

test("optional fields follow a renumbered message but do not follow a reused name or task number", async () => {
  const { a, b, change, raw } = await teammates();
  await a.act("say", { text: "Hi", to: "Ben" });
  await change(state => {
    state.people[1].extra = 1;
    state.tasks[0].extra = 2;
    Object.assign(state.messages[0], { extra: 3, number: 999999999, decision: true });
  });
  await a.act("say", { text: "Hello" });
  await a.plan({ tasks: [task("Ana", "other")] });
  await b.act("leave", { name: "Ben" });
  await b.act("join", { name: "Ben" });
  const saved = await raw();
  assert.equal(saved.tasks[0].id, "T1");
  assert.equal("extra" in saved.tasks[0], false);
  assert.equal("extra" in saved.people[1], false);
  assert.equal(saved.messages[0].number, 1);
  assert.equal("decision" in saved.messages[0], false); // A private message cannot be a decision.
  assert.equal(saved.messages[0].extra, 3);
  assert.equal("extra" in saved.messages[1], false);
});

for (const [reason, edit] of [
  ["a newer team format", state => { state.runthroughTeam = 2; }],
  ["an unknown task state", state => { state.tasks[0].state = "paused"; }],
  ["a team beyond the reader's limits", state => { state.people.push(...Array(7).fill({ name: "Pat" })); }],
]) {
  test(reason + " stops a stale writer and a fresh reader with recovery instructions", async () => {
    const { a, b, change, head } = await teammates();
    const latest = await change(edit);
    await refused(a.act("say", { text: "Do not save" }), /update Runthrough/i);
    await refused(b.read(), /update Runthrough/i);
    assert.equal(await head(), latest);
  });
}

test("a historic board without a deadline, decisions or work IDs keeps its tasks and messages", async () => {
  const { a, b, change, raw } = await teammates();
  await a.act("say", { text: "Water the plants" });
  await change(state => {
    delete state.dueAt;
    delete state.tasks[0].starters;
    state.tasks[0].note = "Keep this note";
    state.messages[0].optional = "keep this too";
  });
  const team = await b.read();
  assert.equal(team.dueAt, 0);
  await b.update(current => markSeen(current, "Ben", inbox(team, "Ben")), "Read messages");
  const saved = await raw();
  assert.equal(saved.tasks[0].note, "Keep this note");
  assert.equal(saved.tasks[0].owner, "Ana");
  assert.equal(saved.messages[0].text, "Water the plants");
  assert.deepEqual(saved.messages[0].seen, ["Ana", "Ben"]);
  assert.equal(saved.messages[0].optional, "keep this too");
});

test("a new state file beside team.json cannot disappear on the next save", async () => {
  const { a, change, head, bare } = await teammates();
  const latest = await change(() => {}, true);
  await refused(a.act("say", { text: "No write" }), /update Runthrough/i);
  assert.equal(await head(), latest);
  assert.equal(await bare("ls-tree", "--name-only", ref), "settings.json\nteam.json");
});

test("an optional field cannot make Git save a file larger than it can read", async () => {
  const state = readState('{"runthroughTeam":1,"people":[],"tasks":[],"messages":[],"extra":"é"}');
  const size = Buffer.byteLength(writeState(state));
  assert.equal(Buffer.byteLength(writeState(state, size)), size);
  assert.throws(() => writeState(state, size - 1), /too large/i);
});

test("a changed type is unsupported, including a private audience that would otherwise become public", async () => {
  const { a, b, raw, change, head } = await teammates();
  await a.act("say", { text: "Just for Ben", to: "Ben" });
  const before = await raw();
  for (const edit of [
    state => { state.dueAt = "2030-01-01"; },
    state => { state.people[0].agent = { name: "AI" }; },
    state => { state.tasks[0].starters = [{ name: "Ana" }]; },
    state => { state.tasks[0].workId = 42; },
    state => { state.messages[0].seen = { Ana: true }; },
    state => { state.messages[0].decision = "final"; },
    state => { state.messages[0].to = ["Ben"]; },
  ]) {
    const state = structuredClone(before);
    edit(state);
    assert.throws(() => readState(JSON.stringify(state)), /update Runthrough/i, String(edit));
  }
  const latest = await change(state => { state.messages[0].to = ["Ben"]; });
  await refused(b.act("say", { text: "No write" }), /update Runthrough/i);
  assert.equal(await head(), latest);
  assert.deepEqual((await raw()).messages[0].to, ["Ben"]);
});
