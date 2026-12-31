import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TeamError } from "../src/team.js";
import { AIS, connectLine } from "../src/ais.js";
import { folderCommand, invitation, joinCommand, joinPage, startLine, updateLine } from "../src/invite.js";
import { RELEASE, boardLines, folderWord, linesTo, requestedAddress, teamVersion } from "../scripts/team/connect.mjs";
import { address, allow, git, isWindows, program, project, root, run } from "./join-command.js";

const repo = "ana/garden", prefix = "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough";
const link = "https://runthrough-app.vercel.app/join/#ana/garden";

test("the invitation, join, board, launcher, setup and AI commands carry one chosen release", () => {
  for (const tag of ["v1.0.0", "v0.5.0-alpha.2", "v1.12.0-beta.11", "v2.1.0-rc.1"]) {
    const pin = address + "#" + tag, start = prefix + "#" + tag;
    assert.equal(joinCommand(repo, pin), start + " join ana/garden");
    assert.equal(joinPage(repo, pin), link + "?version=" + tag);
    const words = invitation({ repository: repo, address: pin });
    assert.equal(words.split("\n")[1], link + "?version=" + tag);
    assert.equal(words.split("\n").at(-1), start + " join ana/garden");
    for (const mode of ["open", "app"]) {
      assert.equal(folderCommand(mode, repo, undefined, pin), start + " " + mode + " garden");
      assert.equal(folderCommand(mode, repo, folderWord("my garden", false), pin), start + " " + mode + " 'my garden'");
    }
    for (const mode of ["open", "setup"]) assert.ok(boardLines(join(root, "garden"), mode, pin).endsWith(start + " " + mode + ' "garden"'));
    assert.equal(connectLine("codex", pin), "codex mcp add runthrough -- " + start);
  }
});

test("old invitations still work and say that their commands are unpinned", () => {
  const words = invitation({ repository: repo });
  assert.equal(joinPage(repo), link);
  assert.equal(words.split("\n").at(-1), prefix + " join ana/garden");
  assert.match(words, /unpinned/i);
});

test("only exact releases can enter a shared link and a command never takes an arbitrary package or option", () => {
  for (const pin of [null, "", 4, [address], "github:elsewhere/runthrough#v1.0.0", ...[
    "", "main", "HEAD", "v1", "v01.0.0", "v1.0.0-alpha.02", "v1.0.0-1-gdeadbee", "v1.0.0#v2", "v1.2.3\n",
    "v1.2.3 && dir", "v1.2.3;ls", "v1.2.3%0A", "v1.2.3$(id)", "v1.2.3%PATH%", "v1.2.3|whoami",
  ].map(tag => address + "#" + tag)]) {
    for (const make of [() => startLine(pin), () => joinPage(repo, pin), () => joinCommand(repo, pin),
      () => folderCommand("app", repo, undefined, pin), () => connectLine("codex", pin)]) assert.throws(make, /release|version/i);
  }
  const commit = address + "#" + "a".repeat(40);
  assert.throws(() => invitation({ repository: repo, address: commit }), /release/i);
  assert.throws(() => joinPage(repo, commit), /release/i);
  assert.throws(() => folderCommand("app --remove", repo));
  assert.throws(() => folderCommand("app", repo, "--remove"));
  assert.throws(() => folderCommand("open", repo, "garden & whoami"));
  assert.throws(() => folderCommand("open", repo, '"%TEMP%"'));
  assert.throws(() => boardLines(join(root, "garden"), "open;id"));
});

test("an update command requires plain branch and remote names", () => {
  assert.equal(updateLine("release/v1.2.3", "team-2"),
    "git fetch team-2 && git -c checkout.defaultRemote=team-2 switch --no-overwrite-ignore release/v1.2.3 && git merge --ff-only --no-overwrite-ignore team-2/release/v1.2.3");
  for (const name of ["", null, ["main"], "--help", "feature 1", "x\nnext", "x;ls", "x|dir", "x&y", "x%PATH%", "x$(id)", "x..y", "x//y", "x/.hidden", "x.lock", "x/"]) {
    assert.throws(() => updateLine(name, "origin"), /branch|remote/i);
    assert.throws(() => updateLine("main", name, false), /branch|remote/i);
  }
});

test("a folder with terminal controls or Windows variable expansion never enters a copyable line", () => {
  for (const name of ["garden\nnext", "a\rb", "a\x1bb", "a\u202eb", "%TEMP%", "!PATH!", "a$(whoami)", "a`x", 'a"b', "a”b"]) {
    assert.equal(folderWord(name, true), "", name);
    assert.deepEqual(linesTo(name, true), []);
  }
  assert.equal(folderWord("garden\nnext", false), "");
});

test("a shared release is used in the joiner's next commands even when the initial command was bare", async () => {
  const pin = RELEASE;
  project("garden", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pin] } } }) });
  const result = await run("new", ["join", repo], ["Ana", "1", "y", "n", "n"]);
  assert.equal(result.code, 0, result.text);
  assert.ok(result.text.includes(link + "?version=" + pin.split("#")[1]), result.text);
  assert.ok(result.text.includes(prefix + '#' + pin.split("#")[1] + ' open "garden"'), result.text);
});

test("disagreeing settings stop join before the team or an AI changes", async () => {
  const pin = address + "#v0.5.0-alpha.2";
  project("apart", {
    ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pin] } } }),
    ".codex/config.toml": '[mcp_servers.runthrough]\ncommand = "npx"\nargs = ["--allow-git=root", "-y", "' + address + '#v0.4.0"]\nstartup_timeout_sec = 60\n',
  });
  const result = await run("reader", ["join", "ana/apart"], ["Ana", "1", "y", "n", "n"]);
  assert.equal(result.code, 1, result.text);
  assert.match(result.text, /different versions.*setup/is);
  assert.deepEqual(result.calls, []);
  assert.equal(git("hub/ana/apart.git", "for-each-ref", "refs/runthrough/state"), "");
});

test("a lock from another package cannot make a commit count as the one that is running", async () => {
  const { packageAddress } = await import("../scripts/team/connect.mjs");
  const modules = join(root, "_npx", "0123456789abcdef", "node_modules");
  const folder = join(modules, "runthrough");
  mkdirSync(folder, { recursive: true });
  const resolved = "git+ssh://git@github.com/other/runthrough.git#" + "a".repeat(40);
  writeFileSync(join(modules, ".package-lock.json"), JSON.stringify({ packages: { "node_modules/runthrough": { resolved } } }));
  assert.equal(packageAddress(folder), address);
});

test("a cache must describe this package and the release or commit that actually runs", () => {
  const cache = join(root, "_npx", "deadbeef12345678"), modules = join(cache, "node_modules"), folder = join(modules, "runthrough");
  mkdirSync(folder, { recursive: true });
  const commit = "f".repeat(40);
  const resolved = "git+https://github.com/jamesyshd19-cmyk/runthrough.git#" + commit;
  writeFileSync(join(modules, ".package-lock.json"), JSON.stringify({ packages: { "node_modules/runthrough": { resolved } } }));
  const choose = spec => writeFileSync(join(cache, "package.json"), JSON.stringify({ dependencies: { runthrough: spec } }));
  for (const spec of [undefined, "other", address + "#main", address + "#v99.0.0", address + "#" + "a".repeat(40)]) {
    choose(spec);
    assert.throws(() => requestedAddress(folder), /cannot verify/);
  }
  for (const spec of [RELEASE, address, address + "#" + commit]) {
    choose(spec);
    assert.equal(requestedAddress(folder), spec);
  }
  assert.equal(requestedAddress(join(root, "node_modules", "runthrough")), address);
});

test("a different running version stops before joining or marking any messages", async t => {
  const pin = address + "#v99.0.0";
  project("later", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pin] } } }) });
  const folder = join(root, "made/later");
  for (const chosen of [RELEASE, address, address + "#" + "c".repeat(40)]) {
    assert.throws(() => teamVersion(folder, chosen), /different versions.*v99\.0\.0.*setup/is);
  }
  const result = await run("friend", ["join", "ana/later"], ["Ana", "1", "y", "n", "n"]);
  assert.equal(result.code, 1, result.text);
  assert.deepEqual(result.calls, []);
  process.env.RUNTHROUGH_REPOSITORY = folder;
  t.after(() => { delete process.env.RUNTHROUGH_REPOSITORY; });
  const { callTeamTool } = await import("../scripts/mcp/team-tools.mjs");
  const response = await callTeamTool("team_status");
  assert.equal(response.isError, true);
  assert.match(response.content[0].text, /different versions.*setup/is);
  assert.equal(git("hub/ana/later.git", "for-each-ref", "refs/runthrough/state"), "");
});

test("a personal entry conflict explains how to rejoin", () => {
  project("override", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", RELEASE] } } }) });
  assert.throws(() => teamVersion(join(root, "made/override"), address + "#" + "a".repeat(40)), /personal entry.*join/is);
});

test("a missing folder gets a useful error before reading team settings", () => {
  assert.throws(() => teamVersion(join(root, "missing")), error => error instanceof TeamError && /project folder.*RUNTHROUGH_REPOSITORY/i.test(error.message));
});

test("an open board detects changed project settings on refresh and before a write", async t => {
  const { createPage, listen, projectKey } = await import("../scripts/serve.mjs");
  const config = spec => JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", spec] } } });
  project("page", { ".mcp.json": config(RELEASE) });
  const folder = join(root, "made/page");
  const server = createPage(folder);
  t.after(() => server.close());
  assert.ok(await listen(server, 0));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  assert.deepEqual(await (await fetch(url + "api/app")).json(), { project: projectKey(folder), requested: address, address: RELEASE, release: RELEASE });
  assert.ok((await (await fetch(url)).text()).includes(`<meta name="runthrough-address" content="${RELEASE}">`));
  assert.throws(() => createPage(folder, { requested: '"><script>' }), /version/i);
  writeFileSync(join(folder, ".mcp.json"), config(address + "#v99.0.0"));
  for (const path of ["api/team", "api/team?now"]) {
    const reply = await (await fetch(url + path)).json();
    assert.equal(reply.code, "VERSION_CHANGED");
    assert.match(reply.problem, /different versions.*setup/is);
  }
  const blocked = await (await fetch(url + "api/team", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Runthrough": "1", "X-Runthrough-Project": projectKey(folder) },
    body: JSON.stringify({ do: "join", name: "Ana" }),
  })).json();
  assert.match(blocked.problem, /different versions.*setup/is);
  assert.equal(git("hub/ana/page.git", "for-each-ref", "refs/runthrough/state"), "");
});

test("a replacement server for the same folder rejects a window from a different release", async t => {
  const { serve, projectKey } = await import("../scripts/serve.mjs");
  project("replaced", { "readme": "Hi" });
  const folder = join(root, "made/replaced");
  const old = await serve(0, folder, address + "#v1.2.3");
  t.after(() => old.server.close());
  const html = await (await fetch(old.url)).text();
  const current = await serve(0, folder, RELEASE);
  t.after(() => current.server.close());
  const key = /name="runthrough-version" content="([0-9a-f]+)"/.exec(html)?.[1];
  assert.ok(key);
  const headers = { "X-Runthrough-Project": projectKey(folder) + "." + key, "X-Runthrough": "1", "Content-Type": "application/json" };
  for (const options of [{ headers }, { headers, method: "POST", body: JSON.stringify({ do: "join", name: "Ana" }) }]) {
    const reply = await (await fetch(current.url + "api/team", options)).json();
    assert.equal(reply.code, "VERSION_CHANGED");
    assert.match(reply.problem, /reopen/i);
  }
  assert.equal(git("hub/ana/replaced.git", "for-each-ref", "refs/runthrough/state"), "");
});

test("starting in a subfolder respects the Git root even when the subfolder contains other settings", () => {
  const config = spec => JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", spec] } } });
  project("nested", { ".mcp.json": config(RELEASE), "src/.mcp.json": config(address), "src/more/readme": "Hi" });
  const folder = join(root, "made/nested");
  for (const path of ["src", "src/more"]) assert.equal(teamVersion(join(folder, path)).address, RELEASE);
  writeFileSync(join(folder, ".mcp.json"), config(address + "#v88.0.0"));
  assert.throws(() => teamVersion(join(folder, "src/more")), /different versions/i);
});

test("a personal commit used by a bare join does not conflict with an unpinned project", () => {
  const config = { mcpServers: { runthrough: { command: "npx", args: [allow, "-y", address] } } };
  project("unpinned", { ".mcp.json": JSON.stringify(config) });
  const own = address + "#" + "a".repeat(40);
  assert.equal(teamVersion(join(root, "made/unpinned"), own).address, own);
});

test("a bad project ref cannot silently turn into an unpinned page", async () => {
  const { createPage } = await import("../scripts/serve.mjs");
  const config = { mcpServers: { runthrough: { command: "npx", args: [allow, "-y", address + "#v1.2.3;stop"] } } };
  project("invalid", { ".mcp.json": JSON.stringify(config) });
  assert.throws(() => createPage(join(root, "made/invalid")), error => /check.*\.mcp\.json/i.test(error.message) && !error.message.includes(";stop"));
});

test("a recovery line cannot show injected terminal controls even as a folder hint", () => {
  const output = boardLines(join(root, "note\x1b[2J", "garden\nsecond"));
  assert.doesNotMatch(output, /\x1b|\nsecond/);
});

test("keeping a personal override cannot start a different Claude Code version automatically", { skip: isWindows && "Windows uses personal settings" }, async t => {
  const config = { mcpServers: { runthrough: { command: "npx", args: [allow, "-y", RELEASE] } } };
  project("local", { ".mcp.json": JSON.stringify(config) });
  t.after(() => program("claude"));
  const first = await run("pat", ["join", "ana/local"], ["Pat", "1", "y", "n"]);
  assert.equal(first.code, 0, first.text);
  program("claude", { says: "Scope: Local config\nArgs: --allow-git=root -y " + address + "#v0.1.0" });
  for (const answer of ["n", ""]) {
    const result = await run("pat", ["join", "ana/local"], ["Pat", "1", "y", answer, "y"]);
    assert.match(result.text, /Your own entry is still there/);
    assert.doesNotMatch(result.text, /Start Claude Code here now|✓ Claude Code connects/);
    assert.deepEqual(result.calls.filter(([program]) => program === "claude").map(call => call.slice(2)), [["mcp", "get", "runthrough"]]);
  }
});

test("manual AI setup never suggests a bare command for a project commit", async () => {
  const pin = address + "#" + "d".repeat(40);
  project("manual", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pin] } } }) });
  const other = String(Object.keys(AIS).length + 1);
  const result = await run("teo", ["join", "ana/manual"], ["Teo", other, "Kiro", "y"]);
  assert.equal(result.code, 1, result.text);
  assert.match(result.text, /commit.*setup.*release/is);
  assert.doesNotMatch(result.text, /Add a local MCP|#\w{40}/);
  assert.deepEqual(result.calls, []);
  assert.equal(git("hub/ana/manual.git", "for-each-ref", "refs/runthrough/state"), "");
});

test("a bare join without project settings keeps the AI unpinned on npm 10", async () => {
  project("untagged");
  const result = await run("tom", ["join", "ana/untagged"], ["Tom", "2", "y", "y", "n"], { npm_config_user_agent: "npm/10.9.9" });
  assert.equal(result.code, 0, result.text);
  assert.equal(result.calls.find(([program]) => program === "codex").at(-1), address);
});

test("an explicitly unpinned team does not create a conflicting personal release on npm 10", async () => {
  const config = { mcpServers: { runthrough: { command: "npx", args: [allow, "-y", address] } } };
  project("free", { ".mcp.json": JSON.stringify(config) });
  const result = await run("dana", ["join", "ana/free"], ["Dana", "2", "y", "y", "n"], { npm_config_user_agent: "npm/10.9.9" });
  assert.equal(result.code, 0, result.text);
  const add = result.calls.find(([program]) => program === "codex");
  assert.equal(add.at(-1), address);
});
