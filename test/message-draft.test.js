import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  CHOOSE, DECISION, editMessage, finishMessage, matchesDraft, messageBody, readMessage, trackMessage, writeMessage,
} from "../src/ui/message-draft.js";

const me = "Ana", server = randomUUID();

function click(draft, text, to = "", task) {
  const action = { id: randomUUID(), server, me, body: messageBody(me, text, to, task) };
  trackMessage(draft, action);
  return action;
}

test("a reload preserves the exact original POST and task even if T2 has since left the board", () => {
  for (const [to, last] of [["Bo", '"to":"Bo"'], [DECISION, '"decision":true']]) {
    const draft = readMessage(null, me), text = "Ship T2 first.";
    const original = click(draft, text, to, "T2");
    const expected = `{"do":"say","reviewedBy":"Ana","text":"Ship T2 first.","task":"T2",${last}}`;
    assert.equal(JSON.stringify(original.body), expected);
    const [saved] = readMessage(writeMessage(draft, text, to), me).pending;
    assert.deepEqual([saved.id, saved.server, saved.me], [original.id, server, me]);
    assert.equal(JSON.stringify(saved.body), expected);
    assert.ok(!saved.edited && matchesDraft(saved.body, text, to));
  }
});

test("only an explicit Everyone choice can restore a send to the whole team", () => {
  const draft = readMessage(null, me), text = "Demo in five minutes.";
  click(draft, text);
  const raw = writeMessage(draft, text, "");
  const everyone = readMessage(raw, me);
  assert.equal(everyone.to, "");
  assert.equal(everyone.pending[0].body.to, "");
  const saved = JSON.parse(raw);
  delete saved.to;
  const missing = readMessage(JSON.stringify(saved), me);
  assert.equal(missing.to, CHOOSE);
  assert.equal(missing.pending[0].body, null);
});

test("refusing a later send leaves the earlier check number intact", () => {
  const draft = readMessage(null, me);
  const first = click(draft, "Slides are ready.");
  editMessage(draft, "Can you present?", "Bo");
  const later = click(draft, "Can you present?", "Bo");
  finishMessage(draft, later.id);
  const saved = readMessage(writeMessage(draft, "Can you present?", "Bo"), me);
  assert.deepEqual(saved.pending.map(item => item.id), [first.id]);
  assert.equal(saved.pending[0].body, null);
});

test("a damaged receipt cannot be used for a retry or hide a read warning", () => {
  const id = randomUUID();
  for (const broken of [[id], "a".repeat(36), "-".repeat(36), undefined]) {
    const raw = JSON.stringify({ text: "Meet outside", to: "Bo", receipts: [{ id: broken }, { id }] });
    const saved = readMessage(raw, me);
    assert.equal(saved.older, true);
    assert.deepEqual(saved.pending.map(item => item.id), [id]);
    assert.equal(saved.text, "Meet outside");
    assert.equal(saved.to, "Bo");
  }
});

test("only the two newest IDs survive and the warning outlasts both checks", () => {
  const draft = readMessage(null, me);
  const first = click(draft, "First build");
  const second = click(draft, "Second build"), third = click(draft, "Final build");
  const raw = writeMessage(draft, "Final build", "");
  const { receipts } = JSON.parse(raw);
  assert.deepEqual(receipts.map(item => item.id), [third.id, second.id]);
  const overflow = readMessage(JSON.stringify({ text: "Final build", to: "", receipts: [...receipts, { id: first.id }] }), me);
  assert.deepEqual(overflow.pending.map(item => item.id), [third.id, second.id]);
  assert.equal(overflow.older, true);
  const saved = readMessage(raw, me);
  assert.equal(saved.older, true);
  finishMessage(saved, second.id);
  finishMessage(saved, third.id);
  assert.equal(readMessage(writeMessage(saved, "", ""), me).older, true);
});

test("tab storage keeps the current words once and no history after edits", () => {
  const draft = readMessage(null, me);
  click(draft, "Meet in room 4", "Bo");
  editMessage(draft, "Use room 5", DECISION);
  click(draft, "Use room 5", DECISION);
  assert.equal(writeMessage(draft, "Use room 5", DECISION).match(/Use room 5/g)?.length, 1);
  const current = "Meet outside";
  editMessage(draft, current, "");
  const raw = writeMessage(draft, current, "");
  assert.doesNotMatch(raw, /room 4|room 5/);
  assert.equal(raw.match(/Meet outside/g)?.length, 1);
  assert.equal(readMessage(raw, me).text, current);
});

test("retyping identical words cannot let a late receipt clear the draft, even after reload", () => {
  const draft = readMessage(null, me), text = "Ready to demo?";
  const original = click(draft, text, "Bo");
  editMessage(draft, "", "Bo");
  editMessage(draft, text, "Bo");
  assert.equal(original.edited, true);
  const [saved] = readMessage(writeMessage(draft, text, "Bo"), me).pending;
  assert.equal(saved.id, original.id);
  assert.equal(saved.edited, true);
});
