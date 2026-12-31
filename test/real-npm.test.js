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
// The optional folder lets us run the same tests with another installed npm, without changing the computer's npm.
const PATH = [join(root, "tools"), process.env.RUNTHROUGH_NPX_DIR, dirname(process.execPath), gitFolder, ...system].filter(Boolean).join(delimiter);
const hasNpx = Boolean(findProgram("npx", { ...process.env, PATH }));
if (process.env.CI || process.env.RUNTHROUGH_NPX_DIR) assert.ok(hasNpx, "These checks need npx");

describe("with the real npm", { concurrency: 1, skip: !hasNpx && "There is no npx beside Node.js on this computer" }, () => {
  // GitHub is a folder. npm first asks for an archive of a commit on the internet, and this server says no to all of it.
  const internet = createServer().on("connect", (request, socket) => socket.on("error", () => {}).end("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"));
  const own = "made/runthrough", hub = "hub/jamesyshd19-cmyk/runthrough.git";
  let real, npm;

  const run = ([command, ...args], { folder = ".", input = "", cache = real.npm_config_cache } = {}) => new Promise((resolve) => {
    // On Windows, cmd and the outer npx have to outlive the 120 s check in setup and join, even with a cold cache.
    const nested = args.includes("setup") || args.includes("join");
    const timeout = isWindows && command === "npx" && nested ? 180_000 : 90_000;
    const start = Date.now();
    const child = spawn(...isWindows && command === "npx" ? ["cmd", ["/c", command, ...args]] : [command, args], { cwd: join(root, folder), env: { ...real, npm_config_cache: cache }, timeout });
    let text = "", stdout = "", lastOutput = 0, exit;
    for (const pipe of [child.stdout, child.stderr]) pipe.on("data", (part) => {
      if (pipe === child.stdout) stdout += part;
      text += part;
      lastOutput = Date.now() - start;
    });
    child.on("error", (error) => resolve({ code: -1, text: error.message }));
    child.on("exit", () => { exit = Date.now() - start; });
    child.on("close", (code, signal) => {
      if (code === null || signal) text += `\n${command} stopped. Signal ${signal || "unknown"}. Last output ${lastOutput} ms, exit ${exit} ms, close ${Date.now() - start} ms, limit ${timeout} ms.\n`;
      resolve({ code, text, stdout });
    });
    child.stdin.end(input);
  });
  /** Starts the tools as an AI does, and gives what they wrote. */
  const startAsAi = async (words, folder, cache) => {
    const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } };
    const { code, text } = await run(words, { folder, cache, input: `${JSON.stringify(hello)}\n` });
    assert.equal(code, 0, `${words.join(" ")}\n${text}`);
    assert.match(text, /"serverInfo":\{"name":"runthrough"/);
    return text;
  };

  before(async () => {
    await new Promise((done) => internet.listen(0, "127.0.0.1", done));
    const proxy = `http://127.0.0.1:${internet.address().port}`;
    real = { ...env, PATH, npm_config_cache: join(root, "npm"), npm_config_registry: "https://registry.example", npm_config_https_proxy: proxy, npm_config_proxy: proxy, npm_config_noproxy: "", npm_config_update_notifier: "false", npm_config_user_agent: undefined };
    const version = await run(["npx", "--version"]);
    assert.equal(version.code, 0, version.text);
    npm = Number(/^(\d+)\./m.exec(version.text)?.[1]);
    assert.ok(npm, version.text);
    // Runthrough as it is now is the release with its number, and also the newest commit.
    for (const file of ["package.json", ...JSON.parse(readFileSync(join(source, "package.json"), "utf8")).files]) cpSync(join(source, file), join(root, own, file), { recursive: true });
    git(".", "init", "-q", own);
    git(own, "add", "-A");
    git(own, "commit", "-qm", "Runthrough");
    git(own, "push", "-q", "--force", join(root, hub), "HEAD:refs/heads/main", `HEAD:refs/tags/${RELEASE.split("#")[1]}`);
    git(hub, "symbolic-ref", "HEAD", "refs/heads/main");
    project("plants");
  });
  after(() => internet.close());

  test("a tag and the default branch on the same commit give different invitation and reopen commands", async () => {
    const tag = RELEASE.split("#")[1];
    for (const [name, spec, suffix] of [["tagged", RELEASE, "?version=" + tag], ["bare", address, ""]]) {
      project(name);
      program("claude", { folder: join(root, "tools") });
      writeFileSync(calls, "");
      const { code, text } = await run(["npx", allow, "-y", spec, "join", "ana/" + name], { input: "Ana\n1\ny\ny\nn\n" });
      assert.equal(code, 0, text);
      assert.ok(text.includes("https://runthrough-app.vercel.app/join/#ana/" + name + suffix + "\n"), text);
      assert.ok(text.includes('npx --allow-git=root -y ' + spec + ' open "' + name + '"'), text);
      const settings = JSON.parse(readFileSync(calls, "utf8").split("\n")[0]);
      if (suffix) assert.equal(settings.at(-1), RELEASE);
      else assert.match(text, /unpinned/i);
      const help = await run(["npx", allow, "-y", spec, "help"]);
      assert.ok(help.text.includes("after “npx --allow-git=root -y " + spec + "”"), help.text);
    }
  });

  test("a bare join cannot write from a different commit even when Claude uses the project entry", async () => {
    const other = git(hub, "commit-tree", "HEAD^{tree}", "-m", "Older project setting");
    assert.notEqual(other, git(hub, "rev-parse", "HEAD"));
    const pin = address + "#" + other;
    project("by-project", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pin] } } }) });
    program("claude", { folder: join(root, "tools") });
    writeFileSync(calls, "");
    const { code, text } = await run(["npx", allow, "-y", address, "join", "ana/by-project"], { input: "Ana\n1\ny\nn\n" });
    assert.equal(git("hub/ana/by-project.git", "for-each-ref", "refs/runthrough/state"), "", text);
    assert.equal(code, 1, text);
    assert.match(text, /commit.*setup.*release/is);
    assert.doesNotMatch(text, /#\w{40}|You are in the team/);
    assert.equal(readFileSync(calls, "utf8"), "");
    // The recovery command must still work when only one AI has the old entry.
    const main = () => git("hub/ana/by-project.git", "rev-parse", "refs/heads/main"), before = main();
    const repair = await run(["npx", allow, "-y", RELEASE, "setup", "by-project"], { input: "y\n" });
    assert.equal(repair.code, 0, repair.text);
    assert.deepEqual(readProjectFiles(join(root, "by-project")).addresses, [RELEASE, RELEASE]);
    assert.ok(repair.text.includes("/join/#ana/by-project?version=" + RELEASE.split("#")[1]), repair.text);
    assert.equal(main(), before); // Sharing the settings needs a separate commit and push.
    assert.equal(git("hub/ana/by-project.git", "for-each-ref", "refs/runthrough/state"), "");
  });

  test("a bare MCP process cannot join a project that specifies a different commit", async () => {
    const pin = address + "#" + git(hub, "commit-tree", "HEAD^{tree}", "-m", "Another MCP build");
    project("mcp-pin", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pin] } } }) });
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
    const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { _meta, name: "join_team", arguments: { name: "Ana", agent: "Codex" } } };
    const { code, text, stdout } = await run(["npx", allow, "-y", address, "mcp"], { folder: "made/mcp-pin", input: JSON.stringify(call) + "\n" });
    assert.equal(code, 0, text);
    assert.equal(git("hub/ana/mcp-pin.git", "for-each-ref", "refs/runthrough/state"), "", text);
    const reply = JSON.parse(stdout);
    assert.equal(reply.id, call.id);
    assert.equal(reply.result.isError, true, text);
    assert.match(reply.result.content[0].text, /commit.*setup.*release/is);
    assert.doesNotMatch(stdout, /#\w{40}/);
  });

  test("a bare join checks the personal AI command against a project commit before joining", async () => {
    // Codex needs a personal entry even with its own project settings on Windows.
    const current = git(hub, "rev-parse", "HEAD"), other = git(hub, "commit-tree", "HEAD^{tree}", "-m", "Another build");
    assert.notEqual(current, other);
    program("codex", { folder: join(root, "tools") });
    for (const [name, commit] of [["different", other], ["matching", current]]) {
      const pin = address + "#" + commit;
      const files = { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pin] } } }) };
      if (isWindows) files[".codex/config.toml"] = `[mcp_servers.runthrough]\ncommand = "npx"\nargs = ["${allow}", "-y", "${pin}"]\nstartup_timeout_sec = 60\n`;
      project(name, files);
      writeFileSync(calls, "");
      const { code, text } = await run(["npx", allow, "-y", address, "join", "ana/" + name], { input: "Ana\n2\ny\ny\nn\n" });
      const trace = readFileSync(calls, "utf8");
      if (commit === current && npm >= 11) {
        assert.equal(code, 0, text);
        const [program, , ...args] = JSON.parse(trace.split("\n")[0]);
        assert.deepEqual([program, ...args], ["codex", "mcp", "add", "runthrough", "--", ...isWindows ? ["cmd", "/c"] : [], "npx", "--prefer-offline", allow, "-y", pin]);
      } else {
        assert.equal(code, 1, text);
        assert.match(text, /commit.*setup.*release/is);
        assert.doesNotMatch(text, /codex mcp add|#\w{40}/);
        assert.equal(trace, "");
        assert.equal(git("hub/ana/" + name + ".git", "for-each-ref", "refs/runthrough/state"), "");
      }
    }
  });

  test("the files of setup start the tools for each teammate", async () => {
    git(".", "clone", "-q", "https://github.com/ana/plants.git", "team");
    const { code, text } = await run(["npx", allow, "-y", address, "setup"], { folder: "team", input: "y\n" });
    assert.equal(code, 0, text);
    assert.deepEqual(readProjectFiles(join(root, "team")).addresses, [RELEASE, RELEASE], text);
    const { command, args } = JSON.parse(readFileSync(join(root, "team", ".mcp.json"), "utf8")).mcpServers.runthrough;
    await startAsAi([command, ...args]);
  });

  test("in a project of pnpm 12, npm starts nothing, and setup says why", async () => {
    // As pnpm 12 writes it, and a form from before npm knew this part.
    for (const [name, devEngines] of Object.entries({ pnpm: { packageManager: { name: "pnpm", version: "^12.30.1", onFail: "download" } }, early: { node: ">=14.x", npm: ">=7.x" } })) {
      project(name, { "package.json": JSON.stringify({ devEngines }) });
      git(".", "clone", "-q", `https://github.com/ana/${name}.git`, name);
      const { code, text } = await run(["npx", allow, "-y", address, "setup", name], { input: "y\n" });
      assert.match(text, /\nNothing changed, because npm starts no tools in this project\. The reason is the part "devEngines" in its file package\.json\.\n/);
      assert.equal(code, 1);
    }
  });

  test("after the repair, npm starts the tools in a project of pnpm 12", async () => {
    project("repaired", { "package.json": JSON.stringify({ devEngines: { packageManager: { name: "pnpm", version: "^12.30.1", onFail: "warn" } } }) });
    git(".", "clone", "-q", "https://github.com/ana/repaired.git", "repaired");
    const { code, text } = await run(["npx", allow, "-y", address, "setup", "repaired"], { input: "y\n" });
    assert.equal(code, 0, text);
    const { command, args } = JSON.parse(readFileSync(join(root, "repaired", ".mcp.json"), "utf8")).mcpServers.runthrough;
    await startAsAi([command, ...args], "repaired");
  });

  test("the own entry of a person starts the newest code after the default branch moves past the release", async () => {
    // The next commit has the same version number, and it says that it runs. The tag of the release stays on the commit before.
    const marker = "This is the commit after the release.", main = join(root, own, "scripts/cli.mjs");
    const source = readFileSync(main, "utf8"), afterShebang = source.indexOf("\n") + 1;
    writeFileSync(main, source.slice(0, afterShebang) + `console.error(${JSON.stringify(marker)});\n` + source.slice(afterShebang));
    git(own, "commit", "-qam", "After the release");
    git(own, "push", "-q", join(root, hub), "HEAD:refs/heads/main");
    const newest = git(hub, "rev-parse", "refs/heads/main");
    assert.notEqual(newest, git(hub, "rev-parse", `refs/tags/${RELEASE.split("#")[1]}`));
    // Nothing from the tests before, where both were the same commit.
    const cache = join(root, "npm-newest");
    program("claude", { folder: join(root, "tools") });
    mkdirSync(join(root, "ben"));
    writeFileSync(calls, "");
    const { code, text } = await run(["npx", allow, "-y", address, "join", "ana/plants"], { folder: "ben", cache, input: "Ben\n1\ny\ny\nn\n" });
    assert.equal(code, 0, text);
    assert.ok(text.includes(marker), text);
    assert.match(text, /✓ Claude Code is connected\n/);
    const [, , ...words] = JSON.parse(readFileSync(calls, "utf8").split("\n")[0]), entry = words.slice(words.indexOf("npx"));
    const startsNewest = (await startAsAi(entry, ".", cache)).includes(marker);
    // npm 10 cannot start a full commit, so there the entry follows the default branch, as the invitation does.
    assert.deepEqual({ entry, startsNewest }, { entry: npm >= 11 ? ["npx", "--prefer-offline", allow, "-y", `${address}#${newest}`] : ["npx", allow, "-y", address], startsNewest: true });
  });

  test("join checks the old team command as a separate AI would run it", { skip: isWindows && "Windows uses a personal entry" }, async () => {
    program("claude", { folder: join(root, "tools") });
    project("old", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: ["-y", RELEASE] } } }) });
    mkdirSync(join(root, "kim"));
    const outside = await run(["npx", "-y", RELEASE, "help"]);
    const { code, text } = await run(["npx", allow, "-y", address, "join", "ana/old"], { folder: "kim", input: "Kim\n1\ny\nn\n" });
    assert.equal(code, 0, text);
    assert.equal(text.includes("✓ Claude Code connects"), outside.code === 0, `npm ${npm}: ${outside.text}\n${text}`);
    assert.equal(text.includes("Start Claude Code here now"), outside.code === 0, text);
  });
});
