// The short links to a demo plan, which an AI gives to the person.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeLinks, planLink } from "../scripts/mcp/links.mjs";
import { createPlan } from "../src/plan.js";

after(closeLinks);

test("calls at the same time get links of one server, and a new server opens after the end of the old one", async () => {
  const open = async (link) => (await fetch(link, { redirect: "manual" })).status;
  const links = await Promise.all([1, 2, 3].map(() => planLink(createPlan())));
  assert.equal(new Set(links.map((link) => new URL(link).host)).size, 1);
  assert.deepEqual(await Promise.all(links.map(open)), [302, 302, 302]);
  closeLinks();
  assert.equal(await open(await planLink(createPlan())), 302);
});
