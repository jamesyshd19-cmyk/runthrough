// Work that is not on GitHub yet, and the lines that save it.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { openSession } from "../scripts/team/session.mjs";
import { savedWords } from "../src/ui/team-words.js";
import { begin, home, ref, refused, repo, T1, task, type } from "./git-team.js";

describe("Team Git sessions: from the start to safe work", { concurrency: 3 }, () => {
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
});
