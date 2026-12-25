// Work on the wrong branch, and the lines that bring it to its task.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { onGitHub, refused, repo, run, runLines, T1, T2, task, twoTasks } from "./git-team.js";

describe("Team Git sessions: work on another branch", { concurrency: 3 }, () => {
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
});
