// The rules of a task, and strange repositories. The last tests count the Git processes, so they stand alone.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { explain, openBranches, openRepository } from "../scripts/team/git.mjs";
import { projectKey, serve } from "../scripts/serve.mjs";
import { openSession } from "../scripts/team/session.mjs";
import { findTask, finish, seenTask, start, TeamError } from "../src/team.js";
import { begin, gitAt, home, person, ref, refused, repo, T1, task } from "./git-team.js";

describe("Team Git sessions: tasks and repositories", { concurrency: 3 }, () => {
  test("to merge the earlier work is no work of this task, and a hand-made merge counts only if it is new", async () => {
    const { a } = await repo();
    const lines = (one, five, three = "3") => `${one}\n2\n${three}\n4\n${five}\n`;
    await a.commit("base", lines("1", "5"));
    const work = (branch, ...earlier) => openBranches(openRepository(a.folder)).pushedWork({ branch, files: [] }, earlier.map((commit) => ({ commit })));
    const from = async (branch, start, ...changes) => {
      await a.git("switch", "-qc", branch, start);
      let commit = "";
      for (const text of changes) commit = await a.commit("base", text);
      return commit;
    };
    const one = await from("t1", "main", lines("Ana", "5"));
    const two = await from("t2", "main", lines("1", "5", "Ben"));
    await a.git("switch", "-q", "main");
    await a.commit("base", lines("1", "Cleo"));

    // Three changes of one file come together without a conflict.
    await a.git("switch", "-qc", "t3", "main");
    await a.git("merge", "-q", "--no-edit", "t1");
    await a.git("merge", "-q", "--no-edit", "t2");
    assert.equal(await a.git("show", "HEAD:base"), lines("Ana", "Cleo", "Ben").trimEnd());
    await a.git("push", "-q", "origin", "main", "t1", "t2", "t3");
    await refused(work("t3", one, two), /no new work/);
    await a.commit("c");
    await a.git("push", "-q", "origin", "t3");
    assert.deepEqual((await work("t3", one, two)).files, ["c"]);

    // Main changes the line of Ana, and the person decides by hand.
    await a.git("switch", "-q", "main");
    await a.commit("base", lines("Main", "Cleo"));
    for (const [branch, line, files] of [["hers", "Ana", ["d"]], ["both", "Ana and Main", ["base", "d"]]]) {
      await a.git("switch", "-qc", branch, "main");
      await assert.rejects(a.git("merge", "-q", "--no-edit", "t1"));
      a.write("base", line === "Ana" ? await a.git("show", "t1:base") + "\n" : lines(line, "Cleo"));
      await a.git("commit", "-qam", "Merge");
      await a.commit("d");
      await a.git("push", "-q", "origin", "main", branch);
      assert.deepEqual((await work(branch, one)).files, files);
    }

    // There, back, and there again. To put it back a second time is no work.
    const put = await from("p1", "t1", lines("Put", "5"));
    const back = await from("p2", "p1", lines("1", "5"));
    await from("p3", "p2", lines("Put", "5"));
    await from("p4", "p2", "oops", lines("1", "5"));
    await a.git("push", "-q", "origin", "p1", "p2", "p3", "p4");
    assert.deepEqual((await work("p3", one, put, back)).files, ["base"]);
    await refused(work("p4", one, put, back), /no new work/);

    // Git before 2.38 cannot make a version for a look. It decides for each file, and says so when it cannot.
    const git = openRepository(a.folder);
    const old = (args, options) => args[0] === "merge-tree" ? Promise.reject(new TeamError("usage: git merge-tree")) : git(args, options);
    const oldWork = (branch, ...earlier) => openBranches(old).pushedWork({ branch, files: [] }, earlier.map((commit) => ({ commit })));
    assert.deepEqual((await oldWork("hers", one)).files, ["d"]);
    await refused(oldWork("both", one), /too old to check base.*Git 2\.38/);
    assert.deepEqual((await oldWork("p3", one, put, back)).files, ["base"]);
    await refused(oldWork("p4", one, put, back), /no new work/);
    // Main has other work, and only the earlier task changed this file.
    await a.git("switch", "-qc", "one-side", "main~3");
    const three = await a.commit("e", "Ana");
    await a.git("switch", "-qc", "two-sides", "main");
    await a.git("merge", "-q", "--no-edit", "one-side");
    await a.git("push", "-q", "origin", "one-side", "two-sides");
    await refused(oldWork("two-sides", three), /no new work/);
    await a.git("rm", "-q", "e");
    await a.git("commit", "-qm", "Put back");
    await a.git("push", "-q", "origin", "two-sides");
    assert.deepEqual((await oldWork("two-sides", three)).files, ["e"]);
    assert.deepEqual((await work("two-sides", three)).files, ["e"]);
  });

  test("a task that changes hands or opens again takes its reason and its code along", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a")]);
    await a.commit("a", "half of it");
    await a.git("push", "origin", branch);
    const news = async (name) => (await a.read()).messages.filter((m) => m.to === name).map((m) => [m.from, m.task, m.text]);

    // The laptop of Ana is gone.
    await b.act("release", { task: "T1", note: "Half is on the branch." });
    await b.act("hand", { task: "T1", to: "Ben" });
    const save = "\nIf you have work on T1 that is not on GitHub, save it now: open the Build page, and then T1 on it. It shows how, also without an AI.";
    assert.deepEqual(await news("Ana"), [["Ben", "T1", `T1 is not in progress any more. Half is on the branch.${save}`], ["Ben", "T1", `Ben has T1 now. Do not work on it any more.${save}`]]);
    assert.deepEqual(await news("Ben"), []); // Ben did it himself.
    const started = await b.startTask();
    assert.equal(started.task.note, "Half is on the branch.");
    await b.follow(started.commands);
    assert.equal(await b.git("show", "HEAD:a"), "half of it");
    await b.commit("a", "all of it");
    await b.git("push", "origin", branch);
    await b.finishTask({ note: "Done" });
    assert.equal((await a.view()).main, "");

    // Somebody squashes it, and other work follows in the same file.
    await a.git("fetch", "-q");
    await a.git("switch", "-q", "main");
    await a.git("merge", "--squash", "origin/" + branch);
    await a.git("commit", "-qm", "Squash");
    await a.git("push", "origin", "main");
    const { merged, main } = await a.view();
    assert.deepEqual([merged, main], [["T1"], "main"]);
    await a.act("reopen", { task: "T1", note: "It has a typing mistake." });
    assert.deepEqual((await news("Ben")).at(-1), ["Ana", "T1", "T1 is open again. It has a typing mistake."]);
    const again = await b.startTask();
    assert.equal(again.task.note, "It has a typing mistake.");
    assert.deepEqual(again.commands, ["git fetch origin", `git switch ${branch}`, "git merge --no-edit origin/main"]);
    await b.follow(again.commands);
    await b.commit("a", "all of it, repaired");
    await b.git("push", "origin", branch);
    await b.finishTask({ note: "Repaired" });
    await a.git("fetch", "-q");
    await a.git("merge", "--no-edit", "origin/" + branch); // No conflict with its own first work.
    assert.equal(await a.git("show", "HEAD:a"), "all of it, repaired");
    await a.git("push", "origin", "main");

    // Ana still has her old copy of the branch. She gets the work of Ben too. A third person gives her the task.
    const c = await clone("Cleo");
    await c.act("join", { name: "Cleo" });
    await c.act("reopen", { task: "T1", note: "" });
    await c.act("hand", { task: "T1", to: "Ana", note: "Ben is ill." });
    assert.deepEqual([(await news("Ana")).at(-1), (await news("Ben")).at(-1)],
      [["Cleo", "T1", "You have T1 now: Build a. Ben is ill."], ["Cleo", "T1", `Ana has T1 now. Do not work on it any more. Ben is ill.${save}`]]);
    const back = await a.startTask();
    assert.equal(back.task.note, "Ben is ill.");
    assert.deepEqual(back.commands.slice(0, 3), ["git fetch origin", `git switch ${branch}`, `git merge --no-edit origin/${branch}`]);
    await a.follow(back.commands);
    assert.equal(await a.git("show", "HEAD:a"), "all of it, repaired");
  });

  test("four writers retain every join, message and handoff", async () => {
    const { a, clone } = await repo();
    const names = ["Ana", "Ben", "Cleo", "Dan"];
    const people = [a, ...await Promise.all(names.slice(1).map((name) => clone(name)))];
    await Promise.all(people.map((p, i) => p.act("join", { name: names[i] })));
    assert.deepEqual((await a.read()).people.map((p) => p.name).sort(), names);
    await a.plan({ tasks: names.map((name) => task("Ana", name)) });
    await Promise.all(people.map((p, i) => p.act("say", { text: "Hi " + names[i] })));
    const owners = ["Dan", "Cleo", "Ben", "Dan"];
    await Promise.all(people.map((p, i) => p.act("hand", { task: "T" + (i + 1), to: owners[i] })));
    const team = await people[3].read();
    assert.deepEqual(team.tasks.map((t) => t.owner), owners);
    // Four greetings, and one message for each other person who loses or gets a task.
    assert.deepEqual(team.messages.map((m) => m.number), Array.from({ length: 10 }, (_, i) => i + 1));
    assert.deepEqual(team.messages.filter((m) => m.text.startsWith("Hi ")).map((m) => [m.from, m.text]).sort(), names.map((n) => [n, "Hi " + n]));
  });

  test("a successful push with a lost reply records one message", async () => {
    const { a, clone, bare } = await repo();
    await a.act("join", { name: "Ana" });
    await a.onPush("drop-reply");
    await a.act("say", { text: "once" });
    assert.ok(existsSync(join(a.folder, ".git/reply-dropped")));
    assert.equal(await bare("rev-list", "--count", ref), "2");
    assert.deepEqual((await (await clone("reader")).read()).messages.map((m) => m.text), ["once"]);
  });

  test("wrong folder, no remote and empty remote give actionable errors", async () => {
    const { a, root } = await repo(true);
    await refused(openSession(root).view(), /not a Git repository/i);
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a")] });
    await refused(a.startTask(), /empty|first commit/i);
    assert.equal((await a.read()).tasks[0].state, "todo");
    await a.git("remote", "remove", "origin");
    await refused(openSession(a.folder).view(), /push|remote/i);
  });

  test("nobody becomes another person by mistake, and a second computer can say who it is", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await a.act("join", { name: "Ana", agent: "Claude Code" });
    await assert.rejects(b.act("join", { name: "ana", agent: "Codex" }), (error) => error instanceof TeamError && error.code === "name-taken" && /^Ana is in the team already/.test(error.message));
    assert.deepEqual((await a.read()).people, [{ name: "Ana", agent: "Claude Code" }]);
    assert.equal((await b.view()).me, "");
    // The same copy joins again without a question, and that changes the AI.
    assert.deepEqual((await a.act("join", { name: "Ana", agent: "Codex" })).people, [{ name: "Ana", agent: "Codex" }]);
    await b.act("join", { name: "Ana", agent: "Claude Code", again: true });
    assert.equal((await b.view()).me, "Ana");
    await b.act("join", { name: "Ana", agent: "Codex" }); // Now this copy has the name, too.
  });

  test("two people who choose the same name at the same moment do not become one", async () => {
    const { a, clone } = await repo();
    const people = [a, await clone("Ben")];
    const results = await Promise.allSettled(people.map((p) => p.act("join", { name: "Sam" })));
    assert.deepEqual(results.map((result) => result.reason?.code ?? "joined").sort(), ["joined", "name-taken"]);
  });

  test("a repository without files says so before the first task, and only until the first commit", async () => {
    const { a, remote, root } = await repo(true);
    assert.equal((await a.view()).empty, true);
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a")] });
    assert.equal((await a.view()).empty, true);
    // Somebody adds a README on GitHub. This copy still has no commit.
    await gitAt(root)("clone", "-q", pathToFileURL(remote).href, "github");
    const github = person(join(root, "github"));
    await github.commit("README.md");
    await github.git("push", "-q", "origin", "HEAD:main");
    assert.equal((await a.view()).empty, false);
    await a.follow((await a.startTask()).commands);
    assert.ok(existsSync(join(a.folder, "README.md")));
  });

  test("server rejects the push and the previous project survives", async () => {
    const { a, remote } = await repo();
    const before = await a.act("join", { name: "Ana" });
    writeFileSync(join(remote, "hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await refused(a.act("say", { text: "lost" }), /push|refus|reject|denied/i);
    assert.deepEqual(await a.read(), before);
  });

  test("a remote branch deleted after a push cannot be finished from a stale tracking ref", async () => {
    const { a, clone } = await repo();
    const branch = await begin(a);
    await a.commit("a");
    await a.git("push", "origin", branch);
    await (await clone("other")).git("push", "origin", "--delete", branch);
    await refused(a.finishTask({}), /branch|push|GitHub/i);
    assert.equal((await a.read()).tasks[0].state, "doing");
  });

  test("finish requires all local commits and the earlier task's code", async () => {
    const { a } = await repo();
    const branch = await begin(a, [task("Ana", "a"), task("Ana", "b", ["T1"])]);
    await a.commit("a");
    await a.git("push", "origin", branch);
    await a.commit("a", "more");
    await refused(a.finishTask({}), /commit.*(GitHub|push)/i);
    await a.git("push", "origin", branch);
    await a.finishTask({});
    const next = await a.startTask();
    await a.git("switch", "-c", next.task.branch, "main");
    await a.commit("b");
    await a.git("push", "origin", next.task.branch);
    await refused(a.finishTask({}), /T1/);
  });

  test("a rename out of Ben's file still changes it", async () => {
    const { a, clone } = await repo();
    await (await clone("Ben")).act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a"), task("Ben", "base")]);
    await a.git("mv", "base", "a");
    await a.git("commit", "-qm", "Move");
    await a.git("push", "origin", branch);
    await refused(a.finishTask({}), /base.*Ben/);
  });

  test("changes made only in a merge commit still count against file ownership", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a"), task("Ben", "base")]);
    await a.commit("a");
    await b.commit("other");
    await b.git("push", "origin", "main");
    await a.git("fetch", "origin");
    await a.git("merge", "--no-commit", "origin/main");
    await a.commit("base", "edited during merge");
    await a.git("push", "origin", branch);
    await refused(a.finishTask({}), /base.*Ben/);
  });

  test("reports exact file names including spaces, quotes and non-ASCII letters", async () => {
    const { a } = await repo();
    const branch = await begin(a);
    // Windows has no file names with a double quote.
    const file = process.platform === "win32" ? "東京 Sam's work.js" : `東京 "Sam's" work.js`;
    await a.commit(file);
    await a.git("push", "origin", branch);
    assert.deepEqual((await a.finishTask({})).unplanned, [file]);
  });

  test("names the planned files that the branch does not have", async () => {
    const { a } = await repo();
    const branch = await begin(a, [{ ...task("Ana", "data"), files: ["ideas", ".gitignore", "pages/", "src/"] }]);
    mkdirSync(join(a.folder, "src"));
    await a.commit("src/start.js");
    await a.commit("ideas");
    await a.git("push", "origin", branch);
    // An AI can start in a folder of the project. The answer is the same there.
    assert.deepEqual((await person(join(a.folder, "src")).finishTask({})).absent, [".gitignore", "pages/"]);
  });

  test("a linked worktree keeps its branch, index, files, tags and local hooks", async () => {
    const { root, a, bare } = await repo();
    const folder = join(root, "linked worktree");
    await a.git("worktree", "add", "-qb", "private", folder);
    const w = person(folder);
    w.write("base", "staged");
    await w.git("add", "base");
    w.write("base", "unstaged");
    w.write("notes", "personal");
    const hooks = join(root, "custom hooks");
    mkdirSync(hooks);
    for (const hook of ["pre-push", "pre-commit", "post-checkout", "commit-msg"]) {
      writeFileSync(join(hooks, hook), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
    for (const [key, value] of Object.entries({
      "push.default": "nothing", "push.followTags": "true", "commit.gpgsign": "true",
      "fetch.prune": "true", "core.hooksPath": hooks,
    })) await w.git("config", key, value);
    await w.act("join", { name: "Ana" });
    // A reachable annotated tag would leak to the remote with push.followTags.
    await w.git("tag", "-a", "private", "-m", "Local only", await bare("rev-parse", ref));
    const snapshot = async () => Promise.all([
      w.git("symbolic-ref", "HEAD"), w.git("rev-parse", "HEAD"), w.git("ls-files", "--stage"),
      ...["base", "notes"].map((name) => readFileSync(join(folder, name), "utf8")),
    ]);
    const before = await snapshot();
    await w.plan({ tasks: [task("Ana", "a")] });
    await w.startTask();
    await w.finishTask({ withoutCode: true });
    assert.equal((await w.view()).team.tasks[0].state, "done");
    assert.deepEqual(await snapshot(), before);
    assert.equal(await bare("tag"), "");
    assert.equal(await bare("branch", "--format=%(refname:short)"), "main");
  });

  test("a shallow single-branch clone can finish its pushed task", async () => {
    const { a, clone } = await repo();
    await a.commit("base", "second revision");
    await a.git("push", "origin", "main");
    const b = await clone("shallow", "--depth=1");
    assert.equal(await b.git("rev-parse", "--is-shallow-repository"), "true");
    const branch = await begin(b);
    const commit = await b.commit("a");
    await b.git("push", "-u", "origin", branch);
    assert.equal((await b.finishTask({})).task.commit, commit);
  });

  test("invalid shared JSON stops reads and updates without running its text", async () => {
    const { a, bare, clone } = await repo();
    const b = await clone("reader");
    for (const garbage of ["$(touch ran)", JSON.stringify({ runthroughTeam: 1, people: [], messages: [],
      tasks: [{ ...task("Ana", "a"), id: ";touch ran" }] })]) {
      const commit = await a.commit("team.json", garbage);
      await a.git("push", "origin", "HEAD:" + ref);
      await refused(b.view(), /shared project|cannot be read/i);
      await refused(b.act("join", { name: "Ben" }), /shared project|cannot be read/i);
      assert.equal(await bare("rev-parse", ref), commit);
      assert.equal(existsSync(join(b.folder, "ran")), false);
    }
  });

  test("the guide identifies the unreadable plan without changing its history", async () => {
    const { a, bare, clone } = await repo();
    const b = await clone("Ben");
    await begin(a);
    const good = await a.read();
    // As Runthrough writes it: on top of the last version, and here with a wrong number for the task.
    await b.git("fetch", "-q", "origin", ref);
    await b.git("switch", "-q", "--detach", "FETCH_HEAD");
    b.write("team.json", JSON.stringify({ ...good, tasks: [{ ...good.tasks[0], id: "bad id" }] }));
    await b.git("commit", "-qam", "By hand");
    await b.git("push", "-q", "origin", "HEAD:" + ref);
    await refused(a.view(), /cannot be read/);
    const row = readFileSync(new URL("../docs/build-together.md", import.meta.url), "utf8").split("\n").find((text) => text.includes("cannot be read"));
    const lines = [...row.matchAll(/`git ([^`]+)`/g)].map(([, line]) => line.split(" "));
    assert.deepEqual(lines, [["ls-remote", "origin", ref]]);
    const current = await bare("rev-parse", ref);
    assert.equal(await a.git(...lines[0]), `${current}\t${ref}`);
    assert.equal(await bare("rev-parse", ref), current);
  });

  test("a task with work on GitHub that is not merged cannot end without code", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a, [task("Ana", "a"), task("Ben", "b"), { ...task("Ana", "c"), needs: ["T1"] }]);
    // The branch without new work is no reason.
    await a.git("push", "-q", "origin", T1);
    await a.commit("a", "Ana's code");
    await a.commit("b", "of Ben");
    await refused(a.finishTask({ withoutCode: true }), /^The branch t1-build-a on this computer has work that the team would not get: a, b\. Run: git push -u origin t1-build-a\n/);
    await a.git("push", "-q", "origin", T1);
    await refused(a.finishTask({ withoutCode: true }), /^The branch t1-build-a on GitHub has work that is not in the main branch: a, b\. Finish T1 without withoutCode/);
    assert.equal((await a.read()).tasks[0].state, "doing");
    // The person decides that nobody needs it, and deletes the branch on GitHub.
    await b.git("push", "-q", "origin", "--delete", T1);
    assert.equal((await a.finishTask({ withoutCode: true })).task.state, "done");
  });
});

test("a project that is only half there yet is not an unreadable one", async () => {
  const { a, clone, bare } = await repo();
  const b = await clone("second");
  await a.act("join", { name: "Ana" });
  // Git writes the commit first and its file later. The page can look between the two, while the assistant gets the project.
  const commit = await bare("rev-parse", ref);
  writeFileSync(join(b.folder, "half"), await bare("cat-file", "commit", commit) + "\n");
  assert.equal(await b.git("hash-object", "-t", "commit", "-w", "half"), commit);
  assert.deepEqual((await b.read()).people.map(({ name }) => name), ["Ana"]);
});

test("a person who looks after a merge sees it at once", async (t) => {
  const { a } = await repo();
  await a.act("join", { name: "Ana" });
  await a.plan({ tasks: [task("Ana", "a")] });
  const { commands, task: { branch } } = await a.startTask("T1");
  await a.follow(commands);
  await a.commit("a");
  await a.git("push", "-q", "origin", branch);
  await a.finishTask({ task: "T1", note: "Ready." });
  const { server, url } = await serve(0, a.folder);
  t.after(() => server.close());
  const merged = async (more = "", headers = {}) => (await (await fetch(`${url}api/team${more}`, { headers })).json()).merged;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); // The clock stands still, so a slow computer does not lose the short memory.
  assert.deepEqual(await merged(), []);
  await a.git("push", "-q", "origin", `${branch}:main`);
  assert.deepEqual(await merged(), []); // The checks in the background get a short memory.
  assert.deepEqual(await merged("?now", { "Sec-Fetch-Site": "same-origin" }), ["T1"]); // Our own page.
});

/** The answer of `work`, and the commands of the Git processes that Runthrough started for it. */
async function traced(work) {
  const folder = mkdtempSync(join(home, "trace "));
  process.env.GIT_TRACE2_EVENT = folder;
  const answer = await Promise.resolve(work()).finally(() => { delete process.env.GIT_TRACE2_EVENT; });
  const starts = readdirSync(folder).flatMap((file) => readFileSync(join(folder, file), "utf8").split("\n")).filter((row) => row.includes('"event":"start"')).map((row) => JSON.parse(row));
  return { answer, runs: starts.filter(({ sid }) => !sid.includes("/")).map(({ argv }) => argv.join(" ")) }; // Git starts more of its own.
}
const asksGitHub = (runs) => runs.filter((run) => / (ls-remote|fetch|push) /.test(run)).map((run) => / (ls-remote|fetch|push) /.exec(run)[1]).sort();

// This test and the next ones stand alone, because each Git process of this file goes into the count.
test("a look without news on GitHub starts only a few Git processes, also with many finished tasks", async () => {
  const { a, clone, bare } = await repo();
  const names = ["a", "b", "c", "d"];
  await a.act("join", { name: "Ana" });
  await a.plan({ tasks: names.map((name) => task("Ana", name)) });
  for (const name of names) {
    const { commands, task: { id, branch } } = await a.startTask();
    await a.follow(commands);
    await a.commit(name);
    await a.git("push", "-q", "origin", branch);
    await a.finishTask({ task: id });
  }
  const look = async () => {
    const { answer, runs } = await traced(() => a.view());
    return { merged: answer.merged, runs };
  };
  await look();
  const { merged, runs } = await look();
  assert.deepEqual(merged, []);
  assert.ok(runs.length > 0 && runs.length <= 12, `${runs.length} processes:\n${runs.join("\n")}`);
  assert.ok(runs.filter((run) => / (ls-remote|fetch|push) /.test(run)).length <= 3, runs.join("\n"));

  // The remembered "no" goes away as soon as something changes: the main branch, or only the name of the main branch.
  const { tasks } = await a.read();
  const b = await clone("Ben");
  await b.git("merge", "-q", "--squash", `origin/${tasks[0].branch}`);
  await b.git("commit", "-qm", "Squash");
  await b.git("push", "-q", "origin", "main");
  assert.deepEqual((await look()).merged, ["T1"]);
  await bare("symbolic-ref", "HEAD", `refs/heads/${tasks[2].branch}`);
  assert.deepEqual((await look()).merged, ["T1", "T2", "T3"]); // The work of one person stands on their earlier work.
});

/** Ana has T1 to T20 done, each on its own branch. The first ones are in the main branch, with a merge or a squash. T21 needs the last two. */
async function manyFinished() {
  const { a, clone, bare } = await repo();
  const git = a.git, names = Array.from({ length: 20 }, (_, index) => `f${index + 1}`);
  await a.act("join", { name: "Ana" });
  await a.plan({ tasks: [...names.map((name) => task("Ana", name)), task("Ana", "last", ["T19", "T20"])] });
  let team = await a.read();
  const branches = [];
  for (const [index, name] of names.entries()) {
    const id = `T${index + 1}`, from = Date.now() - 60_000;
    team = start(team, "Ana", id, from);
    const { branch } = findTask(team, id);
    await git("switch", "-qc", branch, "main");
    const commit = await a.commit(name);
    team = finish(team, "Ana", id, { note: "Ready", changed: [name], commit }, from);
    branches.push(branch);
    if (index >= 14) continue;
    await git("switch", "-q", "main");
    await git("merge", "-q", ...(index % 2 ? ["--squash", branch] : ["--no-ff", "--no-edit", branch]));
    if (index % 2) await git("commit", "-qm", `Squash ${id}`);
  }
  await git("push", "-q", "origin", "main", ...branches);
  await a.update(() => team, "Twenty finished tasks");
  return { a, clone, bare };
}

test("with twenty finished tasks, a start and an end need few Git processes and one look at GitHub", async (t) => {
  const { a } = await manyFinished();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); // The clock stands still, so a slow computer does not lose the short memory.
  await a.view(); // An assistant looks at the board first, and Runthrough remembers what it learns about commits.
  const begun = await traced(() => a.startTask("T21"));
  assert.ok(begun.runs.length <= 45, `${begun.runs.length} processes:\n${begun.runs.join("\n")}`);
  // T1 to T14 are in the main branch. The branches of T15 to T20 are not, and T21 gets all of them, in the order of the plan.
  const commits = (await a.read()).tasks.slice(14, 20).map(({ commit }) => `git merge --no-edit ${commit}`);
  assert.deepEqual(begun.answer.commands.slice(2), commits);
  await a.follow(begun.answer.commands);
  await a.commit("last");
  await a.git("push", "-q", "origin", begun.answer.task.branch);
  const ended = await traced(async () => {
    const { team, look, others, unplanned } = await a.finishTask({ task: "T21", note: "Ready." });
    return { strays: [others, unplanned], view: await a.view(team, { found: look }) };
  });
  assert.deepEqual(ended.answer.strays, [[], []]); // The branch has the files of six other tasks, but it did not change them itself.
  assert.deepEqual(ended.answer.view.merged, Array.from({ length: 14 }, (_, index) => `T${index + 1}`));
  // It was more than 500, when each finished task was compared with each other one.
  assert.ok(ended.runs.length <= 100, `${ended.runs.length} processes:\n${ended.runs.join("\n")}`);
  assert.deepEqual(asksGitHub(ended.runs), ["fetch", "ls-remote", "ls-remote", "push"]); // The project and the branches, one time each.
});

test("the own work of a task is the same, in whatever order Git names the finished branches", async () => {
  const { a } = await repo();
  const git = a.git, on = async (branch, from, ...files) => {
    await git("switch", "-qc", branch, from);
    for (const file of files) await a.commit(file, `${branch} ${file}\n`);
    return git("rev-parse", "HEAD");
  };
  // Two and three stand on one. All others change the same file, so a person has to choose.
  const one = await on("one", "main", "a", "both"), two = await on("two", "one", "b"), three = await on("three", "one", "c", "both"), four = await on("four", "main", "d", "both");
  await on("mine", "two");
  for (const other of [three, four]) await git("merge", "-q", "--no-edit", "-X", "ours", other);
  await a.commit("own");
  await git("push", "-q", "origin", "one", "two", "three", "four", "mine");
  const finished = Object.entries({ one, two, three, four }).map(([branch, commit], index) => ({ id: `T${index + 1}`, owner: "Ana", branch, commit }));
  const mine = { id: "T9", owner: "Ana", branch: "mine", files: ["own"] };
  /** The files of the task, and the versions that Runthrough put together for it. `turn` changes the order in the answer of Git. */
  async function look(turn, tasks) {
    const real = openRepository(a.folder), merges = [];
    const spy = Object.assign(async (args, options) => {
      if (args[0] === "merge-tree" && args.includes("--name-only") && args.at(-1) !== mine.commit) merges.push(args.at(-1));
      const answer = await real(args, options);
      return args.includes("--independent") ? turn(answer.split("\n")).join("\n") : answer;
    }, { troubles: 0 });
    return { files: (await openBranches(spy).pushedWork(mine, [], tasks)).files, merges };
  }
  const same = (rows) => rows, back = (rows) => rows.reverse();
  const first = await look(same, finished);
  assert.deepEqual(first.files, ["own"]);
  assert.deepEqual(first.merges, [three, four]); // On top of two, in the order of the tasks. One is inside two and three.
  assert.deepEqual(await look(back, finished), first);
  assert.deepEqual((await look(same, [...finished, ...finished])).files, ["own"]); // The same commit two times.
});

test("two looks at the same moment ask GitHub one time, and a slow old look never hides a newer one", async () => {
  const { a, bare } = await repo();
  await a.git("switch", "-qc", "t1-a");
  const commit = await a.commit("a"), tasks = [{ id: "T1", owner: "Ana", branch: "t1-a", commit }];
  await a.git("push", "-q", "origin", "t1-a");
  const real = openRepository(a.folder);
  let looks = 0, hold = null;
  const spy = Object.assign(async (args, options) => {
    const isLook = args.includes("--symref"), wait = hold;
    if (isLook) { looks += 1; hold = null; }
    const answer = await real(args, options);
    if (isLook) await wait;
    return answer;
  }, { troubles: 0 });
  const branches = openBranches(spy), recent = { maxAge: 20_000 };
  const both = await Promise.all([branches.merged(tasks), branches.merged(tasks, recent)]);
  assert.deepEqual([looks, ...both.map(({ commits }) => commits.size)], [1, 0, 0]);

  let go;
  hold = new Promise((resolve) => { go = resolve; });
  const old = branches.merged(tasks); // It has the answer from before the merge, and it gets no further.
  while (looks < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 1000)); // Its question to GitHub ended.
  await a.git("push", "-q", "origin", "t1-a:main");
  assert.equal((await branches.merged(tasks)).commits.size, 1);
  go();
  assert.equal((await old).commits.size, 0);
  assert.equal((await branches.merged(tasks, recent)).commits.size, 1);
  assert.equal(looks, 3);

  // The same for the name of the main branch: somebody gives the project another one while an old look still waits.
  hold = new Promise((resolve) => { go = resolve; });
  const slow = branches.merged(tasks);
  while (looks < 4) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await bare("branch", "stable", "main");
  await bare("symbolic-ref", "HEAD", "refs/heads/stable");
  await branches.merged(tasks);
  assert.equal(await branches.mainName(), "stable");
  go();
  await slow;
  assert.equal(await branches.mainName(), "stable");
});

test("the page looks at the branches one time for a message, and again after each other action", async (t) => {
  const { a, clone } = await repo();
  assert.equal(asksGitHub((await traced(() => a.view())).runs).includes("fetch"), false); // No task has a branch yet.
  await a.act("join", { name: "Ana" });
  await a.plan({ tasks: [task("Ana", "a"), task("Ana", "b")] });
  const { commands, task: { branch } } = await a.startTask("T1");
  await a.follow(commands);
  await a.commit("a");
  await a.git("push", "-q", "origin", branch);
  await a.finishTask({ task: "T1", note: "Ready." });
  await a.git("remote", "set-head", "origin", "main"); // As in a normal copy. Git before 2.48 does not do this at a fetch.
  // A new session, for example after a restart: the copy knows the branch and has the last plan, so all questions start together.
  const fresh = await traced(() => openSession(a.folder).view());
  assert.deepEqual(asksGitHub(fresh.runs), ["fetch", "fetch", "ls-remote", "ls-remote"]);

  const { server, url } = await serve(0, a.folder);
  t.after(() => server.close());
  const project = projectKey(a.folder), headers = { "X-Runthrough": "1", "X-Runthrough-Project": project, "Content-Type": "application/json" };
  const act = async (body) => (await fetch(`${url}api/team`, { method: "POST", headers, body: JSON.stringify(body) })).json();
  assert.deepEqual((await (await fetch(`${url}api/team`)).json()).merged, []);
  const b = await clone("Ben");
  await b.git("push", "-q", "origin", `origin/${branch}:main`);
  const said = await traced(() => act({ do: "say", reviewedBy: "Ana", to: "", text: "Hello" }));
  assert.equal(said.answer.team.messages.at(-1).text, "Hello");
  assert.equal(asksGitHub(said.runs).includes("fetch"), false, said.runs.join("\n"));
  // Any other action gives the newest board, and a message after it does not go back to the old one.
  const due = await act({ do: "due", reviewedBy: "Ana", at: Date.now() + 3600_000 });
  assert.deepEqual([due.problem, due.merged], [undefined, ["T1"]]);
  assert.deepEqual((await act({ do: "say", reviewedBy: "Ana", to: "", text: "Merged" })).merged, ["T1"]);
});

test("a change on top of an old look keeps the change of another person, and an old look never refuses", async () => {
  const { a, clone } = await repo();
  const b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  await a.plan({ tasks: [task("Ana", "a"), task("Ben", "b")] });
  await b.act("add", { task: task("Ana", "c") });
  await a.act("say", { to: "Ben", text: "Hello" }); // The last look of Ana does not know T3.
  await b.act("say", { to: "Ana", text: "Hi" });
  await b.act("add", { task: task("Ben", "d") });
  await a.act("hand", { task: "T4", to: "Ana" }); // In the last look of Ana, there is no T4.
  const team = await b.read();
  assert.deepEqual(team.tasks.map(({ id, owner }) => id + owner), ["T1Ana", "T2Ben", "T3Ana", "T4Ana"]);
  assert.deepEqual(["Hello", "Hi"].map((text) => team.messages.filter((message) => message.text === text).length), [1, 1]);
});

// Keep the fake clock out of the concurrent cases. Even if the payload and second
// are identical, two independent starts must not count as one retried request.
test("only one clone of the same person wins a simultaneous start", async (t) => {
  const { a, clone, bare } = await repo();
  const b = await clone("second Ana");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ana", again: true });
  await a.plan({ tasks: [task("Ana", "a")] });
  const count = Number(await bare("rev-list", "--count", ref));
  await a.onPush("race");
  await b.onPush("race");
  t.mock.timers.enable({ apis: ["Date"], now: 1750000000000 });
  process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = "2025-06-15T15:06:40Z";
  const results = await Promise.allSettled([a.startTask("T1"), b.startTask("T1")]);
  const winners = results.filter((r) => r.status === "fulfilled" && !r.value.again);
  assert.equal(winners.length, 1);
  for (const result of results) if (result.status === "rejected") {
    assert.ok(result.reason instanceof TeamError);
    assert.match(result.reason.message, /already|another session/i);
  }
  assert.equal((await a.read()).tasks[0].state, "doing");
  assert.equal(Number(await bare("rev-list", "--count", ref)), count + 1);
});

test("a missing share, a closed connection and a refused write need different next steps", () => {
  const end = "\nfatal: Could not read from remote repository.\nPlease make sure you have the correct access rights.";
  for (const path of ["/srv/Team Drive/board.git", "file:///srv/Team%20Drive/board.git", "C:/Team Drive/board.git", "D:\\Team Drive\\board.git", "../board.git", ".\\board.git"]) {
    const message = explain({}, "fatal: '" + path + "' does not appear to be a git repository" + end);
    assert.match(message, /cannot find.*shared repository.*drive/i);
    assert.doesNotMatch(message, /sign in|Team Drive|board.git/);
  }
  for (const tail of ["", end]) assert.match(explain({}, "fatal: the remote end hung up unexpectedly" + tail), /^GitHub cannot be reached/);
  for (const reason of ["pack exceeds maximum allowed size", "No space left on device"]) {
    for (const tail of ["", end]) {
      const message = explain({}, "remote: fatal: " + reason + "\nfatal: the remote end hung up unexpectedly" + tail);
      assert.equal(message, "Git could not do this: " + reason);
    }
  }
  for (const reason of ["RPC failed; HTTP 413", "No space left on device", "pack-objects died of signal 9", "write error: Disk quota exceeded"]) {
    const text = "error: " + reason + "\nfatal: the remote end hung up unexpectedly" + end;
    assert.equal(explain({}, text), "Git could not do this: " + reason);
  }
  for (const line of ["remote: Write access to repository not granted.", "remote: Permission to team/app.git denied to someone.", "ERROR: Permission to team/app.git denied to deploy key."]) {
    const message = explain({}, line + end);
    assert.match(message, /^GitHub refused the access\..*write access.*owner/);
    assert.doesNotMatch(message, /sign in|someone|team\/app/);
  }
  for (const line of ["error: failed to push some refs to 'https://example.invalid/team/app.git'", "error: failed to push some refs to 'git@example.invalid:team/app.git'", "error: failed to push some refs to 'file:///srv/Team Drive/team/app.git'", "remote: See https://example.invalid/team/app.git for help\n ! [remote rejected] HEAD -> main (pre-receive hook declined)"]) {
    assert.doesNotMatch(explain({}, line), /example\.invalid|team\/app/);
  }
});

test("a warning does not hide a failed push or explain a dropped connection", () => {
  const warning = "remote: warning: Large files detected.\n";
  const hang = "fatal: the remote end hung up unexpectedly";
  const summary = "error: failed to push some refs to '/srv/Team Drive/private.git'";
  for (const tail of [hang, summary]) {
    for (const line of ["remote: fatal: No space left on device", "remote: error: No space left on device", "fatal: No space left on device", "error: RPC failed; HTTP 413"]) {
      assert.equal(explain({}, warning + line + "\n" + tail), "Git could not do this: " + line.split(": ").at(-1));
    }
  }
  assert.match(explain({}, warning + hang), /^GitHub cannot be reached/);
  const rule = "remote: error: GH013: Repository rule violations found for refs/heads/main\nremote: - Changes must be made through a pull request.";
  const rejected = "\n ! [remote rejected] HEAD -> main (repository rule violations)\n" + summary;
  assert.match(explain({}, warning + rule + rejected), /GH013: Repository rule violations found: Changes must be made through a pull request\./);
});

test("a Git error gets the right sentence, whatever the names and numbers in it", () => {
  const sshEnd = "\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.";
  const says = (message, ...errors) => { for (const text of errors) assert.match(explain({}, text), message, text); };
  says(/^GitHub refused this change\. GitHub says: “GH006: Protected branch update failed for refs\/heads\/main\. Changes must be made through a pull request\.”\. Ask the owner/,
    "remote: error: GH006: Protected branch update failed for refs/heads/main.\nremote: error: Changes must be made through a pull request.\n ! [remote rejected] main -> main (protected branch hook declined)");
  says(/GitHub says: “Push limit reached\.”/, "remote: Push limit reached for user ana.\n ! [remote rejected] main -> main (pre-receive hook declined)");
  says(/^GitHub refused the access/,
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "remote: Permission to team/app.git denied to someone.\nfatal: unable to access 'https://github.com/team/app.git/': The requested URL returned error: 403",
    "remote: Repository not found.\nfatal: repository 'https://github.com/team/app.git/' not found",
    "fatal: repository 'https://github.com/team/app.git/' not found",
    "git@github.com: Permission denied (publickey)." + sshEnd,
    "ERROR: Repository not found." + sshEnd,
    "fatal: 'team/app' does not appear to be a git repository" + sshEnd);
  says(/^GitHub cannot be reached/,
    "fatal: unable to access 'https://github.com/team/app.git/': Could not resolve host: github.com",
    ...["ssh: connect to host github.com port 22: Network is unreachable", "ssh: connect to host github.com port 22: Connection refused",
      "ssh: connect to host github.com port 22: Operation timed out", "ssh: connect to host github.com port 22: No route to host",
      "ssh: Could not resolve hostname github.com: nodename nor servname provided, or not known", "Connection closed by 140.82.112.3 port 22",
      "Connection to github.com closed by remote host.", "client_loop: send disconnect: Broken pipe",
    ].map((line) => line + sshEnd));
  const failed = "\n ! [remote rejected] HEAD -> main (pre-receive hook declined)\nerror: failed to push some refs to 'https://ana:secret@github.com/team/app.git'";
  says(/^GitHub refused the access\. .* GitHub says: “This repository was archived so it is read-only\.”\.$/, "remote: This repository was archived so it is read-only.\nfatal: unable to access 'https://github.com/team/app.git/': The requested URL returned error: 403");
  says(/^GitHub refused this change\. GitHub says: “No pushes at night\.”\. Ask the owner/, "remote: \nremote: No pushes at night.        \nremote: Ask me.        " + failed);
  says(/^GitHub refused this change\. GitHub says: “pre-receive hook declined”\. Ask the owner/, failed);
  says(/^GitHub refused this change\. GitHub says: “Internal Server Error”\. Wait one minute, then try again\./, "remote: Internal Server Error        \n ! [remote rejected] HEAD -> main (Internal Server Error)\nerror: failed to push some refs");
  // No login and no token of an address gets into an answer, and a long reason stays short.
  for (const text of ["error: failed to push some refs to 'https://ana:sec@ret@github.com/team/app.git'", "remote: See https://ana:sec@ret@github.com/x and ghp_secret1234 or github_pat_secret_12" + failed, "remote: " + "long ".repeat(200) + failed]) {
    const words = explain({}, text);
    assert.doesNotMatch(words, /ana|sec|ret/, words);
    assert.ok(words.length < 400, words);
  }
  says(/^Git does not trust this folder/, "fatal: detected dubious ownership in repository at 'C:/Projects/Team Network'");
  says(/^Git could not do this/,
    "fatal: Unable to create '/home/ana/My network files/app/.git/x.lock': File exists.",
    "error: cannot open '.git/FETCH_HEAD': Permission denied",
    "warning: unable to access '/Users/ana/.config/git/attributes': Permission denied",
    "error: cannot open '.git/FETCH_HEAD' in 'C:/Ana's Network connection/app'",
    "error: cannot lock ref 'refs/remotes/origin/fix/connection': is at a403403 but expected 1234567",
    "error: cannot lock ref 'refs/remotes/origin/ben's-network': is at a40 but expected 1234567",
    "error: fetching ref refs/remotes/origin/feature/network failed: incorrect old value provided",
    "error: cannot lock ref 'refs/remotes/origin/main': is at ea7b403fe5db but expected 56915");
});

test("a person hears that their task is gone, and the team hears who took somebody out", async () => {
  const { a, clone } = await repo();
  const b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  await a.act("join", { name: "Cleo", again: true }); // Ana wrote a second name by mistake.
  await a.act("join", { name: "Ana", again: true });
  await a.plan({ tasks: [task("Ana", "a"), task("Ben", "b"), task("Ana", "c")] });
  await b.act("remove", { task: "T1" });
  await a.act("remove", { task: "T3" }); // Your own task and your own name need no message.
  await b.act("leave", { name: "cleo" });
  const words = async () => (await a.read()).messages.map(({ from, to, text }) => [from, to, text]);
  const all = [["Ben", "Ana", `I removed your task T1: ${task("Ana", "a").title}.`], ["Ben", "", "I took Cleo out of the team."]];
  assert.deepEqual(await words(), all);
  await a.act("leave", { name: "Ana" });
  assert.deepEqual((await b.read()).messages.length, all.length);
});

test("a handoff of all open tasks stops if another copy adds one before the save", async () => {
  const { a, clone } = await repo();
  const b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  await a.plan({ tasks: [task("Ana", "a"), task("Ana", "b")] });
  const before = await b.read(), seen = before.tasks.map(item => seenTask(before, item));
  const choice = { task: ["T1", "T2"], seen, reviewedBy: "Ben", to: "Ben", allOpen: true };
  await a.act("add", { task: task("Ana", "c") });
  const head = () => a.git("ls-remote", "origin", ref), old = await head();
  await refused(b.act("hand", choice), /open tasks for Ana changed/);
  await refused(a.act("hand", choice), /name on this board changed/);
  assert.equal(await head(), old);
  const now = await b.read();
  assert.deepEqual(now.tasks.map(item => item.owner), ["Ana", "Ana", "Ana"]);
  const reviewed = now.tasks.map(item => seenTask(now, item));
  await b.act("hand", { ...choice, task: reviewed.map(item => item.id), seen: reviewed });
  assert.deepEqual((await a.read()).tasks.map(item => item.owner), ["Ben", "Ben", "Ben"]);
});

test("a handoff never substitutes a new teammate whose name differs only in case", async t => {
  const { a, clone } = await repo();
  const b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Dan" });
  await a.plan({ tasks: [task("Ana", "a")] });
  const team = await a.read(), seen = [seenTask(team, team.tasks[0])];
  const choice = { task: "T1", seen, reviewedBy: "Ana", to: "Dan", note: "Use the blue one." };
  await a.act("leave", { name: "Dan" });
  await b.act("join", { name: "DAN", again: true });
  const before = await a.git("ls-remote", "origin", ref);
  await refused(a.act("hand", choice), /no longer on the board/);
  const { server, url } = await serve(0, a.folder);
  t.after(() => server.close());
  const olderPage = await fetch(`${url}api/team`, {
    method: "POST",
    headers: { "X-Runthrough": "1", "X-Runthrough-Project": projectKey(a.folder), "Content-Type": "application/json" },
    body: JSON.stringify({ do: "hand", ...choice, reviewedBy: undefined }),
  });
  assert.match((await olderPage.json()).problem, /no longer on the board/);
  assert.equal(await a.git("ls-remote", "origin", ref), before);
  await a.act("hand", { ...choice, to: "DAN" });
  assert.equal((await b.read()).tasks[0].owner, "DAN");
});

test("a repeated start and release needs a fresh choice before removal or handoff", async () => {
  const { a, clone } = await repo();
  const b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  await a.plan({ tasks: [task("Ana", "a")] });
  async function stop() {
    const { task: started } = await a.startTask("T1");
    await a.act("release", { task: "T1", note: "Lunch" });
    const team = await b.read();
    assert.ok(started.workId);
    assert.equal(team.tasks[0].workId, started.workId);
    return { task: "T1", to: "Ben", reviewedBy: "Ben", seen: [seenTask(team, team.tasks[0])] };
  }
  const old = await stop(), current = await stop();
  const before = await a.git("ls-remote", "origin", ref);
  for (const action of ["remove", "hand"]) await refused(b.act(action, old), /T1 changed/);
  const pageBeforeUpdate = { ...current.seen[0] };
  delete pageBeforeUpdate.workId;
  for (const action of ["remove", "hand"]) {
    await refused(b.act(action, { task: "T1", to: "Ben", seen: [pageBeforeUpdate] }), /copy your note and reload the page/);
  }
  assert.equal(await a.git("ls-remote", "origin", ref), before);
  await a.act("say", { text: "Here." });
  await b.act("hand", current);
  assert.equal((await b.read()).tasks[0].owner, "Ben");
});

test("the tasks of a person who leaves move in one step, with one message for each person", async () => {
  const { a, clone } = await repo();
  const [b, c] = [await clone("Ben"), await clone("Cleo")];
  for (const [who, name] of [[a, "Ana"], [b, "Ben"], [c, "Cleo"]]) await who.act("join", { name });
  const web = (file) => ({ owner: "Ben", title: "Build " + file, files: ["web/"], done: "It runs." });
  await a.plan({ tasks: [task("Ana", "a"), web("page"), web("chart"), task("Cleo", "c")] });
  const { commands, push } = await b.startTask("T2");
  await b.follow(commands);
  await b.commit("half", "half");
  await b.git(...push.split(" ").slice(1));

  await refused(c.act("hand", { task: "T3", to: "Ana" }), /Give T2 and T3 to Ana in one step\. T2 is in progress/);
  await refused(c.act("hand", { task: ["T2", "T3"], to: "Ana" }), /T2 is in progress, so it stays with Ben/);
  await refused(c.act("hand", { task: ["T2", "T3"], to: "Ana", stopped: ["T3"] }), /T3 is not in progress/);
  const before = await a.git("ls-remote", "origin", ref);
  // Ben starts T2 again after somebody looked at the board. An old decision may not stop the new work.
  const now = await c.read(), seen = now.tasks.slice(1, 3).map((item) => seenTask(now, item));
  for (const old of [{ owner: "Cleo" }, { state: "todo" }, { startedAt: seen[0].startedAt - 1 }, { planned: now.planned - 1 }]) {
    for (const action of ["hand", "release", "remove", "reopen"]) await refused(c.act(action, { task: "T2", to: "Ana", stopped: true, seen: [{ ...seen[0], ...old }] }), /T2 changed in the meantime, so nothing is saved/);
  }
  await c.act("hand", { task: ["T2", "T3"], to: "ana", seen, note: "Ben went home", stopped: ["T2"] });
  const team = await a.read();
  assert.equal(await a.git("rev-parse", `${(await a.git("ls-remote", "origin", ref)).split(/\s/)[0]}^`), before.split(/\s/)[0], "It is one save");
  assert.deepEqual(team.tasks.map(({ owner, state }) => `${owner} ${state}`), ["Ana todo", "Ana todo", "Ana todo", "Cleo todo"]);
  assert.deepEqual(team.messages.map(({ to, text }) => [to, text]), [
    ["Ben", "Ana has T2 and T3 now. Do not work on them any more. Ben went home\nIf you have work on T2 that is not on GitHub, save it now: open the Build page, and then T2 on it. It shows how, also without an AI."],
    ["Ana", "You have T2 and T3 now. Ben started T2. Ben went home"],
  ]);
  const next = await a.startTask("T2");
  assert.deepEqual([next.before, next.isThere], [["Ben"], true]);
  await a.follow(next.commands);
  assert.equal(await a.git("show", "HEAD:half"), "half");
});

test("a started task that is too big is finished, and the new tasks begin with its work", async () => {
  const { a, clone } = await repo();
  const b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  const page = { owner: "Ana", title: "Page", files: ["page"], done: "It runs." };
  await a.plan({ tasks: [page, task("Ben", "b")] });
  const { commands, push } = await a.startTask();
  await a.follow(commands);
  const chart = { ...page, title: "Chart", owner: "Ben" };
  await refused(b.act("add", { task: chart }), /T1 is in progress\. To divide it: if its check passes already, push and finish it/);
  await a.commit("page", "the first part");
  await a.git(...push.split(" ").slice(1));
  await a.finishTask({ note: "Only the first part" });
  await b.act("add", { task: { ...chart, needs: ["T1"] } });
  const next = await b.startTask("T3");
  await b.follow(next.commands);
  assert.equal(await b.git("show", "HEAD:page"), "the first part");
});

test("a person hears about a new task, also when Runthrough chose them", async () => {
  const { a, clone } = await repo();
  const b = await clone("Ben");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  await a.plan({ tasks: [task("Ana", "a"), task("Ana", "c")] });
  const team = await a.act("add", { task: { title: "Login", files: ["login"], done: "It runs." } });
  assert.equal(team.tasks.at(-1).owner, "Ben");
  assert.deepEqual(team.messages.map(({ from, to, task, text }) => [from, to, task, text]), [["Ana", "Ben", "T3", "You have a new task, T3: Login."]]);
  assert.equal((await b.act("add", { task: { title: "Own", owner: "Ben", files: ["own"], done: "It runs." } })).messages.length, 1); // Nobody writes to themselves.
});
