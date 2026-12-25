// The page of a team goes on when nobody reads its words any more, for example when the program that started it is gone.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-page-")));
after(() => rm(root, { recursive: true, force: true, maxRetries: 10 }));

test("a page whose output is closed still answers", async (t) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url)), "open"], { cwd: root, env: { ...process.env, HOME: root, NO_OPEN: "1", PORT: "0" } });
  t.after(() => child.kill());
  const [said] = await once(child.stdout, "data");
  assert.match(String(said), /^Open Runthrough at http\S+\nKeep this window open, because the page stops with it\. Your AI does not need the page\.\n/);
  const url = new URL(/http\S+/.exec(said)[0]);
  child.stdout.destroy();
  child.stderr.destroy();
  // A request that stops in the middle is a problem that the page writes down. Two of them ended the page before.
  for (let time = 0; time < 3; time += 1) {
    const socket = connect(url.port, url.hostname);
    await once(socket, "connect");
    const { project } = await (await fetch(`${url}api/app`)).json();
    socket.write(`POST /api/team HTTP/1.1\r\nHost: ${url.host}\r\nX-Runthrough: 1\r\nX-Runthrough-Project: ${project}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal((await fetch(`${url}api/app`)).status, 200);
  assert.equal(child.exitCode, null);
});
