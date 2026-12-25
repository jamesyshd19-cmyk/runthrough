// `npm run example` shows a developer the page with an example team.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { serveExample } from "../scripts/example.mjs";

test("the example gives the page and its files, and no team", async () => {
  const { server, url } = await serveExample(0);
  try {
    assert.equal(server.address().address, "127.0.0.1"); // Nobody else on the network can open it.
    const page = await (await fetch(url)).text();
    assert.doesNotMatch(page, /runthrough-team/); // With this mark, the page asks for a real team.
    for (const [, file] of page.matchAll(/(?:src|href)="((?:src|styles|assets)[^"#]*)"/g)) {
      const answer = await fetch(new URL(`/${file}`, url));
      assert.equal(answer.status, 200, file);
      assert.ok(answer.headers.get("content-type"), file);
      await answer.arrayBuffer();
    }
    for (const path of ["/api/team", "/package.json", "/scripts/cli.mjs", "/.git/config", "/src/..%2fpackage.json", "/src/none.js"]) {
      assert.equal((await fetch(new URL(path, url))).status, 404, path);
    }
  } finally { server.close(); server.closeAllConnections(); }
});

test("the example takes the next port when a program has the first one", async () => {
  const other = createServer().listen(0, "127.0.0.1");
  await once(other, "listening");
  const { port } = other.address();
  const { server } = await serveExample(port);
  try {
    assert.ok(server.address().port > port);
  } finally { server.close(); other.close(); }
});
