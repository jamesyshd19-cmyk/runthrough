// The real page server and an isolated team repository. A change and the board after it can have different outcomes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { projectKey, serve } from "../scripts/serve.mjs";
import { begin, repo } from "./git-team.js";

async function page(t, folder) {
  const { server, url } = await serve(0, folder);
  t.after(() => server.close());
  const address = url + "api/team", project = projectKey(folder);
  const get = async () => (await fetch(address + "?now")).json();
  const post = async (body, id = randomUUID()) => (await fetch(address, {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Runthrough": "1", "X-Runthrough-Project": project, "X-Runthrough-Action": id },
  })).json();
  return { get, post };
}

test("when Git took a change but the page cannot read the branches, the answer still says saved", async (t) => {
  const { a, remote } = await repo();
  await begin(a); // A task with a branch makes a refresh ask Git for the branches.
  const { get, post } = await page(t, a.folder);
  assert.equal((await get()).ok, true);
  // Accept the push, then turn off the test repository before the page can read it.
  const config = join(remote, "config"), before = readFileSync(config);
  const cut = join(remote, "..", "after-push").replaceAll("\\", "/");
  writeFileSync(cut, `git receive-pack "$@" && git config -f "${config.replaceAll("\\", "/")}" core.repositoryformatversion 99\n`);
  await a.git("config", "remote.origin.receivepack", `sh '${cut}'`);
  const at = Date.now() + 3600_000;
  const answer = await post({ do: "due", at });
  assert.equal((await get()).ok, false);
  writeFileSync(config, before);
  await a.git("config", "--unset", "remote.origin.receivepack");
  assert.equal((await get()).team.dueAt, at);
  assert.equal(answer.ok, true, answer.problem);
  assert.equal(answer.saved, true);
  assert.equal(answer.stale, true);
  assert.equal(answer.team, undefined); // No invented board or guessed merge status.
  assert.match(answer.problem, /saved/i);
});

test("a real refusal is still a refusal", async (t) => {
  const { a } = await repo();
  await begin(a);
  const { get, post } = await page(t, a.folder);
  const answer = await post({ do: "due", at: Date.now() - 3600_000 });
  assert.equal(answer.ok, false);
  assert.match(answer.problem, /past/);
  assert.equal(answer.saved, undefined);
  assert.equal((await get()).team.dueAt, 0);
});
