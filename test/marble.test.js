// Each person of a full team has a marble of their own. Only the page is fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TEAM_LIMITS } from "../src/team.js";

globalThis.window = { addEventListener() {} };
globalThis.document = { querySelector: () => null, createElementNS: () => ({ setAttribute() {} }) };
const { marble } = await import("../src/ui/marble.js");
const { rowPainter, teamColours } = await import("../src/ui/people.js");

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const names = Array.from({ length: TEAM_LIMITS.people }, (_, n) => `Person ${n + 1}`);
const colours = [...teamColours(names).values()];

test("a row ignores case and spaces and updates its colour only when the person or order changes", () => {
  const changes = [];
  const row = { dataset: {
    get owner() { return changes.at(-1); },
    set owner(value) { changes.push(String(value)); },
  } };
  const draw = rowPainter(["Ana", "Ben"]);
  draw(row, " ben ");
  draw(row, "BEN");
  assert.deepEqual(changes, ["1"]);
  const next = rowPainter(["Ben", "Ana"]);
  next(row, "Ben");
  next(row, "");
  assert.deepEqual(changes, ["1", "0", "-1"]);
});

test("each person of a full team has a different colour and a different pattern", () => {
  const skins = colours.map((colour) => /<path fill="(.*?)".*?<g fill=".*?">(.*?)<\/g>/.exec(marble(colour).innerHTML));
  for (const part of [1, 2]) assert.equal(new Set(skins.map((skin) => skin[part])).size, names.length);
});

test("styles.css has the colour of each marble, and words on it are easy to read", () => {
  const light = (colour) => [0.2126, 0.7152, 0.0722].reduce((sum, share, i) => {
    const part = parseInt(colour.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return sum + share * (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
  }, 0.05);
  const contrast = (one, other) => Math.max(light(one) / light(other), light(other) / light(one));
  const ink = /--ink: (#\w{6})/.exec(css)[1];
  for (const colour of colours) {
    const line = css.split("\n").find((text) => text.startsWith(`[data-owner="${colour}"]`)) ?? "";
    const { owner, tint, fill = owner, "on-owner": words = ink } = Object.fromEntries([...line.matchAll(/--([\w-]+): (#\w+)/g)].map(([, name, value]) => [name, value.replace(/^#fff$/, "#ffffff")]));
    assert.ok(marble(colour).innerHTML.startsWith(`<path fill="${owner}"`), `colour ${colour}`);
    for (const [front, back] of [[words, owner], [ink, fill], [ink, tint]]) assert.ok(contrast(front, back) >= 4.5, `${front} on ${back}: ${contrast(front, back).toFixed(2)}`);
  }
});
