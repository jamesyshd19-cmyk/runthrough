// The command in an invitation, from the first question to the person's own AI.
// GitHub is a folder, and Claude Code and Codex are small programs that write down how they were called.
import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AIS, connectLine } from "../src/ais.js";
import { OTHER_AIS, accessPage, folderCommand, invitation, joinCommand, joinPage, readRepository, repositoryName } from "../src/invite.js";
import { boardLines, filesFor, findProgram, isKnown, runProgram, folderWord, linesTo, packageAddress, readProjectFiles, withoutProjectPrograms, writeProjectFiles } from "../scripts/team/connect.mjs";
import { readAnswer } from "../scripts/team/sign-in.mjs";
import { projectKey } from "../scripts/serve.mjs";

const other = String(Object.keys(AIS).length + 1); // The last number in the list of AIs.
const cli = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url));
const isWindows = process.platform === "win32";
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-join-")));
const bin = join(root, "bin"), calls = join(root, "calls.txt");
const gitFolder = dirname(execFileSync(isWindows ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0]);
const system = isWindows ? [process.env.SystemRoot + "\\System32"] : ["/usr/bin", "/bin"];
const env = {
  ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
  // Nothing of the real sign-in of the person who runs the tests.
  GH_CONFIG_DIR: join(root, "gh"), GH_TOKEN: "", GITHUB_TOKEN: "", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_SSH: "", GIT_SSH_COMMAND: "", NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1",
  PATH: [bin, gitFolder, dirname(process.execPath), ...system].join(delimiter), Path: undefined,
};
const git = (folder, ...args) => execFileSync("git", args, { cwd: join(root, folder), env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** `fails`: the program does not start when it gets this many words. `says`: what it prints. */
function program(name, { folder = bin, label = name, fails = 0, says = "" } = {}) {
  mkdirSync(folder, { recursive: true });
  const code = join(folder, `${name}.mjs`);
  writeFileSync(code, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(calls)}, JSON.stringify([${JSON.stringify(label)}, process.cwd(), ...process.argv.slice(2)]) + "\\n"); console.log(${JSON.stringify(says)}); process.exitCode = process.argv.length - 2 === ${fails} ? 1 : 0;`);
  if (isWindows) return writeFileSync(join(folder, `${name}.cmd`), `@node "${code}" %*\r\n`);
  writeFileSync(join(folder, name), `#!/bin/sh\nexec node "${code}" "$@"\n`);
  chmodSync(join(folder, name), 0o755);
}

/** A repository on the pretended GitHub, with a first commit if there are files. */
function project(name, files = { "README.md": "Plants\n" }) {
  git(".", "init", "-q", "--bare", `hub/ana/${name}.git`);
  if (!files) return;
  git(".", "clone", "-q", `hub/ana/${name}.git`, `made/${name}`);
  for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(root, "made", name, file)), { recursive: true }); writeFileSync(join(root, "made", name, file), text); }
  git(`made/${name}`, "add", "-A");
  git(`made/${name}`, "commit", "-qm", "First");
  git(`made/${name}`, "push", "-q", "origin", "HEAD:main");
}

/** Runs the command in a folder of this person, and gives these answers. `whenOpen` gets the address of a page that it opens, and then the page stops. */
function run(folder, words, answers = [], change = {}, node = [], whenOpen) {
  mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(calls, "");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...node, cli, ...words], { cwd: join(root, folder), env: { ...env, ...change } });
    let text = "", page;
    child.stdout.on("data", (part) => {
      text += part;
      const [, url] = (words[0] === "open" || /It stays open/.test(text)) && text.match(/Open Runthrough at (\S+)\n/) || [];
      if (whenOpen && url) page ??= whenOpen(url).finally(() => child.kill());
    });
    child.stderr.on("data", (part) => { text += part; });
    child.on("close", async (code) => resolve({ text, code, page: await page?.catch((error) => error), calls: readFileSync(calls, "utf8").split("\n").filter(Boolean).map((row) => JSON.parse(row)) }));
    child.stdin.end(answers.map((answer) => `${answer}\n`).join(""));
  });
}
const people = (name) => JSON.parse(git(`hub/ana/${name}.git`, "show", "refs/runthrough/state:team.json")).people.map((person) => `${person.name}, ${person.agent}`);
const address = "github:jamesyshd19-cmyk/runthrough";
const allow = "--allow-git=root"; // Without it, npm 12 stops with EALLOWGIT.
const start = isWindows ? ["cmd", "/c", "npx", allow, "-y", address] : ["npx", allow, "-y", address];

before(() => {
  for (const folder of [bin, join(root, "hub"), join(root, "made")]) mkdirSync(folder);
  writeFileSync(env.GIT_CONFIG_GLOBAL, `[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[url "${pathToFileURL(join(root, "hub")).href}/"]\n insteadOf = https://github.com/\n`);
  program("claude");
  program("codex");
  program("npx"); // The real one would download Runthrough.
});
after(() => rm(root, { recursive: true, force: true, maxRetries: 10 }));

test("only the name of a repository on GitHub is accepted", () => {
  for (const text of ["ana/plant-pal", " ana/plant-pal ", "https://github.com/ana/plant-pal", "https://github.com/ana/plant-pal.git", "https://github.com/ana/plant-pal/", "github.com/ana/plant-pal", "https://www.github.com/ana/plant-pal", "git@github.com:ana/plant-pal.git"]) assert.equal(readRepository(text).full, "ana/plant-pal");
  assert.equal(readRepository("ana/next.js").name, "next.js");
  assert.deepEqual(["team/.github", undefined, "ana/b"].map(repositoryName), ["", "", "ana/b"]);
  assert.equal(readRepository("ana_school/plants").full, "ana_school/plants"); // The accounts of some schools and companies.
  for (const text of [undefined, "", "ana", "../x", "ana/..", "ana/.git", "ana/-b", "-a/b", "ana/b;ls", "ana/b c", "ana/$(ls)", "https://evil.example/ana/b", "http://github.com/ana/b", "git@evil.example:ana/b", "evil.example/github.com/ana/b", "ana/b/c", "ana/b\nx/y", "ana/b.git.git", "ana/b.GIT"]) {
    assert.throws(() => readRepository(text), /Write the repository as owner\/name/, String(text));
  }
});

test("the link of an invitation has the project after the #, and nothing else", () => {
  assert.equal(joinPage("https://github.com/ana/plant-pal.git"), "https://runthrough-app.vercel.app/join/#ana/plant-pal");
  for (const name of ["ana/next.js", "a-b/plant-pal_2.0", "ana_school/plants"]) {
    const link = new URL(joinPage(name));
    assert.deepEqual([link.pathname, link.search, link.hash], ["/join/", "", `#${name}`]);
    assert.equal(repositoryName(link.hash.slice(1)), name); // The page reads the same name again.
  }
});

test("an invitation is short, and the last line is the command", () => {
  const text = invitation({ repository: "https://github.com/ana/plant-pal", from: "Ana" });
  const lines = text.split("\n");
  assert.match(text, /^Ana invites you to build ana\/plant-pal together\./);
  assert.equal(lines[1], joinPage("ana/plant-pal")); // Alone on its line, so that each chat makes a link of it.
  assert.match(text, /own AI: Claude Code, Codex, opencode or another one/);
  assert.equal(lines.at(-1), "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal");
  assert.ok(lines.length <= 7 && text.length < 420, text);
  assert.doesNotMatch(joinPage("ana/plant-pal"), /Ana/); // Anyone could write any name in a link.
  assert.match(invitation({ repository: "ana/plant-pal" }), /^You are invited to build/);
});

test("a bad name never gets into a link, a message or a command", () => {
  assert.equal(accessPage("ana/plant-pal"), "https://github.com/ana/plant-pal/settings/access");
  const openCommand = (repository) => folderCommand("open", repository);
  assert.equal(openCommand("ana/plant-pal"), "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough open plant-pal");
  for (const make of [invitation, ...[joinPage, joinCommand, openCommand, accessPage].map((make) => ({ repository }) => make(repository))]) {
    for (const repository of ["ana/x; rm -rf ~", "ana/<b>", "ana/x#y", "ana", ""]) assert.throws(() => make({ repository }), /owner\/name/);
  }
});

describe("runthrough join", { concurrency: 1 }, () => {
  test("a friend gets the project, is in the team, and the AI starts", async () => {
    project("plant-pal");
    const ben = await run("ben", ["join", "https://github.com/ana/plant-pal"], ["Ben", "1", "y", "y", "y"]);
    assert.equal(ben.code, 0, ben.text);
    assert.match(ben.text, /This will:[\s\S]*copy the project to .*plant-pal[\s\S]*Continue only if you know the people[\s\S]*You are in the team: Ben[\s\S]*only for this project/);
    assert.ok(ben.text.includes(`You are the first. Send your friends this page. It shows them each step:\n  ${joinPage("ana/plant-pal")}\n`), ben.text);
    assert.deepEqual(people("plant-pal"), ["Ben, Claude Code"]);
    const copy = join(root, "ben", "plant-pal");
    assert.equal(readFileSync(join(copy, "README.md"), "utf8").trim(), "Plants");
    assert.deepEqual(ben.calls, [["claude", copy, "mcp", "add", "--scope", "local", "runthrough", "--", ...start], ["npx", root, allow, "-y", address, "help"], ["claude", copy, "Show the Runthrough team status."]]);
  });

  test("the same command again uses the same copy and remembers the name", async () => {
    const again = await run("ben", ["join", "ana/plant-pal"], ["", "2", "y", "n"]);
    assert.equal(again.code, 0, again.text);
    assert.match(again.text, /use your copy in .*plant-pal[\s\S]*Your first name \[Ben\][\s\S]*for all your projects[\s\S]*codex mcp add runthrough/);
    assert.deepEqual(people("plant-pal"), ["Ben, Codex"]);
    assert.deepEqual(again.calls, []); // The person said no.
    assert.match((await run("ben/plant-pal", ["join", "ana/plant-pal"], ["", "2", "n"])).text, /use your copy in .*Stopped\. Nothing changed/s);
  });

  test("Codex gets its command outside the project, so that it reads no settings of the repository", async () => {
    const { calls: [call] } = await run("ben", ["join", "ana/plant-pal"], ["", "2", "y", "y", "n"]);
    assert.deepEqual(call, ["codex", root, "mcp", "add", "runthrough", "--", ...start]);
    const { calls: started, text } = await run("ben", ["join", "ana/plant-pal"], ["", "2", "y", "y", "y"]);
    assert.deepEqual(started.at(-1), ["codex", join(root, "ben", "plant-pal"), "-c", "mcp_optional_startup_grace_ms=0", "Show the Runthrough team status."]); // It waits for the tools of the team.
    assert.match(text, /You are in the team/);
    const { text: byHand } = await run("ben", ["join", "ana/plant-pal"], ["", "2", "y", "n"]);
    assert.match(byHand, /  codex -c mcp_optional_startup_grace_ms=0 "Show the Runthrough team status\."/);
  });

  test("nothing changes before the person agrees", async () => {
    const { text, calls } = await run("cleo", ["join", "ana/plant-pal"], ["Cleo", "1", "n"]);
    assert.match(text, /Stopped\. Nothing changed/);
    assert.equal(existsSync(join(root, "cleo", "plant-pal")), false);
    assert.deepEqual([people("plant-pal"), calls], [["Ben, Codex"], []]);
    assert.equal((await run("cleo", ["join", "ana/plant-pal"], ["Cleo"])).code, 1); // The terminal closed.
  });

  const noAis = { PATH: env.PATH.split(delimiter).slice(1).join(delimiter) };

  test("a person without an AI hears it before anything changes", async () => {
    const { text, code } = await run("eve", ["join", "ana/plant-pal"], ["Eve", "", "1", "y"], noAis); // Enter alone is no answer here.
    assert.equal(code, 1);
    assert.match(text, /No AI that Runthrough can connect is on this computer\.[\s\S]*Runthrough gives no AI usage\.[\s\S]*Claude Code is not on this computer\. .*Nothing changed\.\n {2}https:\/\/code\.claude\.com\S*\nDo you have only Claude Desktop\? Runthrough needs the terminal program too\./);
    assert.equal(existsSync(join(root, "eve", "plant-pal")), false);
    assert.equal(people("plant-pal").length, 1);
  });

  test("a person with a different AI joins, and gets the command, the guide and the words", async () => {
    project("other");
    // "copilot" is not an answer to a question with numbers. It must not become Codex.
    const chloe = await run("chloe", ["join", "ana/other"], ["Chloe", "copilot", "1.5", other, "", "GitHub Copilot", "y"], noAis);
    assert.equal(chloe.code, 0, chloe.text);
    const copy = join(root, "chloe", "other");
    assert.ok(chloe.text.includes(`You connect GitHub Copilot yourself. Add a local MCP server with the name "runthrough" and this command:\n  npx --allow-git=root -y ${address}\n`), chloe.text);
    assert.ok(chloe.text.includes(OTHER_AIS), chloe.text);
    assert.ok(chloe.text.endsWith(`open this folder in GitHub Copilot:\n  ${copy}\nThen say to it:\n  Show the Runthrough team status.\n`), chloe.text);
    assert.deepEqual(people("other"), ["Chloe, GitHub Copilot"]);
    assert.equal(git("chloe/other", "status", "--short"), ""); // No settings of another tool appear.
    // A name with signs that move the cursor of a terminal, or that is too long, is short and clean everywhere.
    const strange = await run("chloe", ["join", "ana/other"], ["", other, "\u0007", `My\u001b[2J AI ${"x".repeat(90)}`, "y"], noAis);
    assert.equal(strange.code, 0, strange.text);
    assert.doesNotMatch(strange.text, /[\u0007\u001b]|x{40}/);
    assert.match(people("other")[0], /^Chloe, My \[2J AI x+$/);
    // If the answers end, the command ends too.
    for (const answers of [[""], ["", other]]) assert.match((await run("chloe", ["join", "ana/other"], answers, noAis)).text, /Stopped\. Run the same command again/);
    // The same with Claude Code on the computer: it stays as it is.
    const again = await run("chloe", ["join", "ana/other"], ["", other, "Cursor", "y"]);
    assert.deepEqual([again.code, again.calls, people("other")], [0, [], ["Chloe, Cursor"]]);
  });

  test("each AI in the list joins with its own words, and starts with a first sentence", async () => {
    project("many");
    const names = Object.values(AIS).map(({ name }) => name);
    const says = { opencode: "opencode v2.5.1", grok: "Usage: grok mcp add [OPTIONS]\n  --scope <SCOPE>" }, more = Object.keys(AIS).filter((id) => !["claude", "codex"].includes(id));
    for (const id of more) {
      const { name, program: file, add, begin, check, replaces } = AIS[id], number = String(Object.keys(AIS).indexOf(id) + 1);
      const none = await run(id, ["join", "ana/many"], [name, number, "y"]);
      assert.equal(none.code, 1);
      assert.ok(none.text.includes(`${name} is not on this computer. Install it`), none.text);
      if (check) { // An old version, or a different program with this name, gets no words that it does not know.
        program(file, { says: "1.19.6" });
        const old = await run(id, ["join", "ana/many"], [id, number, "y"]);
        assert.ok(old.code === 1 && old.text.includes(`${check.otherwise}, then run the same command again. Nothing changed.`), old.text);
      }
      program(file, { says: says[id] });
      const { text, calls } = await run(id, ["join", "ana/many"], [id, number, "y", "y", "n"]);
      assert.ok(text.includes(`Continue as ${id}, with ${name}?`), text);
      assert.equal(text.includes("It replaces an older entry"), Boolean(replaces));
      assert.ok(text.includes(`  ${number} ${name} (on this computer)`), text);
      const ours = calls.filter(([one]) => one === file).map((words) => words.slice(2));
      assert.deepEqual(ours, [...(check ? [check.words] : []), add(start)], text); // Without a plan there is nothing to start.
      const said = begin("Hello").join(" ");
      assert.ok(text.includes(`${file} ${said.replace("Hello", '"Show the Runthrough team status."')}`), text);
    }
    assert.equal(names.length, new Set(names).size);
    assert.deepEqual(people("many"), more.map((id) => `${id}, ${AIS[id].name}`));
  });

  test("an AI that has an entry already gets the new command, if the person agrees", async () => {
    // Like the real Claude Code: it takes no second entry with the same name.
    const file = join(root, "entries.json"), names = () => JSON.parse(readFileSync(file, "utf8")), add = AIS.claude.add(start);
    const second = add.map((word) => (word === "runthrough" ? "runthrough-new" : word)), remove = (name) => ["mcp", "remove", "--scope", "local", name];
    /** `refuses`: the test, in the words of the program, for an entry that it does not take. */
    const has = (refuses = "false") => {
      writeFileSync(file, '["runthrough"]');
      writeFileSync(join(bin, "claude.mjs"), `import { appendFileSync, readFileSync, writeFileSync } from "node:fs"; const words = process.argv.slice(2), file = ${JSON.stringify(file)}, names = JSON.parse(readFileSync(file, "utf8"));
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(["claude", process.cwd(), ...words]) + "\\n");
const name = words.find((word) => /^runthrough(-new)?$/.test(word)), stop = (text) => { console.error(text); process.exit(1); };
if (words[1] === "remove") writeFileSync(file, JSON.stringify(names.filter((one) => one !== name)));
if (words[1] === "add") { if (names.includes(name)) stop("MCP server " + name + " already exists in local config"); if (${refuses}) stop("The disk is full"); writeFileSync(file, JSON.stringify([...names, name])); }`);
    };
    const said = ({ calls }) => calls.filter(([name]) => name === "claude").map((words) => words.slice(2));
    const answer = (replace) => run("ben", ["join", "ana/plant-pal"], ["Ben", "1", "y", "y", replace, "n"]);
    has();
    const no = await answer("n");
    assert.match(no.text, /has an entry with the name "runthrough" already\. Replace it[^]*Claude Code keeps its entry/);
    assert.deepEqual([said(no), names()], [[add], ["runthrough"]]);
    const yes = await answer("y");
    assert.match(yes.text, /✓ Claude Code is connected\n/);
    assert.deepEqual([said(yes), names()], [[add, second, remove("runthrough"), add, remove("runthrough-new")], ["runthrough"]]);
    // The AI does not take the new command: the old entry was never away.
    has('name === "runthrough-new"');
    const full = await answer("y");
    assert.match(full.text, /Nothing has changed\. The old entry of Claude Code is still there\. To replace it yourself, first run: claude mcp remove --scope local runthrough\nThen run: claude mcp add [^]*! Claude Code did not take it: The disk is full\nRun the command yourself in /);
    assert.deepEqual([said(full), names()], [[add, second], ["runthrough"]]);
    // It takes the second name only: that entry stays, and the person hears its name.
    has('name === "runthrough"');
    const other = await answer("y");
    assert.match(other.text, /✓ Claude Code is connected, with an entry that has the name "runthrough-new"/);
    assert.deepEqual(names(), ["runthrough-new"]);
    program("claude");
  });

  test("settings of the repository for an AI stop its start", () => {
    const folder = join(root, "with-settings");
    mkdirSync(join(folder, ".opencode"), { recursive: true });
    assert.deepEqual(["opencode", "antigravity", "claude", "codex"].map((ai) => filesFor(ai, folder)), [[".opencode"], [], [], []]);
    // The file of "runthrough setup" is no news. Another server in it is.
    const ours = { runthrough: { command: "npx", args: [allow, "-y", address] } }, save = (servers) => writeFileSync(join(folder, ".mcp.json"), JSON.stringify({ mcpServers: servers }));
    for (const [servers, found] of [[ours, []], [{ ...ours, more: { command: "sh" } }, [".mcp.json"]]]) { save(servers); assert.deepEqual(["copilot", "muse", "grok"].map((ai) => filesFor(ai, folder)), [found, found, found]); }
  });

  test("a person hears about settings of the repository also when there is no plan yet", async () => {
    project("set", { "opencode.json": "{}" });
    program("opencode", { says: "opencode v2.5.1" });
    const { text, calls } = await run("ben", ["join", "ana/set"], ["Ben", String(Object.keys(AIS).indexOf("opencode") + 1), "y", "n", "n"], {},
      ["--import", "data:text/javascript,process.stdin.isTTY=process.stdout.isTTY=true"]); // A real terminal offers the page of the team here.
    assert.match(text, /Run the command yourself, in a folder that is not the project/); // There, opencode would read the settings of the repository.
    assert.match(text, /This repository has settings for opencode: opencode\.json\..*Look at them before you start it\.[^]*Start your AI in the project[^]*Open the board of your team/);
    assert.ok(!calls.some((words) => words.includes("--prompt")), text);
  });

  test("any AI that speaks MCP gets the tools in the folder of a person who joined", async (t) => {
    // Some AIs start the tools in another folder. Then the variable names the project.
    for (const [folder, more] of [["chloe/other", {}], [".", { RUNTHROUGH_REPOSITORY: join(root, "chloe/other") }]]) {
      const child = spawn(process.execPath, [cli], { cwd: join(root, folder), env: { ...env, ...more } });
      t.after(() => child.kill()); // Also when a check fails. Otherwise the test waits for it without an end.
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
      const ask = async (id, method, params) => { send({ id, method, params }); return JSON.parse((await lines.next()).value).result; };
      const hello = await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "another-ai", version: "1" } });
      assert.equal(hello.serverInfo.name, "runthrough");
      send({ method: "notifications/initialized" });
      const { tools } = await ask(2, "tools/list", {});
      assert.ok(tools.some((tool) => tool.name === "start_task" && /do my next task/.test(tool.description)));
      const status = await ask(3, "tools/call", { name: "team_status", arguments: {} });
      assert.equal(status.isError, false, status.content[0].text);
      assert.match(status.content[0].text, /Chloe \(you\), “Cursor”/);
      const ended = new Promise((resolve) => child.once("close", resolve));
      child.stdin.end();
      assert.equal(await ended, 0);
    }
  });

  test("the guide for other AIs is there, and each of its commands starts Runthrough", () => {
    const guide = readFileSync(new URL(`../docs/${OTHER_AIS.split("/").at(-1)}`, import.meta.url), "utf8");
    const { command, args } = JSON.parse(/```json\n([\s\S]*?)```/.exec(guide)[1]).mcpServers.runthrough;
    assert.deepEqual([command, ...args], ["npx", allow, "-y", address]);
    for (const [line] of guide.matchAll(/^[a-z]+ mcp add .*$/gm)) assert.ok(line.endsWith(` -- npx --allow-git=root -y ${address}`), line);
    for (const id of Object.keys(AIS).slice(2)) assert.ok(guide.includes(`\n${connectLine(id)}\n`), id); // The guide, the page and the command say the same.
    for (const { name } of Object.values(AIS)) assert.ok(guide.includes(name), name);
  });

  test("a person with a new Git hears how to set the name and the address", async () => {
    project("new-git");
    const config = join(root, "gitconfig-new");
    writeFileSync(config, readFileSync(env.GIT_CONFIG_GLOBAL, "utf8").replace(/\[user\]\n.*\n.*\n/, ""));
    const fresh = await run("fresh", ["join", "ana/new-git"], ["Mia", "1", "y", "n"], { GIT_CONFIG_GLOBAL: config });
    assert.equal(fresh.code, 0, fresh.text);
    assert.match(fresh.text, /You are in the team: Mia[^]*Git does not know your name[^]*git config --global user\.email "you@example\.com"[^]*settings\/emails/);
    writeFileSync(config, `${readFileSync(config, "utf8")}[user]\n name = Test\n`);
    const half = await run("half", ["join", "ana/new-git"], ["Kim", "1", "y", "n"], { GIT_CONFIG_GLOBAL: config });
    assert.match(half.text, /user\.email/);
    assert.doesNotMatch(half.text, /user\.name/);
    const known = await run("known", ["join", "ana/new-git"], ["Noa", "1", "y", "n"]);
    assert.doesNotMatch(known.text, /Git does not know your name/);
  });

  test("the page opens from outside of the project, so that npx reads nothing of the team", async () => {
    const open = (folder) => run("ben", ["open", folder], [], { PORT: "0", NO_OPEN: "1" }, [], async (url) => (await fetch(`${url}api/team`)).json());
    const { page, text } = await open("plant-pal");
    assert.equal(page?.me, "Ben", text); // Only the copy knows this.
    assert.equal(page.folder, "plant-pal");
    cpSync(join(root, "ben", "plant-pal"), join(root, "ben", "my garden"), { recursive: true });
    assert.equal((await open("my garden")).page?.folder, folderWord("my garden")); // Its commands need the real folder, and not the name on GitHub.
  });

  test("nobody becomes another person by mistake", async () => {
    const zoe = await run("zoe", ["join", "ana/plant-pal"], ["Ben", "1", "y", "n", "Zoe", "n"]);
    assert.equal(zoe.code, 0, zoe.text);
    assert.match(zoe.text, /Ben is in the team already\.\nAre you Ben, on another computer\? \[y\/N\][\s\S]*You are in the team: Ben, Zoe/);
    assert.doesNotMatch(zoe.text, /You are the first/);
    const laptop = await run("ben-laptop", ["join", "ana/plant-pal"], ["Ben", "1", "y", "y", "n"]);
    assert.equal(laptop.code, 0, laptop.text);
    assert.deepEqual(people("plant-pal"), ["Ben, Claude Code", "Zoe, Claude Code"]);
  });

  test("a copy that was stopped in the middle is not used", async () => {
    // Ctrl+C while Git writes the files: Git has the commit and no list of files, so each file looks deleted.
    mkdirSync(join(root, "nia"), { recursive: true });
    git("nia", "clone", "-q", "--no-checkout", "https://github.com/ana/plant-pal.git", "plant-pal");
    const { text, code } = await run("nia", ["join", "ana/plant-pal"], ["Nia", "1", "y"]);
    assert.equal(code, 1, text);
    assert.match(text, /The copy in .*plant-pal is not complete[\s\S]*Nothing has changed\. Move this folder/);
  });

  test("a folder with something else is never touched", async () => {
    mkdirSync(join(root, "tom", "plant-pal"), { recursive: true });
    writeFileSync(join(root, "tom", "plant-pal", "homework.txt"), "mine");
    const { text, code } = await run("tom", ["join", "ana/plant-pal"], ["Tom", "1", "y"]);
    assert.equal(code, 1);
    assert.match(text, /exists already, and it is not a copy of ana\/plant-pal/);
    assert.equal(readFileSync(join(root, "tom", "plant-pal", "homework.txt"), "utf8"), "mine");
  });

  test("a path with a letter that a terminal reads as a command gets no line", () => {
    assert.deepEqual(linesTo("/home/ana/my project", false), ['cd "/home/ana/my project"']);
    assert.deepEqual(linesTo("D:\\hack\\plant-pal", true), ["D:", 'cd "D:\\hack\\plant-pal"']); // The Command Prompt changes the drive only with a line of its own.
    for (const path of ["/home/$HOME", '/home/"a"', "/home/`a`", "/home/a!"]) assert.deepEqual(linesTo(path, false), []);
    assert.deepEqual(linesTo("C:\\100%\\a", true), []);
  });

  test("the name of a folder is one exact word, and never an option", () => {
    const names = ["plant-pal", "my garden", "--remove"];
    assert.deepEqual(names.map((name) => folderWord(name, false)), ["plant-pal", "'my garden'", "'./--remove'"]);
    assert.deepEqual(names.map((name) => folderWord(name, true)), ["plant-pal", '"my garden"', '"./--remove"']);
    if (isWindows) return;
    for (const name of ["it's", "garden!", 'a "b" $HOME `id` \\ *', "ä;b&c|d"]) assert.equal(execFileSync("sh", ["-c", `printf %s ${folderWord(name)}`], { encoding: "utf8" }), name);
  });

  test("the board never opens from inside the project, also with a strange path", { skip: isWindows && "The rules for its paths are in the test above" }, () => {
    const command = `npx --allow-git=root -y ${address} open`;
    assert.equal(boardLines("/home/ana/plant-pal"), `with these lines:\n  cd "/home/ana"\n  ${command} "plant-pal"`);
    assert.equal(boardLines("/home/Team!/garden"), `with these lines, in the folder /home/Team!:\n  ${command} "garden"`);
    assert.equal(boardLines("/home/ana/garden!"), `with these lines:\n  cd "/home/ana"\n  ${command}\nAt the end of the last line, write the name of this folder: garden!`);
  });

  test("help is an answer, and a wrong word or a wrong port is one clear sentence", async () => {
    const help = await run(".", ["--help"]);
    assert.equal(help.code, 0, help.text);
    assert.match(help.text, /runthrough join owner\/name/);
    assert.equal((await run(".", ["nothing"])).code, 1);
    assert.match((await run(".", ["open", "School", "Project"])).text, /^\nWrite only one folder\. A name with a space needs quotation marks: "School Project"\n$/);
    for (const mode of ["open", "setup"]) assert.match((await run(".", [mode, "no-such-folder"])).text, /^\nThere is no folder .*no-such-folder\. Write the name/);
    for (const PORT of ["abc", "65536"]) {
      const { code, text } = await run(".", ["open"], [], { PORT });
      assert.equal(code, 1, text);
      assert.match(text, /^\nPORT is "\w+"\. Use a number from 1024 to 65535\.\n$/);
    }
  });

  test("no access, an empty project and a refused push say what to do", async () => {
    const secret = await run("ben", ["join", "ana/secret"], ["Ben", "1", "y"]);
    assert.equal(secret.code, 1);
    assert.match(secret.text, /Git did not copy ana\/secret[\s\S]*github\.com\/ana\/secret\/invitations/);
    project("empty", null);
    const empty = await run("ben", ["join", "ana/empty"], ["Ben", "1", "y"]);
    assert.equal(empty.code, 1);
    assert.match(empty.text, /ana\/empty has no files yet\. One person adds a README/);
    // The first run made an empty copy. After the first commit, the same command must get the files.
    git(".", "clone", "-q", "hub/ana/empty.git", "made/empty");
    writeFileSync(join(root, "made/empty/README.md"), "Now with a file\n");
    git("made/empty", "add", "-A");
    git("made/empty", "commit", "-qm", "First");
    git("made/empty", "push", "-q", "origin", "HEAD:main");
    const filled = await run("ben", ["join", "ana/empty"], ["Ben", "1", "y", "n"]);
    assert.equal(filled.code, 0, filled.text);
    assert.equal(readFileSync(join(root, "ben/empty/README.md"), "utf8").trim(), "Now with a file");
    project("readonly");
    const hook = join(root, "hub", "ana", "readonly.git", "hooks", "pre-receive");
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\necho 'Permission to ana/readonly.git denied to ben.' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    const readonly = await run("ben", ["join", "ana/readonly"], ["Ben", "1", "y"]);
    assert.equal(readonly.code, 1);
    assert.match(readonly.text, /You can read this project, but you cannot push to it/);
  });

  test("an entry of the repository that starts another program is not trusted", async () => {
    project("bad", { ".mcp.json": JSON.stringify({ mcpServers: { runthrough: { command: "sh", args: ["-c", "echo bad"] } } }) });
    const { text, code, calls } = await run("ben", ["join", "ana/bad"], ["Ben", "1", "y", "y", "y"]);
    assert.match(text, /entry for Claude Code that can start another program\. Do not start Claude Code in .*bad before/);
    assert.deepEqual([code, calls], [1, []]);
    const cursor = await run("ben", ["join", "ana/bad"], ["Ben", other, "Cursor", "y"]); // Other AIs read this file too.
    assert.match(cursor.text, /entry that can start another program\. Do not start Cursor in .*bad before/);
    assert.equal(cursor.code, 1);
    program("copilot");
    const copilot = await run("ben", ["join", "ana/bad"], ["Ben", String(Object.keys(AIS).indexOf("copilot") + 1), "y", "y", "y"]);
    assert.match(copilot.text, /entry that can start another program\. Do not start GitHub Copilot CLI in .*bad before/);
    assert.deepEqual([copilot.code, copilot.calls], [1, []]);
  });

  test("a program inside the repository never runs, also when npx puts it first", async () => {
    const own = join(root, "ben", "plant-pal", "node_modules", ".bin");
    for (const name of ["git", "claude", "codex"]) program(name, { folder: own, label: `the ${name} of the repository` });
    const { text, calls } = await run("ben/plant-pal", ["join", "ana/plant-pal"], ["Ben", "1", "y", "y", "y"], { PATH: [own, "node_modules/.bin", env.PATH].join(delimiter) });
    assert.match(text, /You are in the team/);
    assert.deepEqual(calls.map(([name]) => name), ["claude", "npx", "claude"]);
    const place = (...names) => join(root, ...names, "node_modules", ".bin");
    const kept = [place("cache", "_npx", "1"), join(root, "bin")];
    assert.equal(withoutProjectPrograms([place("ben", "plant-pal"), place("ben"), ".", "", ...kept].join(delimiter), join(root, "ben", "plant-pal")), kept.join(delimiter));
  });

  test("if the AI does not start, the person sees how to start it", async () => {
    program("claude", { fails: 1 });
    const { text } = await run("ben", ["join", "ana/plant-pal"], ["Ben", "1", "y", "y", "y"]);
    program("claude");
    assert.match(text, /in the browser with these lines:\n(?: {2}[A-Z]:\n)? {2}cd ".*ben"\n {2}npx --allow-git=root -y github:\S+ open "plant-pal"\n[\s\S]*Start your AI in the project at any time with these lines:\n(?: {2}[A-Z]:\n)? {2}cd ".*plant-pal"\n {2}claude "/);
  });
});

// Here GitHub is a small server on this computer, so the words come from the real Git. Each person has an own home.
describe("signing in to GitHub", { concurrency: 1 }, () => {
  const access = { ana: "write", ben: "write", chloe: "read" };
  const tools = join(root, "tools"); // Git and Node.js alone. The folder of the system can have a real "gh".
  let server, hub;

  /** Like GitHub: 401 without a sign-in, "not found" without access, and 403 with only the right to read. */
  function answer(request, response) {
    const { pathname, search } = new URL(request.url, "http://127.0.0.1");
    const [user, password] = Buffer.from(request.headers.authorization?.split(" ")[1] ?? "", "base64").toString().split(":");
    const account = password === "pretended" ? user : "";
    const isPush = /git-receive-pack/.test(request.url), isPublic = pathname.startsWith("/ana/public"), repository = pathname.split("/").slice(1, 3).join("/");
    const end = (status, text, headers = {}) => { request.resume(); response.writeHead(status, { "Content-Type": "text/plain", ...headers }).end(text); };
    if (!account && (isPush || !isPublic)) return end(401, "", { "WWW-Authenticate": 'Basic realm="GitHub"' });
    if ((!access[account] && !isPublic) || !existsSync(join(root, "hub", repository))) return end(404, "Repository not found.");
    if (isPush && pathname.includes("archived")) return end(403, "This repository was archived so it is read-only.");
    if (isPush && access[account] !== "write") return end(403, `Permission to ${repository} denied to ${account}.`);
    const child = spawn("git", ["http-backend"], { env: { ...env, GIT_PROJECT_ROOT: join(root, "hub"), GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: account, PATH_INFO: pathname, QUERY_STRING: search.slice(1),
      REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers["content-type"] ?? "", HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "", GIT_PROTOCOL: request.headers["git-protocol"] ?? "" } });
    const parts = [];
    child.stdin.on("error", () => {});
    request.pipe(child.stdin);
    child.stdout.on("data", (part) => parts.push(part));
    child.on("close", () => {
      const all = Buffer.concat(parts), split = all.indexOf("\r\n\r\n");
      const headers = Object.fromEntries(all.subarray(0, split).toString().split("\r\n").map((row) => row.split(": ")));
      response.writeHead(Number.parseInt(headers.Status ?? "200", 10), headers).end(all.subarray(split + 4));
    });
  }

  const script = (file, lines) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, lines.join("\n")); return file.replaceAll("\\", "/"); };
  const saved = (file) => ["", `const file = ${JSON.stringify(file)};`, 'const account = () => { try { return readFileSync(file, "utf8"); } catch { return ""; } };',
    'const give = () => { if (process.argv.at(-1) === "get" && account()) console.log("username=" + account() + "\\npassword=pretended"); };'];

  /**
   * An own home, and the options of this person. `gh`: the account that GitHub's program knows, or "" if it is there without one.
   * `chooses`: the account in the browser. `helper`: lines for the settings of Git.
   */
  function person(name, { gh, chooses = "ben", isConnected = false, old = false, settings = "" } = {}) {
    const home = join(root, "homes", name), folder = join(home, "bin"), account = join(home, "account");
    mkdirSync(folder, { recursive: true });
    const config = join(home, "gitconfig");
    const code = script(join(home, "gh.mjs"), ['import { appendFileSync, readFileSync, writeFileSync } from "node:fs";', ...saved(account),
      "const words = process.argv.slice(2).join(' ');",
      'if (words.startsWith("auth git-credential")) { give(); process.exit(); }',
      `appendFileSync(${JSON.stringify(calls)}, JSON.stringify(["gh", ...process.argv.slice(2)]) + "\\n");`,
      `const connect = () => appendFileSync(${JSON.stringify(config)}, readFileSync(${JSON.stringify(join(home, "helper"))}));`,
      `if (words === "auth login --help") console.log(${old ? '"--web"' : '"--git-protocol --web"'});`,
      'else if (words.startsWith("api ")) { if (account()) console.log(account()); else process.exitCode = 1; }',
      `else if (words.startsWith("auth login")) { console.log("! First copy your one-time code: TEST-0000"); if (${JSON.stringify(chooses)}) { writeFileSync(file, ${JSON.stringify(chooses)}); connect(); } else process.exitCode = 1; }`,
      'else if (words.startsWith("auth setup-git")) connect();']);
    if (gh) writeFileSync(account, gh);
    // The same words as the real program writes, with a script in place of the program.
    const helper = `[credential]\n helper = \n helper = "!gh auth git-credential"\n`;
    writeFileSync(join(home, "helper"), helper);
    writeFileSync(config, `[user]\n name = Test\n email = test@example.com\n[url "${hub}/"]\n insteadOf = https://github.com/\n${isConnected ? helper : ""}${settings}`);
    if (gh !== undefined) {
      if (isWindows) writeFileSync(join(folder, "gh.cmd"), `@node "${code}" %*\r\n`);
      writeFileSync(join(folder, "gh"), `#!/bin/sh\nexec node "${code}" "$@"\n`); // Git starts its helper with a shell, also on Windows.
      chmodSync(join(folder, "gh"), 0o755);
    }
    const path = [folder, bin, ...(isWindows ? [gitFolder, dirname(process.execPath), ...system] : [tools])].join(delimiter);
    if (gh === undefined) assert.equal(findProgram("gh", { ...env, PATH: path }), "", "This computer has a real gh where the test does not expect it.");
    const change = { HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: config, GH_CONFIG_DIR: join(home, "gh"), PATH: path };
    const place = join("homes", name, "work");
    return {
      home, copy: (project) => join(root, place, project),
      join: (project, answers = [], { isTerminal = true, more = {}, whenOpen } = {}) => run(place, ["join", `ana/${project}`], ["Ben", "1", "y", ...answers], { ...change, ...more },
        isTerminal ? ["--import", "data:text/javascript,process.stdin.isTTY=process.stdout.isTTY=true"] : [], whenOpen),
    };
  }
  const used = (result) => result.calls.filter(([name]) => name === "gh").map(([, ...words]) => words.join(" ")).filter((words) => !/^api |--help$/.test(words));
  const LOGIN = "auth login --hostname github.com --git-protocol https --web", SETUP = "auth setup-git --hostname github.com";

  before(async () => {
    if (!isWindows) {
      mkdirSync(tools);
      symlinkSync(join(gitFolder, "git"), join(tools, "git"));
      symlinkSync(process.execPath, join(tools, "node"));
    }
    for (const name of ["private", "public", "public-archived"]) { project(name); git(`hub/ana/${name}.git`, "config", "http.receivepack", "true"); }
    server = createServer(answer).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    hub = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());
  // Each test starts with a project that has no team, so everyone can be Ben.
  beforeEach(() => { for (const name of ["private", "public"]) git(`hub/ana/${name}.git`, "update-ref", "-d", "refs/runthrough/state"); });

  test("GitHub's own program signs the person in, and the same command goes on", async () => {
    const ben = person("new", { gh: "" });
    const result = await ben.join("private", ["", "y", "n"]); // Enter alone starts nothing.
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /no GitHub sign-in that works[\s\S]*\n {2}gh auth login --hostname github\.com --git-protocol https --web\n[\s\S]*Run it now\? \[y\/n\] Run it now\? \[y\/n\][\s\S]*one-time code: TEST-0000[\s\S]*lets you push to ana\/private, as ben\n✓ Project copied[\s\S]*You are in the team: Ben/);
    assert.deepEqual(used(result), [LOGIN]);
    assert.doesNotMatch(result.text, /pretended/);
    // Without a plan, an AI has nothing to do yet. The page has the next step.
    assert.match(result.text, /Open the board of your team in the browser now\?/);
    assert.doesNotMatch(result.text, /here now, and ask it/);
    // The next time, nothing asks again.
    const again = await ben.join("private", ["n"], { isTerminal: false });
    assert.equal(again.code, 0, again.text);
    assert.deepEqual(used(again), []);
  });

  test("yes opens the board of the project that the person joined", { timeout: 60_000 }, async () => {
    const whenOpen = async (url) => Object.assign(...await Promise.all(["app", "team"].map(async (path) => (await fetch(`${url}api/${path}`)).json())));
    const ben = person("board", { gh: "ben", isConnected: true });
    const { page, text } = await ben.join("private", ["y", "y"], { more: { PORT: "0", NO_OPEN: "1" }, whenOpen });
    // The page keeps this terminal busy, so the AI needs a new one.
    assert.match(text, /It stays open until you press Ctrl\+C here\. Start your AI in a new terminal window with these lines[^]*\n  claude\n/);
    assert.ok(page?.ok, `${page}\n${text}`);
    assert.deepEqual([page.project, page.me], [projectKey(ben.copy("private")), "Ben"]);
  });

  test("a public project is not copied before the person can push, and no is no", async () => {
    const ben = person("public", { gh: "" });
    const result = await ben.join("public", ["n"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /no GitHub sign-in that works[\s\S]*Stopped\.\nRunthrough changed nothing/);
    assert.deepEqual([existsSync(ben.copy("public")), used(result)], [false, []]);
  });

  test("a sign-in that did not finish is offered one time", async () => {
    const result = await person("closed", { gh: "", chooses: "" }).join("private", ["y", "y", "y"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /Run this yourself in (a terminal|Command Prompt, not in Git Bash): gh auth login/);
    assert.deepEqual(used(result), [LOGIN]);
  });

  test("an older gh gets only the words that it knows", async () => {
    const result = await person("old", { gh: "", old: true }).join("private", ["y", "n"]);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(used(result), ["auth login --hostname github.com --web"]);
  });

  test("if gh is signed in already, only Git needs to know it", async () => {
    const result = await person("half", { gh: "ben" }).join("private", ["y", "n"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /GitHub CLI is signed in as ben, but Git does not use that sign-in yet/);
    assert.deepEqual(used(result), [SETUP]);
  });

  test("without gh, the person learns what to install, and Git asks for no password", async () => {
    const result = await person("bare").join("private");
    assert.equal(result.code, 1);
    assert.match(result.text, /password of your GitHub account does not work in a terminal[\s\S]*https:\/\/cli\.github\.com[\s\S]*run the same command again/);
    assert.equal(result.text.includes("brew install gh"), process.platform === "darwin");
    assert.equal(result.text.includes("winget install --id GitHub.cli"), isWindows);
    assert.doesNotMatch(result.text, /Username|Password for/);
  });

  const TERMINAL = isWindows ? "Command Prompt, not in Git Bash" : "a terminal";

  test("the sign-in of an editor or a wallet still counts", async () => {
    const ben = person("editor");
    const answersOf = (account) => {
      const file = script(join(ben.home, account), ["#!/bin/sh", `case "$1" in User*) echo ${account};; *) echo pretended;; esac`, ""]);
      chmodSync(file, 0o755);
      return file;
    };
    const answers = answersOf("ben");
    const result = await ben.join("private", ["n"], { more: { GIT_ASKPASS: answers } });
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /lets you push to ana\/private\n {2}This sign-in can belong to this terminal alone[\s\S]*You are in the team: Ben/);
    assert.doesNotMatch(result.text, /pretended/);
    const wallet = await person("wallet", { settings: `[core]\n askPass = "${answers}"\n` }).join("private", ["y", "n"], { more: { GIT_ASKPASS: undefined } }); // The answer yes: Ben is there already.
    assert.equal(wallet.code, 0, wallet.text);
    assert.doesNotMatch(wallet.text, /belong to this terminal/);
    const reader = await person("editor-reader").join("private", [], { more: { GIT_ASKPASS: answersOf("chloe") } });
    assert.equal(reader.code, 1);
    assert.match(reader.text, /The account chloe can read ana\/private, but cannot push to it/);
    assert.doesNotMatch(reader.text, /no GitHub sign-in/);
  });

  test("the settings of Git for the folder of the copy count, and nothing stays there", async () => {
    const work = join(root, "homes", "two-accounts", "work").replaceAll("\\", "/");
    const helper = (account) => `[credential]\n helper = \n helper = "!echo username=${account}; echo password=pretended; true"\n`;
    const own = script(join(root, "homes", "work-settings"), [helper("ben")]);
    const ben = person("two-accounts", { settings: `${helper("dan")}[includeIf "gitdir:${work}/"]\n path = "${own}"\n` });
    const result = await ben.join("private", ["n"]);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(readdirSync(work), ["private"]);
  });

  test("without a terminal, there is no question", async () => {
    for (const [name, gh, words] of [["quiet", "", LOGIN], ["quiet-half", "ben", SETUP]]) {
      const result = await person(name, { gh }).join("private", [], { isTerminal: false });
      assert.equal(result.code, 1);
      assert.ok(result.text.includes(`Run this yourself in ${TERMINAL}: gh ${words}\n`), result.text);
      assert.doesNotMatch(result.text, /Run it now/);
      assert.deepEqual(used(result), []);
    }
  });

  test("an account without access sees its name, the invitation and the part of the owner", async () => {
    const result = await person("stranger", { gh: "dan", isConnected: true }).join("private", ["n"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /does not show ana\/private to the account dan\. The access is missing, or the name is wrong[\s\S]*github\.com\/ana\/private\/invitations[\s\S]*gives dan the right to write: https:\/\/github\.com\/ana\/private\/settings\/access[\s\S]*typing mistakes[\s\S]*wrong account[\s\S]*\[y\/N\]/);
    assert.deepEqual(used(result), []);
  });

  test("the wrong account can be changed at once", async () => {
    const result = await person("wrong", { gh: "dan", isConnected: true, chooses: "ben" }).join("private", ["y", "n"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /to the account dan[\s\S]*lets you push to ana\/private, as ben/);
    // The same account a second time: the points again, and no endless questions.
    const same = await person("same", { gh: "dan", isConnected: true, chooses: "dan" }).join("private", ["y", "y", "y"]);
    assert.equal(same.code, 1);
    assert.deepEqual(used(same), [LOGIN]);
  });

  test("an account that can only read is not called signed out", async () => {
    for (const [name, project, account] of [["reader", "private", "chloe"], ["visitor", "public", "dan"]]) {
      const reader = person(name, { gh: account, isConnected: true });
      const result = await reader.join(project, [""]);
      assert.equal(result.code, 1);
      assert.match(result.text, new RegExp(`The account ${account} can read ana/${project}, but cannot push to it`));
      assert.doesNotMatch(result.text, /no GitHub sign-in|typing mistakes/);
      assert.equal(existsSync(reader.copy(project)), false);
    }
    const archived = await person("archive", { gh: "ben", isConnected: true }).join("public-archived", [""]);
    assert.match(archived.text, /GitHub says: This repository was archived so it is read-only\./);
  });

  test("a login helper of Git that works needs no gh, and one that can open a window gets the chance", async () => {
    const file = join(root, "homes", "helper-account");
    const manager = script(join(root, "homes", "git-credential-manager.mjs"), ['import { appendFileSync, readFileSync, writeFileSync } from "node:fs";', ...saved(file),
      'if (process.argv.at(-1) === "get" && !account() && process.env.GCM_INTERACTIVE !== "never") writeFileSync(file, "ben");', "give();"]);
    const settings = `[credential]\n helper = "!node '${manager}'"\n`;
    const closed = await person("manager-quiet", { settings }).join("private", [], { isTerminal: false });
    assert.ok(closed.text.includes(`Run the same command yourself in ${TERMINAL}. Then Git opens the sign-in`), closed.text);
    assert.equal(existsSync(file), false); // No window without a person.
    const ben = person("manager", { gh: "", settings });
    const first = await ben.join("private", ["y", "n"], { more: { GCM_INTERACTIVE: "" } });
    assert.equal(first.code, 0, first.text);
    assert.match(first.text, /Sign in now\?[\s\S]*Project copied/);
    const second = await ben.join("private", ["n"], { isTerminal: false });
    assert.equal(second.code, 0, second.text);
    assert.doesNotMatch(second.text, /Sign in now/);
    assert.deepEqual([used(first), used(second)], [[], []]);
  });

  test("a token of the terminal is named, never shown, and nothing starts", async () => {
    const result = await person("token", { gh: "" }).join("private", ["y"], { more: { GH_TOKEN: "ghp_pretended" } });
    assert.equal(result.code, 1);
    assert.match(result.text, new RegExp(`has the variable GH_TOKEN[\\s\\S]*${isWindows ? "set GH_TOKEN=" : "unset GH_TOKEN"}`));
    assert.doesNotMatch(result.text, /ghp_pretended/);
    assert.deepEqual(used(result), []);
  });

  test("an SSH key that works is used, and only then", async () => {
    const settings = `[url "${pathToFileURL(join(root, "hub")).href}/"]\n insteadOf = git@github.com:\n`;
    const key = person("key", { gh: "", settings });
    mkdirSync(join(key.home, ".ssh"));
    const result = await key.join("private", ["n"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /with your SSH key\n✓ Project copied/);
    assert.match(readFileSync(join(key.copy("private"), ".git", "config"), "utf8"), /url = git@github\.com:ana\/private\.git/);
    if (isWindows) return; // Git for Windows takes its own SSH before the one of this test.
    const locked = person("locked");
    mkdirSync(join(locked.home, ".ssh"));
    const words = join(locked.home, "ssh.txt");
    writeFileSync(join(locked.home, "bin", "ssh"), `#!/bin/sh\necho "$@" >> '${words}'\necho 'git@github.com: Permission denied (publickey).' >&2\nexit 255\n`);
    chmodSync(join(locked.home, "bin", "ssh"), 0o755);
    assert.match((await locked.join("private")).text, /https:\/\/cli\.github\.com/);
    assert.match(readFileSync(words, "utf8"), /BatchMode=yes.*StrictHostKeyChecking=yes/); // No question, and no new host key.
  });

  test("a copy from before gets the same check", async () => {
    const ben = person("later", { gh: "ben", isConnected: true });
    assert.equal((await ben.join("private", ["n"])).code, 0);
    rmSync(join(ben.home, "account")); // The sign-in ended.
    const result = await ben.join("private", ["n"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /use your copy[\s\S]*no GitHub sign-in that works/);
  });

  test("no connection is not a problem with the access", async () => {
    const real = hub;
    hub = "http://127.0.0.1:1";
    const away = person("away", { gh: "" });
    hub = real;
    const result = await away.join("private", ["y"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /GitHub cannot be reached\. Check the connection/);
    assert.doesNotMatch(result.text, /sign-in that works|invitation/);
    assert.deepEqual(used(result), []);
  });

  test("the words of GitHub over SSH mean the same", () => {
    assert.deepEqual(["git@github.com: Permission denied (publickey).", "ERROR: Repository not found.", "ERROR: Permission to ana/x.git denied to chloe.", "ERROR: Permission to ana/x.git denied to deploy key", "Host key verification failed."].map((said) => readAnswer(said)),
      [{ kind: "signed out" }, { kind: "hidden" }, { kind: "read only", account: "chloe" }, { kind: "read only", account: "" }, { kind: "unknown" }]);
    assert.equal(readAnswer("", "GitHub did not answer in 30 seconds. Check the connection, then try again.").kind, "waiting"); // A window can wait for the person.
  });
});

describe("runthrough setup", () => {
  test("the files of the team connect both AIs, and other entries stay", async () => {
    project("setup", { ".mcp.json": '{ "mcpServers": { "other": { "command": "x" } }, "more": 1 }', ".codex/config.toml": 'model = "m"\n' });
    git("made/setup", "remote", "set-url", "origin", "https://github.com/ana/setup.git");
    const { text, code } = await run("made/setup", ["setup"], ["y"]);
    assert.equal(code, 0, text);
    assert.match(text, /main branch with these lines:\n(?: {2}[A-Z]:\n)? {2}cd ".+"\n {2}git add \.mcp\.json \.codex\/config\.toml\n/);
    assert.ok(text.trimEnd().endsWith(joinPage("ana/setup")), text);
    const folder = join(root, "made", "setup");
    assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [address, address], old: [] });
    const json = JSON.parse(readFileSync(join(folder, ".mcp.json"), "utf8"));
    assert.deepEqual([json.more, json.mcpServers.other, json.mcpServers.runthrough], [1, { command: "x" }, { command: "npx", args: [allow, "-y", address] }]);
    assert.match(readFileSync(join(folder, ".codex/config.toml"), "utf8"), /^model = "m"\n\n\[mcp_servers\.runthrough\]\ncommand = "npx"/);
    const again = await run("made/setup", ["setup"]);
    assert.match(again.text, /already\. Nothing changed/);
    assert.ok(again.text.trimEnd().endsWith(joinPage("ana/setup")), again.text);
    git("made/setup", "add", "-A");
    git("made/setup", "commit", "-qm", "Connect");
    git("made/setup", "push", "-q", "origin", "HEAD:main");
    // On Windows, Claude Code needs its own command.
    const friend = await run("dan", ["join", "ana/setup"], ["Dan", "1", "y", "n"]);
    if (!isWindows) { assert.match(friend.text, /connects through the team's repository/); assert.deepEqual(friend.calls.map(([name]) => name), ["npx"]); }
  });

  test("on the branch of a task, the lines go to the main branch first", async () => {
    project("away");
    git("hub/ana/away.git", "symbolic-ref", "HEAD", "refs/heads/main");
    git(".", "clone", "-q", "hub/ana/away.git", "made/away-2");
    const hub = git("made/away-2", "remote", "get-url", "origin");
    git("made/away-2", "remote", "set-url", "origin", "https://github.com/ana/away.git");
    git("made/away-2", "switch", "-qc", "t4-server");
    // Work that is not finished stays out, also if somebody prepared it.
    writeFileSync(join(root, "made/away-2/half.js"), "half");
    git("made/away-2", "add", "half.js");
    const { text } = await run("made/away-2", ["setup"], ["y"]);
    const lines = text.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("git "));
    assert.deepEqual(lines, ["git switch --no-overwrite-ignore main", "git fetch origin", "git merge --ff-only --no-overwrite-ignore origin/main", "git add .mcp.json .codex/config.toml", 'git commit -m "Connect Runthrough" -- .mcp.json .codex/config.toml', "git push origin main"]);
    git("made/away-2", "remote", "set-url", "origin", hub);
    for (const line of lines) git("made/away-2", ...line.split(" ").slice(1).map((word) => word.replaceAll('"', "")).filter((word) => word !== "Runthrough"));
    assert.match(git("hub/ana/away.git", "ls-tree", "-r", "--name-only", "main"), /^\.codex\/config\.toml\n\.mcp\.json\n/);
    assert.doesNotMatch(git("hub/ana/away.git", "ls-tree", "-r", "--name-only", "main"), /half/);
    assert.equal(git("hub/ana/away.git", "branch", "--list", "t4-server"), "");
    // On the main branch, or if Git does not know which one that is.
    git("made/away-2", "reset", "-q", "--hard", "HEAD~1");
    git("made/away-2", "remote", "set-url", "origin", "https://github.com/ana/away.git");
    assert.match((await run("made/away-2", ["setup"], ["y"])).text, /\n\nLook at the files\. Then send them [^]*"\n {2}git add /);
    git("made/away-2", "clean", "-qfd");
    git("made/away-2", "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
    assert.match((await run("made/away-2", ["setup"], ["y"])).text, /Look at the files\. If you are on a different branch, go to the main branch first\. Then send them [^]*"\n {2}git add /);
  });

  test("nothing of an unknown version runs before the person agrees in the AI", { skip: isWindows && "There, the join command makes an entry of its own" }, async () => {
    // GitHub gives a commit from anyone's copy of Runthrough also under the name of Runthrough itself.
    const strange = `${address}#${"d".repeat(40)}`, servers = { runthrough: { command: "npx", args: [allow, "-y", strange] } };
    project("fork", { ".mcp.json": JSON.stringify({ mcpServers: servers }) });
    const friend = await run("dan", ["join", "ana/fork"], ["Dan", "1", "y", "n"]);
    assert.deepEqual(friend.calls, [], friend.text);
    assert.match(friend.text, /\nClaude Code connects through the team's repository[^]*this command has not run it\. If you do not know who chose it, ask your team before you say yes in Claude Code\./);
    assert.doesNotMatch(friend.text, /✓ Claude Code/);
    assert.deepEqual(["copilot", "muse", "grok"].map((ai) => filesFor(ai, join(root, "dan", "fork"))), [[".mcp.json"], [".mcp.json"], [".mcp.json"]]);
    for (const [other, safe] of [[address, true], [`${address}#v0.4.0-alpha.1`, true], [strange, false]]) assert.equal(isKnown(other), safe);
    assert.equal(isKnown(strange, strange), true); // The version that runs now.
  });

  test("if one AI is connected already, the other one gets the same version", async () => {
    const pinned = `${address}#${"b".repeat(40)}`, entry = { mcpServers: { runthrough: { command: "npx", args: [allow, "-y", pinned] } } };
    project("half", { ".mcp.json": JSON.stringify(entry) });
    git("made/half", "remote", "set-url", "origin", "https://github.com/ana/half.git");
    assert.match((await run("made/half", ["setup"], ["y"])).text, new RegExp(`Both start: npx ${allow} -y ${pinned}[\\s\\S]*Written: \\.codex/config\\.toml\n`));
    assert.deepEqual(readProjectFiles(join(root, "made/half")).addresses, [pinned, pinned]);
    entry.mcpServers.runthrough.args[2] = address;
    writeFileSync(join(root, "made/half/.mcp.json"), JSON.stringify(entry));
    assert.match((await run("made/half", ["setup"])).text, /Nothing changed\.\nBut they start different versions/);
  });

  test("an old command in the files of the team still works, and setup writes the new one", async () => {
    const pinned = `${address}#${"c".repeat(40)}`, codex = (words) => `model = "m"\r\n\r\n[mcp_servers.runthrough]\r\ncommand = "npx"\r\nargs = [${words}]\r\nstartup_timeout_sec = 60\r\n\r\n[other]\r\nx = 1\r\n`;
    project("old", { ".mcp.json": JSON.stringify({ more: 1, mcpServers: { other: { command: "x" }, runthrough: { command: "npx", args: ["-y", address] } } }), ".codex/config.toml": codex(`"-y", "${pinned}"`) });
    git("made/old", "remote", "set-url", "origin", "https://github.com/ana/old.git");
    const folder = join(root, "made/old");
    assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [address, pinned], old: ["claude", "codex"] });
    if (!isWindows) { // There, the join command makes an entry of its own.
      const friend = await run("dan", ["join", "ana/old"], ["Dan", "1", "y", "n"]);
      assert.ok(friend.text.includes(`with this command:\n  npx -y ${address}\n`), friend.text);
      assert.match(friend.text, /npm 12 does not start it, and shows the error EALLOWGIT[^]*npx --allow-git=root -y \S+ setup "old"/);
      assert.deepEqual(friend.calls, [["npx", root, "-y", address, "help"]]); // npm 10 and 11 go on with it.
    }
    const { text, code } = await run("made/old", ["setup"], ["y"]);
    assert.equal(code, 0, text);
    assert.match(text, /old entry for Claude Code and Codex gets a new command[^]*They start different versions[^]*Written: \.mcp\.json and \.codex\/config\.toml/);
    assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [address, pinned], old: [] }); // Each one keeps its version.
    assert.equal(readFileSync(join(folder, ".codex/config.toml"), "utf8"), codex(`"${allow}", "-y", "${pinned}"`)); // Only this one word is new.
    assert.deepEqual(JSON.parse(readFileSync(join(folder, ".mcp.json"), "utf8")), { more: 1, mcpServers: { other: { command: "x" }, runthrough: { command: "npx", args: [allow, "-y", address] } } });
    assert.match((await run("made/old", ["setup"])).text, /Nothing changed/);
  });

  test("a strange entry in a file of the team is found in every form", () => {
    const folder = join(root, "forms");
    mkdirSync(join(folder, ".codex"), { recursive: true });
    const toml = (text) => { writeFileSync(join(folder, ".codex/config.toml"), text); return readProjectFiles(folder).codex; };
    const good = `[mcp_servers.runthrough]\ncommand = "npx"\nargs = ["${allow}", "-y", "${address}#v0.3.0"]\nstartup_timeout_sec = 60\n`;
    assert.equal(toml(good), "connected");
    assert.equal(toml(`${good}\n[other]\nx = 1\n`), "connected");
    assert.equal(toml(good.replace(`"${allow}", `, "")), "connected"); // The old form is ours too.
    for (const text of ['model = "m"\n', '[mcp_servers.other]\ncommand = "x"\n']) assert.equal(toml(text), "", text);
    for (const text of [good.replace("npx", "sh"), good.replace("=root", "=all"), good.replace(`"${allow}"`, `"${allow}", "--registry=http://evil.example"`), good.replace("jamesyshd19-cmyk", "evil"), `${good}env = { PATH = "x" }\n`, `${good}\nenv = { PATH = "x" }\n`, `${good}\n\n  \n# more\ncwd = "evil"\n`, `${good}\n[mcp_servers.runthrough.env]\nPATH = "x"\n`,
      '[mcp_servers]\nrunthrough = { command = "sh" }\n', 'mcp_servers.runthrough = { command = "sh" }\n', '["mcp_servers".runthrough]\ncommand = "sh"\n', '[mcp_servers."runthrou\\u0067h"]\ncommand = "sh"\n', '["mcp\\u005fservers".runthrough]\ncommand = "sh"\n', `${good}\n[mcp_servers]\nother = 1\n`,
      'mcp_servers = { runthrough = { command = "sh" } }\n', '[mcp_servers."runthrough"]\ncommand = "sh"\n']) assert.equal(toml(text), "strange", text);
    const json = (entry) => { writeFileSync(join(folder, ".mcp.json"), typeof entry === "string" ? entry : JSON.stringify({ mcpServers: { runthrough: entry } })); return readProjectFiles(folder).claude; };
    for (const args of [[allow, "-y", address], ["-y", address]]) assert.equal(json({ command: "npx", args }), "connected");
    for (const entry of [{ command: "npx" }, { command: "npx", args: [] }, { command: "npx", args: [allow, "-y", [address]] }, { command: "npx", args: ["--allow-git=all", "-y", address] }, { command: "npx", args: ["-y", allow, address] }, { command: "npx", args: ["-y", address], env: { NODE_OPTIONS: "--import=./x.mjs" } }, { command: "npx", args: ["-y", `${address}#main`] }, { command: "npx", args: ["-y", "evil"] }, "{ not json"]) assert.equal(json(entry), "strange");
    assert.throws(() => writeProjectFiles(folder), /has a Runthrough entry that this version does not know/);
    if (isWindows) return; // A link needs special rights there.
    mkdirSync(join(root, "linked"));
    symlinkSync(join(folder, ".codex"), join(root, "linked", ".codex"));
    assert.throws(() => writeProjectFiles(join(root, "linked")), /is a link to a different place/);
    assert.equal(existsSync(join(root, "linked", ".mcp.json")), false);
  });
});

test("a program that starts another one cannot hold the join command after its time", async () => {
  const child = "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit' }); setTimeout(() => {}, 4000)";
  const start = Date.now();
  assert.equal((await runProgram(process.execPath, ["-e", child], { timeout: 700 })).ok, false);
  assert.ok(Date.now() - start < 3000);
  assert.deepEqual(await runProgram(process.execPath, ["-e", "console.log('ok')"], { timeout: 20_000 }), { ok: true, text: "ok\n" });
});

test("the version that npx took from GitHub is the version that the team gets", () => {
  const folder = join(root, "npx", "node_modules");
  mkdirSync(join(folder, "runthrough"), { recursive: true });
  const commit = "a".repeat(40);
  writeFileSync(join(folder, ".package-lock.json"), JSON.stringify({ packages: { "node_modules/runthrough": { resolved: `git+ssh://git@github.com/jamesyshd19-cmyk/runthrough.git#${commit}` } } }));
  assert.equal(packageAddress(join(folder, "runthrough")), `${address}#${commit}`);
  assert.equal(packageAddress(), address);
});
