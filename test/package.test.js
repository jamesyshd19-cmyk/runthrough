// `npx` gives a person only the files that package.json names. A file that is missing there works in this
// project and breaks for everyone else. So these tests start the packed files, in an empty folder.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("npx does not install the package a second time", () => {
  // For a package from Git, npm runs a complete "npm install" before the first start when one of these names is there.
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const name of ["build", "prepare", "prepack", "preinstall", "install", "postinstall"]) assert.equal(scripts[name], undefined, name);
});

describe("the files that npx gets", { concurrency: 1 }, () => {
  let folder, script;
  const run = (words, input = "") => spawnSync(process.execPath, [script, ...words], { cwd: folder, input, encoding: "utf8", timeout: 30_000 });

  before(() => {
    folder = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-package-")));
    // Windows can start npm only through its command line. The words are fixed.
    const [{ filename }] = JSON.parse(execFileSync(`npm pack --json --ignore-scripts --pack-destination "${folder}"`, { cwd: root, encoding: "utf8", shell: true, timeout: 60_000 }));
    execFileSync("tar", ["-xzf", filename], { cwd: folder, timeout: 60_000 });
    script = join(folder, "package", "scripts", "cli.mjs");
  });
  after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

  for (const mode of ["join", "setup"]) test(`"${mode}" starts and says what is wrong`, () => {
    const { status, stdout, stderr } = run([mode, "ana/"]);
    assert.equal(status, 1);
    assert.match(stdout + stderr, mode === "join" ? /Write the repository as owner\/name/ : /There is no folder .*ana\. Write the name/);
    assert.doesNotMatch(stdout + stderr, /ERR_MODULE_NOT_FOUND|node:internal/);
  });

  test("the app gets each part that it copies", async () => {
    execFileSync("git", ["init", "-q"], { cwd: folder }); // The app is only for a project with Git.
    const env = { ...process.env, HOME: folder, USERPROFILE: folder, LOCALAPPDATA: join(folder, "Local"), APPDATA: join(folder, "Roaming"), XDG_DATA_HOME: join(folder, "data"), NO_OPEN: "1", PORT: "47310" };
    for (const words of [[], ["--remove"]]) {
      const { status, stderr } = spawnSync(process.execPath, [script, "app", ...words], { cwd: folder, env, encoding: "utf8", timeout: 60_000 });
      assert.equal(status, 0, stderr);
    }
  });

  test("an AI gets the tools for the team and for the demo", () => {
    const ask = (id, method, params = {}) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const { status, stdout, stderr } = run([], [
      ask(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } }),
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      ask(2, "tools/list"), "",
    ].join("\n"));
    const tools = stdout.trim().split("\n").map((line) => JSON.parse(line)).find(({ id }) => id === 2)?.result.tools.map(({ name }) => name);
    assert.ok(tools?.includes("start_task") && tools.includes("read_demo_plan"), stderr || stdout);
    assert.equal(status, 0, stderr); // It ends by itself when the AI goes away.
  });

  test("the page gets each file that it asks for", async () => {
    const { serve } = await import(pathToFileURL(join(folder, "package", "scripts", "serve.mjs")));
    const { url, server } = await serve(0, folder);
    try {
      const seen = new Set(), wait = ["index.html"];
      while (wait.length) {
        const path = wait.pop();
        if (seen.has(path)) continue;
        seen.add(path);
        const answer = await fetch(new URL(`/${path}`, url));
        assert.equal(answer.status, 200, path);
        const text = await answer.text();
        for (const [, name] of text.matchAll(path === "index.html" ? /(?:src|href)="((?:src|styles|assets)[^"#]*)"/g : /(?:from|import\()\s*"(\.[^"]+)"/g)) wait.push(new URL(name, `file:///${path}`).pathname.slice(1));
      }
      assert.ok(seen.size > 20, [...seen].join());
    } finally { server.close(); server.closeAllConnections(); }
  });
});
