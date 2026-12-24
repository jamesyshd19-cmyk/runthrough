// The command in an invitation, from the first question to the person's own AI.
// GitHub is a folder, and Claude Code and Codex are small programs that write down how they were called.
import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { accessPage, invitation, joinCommand, joinPage, readRepository, repositoryName } from "../src/invite.js";
import { packageAddress, readProjectFiles, withoutProjectPrograms, writeProjectFiles } from "../scripts/team/connect.mjs";

const cli = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url));
const isWindows = process.platform === "win32";
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-join-")));
const bin = join(root, "bin"), calls = join(root, "calls.txt");
const gitFolder = dirname(execFileSync(isWindows ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0]);
const system = isWindows ? [process.env.SystemRoot + "\\System32"] : ["/usr/bin", "/bin"];
const env = {
  ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
  PATH: [bin, gitFolder, dirname(process.execPath), ...system].join(delimiter), Path: undefined,
};
const git = (folder, ...args) => execFileSync("git", args, { cwd: join(root, folder), env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** `fails`: the program does not start when it gets this many words. */
function program(name, { folder = bin, label = name, fails = 0 } = {}) {
  mkdirSync(folder, { recursive: true });
  const code = join(folder, `${name}.mjs`);
  writeFileSync(code, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(calls)}, JSON.stringify([${JSON.stringify(label)}, process.cwd(), ...process.argv.slice(2)]) + "\\n"); process.exitCode = process.argv.length - 2 === ${fails} ? 1 : 0;`);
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

/** Runs the command in a folder of this person, and gives these answers. */
function run(folder, words, answers = [], change = {}) {
  mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(calls, "");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...words], { cwd: join(root, folder), env: { ...env, ...change } });
    let text = "";
    child.stdout.on("data", (part) => { text += part; });
    child.stderr.on("data", (part) => { text += part; });
    child.on("close", (code) => resolve({ text, code, calls: readFileSync(calls, "utf8").split("\n").filter(Boolean).map((row) => JSON.parse(row)) }));
    child.stdin.end(answers.map((answer) => `${answer}\n`).join(""));
  });
}
const people = (name) => JSON.parse(git(`hub/ana/${name}.git`, "show", "refs/runthrough/state:team.json")).people.map((person) => `${person.name}, ${person.agent}`);
const address = "github:jamesyshd19-cmyk/runthrough";
const start = isWindows ? ["cmd", "/c", "npx", "-y", address] : ["npx", "-y", address];

before(() => {
  for (const folder of [bin, join(root, "hub"), join(root, "made")]) mkdirSync(folder);
  writeFileSync(env.GIT_CONFIG_GLOBAL, `[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[url "${pathToFileURL(join(root, "hub")).href}/"]\n insteadOf = https://github.com/\n`);
  program("claude");
  program("codex");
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
  assert.match(text, /own AI, Claude Code or Codex/);
  assert.equal(lines.at(-1), "npx -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal");
  assert.ok(lines.length <= 7 && text.length < 400, text);
  assert.doesNotMatch(joinPage("ana/plant-pal"), /Ana/); // Anyone could write any name in a link.
  assert.match(invitation({ repository: "ana/plant-pal" }), /^You are invited to build/);
});

test("a bad name never gets into a link, a message or a command", () => {
  assert.equal(accessPage("ana/plant-pal"), "https://github.com/ana/plant-pal/settings/access");
  for (const make of [invitation, ...[joinPage, joinCommand, accessPage].map((make) => ({ repository }) => make(repository))]) {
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
    assert.deepEqual(ben.calls, [["claude", copy, "mcp", "add", "--scope", "local", "runthrough", "--", ...start], ["claude", copy, "Show the Runthrough team status."]]);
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
  });

  test("nothing changes before the person agrees", async () => {
    const { text, calls } = await run("cleo", ["join", "ana/plant-pal"], ["Cleo", "1", "n"]);
    assert.match(text, /Stopped\. Nothing changed/);
    assert.equal(existsSync(join(root, "cleo", "plant-pal")), false);
    assert.deepEqual([people("plant-pal"), calls], [["Ben, Codex"], []]);
    assert.equal((await run("cleo", ["join", "ana/plant-pal"], ["Cleo"])).code, 1); // The terminal closed.
  });

  test("a person without an AI hears it before anything changes", async () => {
    const { text, code } = await run("eve", ["join", "ana/plant-pal"], ["Eve", "y"], { PATH: env.PATH.split(delimiter).slice(1).join(delimiter) });
    assert.equal(code, 1);
    assert.match(text, /Claude Code and Codex are not on this computer\. .*Nothing changed\.[\s\S]*https:\/\/code\.claude\.com/);
    assert.equal(existsSync(join(root, "eve", "plant-pal")), false);
    assert.equal(people("plant-pal").length, 1);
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

  test("a folder with something else is never touched", async () => {
    mkdirSync(join(root, "tom", "plant-pal"), { recursive: true });
    writeFileSync(join(root, "tom", "plant-pal", "homework.txt"), "mine");
    const { text, code } = await run("tom", ["join", "ana/plant-pal"], ["Tom", "1", "y"]);
    assert.equal(code, 1);
    assert.match(text, /exists already, and it is not a copy of ana\/plant-pal/);
    assert.equal(readFileSync(join(root, "tom", "plant-pal", "homework.txt"), "utf8"), "mine");
  });

  test("no access, an empty project and a refused push say what to do", async () => {
    const secret = await run("ben", ["join", "ana/secret"], ["Ben", "1", "y"]);
    assert.equal(secret.code, 1);
    assert.match(secret.text, /GitHub did not give you ana\/secret[\s\S]*github\.com\/ana\/secret\/invitations[\s\S]*gh auth login/);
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
  });

  test("a program inside the repository never runs, also when npx puts it first", async () => {
    const own = join(root, "ben", "plant-pal", "node_modules", ".bin");
    for (const name of ["git", "claude", "codex"]) program(name, { folder: own, label: `the ${name} of the repository` });
    const { text, calls } = await run("ben/plant-pal", ["join", "ana/plant-pal"], ["Ben", "1", "y", "y", "y"], { PATH: [own, "node_modules/.bin", env.PATH].join(delimiter) });
    assert.match(text, /You are in the team/);
    assert.deepEqual(calls.map(([name]) => name), ["claude", "claude"]);
    const place = (...names) => join(root, ...names, "node_modules", ".bin");
    const kept = [place("cache", "_npx", "1"), join(root, "bin")];
    assert.equal(withoutProjectPrograms([place("ben", "plant-pal"), place("ben"), ".", "", ...kept].join(delimiter), join(root, "ben", "plant-pal")), kept.join(delimiter));
  });

  test("if the AI does not start, the person sees how to start it", async () => {
    program("claude", { fails: 1 });
    const { text } = await run("ben", ["join", "ana/plant-pal"], ["Ben", "1", "y", "y", "y"]);
    program("claude");
    assert.match(text, /two commands:\n {2}cd ".*plant-pal"\n {2}npx -y github:[\s\S]*Start your AI in the same folder at any time:\n {2}claude "/);
  });
});

describe("runthrough setup", () => {
  test("the files of the team connect both AIs, and other entries stay", async () => {
    project("setup", { ".mcp.json": '{ "mcpServers": { "other": { "command": "x" } }, "more": 1 }', ".codex/config.toml": 'model = "m"\n' });
    git("made/setup", "remote", "set-url", "origin", "https://github.com/ana/setup.git");
    const { text, code } = await run("made/setup", ["setup"], ["y"]);
    assert.equal(code, 0, text);
    assert.match(text, /git add \.mcp\.json \.codex\/config\.toml/);
    assert.ok(text.trimEnd().endsWith(joinPage("ana/setup")), text);
    const folder = join(root, "made", "setup");
    assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [address, address] });
    const json = JSON.parse(readFileSync(join(folder, ".mcp.json"), "utf8"));
    assert.deepEqual([json.more, json.mcpServers.other, json.mcpServers.runthrough], [1, { command: "x" }, { command: "npx", args: ["-y", address] }]);
    assert.match(readFileSync(join(folder, ".codex/config.toml"), "utf8"), /^model = "m"\n\n\[mcp_servers\.runthrough\]\ncommand = "npx"/);
    const again = await run("made/setup", ["setup"]);
    assert.match(again.text, /already\. Nothing changed/);
    assert.ok(again.text.trimEnd().endsWith(joinPage("ana/setup")), again.text);
    git("made/setup", "add", "-A");
    git("made/setup", "commit", "-qm", "Connect");
    git("made/setup", "push", "-q", "origin", "HEAD:main");
    // On Windows, Claude Code needs its own command.
    const friend = await run("dan", ["join", "ana/setup"], ["Dan", "1", "y", "n"]);
    if (!isWindows) { assert.match(friend.text, /connects through the team's repository/); assert.deepEqual(friend.calls, []); }
  });

  test("if one AI is connected already, the other one gets the same version", async () => {
    const pinned = `${address}#${"b".repeat(40)}`, entry = { mcpServers: { runthrough: { command: "npx", args: ["-y", pinned] } } };
    project("half", { ".mcp.json": JSON.stringify(entry) });
    git("made/half", "remote", "set-url", "origin", "https://github.com/ana/half.git");
    assert.match((await run("made/half", ["setup"], ["y"])).text, new RegExp(`Both start: npx -y ${pinned}[\\s\\S]*Written: \\.codex/config\\.toml\n`));
    assert.deepEqual(readProjectFiles(join(root, "made/half")).addresses, [pinned, pinned]);
    entry.mcpServers.runthrough.args[1] = address;
    writeFileSync(join(root, "made/half/.mcp.json"), JSON.stringify(entry));
    assert.match((await run("made/half", ["setup"])).text, /Nothing changed\.\nBut they start different versions/);
  });

  test("a strange entry in a file of the team is found in every form", () => {
    const folder = join(root, "forms");
    mkdirSync(join(folder, ".codex"), { recursive: true });
    const toml = (text) => { writeFileSync(join(folder, ".codex/config.toml"), text); return readProjectFiles(folder).codex; };
    const good = `[mcp_servers.runthrough]\ncommand = "npx"\nargs = ["-y", "${address}#v0.3.0"]\nstartup_timeout_sec = 60\n`;
    assert.equal(toml(good), "connected");
    assert.equal(toml(`${good}\n[other]\nx = 1\n`), "connected");
    for (const text of ['model = "m"\n', '[mcp_servers.other]\ncommand = "x"\n']) assert.equal(toml(text), "", text);
    for (const text of [good.replace("npx", "sh"), good.replace("jamesyshd19-cmyk", "evil"), `${good}env = { PATH = "x" }\n`, `${good}\nenv = { PATH = "x" }\n`, `${good}\n\n  \n# more\ncwd = "evil"\n`, `${good}\n[mcp_servers.runthrough.env]\nPATH = "x"\n`,
      '[mcp_servers]\nrunthrough = { command = "sh" }\n', 'mcp_servers.runthrough = { command = "sh" }\n', '["mcp_servers".runthrough]\ncommand = "sh"\n', '[mcp_servers."runthrou\\u0067h"]\ncommand = "sh"\n', '["mcp\\u005fservers".runthrough]\ncommand = "sh"\n', `${good}\n[mcp_servers]\nother = 1\n`,
      'mcp_servers = { runthrough = { command = "sh" } }\n', '[mcp_servers."runthrough"]\ncommand = "sh"\n']) assert.equal(toml(text), "strange", text);
    const json = (entry) => { writeFileSync(join(folder, ".mcp.json"), typeof entry === "string" ? entry : JSON.stringify({ mcpServers: { runthrough: entry } })); return readProjectFiles(folder).claude; };
    assert.equal(json({ command: "npx", args: ["-y", address] }), "connected");
    for (const entry of [{ command: "npx", args: ["-y", address], env: { NODE_OPTIONS: "--import=./x.mjs" } }, { command: "npx", args: ["-y", `${address}#main`] }, { command: "npx", args: ["-y", "evil"] }, "{ not json"]) assert.equal(json(entry), "strange");
    assert.throws(() => writeProjectFiles(folder), /has a Runthrough entry that this version does not know/);
    if (isWindows) return; // A link needs special rights there.
    mkdirSync(join(root, "linked"));
    symlinkSync(join(folder, ".codex"), join(root, "linked", ".codex"));
    assert.throws(() => writeProjectFiles(join(root, "linked")), /is a link to a different place/);
    assert.equal(existsSync(join(root, "linked", ".mcp.json")), false);
  });
});

test("the version that npx took from GitHub is the version that the team gets", () => {
  const folder = join(root, "npx", "node_modules");
  mkdirSync(join(folder, "runthrough"), { recursive: true });
  const commit = "a".repeat(40);
  writeFileSync(join(folder, ".package-lock.json"), JSON.stringify({ packages: { "node_modules/runthrough": { resolved: `git+ssh://git@github.com/jamesyshd19-cmyk/runthrough.git#${commit}` } } }));
  assert.equal(packageAddress(join(folder, "runthrough")), `${address}#${commit}`);
  assert.equal(packageAddress(), address);
});
