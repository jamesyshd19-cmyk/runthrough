// What the view says when Git cannot confirm the tip of the main branch on GitHub: it does not know, and it never guesses.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { callTeamTool } from "../scripts/mcp/team-tools.mjs";
import { openSession } from "../scripts/team/session.mjs";
import { nextThing } from "../src/ui/team-words.js";
import { begin, refused, repo, task, T1 } from "./git-team.js";

const MAIN = "refs/heads/main", KNOWN = "refs/remotes/origin/main";

/** Ana finished T1. With `isMerged`, its work is also in the main branch on GitHub. */
async function finished({ isMerged }) {
  const all = await repo(), { a } = all;
  await begin(a);
  await a.commit("a");
  await a.git("push", "-q", "origin", T1);
  await a.finishTask({});
  if (isMerged) await a.git("push", "-q", "origin", `${T1}:main`);
  return all;
}

/** Takes the main branch away on GitHub. This computer still has its old name, or not. The answer brings the branch back. */
async function loseMain({ a, bare }, isRemembered) {
  const tip = await bare("rev-parse", MAIN);
  await a.git("fetch", "-q");
  await bare("update-ref", "-d", MAIN);
  if (!isRemembered) await a.git("update-ref", "-d", KNOWN);
  return () => bare("update-ref", MAIN, tip);
}

const answer = ({ merged, main }) => ({ merged, main });

function assertUnknown(view, when) {
  assert.equal(view.team.tasks[0].state, "done", when); // The plan itself is still there.
  assert.equal(view.merged, undefined, `${when}: merged`); // Not [], because that says "not merged".
  assert.ok(!view.main, `${when}: main is ${view.main}`);
}

describe("The view without a main branch on GitHub", () => {
  for (const isMerged of [true, false]) for (const isRemembered of [true, false]) {
    test(`${isMerged ? "merged" : "unmerged"} work is unknown until the branch is back, and this computer ${isRemembered ? "remembers" : "forgot"} origin/main`, async () => {
      const all = await finished({ isMerged }), { a } = all;
      const sure = isMerged ? { merged: ["T1"], main: "main" } : { merged: [], main: "" };
      assert.deepEqual(answer(await a.view()), sure);

      const restore = await loseMain(all, isRemembered);
      assertUnknown(await a.view(), "the open session");
      assertUnknown(await a.view(undefined, { maxAge: 60_000 }), "the next question of the page");
      assertUnknown(await openSession(a.folder).view(), "a new session");
      // The view did not change what this test is about.
      assert.equal(await a.git("for-each-ref", "--format=%(refname)", KNOWN), isRemembered ? KNOWN : "");

      await restore();
      assert.deepEqual(answer(await a.view()), sure);
    });
  }

  test("a team that finished only tasks without code needs no main branch for its answer", async () => {
    const all = await repo(), { a } = all;
    await begin(a);
    await a.finishTask({ withoutCode: true });
    await loseMain(all, false);
    assert.deepEqual(answer(await a.view()), { merged: [], main: "main" });
  });

  test("the page and the assistant do not tell anyone to merge or to use the main branch", async (t) => {
    const all = await finished({ isMerged: false }), { a } = all;
    const restore = await loseMain(all, true);
    const previous = process.env.RUNTHROUGH_REPOSITORY;
    process.env.RUNTHROUGH_REPOSITORY = a.folder; // The tool opens its session one time in each process.
    t.after(() => {
      if (previous === undefined) delete process.env.RUNTHROUGH_REPOSITORY;
      else process.env.RUNTHROUGH_REPOSITORY = previous;
    });
    const { title, act } = nextThing(await a.view(), Date.now());
    const { content: [{ text }], isError } = await callTeamTool("team_status");
    assert.equal(isError, false, text);
    assert.match(text, /GitHub did not say if the branches are merged/);
    assert.doesNotMatch(text, /merge these branches|not merged yet|has all the code/);
    assert.doesNotMatch(title, /^Merge|main branch/);
    assert.notEqual(act, "merge");

    const plan = { name: "New plan", goal: "Show it", tasks: [{ ...task("Ana", "b"), minutes: 15 }] };
    const preview = async () => {
      const result = await callTeamTool("plan_work", plan);
      assert.equal(result.isError, false, result.content[0].text);
      return result.content[0].text;
    };
    const unknown = await preview();
    assert.match(unknown, /cannot confirm.*default branch/i);
    assert.doesNotMatch(unknown, /not in the main branch|merge it first/i);
    await restore();
    assert.match(await preview(), /T1 \(Ana\).*merge it first/);
    await a.git("push", "-q", "origin", `${T1}:main`);
    assert.doesNotMatch(await preview(), /cannot confirm|merge it first/i);
  });

  test("overlapping work waits for a known default branch before advising a merge", async () => {
    const all = await finished({ isMerged: true }), { a, clone } = all;
    const b = await clone("Ben");
    await b.act("join", { name: "Ben" });
    const restore = await loseMain(all, true);
    const add = () => a.act("add", { task: task("Ben", "a") });
    await refused(add(), /cannot confirm.*default branch/i);
    assert.equal((await a.read()).tasks.length, 1);
    await restore();
    assert.equal((await add()).tasks.length, 2);
  });

  test("a replacement plan keeps the branch name when neither the branch nor the default is visible", async () => {
    const all = await finished({ isMerged: true }), { a, bare } = all;
    await loseMain(all, true);
    await bare("update-ref", "-d", `refs/heads/${T1}`);
    const plan = { name: "New plan", goal: "Show it", tasks: [task("Ana", "b")] };
    const { code, unmerged } = await a.previewPlan(plan);
    assert.equal(unmerged, null);
    const saved = await a.savePlan(plan, code);
    const notice = saved.messages.at(-1).text;
    assert.match(notice, /cannot confirm the default branch.*t1-build-a \(T1, Ana\)/);
    assert.doesNotMatch(notice, /finished work is in|push the branch again/);
  });
});

describe("The default branch is stable, even with a branch named main", () => {
  const stable = "refs/heads/stable";

  for (const inStable of [true, false]) {
    test(`only ${inStable ? "stable" : "main"} contains T1, and stable disappears`, async () => {
      const { a, bare } = await finished({ isMerged: !inStable });
      await bare("branch", "stable", inStable ? T1 : `${T1}^`);
      await bare("symbolic-ref", "HEAD", stable);
      const sure = inStable ? { merged: ["T1"], main: "stable" } : { merged: [], main: "" };
      assert.deepEqual(answer(await a.view()), sure);

      await a.git("remote", "set-head", "origin", "stable");
      const tip = await bare("rev-parse", stable);
      await bare("update-ref", "-d", stable);
      assertUnknown(await a.view(), "origin/HEAD still points to origin/stable");
      assertUnknown(await a.view(undefined, { maxAge: 60_000 }), "the next poll");
      await a.git("remote", "set-head", "origin", "--delete");
      const fresh = await openSession(a.folder).view();
      assert.equal(fresh.empty, false);
      assertUnknown(fresh, "no origin/HEAD");

      await bare("update-ref", stable, tip);
      assert.deepEqual(answer(await a.view()), sure);
    });
  }

  async function plan(a) {
    await a.act("join", { name: "Ana" });
    await a.plan({ tasks: [task("Ana", "a")] });
  }

  test("a fresh copy without origin/HEAD still sees a nonempty repository", async () => {
    const { a, bare } = await repo();
    await bare("symbolic-ref", "HEAD", stable);
    await a.git("remote", "set-head", "origin", "--delete");
    assert.equal((await openSession(a.folder).view()).empty, false);
  });

  for (const exists of [false, true]) {
    test(`a ${exists ? "previously pushed" : "new"} task branch waits for the default to return`, async () => {
      const { a, bare } = await repo();
      const tip = await a.commit("stable-only");
      await a.git("push", "-q", "origin", "HEAD:stable");
      await bare("symbolic-ref", "HEAD", stable);
      await a.git("remote", "set-head", "origin", "stable");
      await plan(a);
      if (exists) await bare("branch", T1, "main");
      await bare("update-ref", "-d", stable);
      await refused(a.startTask(), /default branch|main branch/i);
      assert.equal((await a.read()).tasks[0].state, "todo");

      await bare("update-ref", stable, tip);
      await a.follow((await a.startTask()).commands);
      assert.equal(await a.git("rev-parse", T1), tip);
    });
  }

  test("an empty repository can start after the first push to stable", async () => {
    const { a, bare } = await repo(true);
    await bare("symbolic-ref", "HEAD", stable);
    await plan(a);
    assert.equal((await a.view()).empty, true);
    await refused(a.startTask(), /is empty/i);
    assert.equal((await a.read()).tasks[0].state, "todo");

    await a.commit("base", "first");
    await a.git("push", "-q", "origin", "HEAD:stable");
    assert.match((await a.startTask()).commands.join(" "), /origin\/stable/);
    assert.equal((await a.view()).empty, false);
  });
});
