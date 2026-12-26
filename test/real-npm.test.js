// The commands that Runthrough writes for an AI start with the real npm of this computer. The other tests use a pretended one.
// On GitHub, this runs with npm 11 on each system, and also with npm 10, which comes with Node.js 22.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE, findProgram, readProjectFiles } from "../scripts/team/connect.mjs";
import { address, allow, calls, env, git, gitFolder, isWindows, program, project, root, system } from "./join-command.js";

const source = fileURLToPath(new URL("..", import.meta.url));
const PATH = [join(root, "tools"), dirname(process.execPath), gitFolder, ...system].join(delimiter); // Not the folder with the pretended npx.
const hasNpx = Boolean(findProgram("npx", { ...process.env, PATH }));

describe("with the real npm", { concurrency: 1, skip: !hasNpx && "There is no npx beside Node.js on this computer" }, () => {
  // GitHub is a folder. npm first asks for an archive of a commit on the internet, and this server says no to all of it.
  const internet = createServer().on("connect", (request, socket) => socket.on("error", () => {}).end("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"));
  let real, npm, commit;

  const run = ([command, ...args], { folder = ".", input = "" } = {}) => new Promise((resolve) => {
    const child = spawn(...isWindows && command === "npx" ? ["cmd", ["/c", command, ...args]] : [command, args], { cwd: join(root, folder), env: real, timeout: 90_000 });
    let text = "";
    for (const pipe of [child.stdout, child.stderr]) pipe.on("data", (part) => { text += part; });
    child.on("close", (code) => resolve({ code, text }));
    child.stdin.end(input);
  });
  /** Starts the tools as an AI does. */
  const startAsAi = async (words) => {
    const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } };
    const { code, text } = await run(words, { input: `${JSON.stringify(hello)}\n` });
    assert.equal(code, 0, `${words.join(" ")}\n${text}`);
    assert.match(text, /"serverInfo":\{"name":"runthrough"/);
  };

  before(async () => {
    await new Promise((done) => internet.listen(0, "127.0.0.1", done));
    const proxy = `http://127.0.0.1:${internet.address().port}`;
    real = { ...env, PATH, npm_config_cache: join(root, "npm"), npm_config_registry: "https://registry.example", npm_config_https_proxy: proxy, npm_config_proxy: proxy, npm_config_noproxy: "", npm_config_update_notifier: "false", npm_config_user_agent: undefined };
    npm = Number((await run(["npx", "--version"])).text.trim().split(".")[0]);
    // Runthrough as it is now is the release with its number, and also the newest commit.
    const own = "made/runthrough", hub = "hub/jamesyshd19-cmyk/runthrough.git";
    for (const file of ["package.json", ...JSON.parse(readFileSync(join(source, "package.json"), "utf8")).files]) cpSync(join(source, file), join(root, own, file), { recursive: true });
    git(".", "init", "-q", own);
    git(own, "add", "-A");
    git(own, "commit", "-qm", "Runthrough");
    commit = git(own, "rev-parse", "HEAD");
    git(own, "push", "-q", "--force", join(root, hub), "HEAD:refs/heads/main", `HEAD:refs/tags/${RELEASE.split("#")[1]}`);
    git(hub, "symbolic-ref", "HEAD", "refs/heads/main");
    project("plants");
  });
  after(() => internet.close());

  test("the files of setup start the tools for each teammate", async () => {
    git(".", "clone", "-q", "https://github.com/ana/plants.git", "team");
    const { code, text } = await run(["npx", allow, "-y", address, "setup"], { folder: "team", input: "y\n" });
    assert.equal(code, 0, text);
    assert.deepEqual(readProjectFiles(join(root, "team")).addresses, [RELEASE, RELEASE], text);
    const { command, args } = JSON.parse(readFileSync(join(root, "team", ".mcp.json"), "utf8")).mcpServers.runthrough;
    await startAsAi([command, ...args]);
  });

  test("in a project of pnpm 12, npm starts nothing, and setup says why", async () => {
    project("pnpm", { "package.json": JSON.stringify({ devEngines: { packageManager: { name: "pnpm", version: "^12.30.1", onFail: "download" } } }) });
    git(".", "clone", "-q", "https://github.com/ana/pnpm.git", "pnpm");
    const { code, text } = await run(["npx", allow, "-y", address, "setup", "pnpm"], { input: "y\n" });
    assert.match(text, /\nNothing changed, because npm starts no tools in this project\. The reason is "devEngines" in its file package\.json: Invalid name "pnpm" does not match "npm" for "packageManager"\.\n/);
    assert.equal(code, 1);
  });

  test("the own entry of a person starts the tools", async () => {
    program("claude", { folder: join(root, "tools") });
    mkdirSync(join(root, "ben"));
    writeFileSync(calls, "");
    const { code, text } = await run(["npx", allow, "-y", address, "join", "ana/plants"], { folder: "ben", input: "Ben\n1\ny\ny\nn\n" });
    assert.equal(code, 0, text);
    assert.match(text, /✓ Claude Code is connected\n/);
    const [, , ...words] = JSON.parse(readFileSync(calls, "utf8").split("\n")[0]), entry = words.slice(words.indexOf("npx"));
    assert.deepEqual(entry, npm >= 11 ? ["npx", "--prefer-offline", allow, "-y", `${address}#${commit}`] : ["npx", allow, "-y", RELEASE]);
    await startAsAi(entry);
  });
});
