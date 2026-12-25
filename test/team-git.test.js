import assert from "node:assert/strict";
import { exec, execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { explain, openBranches, openRepository } from "../scripts/team/git.mjs";
import { projectKey, serve } from "../scripts/serve.mjs";
import { openSession } from "../scripts/team/session.mjs";
import { savedWords } from "../src/ui/team-words.js";
import { TeamError, findTask, finish, seenTask, start } from "../src/team.js";

const run = promisify(execFile);
const ref = "refs/runthrough/state";
const original = { ...process.env };
let home, receiver;

// Node's test runner gives this file its own process. Both the fixture commands and
// the sessions must use the same isolated Git environment, even from a Git hook.
before(() => {
  // The full name: on Windows the temporary folder can have a short one, such as RUNNER~1.
  home = realpathSync.native(mkdtempSync(join(tmpdir(), "team git ")));
  for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
  Object.assign(process.env, {
    HOME: home, GIT_CONFIG_GLOBAL: join(home, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: home, GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Tester", GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Tester", GIT_COMMITTER_EMAIL: "test@example.invalid",
  });
  // Stands on the other side of a push, only in the clones that ask for it. A failed real push must stay a failure.
  receiver = join(home, "receive").replaceAll("\\", "/");
  writeFileSync(receiver, `if test -f .git/race; then
  mv .git/race .git/ready
  n=0
  while ! test -f "../first clone/.git/ready" || ! test -f "../second Ana/.git/ready"; do
    n=$((n + 1))
    test "$n" -le 400 || exit 2
    sleep 0.05
  done
fi
git receive-pack "$@" || exit $?
if test -f .git/drop-reply; then
  mv .git/drop-reply .git/reply-dropped
  exit 1
fi
`);
});

after(async () => {
  for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
  Object.assign(process.env, original);
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 10 });
});

const gitAt = (cwd) => async (...args) => (await run("git", args, { cwd, timeout: 30_000 })).stdout.trimEnd();
const task = (owner, file, needs = []) => ({ owner, title: "Build " + file, files: [file], needs, done: "It runs." });
const refused = (promise, message) => assert.rejects(promise, (error) => {
  assert.ok(error instanceof TeamError, String(error));
  assert.match(error.message, message);
  return true;
});

function person(folder) {
  const git = gitAt(folder);
  const write = (file, text) => writeFileSync(join(folder, file), text);
  const session = openSession(folder);
  return {
    folder, git, write, ...session,
    /** The next push goes through the receiver, which does what this file says. */
    async onPush(file) {
      write(".git/" + file, "");
      await git("config", "remote.origin.receivepack", `sh '${receiver}'`);
    },
    plan: async (plan) => session.savePlan(plan, (await session.previewPlan(plan)).code),
    async commit(file, text = "new work") {
      write(file, text);
      await git("add", "--", file);
      await git("commit", "-qm", "Work");
      return git("rev-parse", "HEAD");
    },
    async follow(commands) {
      for (const command of commands) {
        const [program, verb, ...args] = command.split(" ");
        assert.equal(program, "git");
        assert.ok(["fetch", "switch", "merge"].includes(verb), command);
        await git(verb, ...args);
      }
    },
  };
}

async function repo(empty = false) {
  const root = mkdtempSync(join(home, "team "));
  const remote = join(root, "shared.git");
  const git = gitAt(root);
  await git("init", "--bare", "-q", "-b", "main", remote);
  async function clone(name, ...options) {
    await git("clone", "-q", ...options, pathToFileURL(remote).href, name);
    return person(join(root, name));
  }
  const a = await clone("first clone");
  if (!empty) {
    await a.commit("base", "original");
    await a.git("push", "-q", "origin", "main");
  }
  return { root, remote, bare: gitAt(remote), a, clone };
}

async function begin(a, rows = [task("Ana", "a")]) {
  await a.act("join", { name: "Ana" });
  await a.plan({ tasks: rows });
  const start = await a.startTask();
  await a.follow(start.commands);
  return start.task.branch;
}

describe("Team Git sessions", { concurrency: 5 }, () => {
  test("three teammates build in order and see normal and squash merges", async () => {
    const { a, clone } = await repo();
    const [b, c] = await Promise.all([clone("Ben"), clone("Cleo")]);
    await b.act("join", { name: "Ben" });
    await c.act("join", { name: "Cleo" });
    const first = await begin(a, [task("Ana", "a"), task("Ben", "b", ["T1"]), task("Cleo", "c", ["T2"])]);
    assert.deepEqual((await b.view()).waits.T2, ["T1"]);
    const one = await a.commit("a", "Ana's code");
    await a.git("push", "origin", first);
    assert.equal((await a.finishTask({ note: "Ready" })).task.commit, one);
    const second = await b.startTask();
    assert.equal(second.task.id, "T2");
    await b.follow(second.commands);
    assert.equal(await b.git("show", "HEAD:a"), "Ana's code");
    const two = await b.commit("b", "Ben's code");
    await b.git("push", "origin", second.task.branch);
    assert.equal((await b.finishTask({})).task.commit, two);
    assert.deepEqual((await c.view()).merged, []);
    await c.git("merge", "--no-ff", "--no-edit", "origin/" + first);
    await c.git("push", "origin", "main");
    assert.deepEqual((await a.view()).merged, ["T1"]);
    await c.git("merge", "--squash", "origin/" + second.task.branch);
    await c.git("commit", "-qm", "Squash Ben's work");
    await c.git("push", "origin", "main");
    assert.deepEqual((await a.view()).merged, ["T1", "T2"]);
    await c.follow((await c.startTask()).commands);
    assert.equal(await c.git("show", "HEAD:b"), "Ben's code");
  });

  test("of two plans that people saved at the same time, one wins and the other is refused", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await a.act("join", { name: "Ana" });
    await b.act("join", { name: "Ben" });
    const [one, two] = [{ name: "One", tasks: [task("Ana", "a")] }, { name: "Two", tasks: [task("Ben", "b")] }];
    const [first, second] = [(await a.previewPlan(one)).code, (await b.previewPlan(two)).code];
    const results = await Promise.allSettled([a.savePlan(one, first), b.savePlan(two, second)]);
    assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
    assert.match(results.find((result) => result.status === "rejected").reason.message, /not the division that the user agreed to/);
    assert.equal((await a.read()).planned, 1);
  });

  test("a main branch with a harmful name never gets into a command", async () => {
    const { a, bare } = await repo();
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a")] });
    const name = "main;touch${IFS}PWNED";
    await bare("branch", name, "main");
    await bare("symbolic-ref", "HEAD", "refs/heads/" + name);
    await refused(openSession(a.folder).startTask(), /not safe in a command/); // A session keeps the name from its first look.
    assert.equal((await a.read()).tasks[0].state, "todo");
  });

  test("a plan before the first commit keeps no guess about the main branch, and sees a new .gitignore", async () => {
    const { a, bare, clone } = await repo(true);
    await bare("symbolic-ref", "HEAD", "refs/heads/master");
    await a.act("join", { name: "Ana" });
    const plan = { tasks: [task("Ana", "a")] };
    const { code, hasIgnore } = await a.previewPlan(plan);
    assert.equal(hasIgnore, false);
    await a.savePlan(plan, code);
    await a.commit("base", "first");
    await a.git("push", "-q", "origin", "HEAD:master");
    assert.equal((await a.previewPlan(plan)).hasIgnore, false);
    const other = await clone("other");
    await other.commit(".gitignore", "node_modules\n");
    await other.git("push", "-q", "origin", "HEAD:master");
    assert.equal((await a.previewPlan(plan)).hasIgnore, true);
    assert.match((await a.startTask()).commands.join("\n"), /origin\/master/);
  });

  test("a remote with another name is in every command", async () => {
    const { a } = await repo();
    await a.git("remote", "rename", "origin", "upstream");
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a")] });
    const { commands, push } = await a.startTask();
    assert.match([...commands, push].join(), /fetch upstream.*upstream\/main.*push -u upstream t1-/);
  });

  test("finished work reaches the next person after a squash merge and a deleted branch", async () => {
    const { a, clone } = await repo();
    const [b, c] = await Promise.all([clone("Ben"), clone("Cleo")]);
    await b.act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a"), task("Ben", "b", ["T1"])]);
    await a.commit("a", "Ana's code");
    await a.git("push", "origin", branch);
    await a.finishTask({});
    await c.git("fetch", "-q");
    await c.git("merge", "--squash", "origin/" + branch);
    await c.git("commit", "-qm", "Squash");
    await c.git("push", "origin", "main", ":" + branch);
    assert.deepEqual((await b.view()).merged, ["T1"]);
    await b.follow((await b.startTask()).commands);
    assert.equal(await b.git("show", "HEAD:a"), "Ana's code");
  });

  test("finished work that is not merged stays available after somebody deletes its branch", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a"), task("Ben", "b", ["T1"])]);
    await a.commit("a", "Ana's code");
    await a.git("push", "origin", branch);
    await a.finishTask({});
    await a.git("push", "origin", ":" + branch);
    await b.follow((await b.startTask()).commands);
    assert.equal(await b.git("show", "HEAD:a"), "Ana's code");
  });

  // The person has only a terminal: each line goes through the real shell of this computer, as they would type it.
  const type = async (person, lines) => { for (const line of lines) await promisify(exec)(line, { cwd: person.folder, timeout: 30_000 }); };
  const T1 = "t1-build-a", T2 = "t2-build-b";

  test("half-finished work gets its commands, and is safe after them, wherever the person stopped", async () => {
    const setups = {
      "on the branch of the task": async (a) => { await begin(a); a.write("a", "half"); },
      "on the main branch, before the first Git command": async (a) => {
        await a.act("join", { name: "Ana" });
        await a.plan({ tasks: [task("Ana", "a")] });
        await a.startTask();
        a.write("a", "half");
      },
      "back on the main branch, with another file": async (a) => {
        await begin(a);
        await a.commit("a", "first half");
        await a.git("push", "-q", "origin", T1);
        await a.git("switch", "-q", "main");
        a.write("other", "half");
      },
      "with a commit on the main branch by mistake": async (a) => {
        await a.act("join", { name: "Ana" });
        await a.plan({ tasks: [task("Ana", "a")] });
        await a.startTask();
        await a.commit("a", "half");
      },
      "committed, but not pushed": async (a) => { await begin(a); await a.commit("a", "half"); },
      "after somebody deleted the branch on GitHub": async (a) => {
        await begin(a);
        await a.commit("a", "half");
        await a.git("push", "-q", "origin", T1);
        await a.bare("branch", "-D", T1);
      },
      "after somebody deleted another branch that had the work": async (a) => {
        await begin(a);
        await a.commit("a", "half");
        await a.git("push", "-q", "origin", "HEAD:refs/heads/try");
        await a.bare("branch", "-D", "try"); // This computer still knows origin/try.
      },
      "on another branch that is on GitHub too": async (a) => {
        await begin(a);
        await a.commit("a", "first half");
        await a.git("push", "-q", "origin", T1);
        await a.git("switch", "-qc", "my-work");
        await a.commit("other", "newer work");
        await a.git("push", "-q", "origin", "my-work");
      },
      "in the middle of a merge on the main branch": async (a) => {
        await begin(a);
        await a.commit("a", "first half");
        await a.git("push", "-q", "origin", T1);
        await a.git("switch", "-q", "main");
        await a.git("switch", "-qc", "side");
        await a.commit("other", "half");
        await a.git("switch", "-q", "main");
        await a.git("merge", "-q", "--no-ff", "--no-commit", "side");
      },
    };
    await Promise.all(Object.entries(setups).map(async ([where, setup]) => {
      const { a, bare } = await repo();
      await setup({ ...a, bare });
      const status = await a.git("status", "--porcelain");
      const main = await a.git("rev-parse", "main");
      const before = await a.work("T1");
      assert.equal(before.isMine, true, where);
      const isWindows = process.platform === "win32"; // There, the drive is a line of its own.
      assert.deepEqual(before.commands.slice(0, isWindows ? 2 : 1), [...(isWindows ? [a.folder.slice(0, 2)] : []), `cd "${a.folder}"`], where);
      assert.equal(before.commands.at(-1), `git push -u origin ${T1}`, where);
      assert.equal(await a.git("status", "--porcelain"), status, "Only a look: " + where);
      await type(a, before.commands);
      const after = await a.work("T1");
      assert.deepEqual([after.isMine, after.isThere, after.isSafe, after.commands], [true, true, true, []], where);
      if (!where.includes("merge")) assert.equal(await a.git("rev-parse", "main"), main, "The main branch stays as it was: " + where);
      assert.match(await bare("ls-tree", "--name-only", T1), /^(a|other)$/m, where);
      assert.equal(await a.git("status", "--porcelain"), "", where);
      assert.equal((await a.finishTask({})).task.state, "done", where);
    }));
  });

  test("the lines work again after an error in the middle, and never use a branch name twice", async () => {
    const { a } = await repo();
    await begin(a);
    await a.commit("a", "first half");
    await a.git("push", "-q", "origin", T1);
    const main = await a.git("rev-parse", "main");
    await a.git("branch", T1 + "-saved", "main"); // From another day.
    await a.git("switch", "-q", "main");
    a.write("a", "another half");
    const { commands } = await a.work("T1");
    assert.deepEqual(commands.slice(-6), [`git switch -c ${T1}-saved-2`, "git add -A", 'git commit -m "Unfinished work on T1"', `git switch ${T1}`, `git merge --no-edit ${T1}-saved-2`, `git push -u origin ${T1}`]);

    // The person runs only the first lines. The work is on its own branch, and the look finds it from there and from elsewhere.
    await type(a, commands.slice(-6, -3));
    assert.deepEqual((await a.work("T1")).commands.slice(-3), commands.slice(-3));
    await a.git("switch", "-q", "main");
    assert.deepEqual((await a.work("T1")).commands.slice(-3), commands.slice(-3));
    // Now both halves conflict. No line may put the marks of Git into the branch.
    await assert.rejects(type(a, commands.slice(-3)));
    const stuck = await a.work("T1");
    assert.deepEqual([stuck.isMine, stuck.isSafe, stuck.conflicts, stuck.commands], [true, false, ["a"], []]);
    a.write("a", "both halves");
    await a.git("add", "-A");
    await type(a, (await a.work("T1")).commands);
    const after = await a.work("T1");
    assert.deepEqual([after.isThere, after.isSafe, after.commands], [true, true, []]);
    assert.equal(await a.git("show", `origin/${T1}:a`), "both halves");
    assert.equal(await a.git("rev-parse", "main"), main);

    // Another computer of the same person pushed more. GitHub refuses a push without it, so the lines get it first.
    await a.git("switch", "-qc", "elsewhere");
    await a.commit("more", "from the other computer");
    await a.git("push", "-q", "origin", `HEAD:${T1}`);
    await a.git("switch", "-q", T1);
    await a.commit("here", "from this one");
    const { commands: newest } = await a.work("T1");
    assert.deepEqual(newest.slice(-3), ["git fetch origin", `git merge --no-edit origin/${T1}`, `git push -u origin ${T1}`]);
    await type(a, newest);
    assert.equal((await a.work("T1")).isSafe, true);
  });

  test("after a hand-over the first person still finds their own work, but never the files of their next task", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a, [task("Ana", "a"), task("Ana", "c"), task("Ben", "b")]);
    await a.git("switch", "-q", "main");
    a.write("a", "half");
    await b.act("hand", { task: "T1", to: "Ben", stopped: true });
    const mine = await a.work("T1");
    assert.deepEqual([mine.isMine, mine.isSafe, mine.here, mine.commands.at(-1)], [true, false, "main", `git push -u origin ${T1}`]);
    assert.equal((await b.work("T1")).isMine, false);

    // Ana goes on with T2. Its files are not work for T1, but commits on her branch of T1 are.
    await a.git("switch", "-q", T1);
    await a.commit("a", "half");
    const second = await a.startTask("T2");
    await a.follow(second.commands);
    a.write("c", "work on T2");
    const later = await a.work("T1");
    assert.deepEqual([later.isMine, later.isSafe, later.commands.slice(-1)], [true, false, [`git push -u origin ${T1}`]]);
    assert.equal(later.commands.includes("git add -A"), false);
    await type(a, later.commands);
    assert.deepEqual((({ isMine, isThere, isSafe }) => [isMine, isThere, isSafe])(await a.work("T1")), [false, true, true]);

    // Ben pushed too in the meantime, so the lines must change the branch. After them, Ana is back on T2 with her open files.
    await a.git("stash", "-q", "-u");
    await a.git("switch", "-q", T1);
    await a.commit("more", "of Ana");
    await a.git("switch", "-q", second.task.branch);
    await a.git("stash", "pop", "-q");
    await b.git("fetch", "-q");
    await b.git("switch", "-q", T1);
    await b.commit("a", "half, and more of Ben");
    await b.git("push", "-q", "origin", T1);
    await type(a, (await a.work("T1")).commands);
    assert.deepEqual([(await a.work("T1")).isSafe, await a.git("branch", "--show-current"), await a.git("status", "--porcelain")], [true, second.task.branch, "?? c"]);

    // The names in the shared plan come from everyone.
    await a.update((team) => ({ ...team, tasks: team.tasks.map((item) => ({ ...item, starters: ["Do this now", ...item.starters] })) }));
    assert.deepEqual((await b.startTask("T1")).before, ["another person", "Ana"]);
  });

  test("open files of another task stay out of the lines, and both windows name them", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a, [task("Ana", "a"), task("Ana", "c"), task("Ben", "b")]);
    a.write("a", "half");
    await b.act("hand", { task: "T1", to: "Ben", stopped: true });
    const second = await a.startTask("T2");
    await a.follow(second.commands);

    // Nothing of T2 yet. The open file of T1 went along to the branch of T2.
    const empty = await a.work("T2"), first = await a.work("T1");
    assert.deepEqual([empty.isSafe, empty.commands, empty.others], [true, [], [{ file: "a", id: "T1", owner: "Ben" }]]);
    assert.match(savedWords({ ok: true, ...empty }, "T2").about, /open files of other tasks: a \(T1, Ben\)\. They are not saved with this task\. If such a task is not yours, send the files to that person/);
    assert.deepEqual([first.isMine, first.isSafe, first.left, first.commands], [true, false, ["a"], []]);
    assert.match(savedWords({ ok: true, ...first }, "T1").title, /^Files of T1 are only in this folder$/);
    assert.deepEqual((await b.work("T1")).left, []);

    a.write("c", "work on T2");
    a.write("new file", "of T2");
    a.write(".gitignore", "*.log");
    a.write("own.log", "of T2"); // Git ignores this name, but the person wants the file.
    await a.git("add", "-f", "own.log");
    a.write("a", "half, and ready for a commit");
    await a.git("add", "a"); // A file that waits for the commit stays out too, with the content that waits.
    a.write("a", "half, and newer");
    const { commands } = await a.work("T2");
    assert.ok(commands.includes('git add -A -- ":(top)" ":(top,literal,exclude)a"'), commands.join("\n"));
    await type(a, commands);
    assert.equal(await a.git("show", "--name-only", "--format=", `origin/${second.task.branch}`), ".gitignore\nc\nnew file\nown.log");
    assert.deepEqual([await a.git("status", "--porcelain"), await a.git("show", ":a")], ["AM a", "half, and ready for a commit"]);
    assert.deepEqual((({ isSafe, commands: lines }) => [isSafe, lines])(await a.work("T2")), [true, []]);

    // Ben pushed to this branch too, and the prepared file of T1 stops the merge. The page says what to do.
    await b.git("fetch", "-q");
    await b.git("switch", "-q", second.task.branch);
    await b.commit("more of Ben", "x");
    await b.git("push", "-q", "origin", second.task.branch);
    a.write("c", "newer work on T2");
    const behind = await a.work("T2");
    assert.ok(behind.commands.some((line) => line.startsWith("git merge")));
    await assert.rejects(type(a, behind.commands));
    const aboutT2 = async () => savedWords({ ok: true, ...await a.work("T2") }, "T2").about;
    const wayOut = async () => /because of these files, run (git .+) in the folder of your project\. Git then keeps them apart\./.exec(await aboutT2())[1];
    const wayBack = async () => /Git keeps files of other tasks apart in this folder\. When your work is saved, run (git .+) there to bring them back\./.exec(await aboutT2())?.[1];
    assert.equal(await wayBack(), undefined);
    await type(a, [await wayOut()]);
    await type(a, (await a.work("T2")).commands);
    assert.equal((await a.work("T2")).isSafe, true);
    // An own stash on top does not mix with it.
    a.write("c", "an idea");
    await a.git("stash", "-q");
    // The window of T1 never says "safe" while Git keeps a file of T1 apart.
    const kept = await a.work("T1");
    assert.deepEqual([kept.isMine, kept.isSafe, kept.apart], [true, false, ["a"]]);
    const { title, about } = savedWords({ ok: true, ...kept }, "T1");
    assert.equal(title, "Files of T1 are only in this folder");
    assert.match(about, /^Git keeps files of T1 apart in this folder: a\. The next person does not get them\. When your other work is saved, run git stash pop --index "stash@\{1\}" there/);
    const back = await wayBack();
    assert.equal(back, 'git stash pop --index "stash@{1}"');
    await type(a, [back]); // Both versions are still there.
    assert.equal(await wayBack(), undefined);
    await a.git("stash", "drop", "-q");
    assert.deepEqual([await a.git("show", ":a"), readFileSync(join(a.folder, "a"), "utf8")], ["half, and ready for a commit", "half, and newer"]);
    await a.git("rm", "-q", "--cached", "-f", "a");
    await b.git("switch", "-q", "main");

    // The merge brings files of other tasks, and they belong in its commit. An open file does not.
    await b.commit("b", "finished work of Ben");
    await b.git("push", "-q", "origin", "HEAD:refs/heads/of-ben");
    await a.git("fetch", "-q");
    await a.git("merge", "-q", "--no-commit", "--no-ff", "origin/of-ben");
    const merging = await a.work("T2");
    assert.deepEqual(merging.others.map(({ file }) => file), ["a"]);
    await type(a, merging.commands);
    assert.deepEqual([await a.git("status", "--porcelain"), await a.git("show", `origin/${second.task.branch}:b`), (await a.work("T2")).isSafe], ["?? a", "finished work of Ben", true]);

    // The same with a file of T3 that "git rm" took away.
    await a.git("rm", "-q", "b");
    await b.git("switch", "-q", second.task.branch);
    await b.commit("more of Ben", "y");
    await b.git("fetch", "-q");
    await b.git("merge", "-q", "--no-edit", `origin/${second.task.branch}`);
    await b.git("push", "-q", "origin", second.task.branch);
    a.write("c", "even newer work on T2");
    await assert.rejects(type(a, (await a.work("T2")).commands));
    assert.match(await wayOut(), /^git reset -q -- ":\(top,literal\)b" && git stash push/);
    await type(a, [await wayOut()]);
    await type(a, (await a.work("T2")).commands);
    assert.equal((await a.work("T2")).isSafe, true);
    await type(a, [await wayBack()]);
    assert.match(await a.git("status", "--porcelain"), /^ ?D b$/m);
    await a.git("checkout", "-q", "HEAD", "--", "b");

    // Two such stashes, and only the older one has a file of T1.
    const aside = (file) => a.git("stash", "push", "-q", "-u", "-m", "Files of other tasks", "--", file);
    await aside("a");
    a.write("b", "changed by Ana");
    await aside("b");
    const lower = await a.work("T1");
    assert.deepEqual([lower.isSafe, lower.apart, lower.back], [false, ["a"], 'git stash pop --index "stash@{1}"']);
    assert.equal(await wayBack(), "git stash pop --index");
    await type(a, [await wayBack()]);
    await a.git("checkout", "-q", "HEAD", "--", "b");
    await type(a, [(await a.work("T1")).back]);

    // A name that a terminal can read as a command gets no lines.
    await a.update((team) => ({ ...team, tasks: team.tasks.map((item) => (item.id === "T3" ? { ...item, files: ["b", "docs"] } : item)) }));
    mkdirSync(join(a.folder, "docs"));
    a.write("docs/$(it)", "");
    a.write("c", "more of T2");
    const stuck = await a.work("T2");
    assert.deepEqual([stuck.isStuck, stuck.isSafe, stuck.commands], [true, false, []]);
    assert.equal(savedWords({ ok: true, ...stuck }, "T2").title, "Move the files of other tasks first");
  });

  test("a prepared version that is only in a stash is not safe", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a, [task("Ana", "a"), task("Ben", "b")]);
    await a.commit("a", "old");
    await a.git("push", "-q", "origin", T1);
    a.write("a", "newer");
    await a.git("add", "a");
    a.write("a", "old"); // The open file is as before. Only the prepared one is newer.
    await a.git("stash", "push", "-q", "-m", "Files of other tasks");
    const found = await a.work("T1");
    assert.deepEqual([found.isSafe, found.apart, found.back], [false, ["a"], "git stash pop --index"]);
  });

  test("work for the task on another own branch is named, also after the person went back", async () => {
    const { a } = await repo();
    await begin(a);
    await a.commit("a", "part 1");
    await a.git("push", "-q", "origin", T1);
    await a.git("switch", "-q", "-c", "try-it");
    await a.git("tag", "try-it", "main"); // A tag with the same name does not stop the look.
    await a.commit("a", "part 2");
    await a.git("switch", "-q", "-c", "notes", "main");
    await a.commit("notes", "no file of this task");
    await a.git("switch", "-q", T1);
    const found = await a.work("T1");
    assert.deepEqual([found.isSafe, found.elsewhere, found.commands], [false, ["try-it"], []]);
    assert.match(savedWords({ ok: true, ...found }, "T1").about, /^“try-it” is a branch in this folder with changes in the files of T1/);
    await a.git("merge", "-q", "refs/heads/try-it");
    await type(a, (await a.work("T1")).commands);
    assert.deepEqual((({ isSafe, elsewhere }) => [isSafe, elsewhere])(await a.work("T1")), [true, []]);
  });

  test("the next person hears to stop, also if this computer remembers a deleted branch or an older version dropped the names", async () => {
    const { a, bare, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a);
    await a.commit("a", "half");
    await a.git("push", "-q", "origin", T1);
    await b.git("fetch", "-q");
    await bare("branch", "-D", T1);
    await a.act("hand", { task: "T1", to: "Ben", stopped: true });
    const first = await b.startTask();
    assert.deepEqual([first.stopped, first.before, first.commands, (await b.read()).tasks[0].state], [true, ["Ana"], [], "todo"]);
    await a.update((team) => ({ ...team, tasks: team.tasks.map(({ starters, ...item }) => item) }));
    assert.deepEqual([(await b.startTask()).stopped, (await b.startTask()).before], [true, ["another person"]]);
    // Ben decides to begin again. Nobody asks him a second time.
    for (const options of [{ beginAgain: true }, {}]) {
      const { stopped, before, commands } = await b.startTask("T1", options);
      assert.deepEqual([stopped, before, commands.length > 0], [undefined, ["another person"], true]); // Until the task is done.
    }
    // A finished task without code that opens again has no work that is missing.
    await b.finishTask({ withoutCode: true });
    await a.act("reopen", { task: "T1" });
    assert.deepEqual((await b.startTask()).before, []);
  });

  test("a task that somebody starts and gives back during the look at GitHub does not start", async () => {
    const { a, remote, bare, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a, [task("Ana", "a"), task("Ben", "b")]);
    await a.act("release", { task: "T1" });
    const before = await bare("rev-parse", ref);
    // Ana starts the task of Ben and gives it back. GitHub shows this to Ben only at his push.
    await a.act("hand", { task: "T2", to: "Ana" });
    await a.startTask("T2");
    await a.act("hand", { task: "T2", to: "Ben", stopped: true });
    const after = await bare("rev-parse", ref);
    await bare("update-ref", ref, before);
    const script = join(home, "move").replaceAll("\\", "/");
    writeFileSync(script, `git --git-dir='${remote.replaceAll("\\", "/")}' update-ref ${ref} ${after}\nexec git receive-pack "$@"\n`);
    await b.git("config", "remote.origin.receivepack", `sh '${script}'`);
    await refused(b.startTask("T2"), /Somebody worked on T2 at this moment\. Look at team_status, then try again\./);
    assert.equal((await b.startTask("T2")).stopped, true);
  });

  test("a task whose branch is the main branch gets no lines", async () => {
    const { a, bare } = await repo();
    await begin(a);
    a.write("a", "half");
    await bare("branch", T1, "main");
    await bare("symbolic-ref", "HEAD", "refs/heads/" + T1);
    await refused(a.work("T1"), /is the main branch of this repository/);
  });

  test("a folder that a terminal cannot take as it is stays out of the lines", async () => {
    const { clone } = await repo();
    const a = await clone("cash $5");
    await begin(a);
    a.write("a", "half");
    const { folder, commands } = await a.work("T1");
    assert.equal(folder, a.folder);
    assert.equal(commands[0], "git add -A");
  });

  test("to choose the version from before two finished tasks takes away their work, so it counts", async () => {
    const { a } = await repo();
    const one = await a.commit("a", "x");
    await a.git("push", "-q", "origin", "main");
    const from = async (branch, text) => { await a.git("switch", "-qc", branch, one); return a.commit("a", text); };
    const [first, second] = [await from("t1", "Ana"), await from("t2", "Cleo")];
    const all = [{ commit: first }, { commit: second }];
    const old = (args, options) => args[0] === "merge-tree" ? Promise.reject(new TeamError("usage: git merge-tree")) : openRepository(a.folder)(args, options);
    for (const [branch, text, files] of [["back", "x", ["a", "c"]], ["ana", "Ana", ["c"]], ["cleo", "Cleo", ["c"]], ["new", "Ana and Cleo", ["a", "c"]]]) {
      await a.git("switch", "-qc", branch, "t1");
      await assert.rejects(a.git("merge", "-q", "--no-edit", "t2"));
      a.write("a", text);
      await a.git("commit", "-qam", "Merge");
      await a.commit("c");
      await a.git("push", "-q", "origin", branch);
      const look = (git, ...tasks) => openBranches(git).pushedWork({ branch, files: [] }, ...tasks);
      assert.deepEqual((await look(openRepository(a.folder), all)).files, files, branch);
      assert.deepEqual((await look(openRepository(a.folder), [], all)).files, files, branch);
      if (files.length > 1) await refused(look(old, all), /too old to check a/); // It never says that nothing changed.
    }
  });

  test("a look at the work says when there is nothing to save, and what a teammate can see", async () => {
    const { a, remote, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a, [task("Ana", "a"), task("Ben", "b")]);
    assert.deepEqual((({ isMine, isThere, isSafe, commands }) => [isMine, isThere, isSafe, commands])(await a.work("T1")), [true, false, true, []]);
    assert.deepEqual((({ isMine, isThere, commands }) => [isMine, isThere, commands])(await a.work("T2")), [false, false, []]); // Nobody started it.
    a.write("a", "half");
    b.write("b", "something of Ben");
    assert.deepEqual((({ isMine, isThere, commands }) => [isMine, isThere, commands])(await b.work("T1")), [false, false, []]); // Never commands for the task of another person.
    await type(a, (await a.work("T1")).commands);
    assert.equal((await b.work("T1")).isThere, true);
    // GitHub goes away after the plan was read. There is no answer then, and never "safe".
    const branches = openBranches(openRepository(a.folder));
    await a.git("remote", "set-url", "origin", remote + "-gone");
    await assert.rejects(branches.unsaved({ id: "T1", branch: T1 }), TeamError);
  });

  test("a hand-over of started work is one step, and the next person can finish what stands on earlier work of the first", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const first = await begin(a, [task("Ana", "a"), task("Ana", "c"), task("Ben", "b")]);
    await a.commit("a", "Ana's finished code");
    await a.git("push", "-q", "origin", first);
    await a.finishTask({}); // Not merged. The next branch of Ana starts on it.
    const second = await a.startTask();
    await a.follow(second.commands);
    await a.commit("c", "half");
    await a.git("push", "-q", "origin", second.task.branch);

    await refused(b.act("hand", { task: "T2", to: "Ben" }), /T2 is in progress, so it stays with Ana\. If the work stopped, put it back first\./);
    await a.act("hand", { task: "T2", to: "Ben", note: "No usage left", stopped: true });
    const { tasks, messages } = await a.read();
    assert.deepEqual([tasks[1].owner, tasks[1].state, tasks[1].starters, tasks[1].note], ["Ben", "todo", ["Ana"], "No usage left"]);
    assert.match(messages.at(-1).text, /^You have T2 now: Build c\. Ana started it\. No usage left$/);
    await refused(a.act("hand", { task: "T2", to: "Ana", stopped: true }), /T2 is not in progress/);

    const next = await b.startTask("T2");
    assert.deepEqual([next.before, next.isThere], [["Ana"], true]);
    await b.follow(next.commands);
    assert.equal(await b.git("show", "HEAD:c"), "half");
    await b.commit("c", "all of it");
    await b.git("push", "-q", "origin", next.task.branch);
    assert.equal((await b.finishTask({ task: "T2" })).task.state, "done"); // Before, "a" counted as a change of Ben in the files of Ana.
  });

  test("a person who took over a task still may not change finished files of the first person", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const first = await begin(a, [task("Ana", "a"), task("Ana", "c"), task("Ana", "a")]);
    await a.commit("a", "Ana's finished code");
    await a.git("push", "-q", "origin", first);
    await a.finishTask({});
    const second = await a.startTask();
    await a.follow(second.commands);
    await a.commit("c", "half");
    await a.git("push", "-q", "origin", second.task.branch);
    await a.act("hand", { task: "T2", to: "Ben", stopped: true });
    await b.follow((await b.startTask()).commands);
    await b.commit("a", "Ben was here");
    await b.git("push", "-q", "origin", second.task.branch);
    await refused(b.finishTask({}), /files of other people: a \(T1, Ana\)/);
    await refused(b.act("hand", { task: "T3", to: "Ben" }), /T1 and T3 both change “a”\. T1 is finished but not in the main branch\. Merge T1 first, or: /);
  });

  test("a completely new plan waits for the people who work, keeps their branches, and tells everyone", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await begin(a, [{ ...task("Ana", "a"), files: ["a", "package.json"] }, task("Ben", "b")]);
    const second = await b.startTask();
    assert.deepEqual(second.packages, [{ file: "package.json", id: "T1", owner: "Ana" }]);
    const idea = { name: "New idea", goal: "g", tasks: [task("Ana", "x"), task("Ben", "y", ["T1"])] };
    await refused(b.previewPlan(idea), /works on this plan now: T1 \(Ana\) and T2 \(Ben\)/);
    await a.commit("a", "finished");
    await a.git("push", "-q", "origin", T1);
    await a.finishTask({});
    await b.act("release", { task: "T2" });
    const { code, unmerged, old } = await b.previewPlan(idea);
    assert.deepEqual([unmerged.map(({ id }) => id), old.map(({ id }) => id)], [["T1"], ["T1", "T2"]]);
    // Somebody starts again after the look: the old code is no yes for that.
    await b.startTask("T2");
    await refused(b.savePlan(idea, code), /works on this plan now: T2 \(Ben\)/);
    await b.act("release", { task: "T2" });
    const team = await b.savePlan(idea, (await b.previewPlan(idea)).code);
    assert.deepEqual(team.tasks.map(({ id, needs, state }) => [id, needs, state]), [["T3", [], "todo"], ["T4", ["T3"], "todo"]]);
    assert.deepEqual(team.messages.slice(-3).map(({ text }) => text), [
      "The team has a new plan. The old tasks are not on the board any more. Do not work on them.",
      "These old branches stay on GitHub: t1-build-a (T1, Ana).",
      "These old branches are not on GitHub. If there is work on them, it is only on the computer of that person: t2-build-b (T2, Ben).",
    ]);
    const fresh = await a.startTask();
    assert.deepEqual([fresh.task.id, fresh.task.branch], ["T3", "2-t3-build-x"]);
  });

  test("a new plan says where the work of the old branches is, also after somebody deleted them", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben"), c = await clone("Cleo");
    for (const [session, name] of [[b, "Ben"], [c, "Cleo"]]) await session.act("join", { name });
    await begin(a, [task("Ana", "a"), task("Ben", "b"), task("Cleo", "c")]);
    const names = [T1];
    for (const [session, file] of [[b, "b"], [c, "c"]]) {
      const { task: { branch }, commands } = await session.startTask();
      await session.follow(commands);
      await session.commit(file, "work");
      names.push(branch);
    }
    await a.commit("a", "work");
    for (const [index, session] of [a, b, c].entries()) await session.git("push", "-q", "origin", names[index]);
    await a.finishTask({});
    await b.finishTask({});
    await c.act("release", { task: "T3" });
    // T1 is merged, and somebody opens it again. T2 is finished, but not merged. T3 is put back. Then all branches are deleted.
    await a.git("switch", "-q", "main");
    await a.git("merge", "-q", T1);
    await a.git("push", "-q", "origin", "main");
    await a.act("reopen", { task: "T1" });
    await b.git("push", "-q", "origin", "--delete", ...names);
    const idea = { tasks: [task("Ana", "x"), task("Ben", "y", ["T1"])] };
    const { code, unmerged, renamed } = await a.previewPlan(idea); // This computer still remembers its own branch.
    assert.deepEqual([unmerged.map(({ id }) => id), renamed], [["T2"], [["T1", "T4"], ["T2", "T5"]]]);
    assert.deepEqual((await a.savePlan(idea, code)).messages.slice(-3).map(({ text }) => text), [
      "These old branches are gone, but their finished work is in the main branch: t1-build-a (T1, Ana).",
      "These old branches are gone from GitHub, and Runthrough does not see their finished work in the main branch. Look there first. If it is missing, ask that person to push the branch again: t2-build-b (T2, Ben).",
      "These old branches are not on GitHub. If there is work on them, it is only on the computer of that person: t3-build-c (T3, Cleo).",
    ]);
  });

  test("a plan that somebody saw before a new task came is refused", async () => {
    const { a } = await repo();
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a")] });
    const next = { tasks: [task("Ana", "b")] };
    const { code } = await a.previewPlan(next);
    await a.act("add", { task: task("Ana", "c") });
    await refused(a.savePlan(next, code), /not the division that the user agreed to/);
    assert.equal((await a.read()).tasks.length, 2);
  });

  test("a project that nobody can read again never leaves the computer", async () => {
    const { a } = await repo();
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a")] });
    await refused(a.update((team) => ({ ...team, tasks: [team.tasks[0], team.tasks[0]] })), /wrong task number/);
    assert.equal((await a.read()).tasks.length, 1);
  });

  test("the page and the assistant can look at GitHub at the same time from one folder", async () => {
    const { a, clone } = await repo();
    const c = await clone("Cleo");
    const branch = await begin(a);
    await a.commit("a");
    await a.git("push", "origin", branch);
    await a.finishTask({});
    const others = Array.from({ length: 3 }, () => openSession(a.folder));
    for (const text of ["one", "two"]) {
      await c.commit("other", text);
      await c.git("push", "origin", "main");
      for (const view of await Promise.all(others.map((session) => session.view()))) assert.equal(view.team.tasks[0].state, "done");
    }
  });

  test("personal Git settings do not change what Runthrough sees", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a"), task("Ben", "b", ["T1"])]);
    await a.commit("a", "Ana's code");
    await a.git("push", "origin", branch);
    await a.finishTask({});
    const second = await b.startTask();
    await b.follow(second.commands);
    await b.commit("b", "Ben's code");
    await b.git("push", "origin", second.task.branch);
    // A program that stands in for GPG. With this setting, "git log" prints its answer before each signed commit.
    b.write("../gpg", "#!/bin/sh\ncat >/dev/null\necho 'Good signature from Ben' >&2\n[ \"$1\" = --status-fd=2 ] && echo '[GNUPG:] SIG_CREATED D' >&2\necho '-----BEGIN PGP SIGNATURE-----'\necho x\necho '-----END PGP SIGNATURE-----'\n");
    chmodSync(join(b.folder, "../gpg"), 0o755);
    for (const [name, value] of [["log.showSignature", "true"], ["diff.relative", "true"], ["core.autocrlf", "true"], ["gpg.program", join(b.folder, "../gpg")]]) await b.git("config", name, value);
    await b.git("commit", "--amend", "-q", "-S", "--no-edit");
    assert.match(await b.git("log", "-1", "--format=%H"), /Good signature/); // The setting works in this test.
    await b.git("push", "-qf", "origin", second.task.branch);
    assert.equal((await b.finishTask({})).task.state, "done");
  });

  test("a squash merge counts when a person repaired a conflict on the branch first", async () => {
    const { a, clone } = await repo();
    const c = await clone("Cleo");
    await c.act("join", { name: "Cleo" });
    await begin(a, [{ ...task("Ana", "a"), files: ["a"] }, task("Cleo", "c")]);
    await a.commit("a", "of Ana\n");
    await a.git("push", "-q", "origin", T1);
    await a.finishTask({});
    // Somebody changes the same lines in the main branch. "Resolve conflicts" on GitHub then puts the main branch into T1.
    await c.commit("a", "of Cleo\n");
    await c.git("push", "-q", "origin", "main");
    await c.git("fetch", "-q");
    await c.git("switch", "-q", T1);
    await assert.rejects(c.git("merge", "-q", "main"));
    await c.commit("a", "of Cleo\nof Ana\n");
    await c.git("push", "-q", "origin", T1);
    assert.deepEqual((await a.view()).merged, []);
    await c.git("switch", "-q", "main");
    await c.git("merge", "-q", "--squash", T1);
    await c.git("commit", "-qm", "Squash");
    await c.git("push", "-q", "origin", "main");
    assert.deepEqual((await a.view()).merged, ["T1"]);
    // Also after later work in the same lines.
    await c.commit("a", "newer\n");
    await c.git("push", "-q", "origin", "main");
    assert.deepEqual((await a.view()).merged, ["T1"]);
  });

  test("work that somebody takes back on a branch, or in a conflict, never counts as merged", async () => {
    for (const how of ["on another branch", "on the same branch", "in the conflict", "after the conflict", "in the next conflict"]) {
      const { a } = await repo();
      await begin(a);
      await a.commit("a", "of Ana\n");
      await a.git("push", "-q", "origin", T1);
      await a.finishTask({});
      if (how === "on another branch") await a.git("switch", "-q", "-c", "other");
      if (how.startsWith("on ")) await a.git("revert", "--no-edit", "HEAD");
      await a.git("push", "-q", "origin", "HEAD");
      await a.git("switch", "-q", "main");
      await a.commit("a", "of Cleo\n");
      await a.git("push", "-q", "origin", "main");
      if (how === "in the conflict") {
        await a.git("switch", "-q", T1);
        await assert.rejects(a.git("merge", "-q", "main"));
        await a.commit("a", "of Cleo\n"); // Nothing of Ana is left.
        await a.git("push", "-q", "origin", T1);
      }
      if (["after the conflict", "in the next conflict"].includes(how)) {
        await a.git("switch", "-q", T1);
        await assert.rejects(a.git("merge", "-q", "main"));
        await a.commit("a", "of Cleo\nof Ana\n");
        if (how === "in the next conflict") {
          await a.git("switch", "-q", "main");
          await a.commit("a", "newer, of Cleo\n");
          await a.git("push", "-q", "origin", "main");
          await a.git("switch", "-q", T1);
          await assert.rejects(a.git("merge", "-q", "main"));
          await a.commit("a", "newer, of Cleo\n");
        } else await a.commit("a", "of Cleo\n"); // As with "git checkout main -- a".
        await a.git("push", "-q", "origin", T1);
      }
      assert.deepEqual((await a.view()).merged, [], how);
    }
  });

  test("work that comes to a branch after its merge takes away the green end, until it is merged or the branch is gone", async () => {
    for (const how of ["merge", "squash"]) {
      const { a, clone } = await repo();
      const c = await clone("Cleo");
      const bring = async () => {
        await c.git("fetch", "-q");
        await c.git("merge", "-q", ...(how === "merge" ? ["--no-ff", "--no-edit"] : ["--squash"]), `origin/${T1}`);
        if (how === "squash") await c.git("commit", "-qm", "Squash");
        await c.git("push", "-q", "origin", "main");
      };
      const look = async () => { const { merged, newer, main } = await a.view(); return [merged, newer, main]; };
      await begin(a);
      await a.commit("a", "of Ana\n");
      await a.git("push", "-q", "origin", T1);
      await a.finishTask({});
      await bring();
      assert.deepEqual(await look(), [["T1"], [], "main"]);
      // To bring the main branch into the branch of the task is no new work.
      await a.git("fetch", "-q");
      await a.git("merge", "-q", "--no-edit", "origin/main");
      await a.git("push", "-q", "origin", T1);
      assert.deepEqual(await look(), [["T1"], [], "main"], how);
      await a.commit("late", "forgotten\n");
      await a.git("push", "-q", "origin", T1);
      assert.deepEqual(await look(), [[], ["T1"], ""], how);
      // The rules still know that the finished work is there, so a new task in the same place needs nothing.
      await a.act("add", { task: { ...task("Ana", "a"), title: "More" } });
      await a.act("remove", { task: "T2" });
      await bring();
      assert.deepEqual(await look(), [["T1"], [], "main"], how);
      // Nobody needs the next commit. The person deletes the branch on GitHub, and that is enough.
      await a.commit("later", "a try\n");
      await a.git("push", "-q", "origin", T1);
      assert.deepEqual((await look())[1], ["T1"]);
      await c.git("push", "-q", "origin", "--delete", T1);
      assert.deepEqual(await look(), [["T1"], [], "main"], how);
    }
  });

  test("when Git has trouble for a moment, the answer is not remembered", async () => {
    const { a, clone } = await repo();
    const branch = await begin(a), c = await clone("Cleo");
    await a.commit("a");
    await a.git("push", "-q", "origin", branch);
    const { task: done } = await a.finishTask({});
    await c.git("merge", "-q", "--squash", `origin/${branch}`).catch(() => c.git("fetch", "-q").then(() => c.git("merge", "-q", "--squash", `origin/${branch}`)));
    await c.git("commit", "-qm", "Squash");
    await c.git("push", "-q", "origin", "main");
    const real = openRepository(a.folder);
    let isDown = true;
    const git = Object.assign((args, options) => {
      if (!isDown || args[0] !== "merge-tree") return real(args, options);
      git.troubles += 1;
      return Promise.reject(new TeamError("No answer in time"));
    }, { troubles: 0 });
    const branches = openBranches(git);
    assert.deepEqual([...(await branches.merged([done])).commits], []);
    isDown = false;
    assert.deepEqual([...(await branches.merged([done], { maxAge: 20_000 })).commits], [done.commit]);
  });

  test("one look uses one answer of GitHub, also when somebody pushes in the middle of it", async () => {
    const { a, clone } = await repo();
    const branch = await begin(a), c = await clone("Cleo");
    await a.commit("a");
    await a.git("push", "-q", "origin", branch);
    const { task: done } = await a.finishTask({});
    const real = openRepository(a.folder), first = await real(["ls-remote", "--symref", "origin", "HEAD", "refs/heads/*"]);
    // The list of the branches is from before a repair on the branch and a merge of the finished work alone. The commits are from after it.
    await a.commit("late", "a repair\n");
    await a.git("push", "-q", "origin", branch);
    await c.git("fetch", "-q");
    await c.git("merge", "-q", "--no-ff", "--no-edit", done.commit);
    await c.git("push", "-q", "origin", "main");
    let isOld = true;
    const git = Object.assign((args, options) => (isOld && args[0] === "ls-remote" ? Promise.resolve(first) : real(args, options)), { troubles: 0 });
    const branches = openBranches(git);
    assert.deepEqual([...(await branches.merged([done])).commits], []); // Never "merged, and nothing newer".
    isOld = false;
    const now = await branches.merged([done]);
    assert.deepEqual([...now.commits], [done.commit]);
    // A slower request with the old answer ends in the meantime. It does not change what this one saw.
    isOld = true;
    await branches.merged([done]);
    assert.deepEqual(await branches.newer([done], now), [done]);
  });

  test("only the last branch is left to merge if it has the work of the others, also with a squash merge after a conflict", async () => {
    for (const how of ["merge", "squash"]) {
      const { a, clone } = await repo();
      const [b, c] = [await clone("Ben"), await clone("Cleo")];
      await b.act("join", { name: "Ben" });
      await begin(a, [task("Ana", "a"), task("Ben", "b"), task("Ben", "c", ["T1"])]);
      const save = async (who) => { await who.git("push", "-q", "origin", "HEAD"); await who.finishTask({}); };
      await a.commit("package.json", "of Ana\n");
      await a.commit("a");
      await save(a);
      await b.follow((await b.startTask("T2")).commands);
      await b.commit("package.json", "of Ben\n");
      await b.commit("b");
      await save(b);
      const { commands } = await b.startTask("T3");
      await assert.rejects(b.follow(commands)); // Both have the same new file.
      await b.commit("package.json", "of both\n");
      await b.commit("c");
      await save(b);
      const look = async () => { const { merged, inside } = await a.view(); return [merged, inside]; };
      assert.deepEqual(await look(), [[], ["T1", "T2"]]);
      // A branch with newer work than the last one stays in the list.
      await a.commit("a", "repair\n");
      await a.git("push", "-q", "origin", "HEAD");
      assert.deepEqual(await look(), [[], ["T2"]]);
      await a.git("reset", "-q", "--hard", "HEAD~1");
      await a.git("push", "-q", "--force", "origin", "HEAD");
      assert.deepEqual(await look(), [[], ["T1", "T2"]]);
      // Nobody can merge a branch that is gone, so it hides no other one.
      await b.git("push", "-q", "origin", "--delete", "t3-build-c");
      assert.deepEqual(await look(), [[], []]);
      await b.git("push", "-q", "origin", "t3-build-c");
      await c.git("fetch", "-q");
      await c.git("merge", "-q", ...(how === "merge" ? ["--no-ff", "--no-edit"] : ["--squash"]), "origin/t3-build-c");
      if (how === "squash") await c.git("commit", "-qm", "Squash");
      await c.git("push", "-q", "origin", "main");
      const end = await a.view();
      assert.deepEqual([end.merged, end.inside, end.main], [["T1", "T2", "T3"], [], "main"], how);
      // The next task sees the same: it does not bring the old work of T1 again.
      await a.act("add", { task: { ...task("Ana", "a", ["T1"]), title: "More" } });
      assert.deepEqual((await a.startTask("T4")).commands.filter((line) => line.startsWith("git merge")), [], how);
    }
  });

  test("a task does not end while its files are not committed, unless the user leaves them out", async () => {
    const { a } = await repo();
    const branch = await begin(a);
    await a.commit("a", "one\n");
    await a.git("push", "-q", "origin", branch);
    a.write("a", "two\n");
    a.write("other.txt", "in no task\n");
    const before = await a.git("ls-remote", "origin", ref);
    await refused(a.finishTask({}), /^These files of T1 are not committed, so the team would not get them: a\. Commit them on t1-build-a, then run: git push -u origin t1-build-a\nIf they should stay only on this computer, .*ask the user\. After a yes, finish the task again with unsaved_ok\.$/);
    await refused(a.finishTask({ withoutCode: true }), /^These files of T1 are not committed/);
    assert.equal(await a.git("ls-remote", "origin", ref), before);
    assert.deepEqual((await a.finishTask({ unsaved_ok: true })).open, ["a", "other.txt"]);
    // Files in no task never stop the end.
    await a.act("reopen", { task: "T1" });
    await a.startTask();
    await a.commit("a", "two\n");
    await a.git("push", "-q", "origin", branch);
    assert.deepEqual((await a.finishTask({})).open, ["other.txt"]);
  });

  test("a squash merge still counts after later work changes the same lines", async () => {
    const { a, clone } = await repo();
    const c = await clone("Cleo");
    const branch = await begin(a, [task("Ana", "a"), task("Ana", "b")]);
    await a.commit("a", "Ana's code");
    await a.git("push", "origin", branch);
    await a.finishTask({});
    await c.git("fetch", "-q");
    await c.git("merge", "--squash", "origin/" + branch);
    await c.git("commit", "-qm", "Squash");
    await c.commit("a", "Newer code on the same line");
    await c.git("push", "origin", "main");
    assert.deepEqual((await a.view()).merged, ["T1"]);
  });

  test("a wrong file that is put back no longer blocks the task", async () => {
    const { a, clone } = await repo();
    await (await clone("Ben")).act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a"), task("Ben", "base")]);
    await a.commit("a");
    await a.commit("base", "Ana was here");
    await a.git("push", "origin", branch);
    await assert.rejects(a.finishTask({}), /files of other people: base \(T2, Ben\)/);
    await a.commit("base", "original");
    await a.git("push", "origin", branch);
    assert.equal((await a.finishTask({})).task.state, "done");
  });

  test("a task may put back what an earlier task changed, also when the main branch moved on", async () => {
    const { a, clone } = await repo();
    const [b, c] = [await clone("Ben"), await clone("Cleo")];
    await b.act("join", { name: "Ben" });
    const first = await begin(a, [task("Ana", "base"), task("Ben", "base", ["T1"])]);
    await a.commit("base", "Ana's version");
    await a.git("push", "origin", first);
    await a.finishTask({});
    const second = await b.startTask();
    await b.follow(second.commands);
    await b.git("commit", "-q", "--allow-empty", "-m", "Nothing yet");
    await b.git("push", "origin", second.task.branch);
    await refused(b.finishTask({}), /no new work/);
    await b.commit("base", "original");
    await b.git("push", "origin", second.task.branch);
    await c.commit("other", "more work");
    await c.git("push", "origin", "main");
    assert.equal((await b.finishTask({ note: "Back to the first version" })).task.state, "done");
  });

  test("three tasks in a row can change one file there and back", async () => {
    const { a, clone } = await repo();
    const [b, c] = [await clone("Ben"), await clone("Cleo")];
    await b.act("join", { name: "Ben" });
    await c.act("join", { name: "Cleo" });
    await begin(a, [task("Ana", "base"), task("Ben", "base", ["T1"]), task("Cleo", "base", ["T2"])]);
    for (const [person, text] of [[a, "A"], [b, "B"], [c, "A"]]) {
      const { task: own, commands } = await person.startTask();
      if (person !== a) await person.follow(commands);
      await person.commit("base", text);
      await person.git("push", "origin", own.branch);
      assert.equal((await person.finishTask({})).task.state, "done");
    }
  });

  test("a file that is put back stays out of the way when its owner changes it in the main branch", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const branch = await begin(a, [task("Ana", "a"), task("Ben", "base")]);
    await a.commit("a");
    await a.commit("base", "Ana was here");
    await a.commit("base", "original");
    await a.git("push", "origin", branch);
    await b.commit("base", "Ben's new version");
    await b.git("push", "origin", "main");
    assert.equal((await a.finishTask({})).task.state, "done");
  });

  for (const isSquashed of [true, false]) test(`an old copy of another person's file is refused, also if the earlier task is ${isSquashed ? "" : "not "}in the main branch`, async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const first = await begin(a, [task("Ana", "a"), task("Ana", "b", ["T1"]), task("Ben", "base")]);
    await a.commit("a");
    await a.git("push", "origin", first);
    await a.finishTask({});
    if (isSquashed) {
      await b.git("fetch", "-q");
      await b.git("merge", "--squash", "origin/" + first);
      await b.git("commit", "-qm", "Squash");
    }
    await b.commit("base", "Ben's new version");
    await b.git("push", "origin", "main");
    const second = await a.startTask();
    await a.follow(second.commands);
    await a.commit("b");
    await a.commit("base", "original");
    await a.git("push", "origin", second.task.branch);
    await assert.rejects(a.finishTask({}), /files of other people: base \(T3, Ben\)/);
  });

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

  test("the lines in the guide take back a change that nobody can read", async () => {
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
    assert.equal(lines.length, 2);
    for (const line of lines) await a.git(...line);
    assert.deepEqual(await a.read(), good);
    assert.equal(await bare("log", "--format=%s", "-1", ref), "Start T1");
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

  /** Runs the lines of an answer as a person does: each one exactly as it stands there. */
  const runLines = async (person, promise) => {
    const words = await promise.then(() => assert.fail("The task ended"), (error) => error.message);
    const lines = words.split("\n").filter((line) => line.startsWith("git "));
    assert.ok(lines.length, words);
    for (const line of lines) await person.git(...line.split(" ").slice(1));
    return words;
  };
  const twoTasks = async () => {
    const all = await repo(), b = await all.clone("Ben");
    await b.act("join", { name: "Ben" });
    await all.a.act("join", { name: "Ana" });
    await all.a.plan({ tasks: [task("Ana", "a"), task("Ben", "b"), task("Ana", "c")] });
    await all.a.startTask();
    return { ...all, b };
  };
  const onGitHub = (a, branch) => a.git("ls-tree", "-r", "--name-only", "origin/" + branch);

  test("work on the wrong branch does not get lost: the answer names the place, and its lines bring the work to the task", async () => {
    const places = {
      "main on this computer": async (a) => { await a.commit("a"); },
      "feature/food on this computer": async (a) => {
        await a.git("switch", "-qc", "feature/food");
        await a.commit("a");
        await a.git("push", "-q", "-u", "origin", "feature/food");
        await a.git("switch", "-q", "main");
      },
      "feature/food on GitHub": async (a, clone) => {
        const other = await clone("another computer");
        await other.git("switch", "-qc", "feature/food");
        await other.commit("a");
        await other.git("push", "-q", "origin", "feature/food");
      },
      "a commit without a branch on this computer": async (a) => { await a.git("switch", "-q", "--detach"); await a.commit("a"); },
    };
    await Promise.all(Object.entries(places).flatMap(([place, make]) => ["none", "here", "GitHub"].map(async (state) => {
      const { a, clone } = await twoTasks();
      if (state !== "none") await a.git("branch", "--no-track", T1, "main");
      if (state === "GitHub") {
        await a.git("push", "-q", "origin", T1);
        await a.git("branch", "-D", T1);
      }
      await make(a, clone);
      const words = await a.finishTask({ withoutCode: true }).then(() => assert.fail(place + state), (error) => error.message);
      assert.ok(words.startsWith(`The work on T1 is not on its branch t1-build-a. There are commits with files of T1 on ${place}: a. Run:\ngit switch `), words);
      assert.match(words, /\nThen finish T1 again|then push\. Then finish T1 again, without withoutCode\./);
      assert.match(words, /are not for T1, or if nobody needs them, do not run these lines\. Tell the user what is there, and ask\. After a yes, finish T1 again with withoutCode and unsaved_ok/);
      assert.equal(await runLines(a, a.finishTask({})), words); // The same text for both ways to end.
      assert.equal((await a.finishTask({})).task.state, "done", place + state);
      assert.equal(await onGitHub(a, T1), "a\nbase");
    })));
  });

  test("work on the branch of the last task, or a part that is on another branch, does not get lost", async () => {
    const { a } = await twoTasks();
    await a.git("switch", "-qc", T1);
    await a.commit("a");
    await a.git("push", "-q", "-u", "origin", T1);
    // A part of T1 is on the main branch of this computer, where the folder is now.
    await a.git("switch", "-q", "main");
    await a.commit("a", "more work");
    await a.git("reset", "-q", "--hard", "HEAD~1");
    await a.git("merge", "-q", "--ff-only", T1);
    await a.commit("a", "more work");
    assert.match(await runLines(a, a.finishTask({})), /^The branch t1-build-a does not have all the work on T1\. There are commits with files of T1 on main on this computer: a\. [^]*After a yes, finish T1 again with unsaved_ok\.$/);
    assert.equal(await a.git("show", `origin/${T1}:a`), "more work");
    assert.equal((await a.finishTask({})).task.state, "done");
    // The next task begins, and nobody changes the branch.
    await a.startTask("T3");
    await a.commit("c");
    await a.git("push", "-q");
    assert.match(await runLines(a, a.finishTask({ task: "T3" })), /on t1-build-a on this computer: c\. Run:\ngit switch -c t3-build-c\ngit push -u origin t3-build-c\n/);
    const { task: ended, others } = await a.finishTask({ task: "T3" });
    assert.deepEqual([ended.state, others], ["done", []]);
  });

  test("the user can say that commits on another branch are not for the task", async () => {
    const { a } = await twoTasks();
    await a.commit("a", "an experiment");
    await refused(a.finishTask({ withoutCode: true }), /ask\. After a yes/);
    assert.equal((await a.finishTask({ withoutCode: true, unsaved_ok: true })).task.state, "done");
    // Or the real work is on the branch of the task, and the folder is still on the other branch.
    await a.act("reopen", { task: "T1" });
    await a.startTask("T1");
    await a.git("switch", "-qc", T1, "origin/main");
    await a.commit("a", "the real work");
    await a.git("push", "-q", "origin", T1);
    await a.git("switch", "-q", "main");
    await refused(a.finishTask({ task: "T1" }), /^The branch t1-build-a does not have all the work on T1/);
    assert.equal((await a.finishTask({ task: "T1", unsaved_ok: true })).task.state, "done");
  });

  test("two places with work for a task are both in the answer, and only the user knows the second one", async () => {
    const { a } = await twoTasks();
    await a.git("switch", "-qc", "try", "main");
    await a.commit("a", "one");
    await a.git("switch", "-qc", "copy"); // The same commits in two places are one place.
    await a.git("switch", "-q", "main");
    mkdirSync(join(a.folder, "A"), { recursive: true });
    await a.commit("A/more", "two");
    await refused(a.finishTask({}), /on main on this computer: A\/more\. Run:\ngit switch -c t1-build-a\ngit push -u origin t1-build-a\n[^]*There are also commits with files of T1 on (try|copy) on this computer: a\. Ask the user if they are for T1 too\. If yes, run this before the push:\ngit merge --no-edit [0-9a-f]{40}\nIf the commits are not for T1/);
  });

  test("work that is safe, or that belongs to somebody else, is no reason for an alarm", async () => {
    const cases = {
      "the main branch has it": async ({ a }) => { await a.commit("a"); await a.git("push", "-q", "origin", "main"); },
      "a squash of it, and newer work on the same line": async ({ a, b }) => {
        await a.git("switch", "-qc", "food");
        await a.commit("a", "one");
        await a.commit("a", "two");
        await a.git("push", "-q", "origin", "food");
        await b.git("fetch", "-q");
        await b.git("merge", "-q", "--squash", "origin/food");
        await b.git("commit", "-qm", "Squash");
        await b.commit("a", "three");
        await b.git("push", "-q", "origin", "main");
      },
      "the same change as a new commit in the main branch, and newer work": async ({ a, b }) => {
        await a.git("switch", "-qc", "food");
        const commit = await a.commit("a", "one");
        await a.commit("b", "of Ben");
        await a.git("push", "-q", "origin", "food");
        await b.commit("base", "moved on");
        await b.git("fetch", "-q");
        await b.git("cherry-pick", commit);
        await b.commit("a", "newer");
        await b.git("push", "-q", "origin", "main");
      },
      "the same file, written two times": async ({ a, b }) => {
        await b.commit("base", "moved on");
        await b.commit("a", "same");
        await b.git("push", "-q", "origin", "main");
        await a.commit("a", "same");
      },
      "a change that somebody took back": async ({ a }) => { await a.commit("a"); await a.git("revert", "--no-edit", "HEAD"); },
      "work on other files, also with a name that looks the same": async ({ a }) => { await a.commit("a2"); await a.commit("ab.js"); await a.commit("c"); },
      "a teammate has the file on the branch of a task": async ({ b }) => {
        await b.follow((await b.startTask()).commands);
        await b.commit("a", "of Ben");
        await b.git("push", "-q", "origin", "t2-build-b");
      },
      "an old branch on GitHub": async ({ b }) => {
        await b.git("switch", "-qc", "old-design");
        b.write("a", "old");
        await b.git("add", "a");
        await run("git", ["commit", "-qm", "Old"], { cwd: b.folder, env: { ...process.env, GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z" } });
        await b.git("push", "-q", "origin", "old-design");
      },
      "a branch that the user deleted on GitHub": async ({ a, b }) => {
        await b.git("switch", "-qc", "food");
        await b.commit("a");
        await b.git("push", "-q", "origin", "food");
        await a.git("fetch", "-q");
        await b.git("push", "-q", "origin", "--delete", "food");
      },
    };
    await Promise.all(Object.entries(cases).map(async ([name, make]) => {
      const all = await twoTasks();
      await make(all);
      await refused(all.a.finishTask({}), /^The branch t1-build-a is not on this computer, and not on GitHub yet\. Run:\ngit switch -c t1-build-a\nCommit your work there, then run:\ngit push -u origin t1-build-a\nIf the work is in the main branch on GitHub already, finish the task with withoutCode\.$/);
      assert.equal((await all.a.finishTask({ withoutCode: true })).task.state, "done", name);
    }));
  });

  test("finished work is no alarm for the next task on the same files, also after a new commit with the same change", async () => {
    const { a } = await repo();
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a"), task("Ana", "a", ["T1"])] });
    await a.startTask();
    // The first commit was on the main branch of this computer, and a copy of it went to the branch.
    const commit = await a.commit("a", "one");
    await a.git("switch", "-qc", T1, "origin/main");
    await a.commit("base", "first");
    await a.git("cherry-pick", commit);
    await a.commit("a", "two");
    await a.git("push", "-q", "origin", T1);
    await a.finishTask({});
    await a.startTask("T2");
    await a.git("switch", "-q", "main");
    assert.equal((await a.finishTask({ withoutCode: true })).task.state, "done");
    // The branch of another open task of the same person has its own work in the same file.
    await a.act("add", { task: { ...task("Ana", "a"), title: "Three" } });
    await a.act("add", { task: { ...task("Ana", "a"), title: "Four" } });
    await a.follow((await a.startTask("T3")).commands);
    await a.commit("a", "three");
    await a.git("push", "-q", "-u", "origin", "HEAD");
    await a.act("release", { task: "T3" });
    await a.startTask("T4");
    assert.equal((await a.finishTask({ task: "T4", withoutCode: true })).task.state, "done");
  });

  test("a branch that a friend pushed to and that has a new commit here gets a merge, and no push that GitHub refuses", async () => {
    for (const isOn of [true, false]) {
      const { a, b } = await twoTasks();
      await a.git("switch", "-qc", T1);
      await a.commit("a");
      await a.git("push", "-q", "-u", "origin", T1);
      await b.git("fetch", "-q");
      await b.git("switch", "-q", T1);
      await b.commit("help", "of Ben");
      await b.git("push", "-q");
      await a.commit("a", "newer work");
      await assert.rejects(a.git("push", "-q", "origin", T1)); // This is why the answer cannot be only "git push".
      if (!isOn) await a.git("switch", "-q", "main");
      const expected = `1 commit is not on GitHub yet. The branch ${T1} on GitHub also has work that this computer does not have. Run:\n${isOn ? "" : `git switch ${T1}\n`}git fetch origin\ngit merge --no-edit origin/${T1}\ngit push -u origin ${T1}\nIf the merge conflicts, keep the work of both, commit, and then push. Do not use a force push: it deletes the other work on GitHub.`;
      assert.equal(await runLines(a, a.finishTask({})), expected);
      assert.equal((await a.finishTask({})).task.state, "done");
      assert.equal(await onGitHub(a, T1), "a\nbase\nhelp");
      assert.equal(await a.git("show", `origin/${T1}:a`), "newer work");
    }
  });

  for (const first of ["Ana", "Ben"]) test(`work on the open branch of a friend comes to its own branch without the friend's commits, and a merge of both keeps all files, ${first} first`, async () => {
    const { a, b } = await twoTasks();
    await a.git("switch", "-qc", T1);
    const theirs = await a.commit("a", "of Ana");
    await a.git("push", "-q", "-u", "origin", T1);
    await b.startTask(); // Ben looks at the branch of Ana, and forgets the lines of this answer.
    await b.git("fetch", "-q");
    await b.git("switch", "-q", T1);
    const commits = [await b.commit("b", "of Ben"), await b.commit("helper", "in no task")];
    const lines = `git switch -c ${T2} --no-track origin/main\ngit cherry-pick ${commits.join(" ")}\ngit push -u origin ${T2}\n`;
    const words = await runLines(b, b.finishTask({}));
    assert.ok(words.includes(`on ${T1} on this computer: b. This place also has unfinished commits that are not for T2, and these lines leave them out: ${theirs.slice(0, 7)} “Work”. Run:\n${lines}`), words);
    assert.match(words, /If the cherry-pick conflicts, /);
    assert.equal(await onGitHub(b, T2), "b\nbase\nhelper");
    // The branch exists already. Then the new commit goes on top of it.
    await b.git("switch", "-q", T1);
    const more = await b.commit("b", "more of Ben");
    assert.ok((await runLines(b, b.finishTask({}))).includes(`Run:\ngit switch ${T2}\ngit cherry-pick ${more}\ngit push`));
    assert.equal((await b.finishTask({})).task.state, "done");
    assert.equal((await a.finishTask({})).task.state, "done");
    await a.git("fetch", "-q");
    await a.git("switch", "-q", "main");
    for (const branch of first === "Ana" ? [T1, T2] : [T2, T1]) await a.git("merge", "-q", "--no-ff", "--no-edit", `origin/${branch}`);
    assert.equal(await a.git("ls-files"), "a\nb\nbase\nhelper");
    assert.equal(await a.git("show", "HEAD:b"), "more of Ben");
  });

  test("unfinished commits of another own task stay out of the lines, and a commit for two tasks is a question without lines", async () => {
    const { a } = await twoTasks();
    await a.git("switch", "-qc", T1);
    const [other, helper] = [await a.commit("a", "not pushed"), await a.commit("helper")];
    await a.act("release", { task: "T1" });
    await a.startTask("T3");
    const commit = await a.commit("c");
    const words = await runLines(a, a.finishTask({ task: "T3" }));
    assert.ok(words.includes(`leave them out: ${other.slice(0, 7)} “Work”. Run:\ngit switch -c t3-build-c --no-track origin/main\ngit cherry-pick ${helper} ${commit}\ngit push`), words);
    assert.equal(await onGitHub(a, "t3-build-c"), "base\nc\nhelper");
    assert.equal((await a.finishTask({ task: "T3" })).task.state, "done");
    // One commit for two open tasks.
    await a.startTask("T1");
    await a.git("switch", "-q", "main");
    a.write("a", "for T1");
    const both = await a.commit("b", "for T2").then(() => a.git("add", "a")).then(() => a.git("commit", "-q", "--amend", "--no-edit")).then(() => a.git("rev-parse", "HEAD"));
    await a.git("branch", "-D", T1);
    await assert.rejects(a.finishTask({ task: "T1" }), ({ message }) => {
      assert.ok(message.includes(`on main on this computer: a. These commits also change files of other open tasks: ${both.slice(0, 7)} (a, b). Do not merge or copy them as they are. Ask the user, and divide each one`), message);
      assert.doesNotMatch(message, /^git /m);
      return true;
    });
  });

  test("a merge with changes of its own is a question without lines, because a cherry-pick would lose them", async () => {
    const { a } = await twoTasks();
    await a.git("switch", "-qc", T1);
    await a.commit("a", "not pushed");
    await a.act("release", { task: "T1" });
    await a.startTask("T3");
    await a.git("switch", "-qc", "helper");
    await a.commit("helper");
    await a.git("switch", "-q", T1);
    await a.commit("c", "first");
    await a.git("merge", "-q", "--no-commit", "--no-ff", "helper");
    a.write("c", "newest");
    await a.git("add", "c");
    await a.git("commit", "-qm", "Merge");
    const merge = (await a.git("rev-parse", "HEAD")).slice(0, 7);
    await assert.rejects(a.finishTask({ task: "T3" }), ({ message }) => {
      assert.ok(message.includes(`This branch also has unfinished work of other tasks, and merges (${merge}). So no line can copy only the work on T3. Ask the user.`), message);
      assert.doesNotMatch(message, /^git /m);
      return true;
    });
  });

  test("a tag with the name of the branch does not change what the lines bring", async () => {
    const { a } = await twoTasks();
    await a.git("switch", "-qc", "demo", "main");
    await a.commit("a", "of Ana");
    await a.git("tag", "demo", "main");
    await a.git("switch", "-q", "main");
    await runLines(a, a.finishTask({}));
    assert.equal(await onGitHub(a, T1), "a\nbase");
    assert.equal((await a.finishTask({})).task.state, "done");
  });

  test("a branch that has the commits of a friend is made again, and the friend's file stays in the main branch", async () => {
    const { a, b } = await twoTasks();
    await a.git("switch", "-qc", T1);
    await a.commit("a", "of Ana");
    await a.git("push", "-q", "-u", "origin", T1);
    await b.startTask();
    await b.git("fetch", "-q");
    await b.git("switch", "-qc", T2, "--no-track", `origin/${T1}`);
    const commit = await b.commit("b", "of Ben");
    await b.git("push", "-q", "origin", T2);
    await refused(b.finishTask({}), /changes files of other people: a \(T1, Ana\)\. Undo those changes\. .* But if these changes came with commits of a teammate, do not delete or revert them, .*with git switch -C and git cherry-pick/);
    await b.git("switch", "-q", "-C", T2, "--no-track", "origin/main");
    await b.git("cherry-pick", commit);
    assert.match(await runLines(b, b.finishTask({})), /has a version that this computer had before/);
    assert.equal((await b.finishTask({})).task.state, "done");
    assert.equal(await onGitHub(b, T2), "b\nbase");
  });

  test("after an amend or a removed commit, the old version does not come back, and only the user can replace it on GitHub", async () => {
    const changes = {
      "1 commit is not on GitHub yet. ": {
        amend: async (a) => { a.write("a", "without the key"); await a.git("commit", "-qa", "--amend", "-m", "Work"); },
        "a dropped commit, and a new one": async (a) => { await a.git("reset", "-q", "--hard", "HEAD~1"); await a.commit("a", "without the key"); },
      },
      "": { "only a dropped commit": async (a) => { await a.git("reset", "-q", "--hard", "HEAD~1"); } },
    };
    for (const [start, ways] of Object.entries(changes)) for (const [name, change] of Object.entries(ways)) {
      const { a, b } = await twoTasks();
      await a.git("switch", "-qc", T1);
      if (name !== "amend") await a.commit("a");
      const old = await a.commit(name === "amend" ? "a" : ".env", "KEY=secret");
      await a.git("push", "-q", "-u", "origin", T1);
      await change(a);
      const line = `git push --force-with-lease=${T1}:${old} origin ${T1}`;
      const expected = `${start}The branch ${T1} on GitHub has a version that this computer had before. Commits were changed or removed here after the push. Ask the user if the version on GitHub can be replaced. After a yes, run:\n${line}\nAfter a no, merge origin/${T1} into ${T1}, and then push. If a password or key was in it, make a new one: GitHub can still have the old commit.`;
      await refused(a.finishTask({}), new RegExp(`^${expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
      if (name === "amend") {
        // A friend pushes after this answer. The line does not delete that commit.
        await b.git("fetch", "-q");
        await b.git("switch", "-q", T1);
        const theirs = await b.commit("help", "of Ben");
        await b.git("push", "-q");
        await assert.rejects(a.git(...line.split(" ").slice(1)), /stale info/);
        assert.equal((await b.git("ls-remote", "origin", T1)).split("\t")[0], theirs);
        const both = `has commits that were removed here (${old.slice(0, 7)}), and newer work on top of them. Ask the user. If the removed commits may come back, run:\ngit fetch origin\ngit merge --no-edit origin/${T1}\ngit push -u origin ${T1}\nIf not, do not run these lines. Ask the person who pushed the newer work, and make the branch right together.`;
        await assert.rejects(a.finishTask({}), ({ message }) => { assert.ok(message.startsWith(`${start}The branch ${T1} on GitHub ${both}`), message); return true; });
        // Also without a new commit here, because the team would get the removed one.
        await a.git("reset", "-q", "--hard", "origin/main");
        await assert.rejects(a.finishTask({}), ({ message }) => { assert.ok(message.startsWith(`The branch ${T1} on GitHub ${both}`), message); return true; });
        continue;
      }
      await runLines(a, a.finishTask({}));
      assert.equal((await a.finishTask({})).task.state, "done", name);
      assert.equal(await onGitHub(a, T1), "a\nbase");
    }
  });

  test("before a replacement on GitHub, the answer names the work of a friend that it deletes, and only then", async () => {
    const byBen = ["--author", "Ben\u200b Lee <ben@example.invalid>"];
    const again = async (a) => { await a.git("reset", "-q", "--hard", "HEAD~1"); await a.commit("a", "newer"); };
    const ways = {
      "a reset removes the commit of Ben": { change: again, names: "help" },
      "a reset removes the changes that Ben made in a merge": {
        change: again, names: "help",
        async push(b) {
          await b.git("switch", "-qc", "side", "origin/main");
          await b.commit("side");
          await b.git("switch", "-q", T1);
          await b.git("merge", "-q", "--no-ff", "--no-commit", "side");
          b.write("help", "of Ben");
          await b.git("add", "help");
          await b.git("commit", "-qm", "Merge", ...byBen);
        },
      },
      "the commit of Ben stays, on top of a changed one": {
        async change(a) {
          const theirs = await a.git("rev-parse", "HEAD");
          await again(a);
          await a.git("cherry-pick", theirs);
        },
      },
      "another branch on GitHub has the commit of Ben": { change: again, after: (b) => b.git("push", "-q", "origin", "HEAD:refs/heads/ben-help") },
      "the new version has other spaces in the file of Ben": { async change(a) { await again(a); await a.commit("help", "ofBen"); }, names: "help" },
      "Ben changed the commit of Ana": {
        change: again, names: "a, help",
        async push(b) {
          b.write("help", "of Ben");
          b.write("a", "of Ben");
          await b.git("add", "-A");
          await run("git", ["commit", "-q", "--amend", "--no-edit"], { cwd: b.folder, env: { ...process.env, GIT_COMMITTER_NAME: "Ben Lee", GIT_COMMITTER_EMAIL: "ben@example.invalid" } });
        },
      },
      // Windows has no such name.
      ...(process.platform !== "win32" && Object.fromEntries(["\u0001help", "\nhelp", `\u0001${"a".repeat(40)}`].map((file, number) => [`a strange name of a file, ${number}`, { change: again, file, names: number < 2 ? "help" : "a".repeat(40) }]))),
      "Ana put the work of Ben into another file": {
        names: "base",
        async push(b) {
          b.write("base", "of Ben");
          await b.git("commit", "-qam", "Base", ...byBen);
        },
        async change(a) {
          a.write("copy", "of Ben");
          await a.git("checkout", "-q", "HEAD~1", "--", "base");
          await a.git("add", "-A");
          await a.git("commit", "-qm", "Copy");
          await a.git("push", "-q");
          await a.git("reset", "-q", "--hard", "HEAD~2");
          await a.commit("a", "newer");
        },
      },
      "Ana gave the file of Ben a new name": {
        names: "help",
        async change(a) {
          await a.git("mv", "help", "newhelp");
          await a.git("commit", "-qm", "Rename");
          await a.git("push", "-q");
          await a.git("reset", "-q", "--hard", "HEAD~2");
          await a.commit("a", "newer");
        },
      },
    };
    await Promise.all(Object.entries(ways).map(async ([name, { change, names, push, after, file = "help" }]) => {
      const { a, b } = await twoTasks();
      await a.git("switch", "-qc", T1);
      await a.commit("a");
      await a.git("push", "-q", "-u", "origin", T1);
      await b.git("fetch", "-q");
      await b.git("switch", "-q", T1);
      if (push) await push(b);
      else {
        b.write(file, "of Ben");
        await b.git("add", file);
        await b.git("commit", "-qm", "Help", ...byBen);
      }
      await b.git("push", "-q", "--force", "origin", T1);
      await after?.(b);
      await a.git("fetch", "-q");
      await a.git("reset", "-q", "--hard", `origin/${T1}`);
      await change(a);
      const old = await a.git("rev-parse", `origin/${T1}`);
      const words = await runLines(a, a.finishTask({}));
      const friend = names ? `It also has work of Ben Lee: ${names}. A replacement can delete it there, so ask Ben Lee too. ` : "";
      assert.ok(words.includes(` were changed or removed here after the push. ${friend}Ask the user if the version on GitHub can be replaced. After a yes, run:\ngit push --force-with-lease=${T1}:${old} origin ${T1}\n`), `${name}: ${words}`);
      assert.equal((await a.finishTask({})).task.state, "done", name);
      assert.equal((await onGitHub(a, T1)).includes("help"), /stays|spaces/.test(name), name);
    }));
  });

  test("a task whose branch is not on this computer gets lines that make it first", async () => {
    const make = `git switch -c ${T1}`, push = `git push -u origin ${T1}`, saved = (name = `${T1}-saved`) => [`git switch -c ${name}`, "git fetch origin", `git switch --no-overwrite-ignore -c ${T1} --no-track origin/${T1}`, `git merge --no-edit ${name}`, push];
    const open = "These files of T1 are not committed, so the team would not get them: a. The branch", ways = {
      "no work": { start: `The branch ${T1} is not on this computer, and not on GitHub yet. Run:\n`, lines: [make, push] },
      "open work": { start: `${open} ${T1} is not on this computer. Run:\n`, lines: [make, push], write: "a" },
      "GitHub has the branch": { start: `${open} ${T1} is not on this computer. Run:\n`, lines: saved(), write: "a", theirs: "help" },
      "GitHub has the same file": { start: `${open} ${T1} is not on this computer. Run:\n`, lines: saved(), write: "a", theirs: "a" },
      "the name for the saved work is taken": { start: `${open} ${T1} is not on this computer. Run:\n`, lines: saved(`${T1}-saved-2`), write: "a", theirs: "help", before: (a) => a.git("branch", `${T1}-saved`) },
      "a clone of only one branch": { start: `${open} ${T1} is not on this computer. Run:\n`, lines: saved(), write: "a", theirs: "help", before: (a) => a.git("config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main") },
    };
    await Promise.all(Object.entries(ways).flatMap(([name, way]) => [true, false].filter((withoutCode) => way.write || !withoutCode).map(async (withoutCode) => {
      const { a, b } = await twoTasks();
      if (way.theirs) {
        await b.git("switch", "-qc", T1);
        await b.commit(way.theirs, "new");
        await b.git("push", "-q", "origin", T1);
      }
      await way.before?.(a);
      if (way.write) a.write(way.write, "new");
      const words = await a.finishTask({ withoutCode }).then(() => assert.fail(name), (error) => error.message);
      assert.ok(words.startsWith(way.start), `${name}: ${words}`);
      const [first, ...rest] = words.split("\n").filter((line) => line.startsWith("git "));
      assert.deepEqual([first, ...rest], way.lines, name);
      assert.ok(words.includes(`${first}\nCommit your work there, then run:\n${rest[0]}`), words);
      await a.git(...first.split(" ").slice(1));
      await a.commit("a", "new");
      for (const line of rest) await a.git(...line.split(" ").slice(1));
      assert.equal((await a.finishTask({})).task.state, "done", name);
      assert.equal(await onGitHub(a, T1), way.theirs === "help" ? "a\nbase\nhelp" : "a\nbase", name);
    })));
    // A file that Git ignores here, and that a friend has in the branch: Git must stop and keep it.
    const { a: ana, b: ben } = await twoTasks();
    await ben.git("switch", "-qc", T1);
    await ben.commit("secret", "of Ben");
    await ben.git("push", "-q", "origin", T1);
    ana.write(".git/info/exclude", "secret\n");
    ana.write("secret", "of Ana");
    ana.write("a", "new");
    const [first, get, change] = (await ana.finishTask({}).then(() => assert.fail(), (error) => error.message)).split("\n").filter((line) => line.startsWith("git "));
    await ana.git(...first.split(" ").slice(1));
    await ana.commit("a", "new");
    await ana.git(...get.split(" ").slice(1));
    await assert.rejects(ana.git(...change.split(" ").slice(1)));
    assert.equal(readFileSync(join(ana.folder, "secret"), "utf8"), "of Ana");
    // Git cannot make a branch in the middle of a merge or a rebase.
    const { a: busy } = await twoTasks();
    await busy.git("switch", "-qc", "side");
    await busy.commit("side");
    await busy.git("switch", "-q", "main");
    await busy.git("merge", "-q", "--no-ff", "--no-commit", "side");
    busy.write("a", "new");
    await refused(busy.finishTask({}), /The branch t1-build-a is not on this computer\. If Git is in the middle of a merge, a rebase or a cherry-pick, end that first\. Then run:\ngit switch -c t1-build-a\n/);
    await busy.git("merge", "--abort");
    await busy.git("checkout", "-q", "--detach");
    busy.write("a", "new");
    await refused(busy.finishTask({}), /not on this computer\. If Git is in the middle of a merge, a rebase/);
    // With the branch here, "git push" is enough.
    const { a } = await twoTasks();
    await a.git("switch", "-qc", T1);
    await refused(a.finishTask({}), /^The branch t1-build-a is not on GitHub yet\. Commit your work, then run: git push -u origin t1-build-a\nIf the work is in the main branch on GitHub already, finish the task with withoutCode\.$/);
  });

  test("a branch on GitHub with commits of another person is a question first, with the name of the person", async () => {
    const { a, b } = await twoTasks();
    await b.git("switch", "-qc", "ben-draft");
    b.write("a", "of Ben");
    await b.git("add", "a");
    await b.git("commit", "-qm", "Draft", "--author", "Ben\u200b Lee <ben@example.invalid>");
    await b.git("push", "-q", "origin", "ben-draft");
    const end = `Only after a yes, run:\ngit switch -c t1-build-a --no-track ${await b.git("rev-parse", "HEAD")}\ngit push -u origin t1-build-a\nThen finish T1 again, without withoutCode.`;
    const words = `The branch ben-draft on GitHub, with commits by Ben Lee, also changes files of T1: a. Ask the user first if this is work on T1. If not, finish T1 again with withoutCode and unsaved_ok, or push its real work first. ${end}`;
    for (const withoutCode of [true, false]) await assert.rejects(a.finishTask({ withoutCode }), (error) => { assert.equal(error.message, words); return true; });
    // Work of this person is the first place in the answer.
    await a.commit("a", "of Ana");
    await a.git("switch", "-q", "--detach", "origin/main");
    await refused(a.finishTask({}), /^The work on T1 is not on its branch t1-build-a\. There are commits with files of T1 on main on this computer: a\. Run:[^]*There are also commits with files of T1 on ben-draft on GitHub, with commits by Ben Lee: a\. Ask the user/);
  });

  test("a connection that ends after a save says that the change can be saved already", async () => {
    const { a, remote } = await twoTasks();
    // GitHub takes the push. Then it is gone for the answer, and for the look after it.
    const [cut, config] = [join(remote, "..", "cut"), join(remote, "config")].map((path) => path.replaceAll("\\", "/")), before = readFileSync(config, "utf8");
    writeFileSync(cut, `git receive-pack "$@"\ngit config -f "${config}" core.repositoryformatversion 99\nexit 1\n`);
    await a.git("config", "remote.origin.receivepack", `sh '${cut}'`);
    await refused(a.act("add", { task: { ...task("Ana", "slides"), title: "Slides" } }), /^The connection to GitHub stopped while Runthrough saved this change\. It can be saved already, so do not do it again yet\. When GitHub answers again, look at the board of the team first \(an AI calls team_status\)\. Do it again only if the change is not there\.$/);
    writeFileSync(config, before);
    await a.git("config", "--unset", "remote.origin.receivepack");
    // The look shows the change, so nobody does it again, and the work goes on.
    assert.deepEqual((await a.view()).team.tasks.filter(({ title }) => title === "Slides").map(({ id }) => id), ["T4"]);
    assert.equal((await a.finishTask({ withoutCode: true })).task.state, "done");
  });

  test("a save that GitHub refuses shows the reason of GitHub, and works after the repair", async () => {
    const { a, remote } = await twoTasks();
    const hook = join(remote, "hooks", "pre-receive");
    mkdirSync(join(remote, "hooks"), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\necho 'error: GH013: Repository rule violations found for refs/runthrough/state.' >&2\necho >&2\necho '- Cannot create ref due to creations being restricted.' >&2\nexit 1\n", { mode: 0o755 });
    chmodSync(hook, 0o755);
    await refused(a.finishTask({ withoutCode: true }), /^GitHub refused this change\. GitHub says: “GH013: Repository rule violations found: Cannot create ref due to creations being restricted\.”\. Ask the owner of the repository to look at its rules on GitHub\.$/);
    await rm(hook);
    assert.equal((await a.finishTask({ withoutCode: true })).task.state, "done");
  });

  test("new work after an end without code counts, also in the same session", async () => {
    const { a } = await repo();
    await begin(a);
    await a.git("commit", "-q", "--allow-empty", "-m", "Notes");
    assert.equal((await a.finishTask({ withoutCode: true })).task.state, "done");
    await a.act("reopen", { task: "T1" });
    await a.follow((await a.startTask("T1")).commands);
    await a.commit("a", "Ana's code");
    await refused(a.finishTask({ withoutCode: true }), /^The branch t1-build-a on this computer has work that the team would not get: a\./);
    // No answer of Git is not the same as "no work", at both ends of a task.
    const real = openRepository(a.folder);
    const branches = openBranches((args, options) => (args.at(-1).startsWith(`refs/heads/${T1}`) ? Promise.reject(new TeamError("No answer in time")) : real(args, options)));
    const task = { id: "T1", branch: T1, files: ["a"] };
    await refused(branches.noWork(task, [], []), /^No answer in time/);
    await a.git("push", "-q", "origin", `HEAD~1:refs/heads/${T1}`);
    await refused(branches.pushedWork(task, [], []), /^No answer in time/);
  });

  test("a task ends without code if its branch has no work of its own, or if the main branch has it", async () => {
    const { a, clone } = await repo();
    const c = await clone("Cleo");
    await c.act("join", { name: "Cleo" });
    const start = async () => { const { task, commands } = await a.startTask(); await a.follow(commands); return task.branch; };
    const end = async () => (await a.finishTask({ withoutCode: true })).task.state;
    // 1. Finished work of an earlier task is under the branch, and that work is not merged yet.
    const first = await begin(a, [task("Ana", "a"), task("Ana", "b"), task("Ana", "d"), task("Cleo", "c")]);
    await a.commit("a", "Ana's code");
    await a.git("push", "-q", "origin", first);
    await a.finishTask({});
    await a.git("push", "-q", "origin", await start());
    assert.equal(await end(), "done");
    // 2. A squash merge, and later work in the same lines of the main branch.
    const third = await start();
    await a.commit("d", "Ana's code\n");
    await a.git("push", "-q", "origin", third);
    await c.git("fetch", "-q");
    await c.git("merge", "-q", "--squash", "origin/" + third);
    await c.git("commit", "-qm", "Squash");
    await c.commit("d", "newer\n");
    await c.git("push", "-q", "origin", "main");
    assert.equal(await end(), "done");
  });

  test("a new branch with a name like a deleted one stops nobody, and other remembered branches stay", async () => {
    const { a, clone } = await repo();
    const b = await clone("Ben");
    await a.git("push", "-q", "origin", "main:fix", "main:dev/x", "main:gone");
    await begin(b);
    const known = async () => (await b.git("for-each-ref", "--format=%(refname:lstrip=3)", "refs/remotes/origin")).split("\n");
    await b.git("fetch", "-q");
    await a.git("push", "-q", "origin", ":fix", ":dev/x", ":gone");
    await a.git("push", "-q", "origin", "main:fix/login", "main:dev");
    assert.ok((await b.startTask()).commands.length);
    assert.deepEqual((await known()).filter((name) => /^(dev|fix|gone)/.test(name)), ["dev", "fix/login", "gone"]);
  });

  test("a changed shared project cannot send a person to the main branch or to the branch of another task", async () => {
    const { a, clone, bare } = await repo();
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a"), task("Ben", "b")] });
    const setBranch = (branch) => b.update((team) => ({ ...team, tasks: team.tasks.map((item) => (item.id === "T1" ? { ...item, branch } : item)) }));
    for (const [branch, words] of [["main", /^main is the main branch of this repository, so T1 cannot use it/], ["t2-build-b", /^t2-build-b is the branch of T2 \(Ben\)/]]) {
      await setBranch(branch);
      await refused(a.startTask(), words);
      assert.equal((await a.read()).tasks[0].state, "todo"); // Nobody has a task that cannot go on.
      await refused(a.work("T1"), words);
    }
    // Somebody makes the branch of Ben the main branch on GitHub, while the program of Ben runs.
    await b.view();
    await bare("branch", "t2-build-b", "main");
    await bare("symbolic-ref", "HEAD", "refs/heads/t2-build-b");
    await refused(b.startTask(), /^t2-build-b is the main branch of this repository, so T2 cannot use it/);
    await bare("symbolic-ref", "HEAD", "refs/heads/main");
    assert.equal((await b.startTask()).task.branch, "t2-build-b"); // Ben has done nothing wrong.
    await setBranch("");
    await a.startTask();
    await setBranch("main");
    await refused(a.startTask(), /is the main branch/); // Also a task that is in progress already.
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
  const said = await traced(() => act({ do: "say", text: "Hello" }));
  assert.equal(said.answer.team.messages.at(-1).text, "Hello");
  assert.equal(asksGitHub(said.runs).includes("fetch"), false, said.runs.join("\n"));
  // Any other action gives the newest board, and a message after it does not go back to the old one.
  const due = await act({ do: "due", at: Date.now() + 3600_000 });
  assert.deepEqual([due.problem, due.merged], [undefined, ["T1"]]);
  assert.deepEqual((await act({ do: "say", text: "Merged" })).merged, ["T1"]);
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
