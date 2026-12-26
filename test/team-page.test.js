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

test("a queued message or deadline cannot go out under another name, but a receipt still counts", async (t) => {
  const { a } = await repo();
  await a.act("join", { name: "Ana" });
  const { get, post } = await page(t, a.folder);
  const { me: reviewedBy } = await get();
  const message = { do: "say", reviewedBy, to: "", text: "Ready" }, id = randomUUID();
  const deadline = { do: "due", reviewedBy, at: Date.now() + 3600_000, seenDue: 0 };
  assert.equal((await post(message, id)).ok, true);
  await a.act("join", { name: "Chloe" }); // Ana is still on the team.
  const again = await post(message, id, { "X-Runthrough-Retry": "1" });
  assert.deepEqual([again.ok, again.me, (await get(id)).confirmed], [true, "Chloe", id]);
  for (const body of [message, deadline]) {
    const click = randomUUID();
    const refused = await post(body, click);
    assert.deepEqual([refused.ok, refused.code], [false, "WRITER_CHANGED"]);
    assert.match(refused.problem, /name/i);
    assert.equal((await get(click)).confirmed, undefined);
  }
  const team = await a.read();
  assert.equal(team.dueAt, 0);
  assert.deepEqual(team.messages.map(m => [m.from, m.text]), [["Ana", "Ready"]]);
});

test("a page must send the exact joined name, even for an unchanged deadline", async (t) => {
  const { a } = await repo();
  await a.act("join", { name: "Ana" });
  const { post } = await page(t, a.folder);
  const changes = [{ do: "say", to: "", text: "Ready" }, { do: "due", at: 0 }];
  for (const change of changes) {
    const old = await post({ ...change, fromPage: false }, null);
    assert.equal(old.ok, false);
    assert.match(old.problem, /copy.*reload/i);
    assert.equal((await post({ ...change, reviewedBy: "ANA" })).code, "WRITER_CHANGED");
  }
  await a.act("leave", { name: "Ana" }); // This copy still has Ana in its Git settings.
  for (const change of changes) assert.equal((await post({ ...change, reviewedBy: "Ana" })).code, "WRITER_CHANGED");
  assert.deepEqual((await a.read()).messages, []);
});

test("a stale recipient cannot become a different person or a message to everyone", async (t) => {
  const { a, clone } = await repo(), b = await clone("friend");
  await a.act("join", { name: "Ana" });
  await b.act("join", { name: "Ben" });
  const { get, post } = await page(t, a.folder);
  const { me: reviewedBy } = await get(); // The server can try its last board first. Git will refuse that push.
  const message = { do: "say", reviewedBy, text: "Ready" };
  await b.act("leave", { name: "Ben" });
  await b.act("join", { name: "BEN" });
  for (const choice of [{ to: "Ben" }, {}, { to: null }, { to: "Everyone" }, { to: " " },
    { to: "BEN", decision: true }, { to: "", decision: true }, { to: "", decision: "true" }]) {
    const refused = await post({ ...message, ...choice });
    assert.deepEqual([refused.ok, refused.code], [false, "RECIPIENT_CHANGED"], JSON.stringify(choice));
    assert.match(refused.problem, /choose/i);
  }
  assert.deepEqual((await a.read()).messages, []);
  for (const choice of [{ to: "BEN" }, { to: "" }, { decision: true }]) assert.equal((await post({ ...message, ...choice })).ok, true);
  await a.act("say", { to: "Ben", text: "Typed" }); // A typed name can still differ in case.
  assert.deepEqual((await a.read()).messages.map(m => [m.to, Boolean(m.decision)]), [["BEN", false], ["", false], ["", true], ["BEN", false]]);
});

test("names in the shared file cannot redirect a page choice through the typed name rules", async (t) => {
  const { a } = await repo();
  await a.act("join", { name: "Ana" });
  // Git can bring in a team file with names that the join command would refuse.
  await a.update(team => ({ ...team, people: [...team.people, { name: "Ben" }, { name: "BEN" }, { name: "Everyone" }] }), "Import names");
  const { post } = await page(t, a.folder);
  for (const to of ["BEN", "Everyone"]) {
    assert.equal((await post({ do: "say", reviewedBy: "Ana", to, text: "Ready" })).code, "RECIPIENT_CHANGED");
  }
  await a.update(team => ({ ...team, people: [{ name: "ANA" }, ...team.people] }), "Import a second spelling");
  assert.equal((await post({ do: "due", reviewedBy: "Ana", at: Date.now() + 3600_000 })).code, "WRITER_CHANGED");
  const team = await a.read();
  assert.equal(team.dueAt, 0);
  assert.deepEqual(team.messages, []);
});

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
  const answer = await post({ do: "due", reviewedBy: "Ana", at });
  assert.equal((await get()).ok, false);
  writeFileSync(config, before);
  assert.equal((await get()).team.dueAt, at);
  assert.equal(answer.ok, true, answer.problem);
  assert.equal(answer.saved, true);
  assert.equal(answer.stale, true);
  assert.equal(answer.team, undefined); // No invented board or guessed merge status.
  assert.match(answer.problem, /saved/i);
  // Without an action ID the caller can display only the problem text.
  const old = await post({ do: "due", reviewedBy: "Ana", at: 0 }, null);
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
  const answer = await post({ do: "due", reviewedBy: "Ana", at: Date.now() - 3600_000 });
  assert.equal(answer.ok, false);
  assert.match(answer.problem, /past/);
  assert.equal(answer.saved, undefined);
  assert.equal((await get()).team.dueAt, 0);
});

test("two copies of one click send one message, two clicks can send the same words", async (t) => {
  const { a } = await repo();
  await a.act("join", { name: "Ana" });
  const { post } = await page(t, a.folder);
  const id = randomUUID(), body = { do: "say", reviewedBy: "Ana", to: "", text: "Ready" };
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
  const id = randomUUID(), body = { do: "say", reviewedBy: "Ana", to: "", text: "Once" };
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
