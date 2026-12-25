// "runthrough setup" in a project that names an older version: it offers the one that runs now, and changes nothing else.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { RUNTHROUGH } from "../src/invite.js";
import { setupCommand } from "../scripts/join.mjs";
import { readProjectFiles, writeProjectFiles } from "../scripts/team/connect.mjs";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-setup-")));
Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

const [old, own] = ["a1", "b2"].map((part) => `${RUNTHROUGH}#${part.repeat(20)}`);
const files = [".mcp.json", ".codex/config.toml"];

/** A project whose two files name these versions, with settings of the team around them. */
function project(name, claude, codex) {
  const folder = join(root, name);
  mkdirSync(join(folder, ".codex"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: folder });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/ana/plants.git"], { cwd: folder });
  writeFileSync(join(folder, files[0]), JSON.stringify({ more: 1, mcpServers: { other: { command: "x" }, runthrough: { command: "npx", args: ["--allow-git=root", "-y", claude] } } }));
  writeFileSync(join(folder, files[1]), `model = "m"\r\n\r\n[mcp_servers.runthrough]\r\ncommand = "npx"\r\nargs = ["--allow-git=root", "-y", "${codex}"]\r\nstartup_timeout_sec = 60\r\n\r\n[other]\r\nx = 1\r\n`);
  const read = () => files.map((file) => readFileSync(join(folder, file), "utf8"));
  const setup = async (answer = "") => {
    const input = new PassThrough(), words = [];
    input.end(answer);
    await setupCommand({ folder, input, output: new Writable({ write(part, _, done) { words.push(String(part)); done(); } }), own });
    return words.join("");
  };
  return { folder, read, setup };
}

test("setup brings the version that runs now into the files of the team, after a yes", async () => {
  const { folder, read, setup } = project("update", old, old), before = read();
  assert.match(await setup("\n"), /with a different version of Runthrough than this one\.[^]*- Claude Code: \S+#(a1){20}\n- Codex: \S+#(a1){20}\n[^]*for both: \S+#(b2){20}\n[^]*\[y\/N\] Stopped\. Nothing changed\./);
  assert.deepEqual(read(), before); // Enter alone changes nothing.
  assert.match(await setup("y\n"), /Written: \.mcp\.json and \.codex\/config\.toml[^]*git commit -m "Update Runthrough"[^]*everyone gets the files from the main branch, starts their AI again/);
  assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [own, own], old: [] });
  const [json, toml] = read();
  assert.deepEqual(JSON.parse(json), JSON.parse(before[0].replace(old, own)));
  assert.equal(toml, before[1].replace(old, own)); // Nothing else moves, also not the ends of the lines.
  assert.match(await setup(), /Nothing changed/);
});

test("setup offers nothing if the files name no version, and brings two different ones together", async () => {
  assert.match(await project("newest", RUNTHROUGH, RUNTHROUGH).setup(), /connects Claude Code and Codex already\. Nothing changed/);
  const { folder, setup } = project("different", old, own);
  await setup("y\n");
  assert.deepEqual(readProjectFiles(folder).addresses, [own, own]);
});

test("setup changes both files or none", async () => {
  const { folder, read, setup } = project("locked", old, old), before = read();
  chmodSync(join(folder, files[1]), 0o444);
  await assert.rejects(setup("y\n"), /^Error: Runthrough cannot write \.codex\/config\.toml \((EACCES|EPERM)\), so it changed nothing\. /);
  assert.deepEqual(read(), before);
  chmodSync(join(folder, files[1]), 0o644);
  // A project without the files: the first one goes away again if there is no place for the second one.
  const empty = join(root, "empty");
  mkdirSync(empty);
  writeFileSync(join(empty, ".codex"), "a file, not a folder");
  assert.throws(() => writeProjectFiles(empty, own), /changed nothing/);
  assert.equal(existsSync(join(empty, files[0])), false);
});
