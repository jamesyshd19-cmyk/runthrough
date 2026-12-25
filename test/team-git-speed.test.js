// How the team tools ask GitHub: together where no question needs the answer of another one, and not more often than before.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TeamError } from "../src/team.js";
import { openProject, openRepository } from "../scripts/team/git.mjs";
import { openSession } from "../scripts/team/session.mjs";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-speed-")));
Object.assign(process.env, { HOME: root, GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n");
after(() => rm(root, { recursive: true, force: true, maxRetries: 10 }));

/** Ana reads the project through a Git that writes down its questions. Then Ben changes the project, and a minute goes by. */
async function later(t, name, change = (run) => run()) {
  const at = (folder) => join(root, name, folder), git = (folder, ...args) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
  git(root, "init", "-q", "--bare", at("hub.git"));
  for (const folder of ["ana", "ben"]) git(root, "clone", "-q", at("hub.git"), at(folder));
  git(at("ana"), "commit", "-qm", "First", "--allow-empty");
  git(at("ana"), "push", "-q", "origin", "HEAD:main");
  const ben = openSession(at("ben")), real = openRepository(at("ana")), events = [];
  await ben.act("join", { name: "Ben" });
  const project = openProject(Object.assign(async (args, options) => {
    const verb = args[0];
    if (!["ls-remote", "fetch"].includes(verb)) return real(args, options);
    events.push(verb);
    try { return await change(() => real(args, options), verb, events); } finally { events.push(`${verb} ends`); }
  }, { troubles: 0 }));
  await project.read();
  events.length = 0;
  await ben.act("say", { text: "News" });
  const now = Date.now;
  Date.now = () => now() + 60_000;
  t.after(() => { Date.now = now; });
  return { project, events, isNew: (team) => team.messages.at(-1).text === "News" };
}

test("after some time, the number of the project and the project come together", async (t) => {
  const { project, events, isNew } = await later(t, "together");
  assert.ok(isNew(await project.read()));
  assert.deepEqual(events.slice(0, 2).sort(), ["fetch", "ls-remote"]); // Both start before one ends.
  const questions = () => events.filter((event) => !event.endsWith("ends")); // The project can be here a moment before its question ends.
  assert.equal(questions().length, 2);
  // A moment later, one small question is enough.
  events.length = 0;
  await project.read();
  assert.deepEqual(questions(), ["ls-remote"]);
});

test("an early question that brings nothing does not stop the usual way", async (t) => {
  let isLate = false;
  const { project, events, isNew } = await later(t, "nothing", (run, verb, events) => {
    if (isLate && verb === "fetch" && events.filter((event) => event === "fetch").length === 1) throw new TeamError("Git could not do this: a lock");
    return run();
  });
  isLate = true;
  assert.ok(isNew(await project.read()));
  assert.equal(events.filter((event) => event === "fetch").length, 2);
});

test("a project that is on this computer already does not wait for the early question", { timeout: 20_000 }, async (t) => {
  let isSlow = false, end = () => {};
  const { project, isNew } = await later(t, "there", (run, verb) => (isSlow && verb === "fetch" ? new Promise((done) => { end = done; }) : run()));
  execFileSync("git", ["fetch", "-q", "--no-write-fetch-head", "origin", "refs/runthrough/state"], { cwd: join(root, "there", "ana") }); // The page and the assistant use the same folder.
  isSlow = true;
  assert.ok(isNew(await project.read())); // The early question has no answer yet.
  end("");
});

test("without a connection, nobody waits for a second try", async (t) => {
  let isGone = false;
  const { project, events } = await later(t, "gone", (run, verb) => {
    if (isGone && verb === "fetch") throw new TeamError("GitHub did not answer in 30 seconds.");
    return run();
  });
  isGone = true;
  await assert.rejects(project.read(), /did not answer/);
  assert.equal(events.filter((event) => event === "fetch").length, 1);
});
