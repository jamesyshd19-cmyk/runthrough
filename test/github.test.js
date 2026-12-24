import assert from "node:assert/strict";
import { test } from "node:test";
import { openLook } from "../scripts/serve.mjs";
import { isPublic } from "../scripts/team/github.mjs";
import { whoReads } from "../src/ui/team-words.js";

test("only a clear answer of GitHub makes a repository public or private", async () => {
  const asked = [];
  const answer = (status) => isPublic("ana/plant-pal", async (address, options) => {
    asked.push(address);
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers, undefined); // The question has no login in it.
    if (!status) throw new Error("No connection");
    return new Response(null, { status });
  });
  assert.equal(await answer(200), true);
  assert.equal(await answer(401), false);
  for (const status of [301, 404, 429, 500, 0]) assert.equal(await answer(status), null, `${status}`);
  assert.equal(asked[0], "https://github.com/ana/plant-pal/info/refs?service=git-upload-pack");
});

test("the board never waits for the look at GitHub, and the look repeats after a minute", async () => {
  let time = 0, count = 0, isOpen = true;
  const look = openLook(async () => { count += 1; return isOpen; }, () => time);
  assert.equal(look(""), null); // No address on GitHub, so no question.
  assert.equal(count, 0);
  assert.equal(look("ana/plant-pal"), null);
  await null;
  assert.equal(look("ana/plant-pal"), true);
  isOpen = false;
  time = 60_000;
  assert.equal(look("ana/plant-pal"), true);
  assert.equal(count, 1);
  time += 1;
  assert.equal(look("ana/plant-pal"), true); // The old answer stays until the new one is there.
  await null;
  assert.equal(look("ana/plant-pal"), false);
  assert.equal(count, 2);
  assert.equal(look("ana/other"), null); // An answer about one repository says nothing about the next one.
});

test("the page says who can read the plan", () => {
  assert.match(whoReads({ repository: "ana/plant-pal", isPublic: true }), /^ana\/plant-pal is public\. Everyone on the internet/);
  assert.match(whoReads({ repository: "ana/plant-pal", isPublic: false }), /^Without a login, GitHub did not show ana\/plant-pal at the last look\./);
  assert.match(whoReads({ repository: "ana/plant-pal", isPublic: null }), /Everyone who can read the repository/);
  assert.match(whoReads(), /your team’s Git repository/);
});
