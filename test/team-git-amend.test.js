// A branch on GitHub that differs from the one here.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { openBranches, openRepository } from "../scripts/team/git.mjs";
import { start, TeamError } from "../src/team.js";
import { begin, onGitHub, refused, repo, run, runLines, T1, task, twoTasks } from "./git-team.js";

describe("Team Git sessions: another version on GitHub", { concurrency: 3 }, () => {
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
