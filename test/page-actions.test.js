import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { pageActions } from "../scripts/team/page-actions.mjs";
import { TeamError } from "../src/team.js";

const message = { do: "say", text: "Ready" };

test("a full list keeps the pending save and lets a repeat wait for it", async () => {
  const { run, check } = pageActions({ limit: 1 });
  const id = randomUUID();
  let end;
  const pending = new Promise(done => { end = done; });
  const once = run({ id }, message, () => pending);
  const again = run({ id }, message, assert.fail);
  assert.deepEqual(check(id), {});
  await assert.rejects(run({ id: randomUUID() }, message, assert.fail), /busy/);
  end("first");
  assert.equal(await once, "first");
  assert.equal(await again, undefined); // Read the current board.
  assert.deepEqual(check(id), { confirmed: id });
  assert.equal(await run({ id: randomUUID() }, message, () => "next"), "next");
  assert.deepEqual(check(id), { missing: id });
  await assert.rejects(run({ id, retry: true }, message, assert.fail), { code: "UNKNOWN_ACTION" });
});

test("a late retry cannot turn a forgotten result into a second save", async () => {
  let now = 0;
  const { run } = pageActions({ now: () => now });
  const id = randomUUID();
  await run({ id }, message, () => "saved");
  now += 60 * 60_000;
  await assert.rejects(run({ id, retry: true }, message, assert.fail), { code: "UNKNOWN_ACTION" });
  await assert.rejects(run({ retry: true }, message, assert.fail), { code: "UNKNOWN_ACTION" });
});

test("a repeat gets the same refusal or uncertainty while an older page can still save", async () => {
  const { run } = pageActions();
  for (const code of ["NAME_TAKEN", "MAYBE_SAVED"]) {
    const id = randomUUID(), fail = () => { throw new TeamError("Check first.", code); };
    await assert.rejects(run({ id }, message, fail), { code });
    await assert.rejects(run({ id }, message, assert.fail), { code, message: "Check first." });
  }
  assert.equal(await run({}, message, () => "older page"), "older page");
  await assert.rejects(run({ id: "invalid" }, message, assert.fail), TeamError);
});

test("an unexpected failure is uncertain on the first send as well as on a repeat", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { run, check } = pageActions();
  const id = randomUUID();
  const first = run({ id }, message, () => { throw Error("No answer"); });
  const waiting = run({ id }, message, assert.fail);
  await Promise.all([first, waiting].map(result => assert.rejects(result, { code: "MAYBE_SAVED" })));
  await assert.rejects(run({ id }, message, assert.fail), { code: "MAYBE_SAVED" });
  assert.deepEqual(check(id), {});
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[0].message, "No answer");
});
