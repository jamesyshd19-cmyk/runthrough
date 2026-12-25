// How much comes from GitHub when a teammate changes the project: only the change, and never the whole history again.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { explain, openProject, openRepository } from "../scripts/team/git.mjs";
import { openSession } from "../scripts/team/session.mjs";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-small-")));
Object.assign(process.env, { HOME: root, GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
// Git tidies its files after a fetch, and then an object is there twice for a moment. That would change the counts.
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[maintenance]\n auto = false\n[gc]\n auto = 0\n");
after(() => rm(root, { recursive: true, force: true, maxRetries: 10 }));

/** The commit for the next start comes after the answer, so that nobody waits for it. */
async function until(check, message) {
  for (let time = 0; time < 200; time += 1) {
    try { return check(); } catch { await delay(25); }
  }
  assert.fail(message);
}

/** Ana and Ben share a project with some history. `count` gives the objects that came to Ana, also the ones that were there already. `options` are for the copy of Ana. */
async function team(name, ...options) {
  const at = (folder) => join(root, name, folder), git = (folder, ...args) => execFileSync("git", args, { cwd: folder, stdio: "pipe", encoding: "utf8" });
  git(root, "init", "-q", "--bare", at("hub.git"));
  git(at("hub.git"), "config", "uploadpack.allowFilter", "true"); // As on GitHub.
  git(root, "clone", "-q", ...options, pathToFileURL(at("hub.git")).href, at("ana"));
  git(root, "clone", "-q", at("hub.git"), at("ben"));
  git(at("ana"), "commit", "-qm", "First", "--allow-empty");
  git(at("ana"), "push", "-q", "origin", "HEAD:main");
  git(at("ana"), "config", "fetch.unpackLimit", "1"); // Each question keeps its own pack, also with objects that are here already.
  const ben = openSession(at("ben")), say = (text) => ben.act("say", { text });
  await ben.act("join", { name: "Ben" });
  for (let time = 0; time < 5; time += 1) await say(`Message ${time}`);
  const count = () => Number(/^in-pack: (\d+)$/m.exec(git(at("ana"), "count-objects", "-v"))[1]);
  /** A program that starts in the folder of Ana. `questions` has what it asks GitHub. */
  const open = () => {
    const real = openRepository(at("ana")), questions = [];
    const project = openProject(Object.assign((args, options) => { if (["ls-remote", "fetch"].includes(args[0])) questions.push(args[0]); return real(args, options); }, { troubles: 0 }));
    return { questions, read: async () => (await project.read()).messages.at(-1).text };
  };
  return { folder: at("ana"), git: (...args) => git(at("ana"), ...args), say, count, open };
}

test("a change of a teammate brings only this change, also to a program that starts later", async () => {
  const { git, say, count, open } = await team("change");
  const ana = open();
  await ana.read();
  let had = count();
  assert.ok(had >= 18, `${had} objects are the whole history`);
  await say("News");
  assert.equal(await ana.read(), "News");
  assert.ok(count() - had <= 4, `${count() - had} objects`); // One commit, one folder and one file. Git can add the file from before.
  // The next chat of Ana, after more news.
  await until(() => git("rev-parse", "RUNTHROUGH_HEAD^{commit}"), "The folder does not keep the commit");
  had = count();
  await say("More news");
  const next = open();
  assert.equal(await next.read(), "More news");
  assert.ok(count() - had <= 4, `${count() - had} objects`);
  assert.deepEqual(next.questions.sort(), ["fetch", "ls-remote"]);
  // The commit is no branch and no tag, so nobody sees it.
  assert.doesNotMatch(git("log", "--all", "--format=%an"), /Runthrough/);
  assert.doesNotMatch(git("for-each-ref"), /RUNTHROUGH/);
});

test("a copy that gets its files later brings only the change too", async () => {
  const { say, count, open } = await team("partial", "--filter=blob:none");
  const ana = open();
  await ana.read();
  for (const text of ["News", "More news"]) {
    const had = count();
    await say(text);
    assert.equal(await ana.read(), text);
    assert.ok(count() - had <= 4, `${count() - had} objects`);
  }
});

test("a lock that an old Git command left has its name in the answer", () => {
  const text = (path) => explain({}, `fatal: Unable to create '${path}': File exists.\n\nAnother git process seems to be running in this repository, or the lock file may be stale\n`);
  assert.match(text("/Users/ana/plants/.git/shallow.lock"), /^Git could not do this: another Git command works in this folder, or an old one stopped in the middle\. [^]*delete this file: \.git\/shallow\.lock$/);
  assert.match(text("C:/Users/o'brien/worktrees/plants/.git/refs/remotes/origin/main.lock"), /delete this file: \.git\/refs\/remotes\/origin\/main\.lock$/);
  // Only a complete name. With half of one, somebody could delete the wrong file.
  for (const path of [`/plants/.git/refs/heads/${"long-".repeat(50)}name.lock`, "/plants/.git/refs/heads/a\u001b[2Kb.lock", "/plants/other.lock"]) assert.doesNotMatch(text(path), /delete/, path);
});

test("after somebody cleaned the folder, the project still comes", async () => {
  const { git, say, open } = await team("cleaned");
  const ana = open();
  await ana.read();
  await until(() => git("rev-parse", "RUNTHROUGH_HEAD^{commit}"), "The folder does not keep the commit");
  git("reflog", "expire", "--expire=now", "--all");
  git("gc", "--quiet", "--prune=now");
  await say("News");
  assert.equal(await ana.read(), "News"); // This one still knows the number.
  git("gc", "--quiet", "--prune=now");
  await say("More news");
  assert.equal(await open().read(), "More news");
  git("fsck", "--connectivity-only"); // Git itself has no problem with the folder.
});

test("a program that runs while somebody cleans the folder can still save", async () => {
  const { folder, git, open } = await team("saved");
  const ana = openSession(folder);
  await ana.act("join", { name: "Ana" });
  git("reflog", "expire", "--expire=now", "--all");
  git("gc", "--quiet", "--prune=now"); // GitHub has nothing new, so no question brings the commit back.
  await ana.act("say", { text: "After it" });
  assert.equal(await open().read(), "After it");
  assert.equal((await ana.view()).team.messages.length, 6); // Nothing is there two times, and nothing is lost.
});
