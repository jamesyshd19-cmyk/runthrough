// What counts as merged, and work that goes from one person to another.
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { openBranches, openRepository } from "../scripts/team/git.mjs";
import { openSession } from "../scripts/team/session.mjs";
import { TeamError } from "../src/team.js";
import { begin, person, ref, refused, repo, T1, task, type } from "./git-team.js";

describe("Team Git sessions: hand-overs and merges", { concurrency: 3 }, () => {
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
});
