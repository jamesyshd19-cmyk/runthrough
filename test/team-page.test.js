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
  const get = async id => (await fetch(address + "?now", id ? { headers: { "X-Runthrough-Check": id } } : {})).json();
  const post = async (body, id = randomUUID(), more = {}) => (await fetch(address, {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Runthrough": "1", "X-Runthrough-Project": project, ...(id && { "X-Runthrough-Action": id }), ...more },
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
  assert.equal((await get()).team.dueAt, at);
  assert.equal(answer.ok, true, answer.problem);
  assert.equal(answer.saved, true);
  assert.equal(answer.stale, true);
  assert.equal(answer.team, undefined); // No invented board or guessed merge status.
  assert.match(answer.problem, /saved/i);
  // An old window replaces the whole board on any ok answer. It can display only the problem text.
  const old = await post({ do: "due", at: 0 }, null);
  writeFileSync(config, before);
  await a.git("config", "--unset", "remote.origin.receivepack");
  assert.equal((await get()).team.dueAt, 0);
  assert.equal(old.ok, false);
  assert.equal(old.saved, true);
  assert.match(old.problem, /saved.*do not send/i);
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

test("two copies of one click send one message, two clicks can send the same words", async (t) => {
  const { a } = await repo();
  await a.act("join", { name: "Ana" });
  const { post } = await page(t, a.folder);
  const id = randomUUID(), body = { do: "say", text: "Ready" };
  const answers = await Promise.all([post(body, id), post(body, id)]);
  assert.ok(answers.every(answer => answer.ok));
  const words = async () => (await a.read()).messages.map(message => message.text);
  assert.deepEqual(await words(), ["Ready"]);
  await a.act("say", { text: "Next" });
  // The first board after "Ready" would hide the message that came later.
  const again = await post(body, id, { "X-Runthrough-Retry": "1" });
  assert.deepEqual(again.team.messages.map(message => message.text), ["Ready", "Next"]);
  assert.equal((await post({ ...body, text: "Other words" }, id)).code, "MAYBE_SAVED");
  assert.equal((await post(body)).ok, true);
  assert.deepEqual(await words(), ["Ready", "Next", "Ready"]);
});

test("a server that does not know the first send never assumes that it failed", async (t) => {
  const { a } = await repo();
  await a.act("join", { name: "Ana" });
  const first = await page(t, a.folder), second = await page(t, a.folder);
  const { serverId } = await first.get();
  assert.ok(serverId);
  const id = randomUUID(), body = { do: "say", text: "Once" };
  const sender = { "X-Runthrough-Server": serverId };
  assert.equal((await first.post(body, id, sender)).ok, true);
  assert.equal((await first.get(id)).confirmed, id);
  assert.equal((await first.get(randomUUID())).confirmed, undefined);
  assert.equal((await second.get(id)).confirmed, undefined);
  assert.equal((await second.get(id)).missing, id);
  // A browser can repeat a request itself. The new server has no record of the old click.
  assert.equal((await second.post(body, id, sender)).code, "UNKNOWN_ACTION");
  // The page can also reload on the new server before a person presses Send again.
  assert.equal((await second.post(body, id, { "X-Runthrough-Retry": "1" })).code, "UNKNOWN_ACTION");
  assert.deepEqual((await a.read()).messages.map(message => message.text), ["Once"]);
});
