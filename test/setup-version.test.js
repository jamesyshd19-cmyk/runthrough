// "runthrough setup" in a project that names an older version: it offers the one that runs now, and changes nothing else.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { RUNTHROUGH } from "../src/invite.js";
import { joinCommand, setupCommand } from "../scripts/join.mjs";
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
  writeFileSync(join(folder, files[0]), JSON.stringify({ more: 1, mcpServers: { other: { command: "x", account: JSON.rawJSON("1234567890123456789"), share: JSON.rawJSON("1.0") }, runthrough: { command: "npx", args: ["--allow-git=root", "-y", claude] } } }));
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
  assert.match(await setup("y\n"), /Written: \.mcp\.json and \.codex\/config\.toml[^]*git commit -m "Update Runthrough"[^]*goes to the main branch, runs "git pull" and then the join command again/);
  assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [own, own], old: [] });
  const [json, toml] = read();
  assert.equal(json.replace(/\s/g, ""), before[0].replace(old, own)); // Also a number with more digits than JavaScript can count.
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
  await assert.rejects(setup("y\n"), /^Error: Runthrough cannot write \.codex\/config\.toml \((EACCES|EPERM)\)\. Nothing changed\. /);
  assert.deepEqual(read(), before);
  const names = () => [...readdirSync(folder), ...readdirSync(join(folder, ".codex"))].sort(), usual = [".codex", ".git", ".mcp.json", "config.toml"];
  assert.deepEqual(names(), usual); // No copy stays.
  chmodSync(join(folder, files[1]), 0o600);
  await setup("y\n");
  assert.deepEqual(readProjectFiles(folder).addresses, [own, own]);
  assert.deepEqual(names(), usual);
  if (process.platform !== "win32") assert.equal(statSync(join(folder, files[1])).mode & 0o777, 0o600); // The rights of a file stay.
  // A project without the files: the first one goes away again if there is no place for the second one.
  const empty = join(root, "empty");
  mkdirSync(empty);
  writeFileSync(join(empty, ".codex"), "a file, not a folder");
  assert.throws(() => writeProjectFiles(empty, own), /cannot write \.codex\/config\.toml \(EEXIST\)\. Nothing changed\./);
  assert.equal(existsSync(join(empty, files[0])), false);
});

test("a full disk cuts no settings of the person", { skip: process.platform === "win32" && "Windows has no limit for one file" }, () => {
  const { folder, read } = project("full", old, old);
  writeFileSync(join(folder, files[1]), `${read()[1]}[notes]\ntext = "${"x".repeat(3000)}"\n`);
  const before = read(), program = `import { writeProjectFiles } from ${JSON.stringify(new URL("../scripts/team/connect.mjs", import.meta.url))}; writeProjectFiles(${JSON.stringify(folder)}, "${own}", { isUpdate: true });`;
  // A file of this program can have only 1 or 2 KB here, as each shell counts it. The first of the two files still fits.
  const { status, stderr } = spawnSync("sh", ["-c", 'ulimit -f 2; exec "$NODE" --input-type=module -e "$PROGRAM"'], { encoding: "utf8", env: { ...process.env, NODE: process.execPath, PROGRAM: program } });
  assert.equal(status, 1);
  assert.match(stderr, /cannot write \.codex\/config\.toml \(\w+\)\. Nothing changed\./);
  assert.deepEqual(read(), before);
});

test("the lines that Codex writes for “always allow” are no strange entry", async () => {
  const { folder, read, setup } = project("allowed", old, old), toml = join(folder, files[1]);
  const allow = (tool, more = "") => `\r\n[mcp_servers.runthrough.tools.${tool}]\r\napproval_mode = "approve"\r\n${more}`;
  const before = `${read()[1]}${allow("join_team")}${allow("plan_work")}`;
  writeFileSync(toml, before);
  assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [old, old], old: [], allowed: ["join_team", "plan_work"] });
  await setup("y\n");
  assert.equal(read()[1], before.replace(old, own)); // The choice of the person stays.
  writeFileSync(toml, `${read()[1]}${allow("team_status").replace("approve", "prompt")}`);
  assert.deepEqual(readProjectFiles(folder).allowed, ["join_team", "plan_work"]); // "prompt" is a question each time.
  for (const wrong of [allow("join_team"), allow("team_status", "").replace("approve", "maybe")]) { // The same table twice, or a word that Codex does not know.
    writeFileSync(toml, before + wrong);
    assert.equal(readProjectFiles(folder).codex, "strange", wrong);
  }
  // Any other line can start something else.
  for (const more of ['command = "x"\r\n', '[mcp_servers.runthrough.env]\r\nNODE_OPTIONS = "x"\r\n']) {
    writeFileSync(toml, before + allow("send_message", more));
    assert.equal(readProjectFiles(folder).codex, "strange", more);
  }
});

test("the join command finds an older entry of the person in Claude Code", { skip: process.platform === "win32" && "On Windows each person has an own entry, and the join command replaces it" }, async () => {
  const hub = join(root, "hub"), bin = join(root, "bin"), calls = join(root, "calls.txt"), before = process.env.PATH;
  const git = (folder, ...args) => execFileSync("git", args, { cwd: folder, stdio: "pipe", encoding: "utf8" });
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[url "${pathToFileURL(hub).href}/"]\n insteadOf = https://github.com/\n`);
  mkdirSync(bin);
  /** Claude Code with an own entry of the person for this version. */
  const claude = (version) => {
    writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$*" >> "${calls}"\n[ "$2" = get ] && printf 'runthrough:\\n  Scope: Local config (private to you in this project)\\n  Command: npx\\n  Args: --prefer-offline --allow-git=root -y ${version}\\n'\nexit 0\n`, { mode: 0o755 });
    writeFileSync(calls, "");
  };
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const { folder } = project("plants", old, old);
  git(root, "init", "-q", "--bare", join(hub, "ana", "plants.git"));
  git(folder, "add", "-A");
  git(folder, "commit", "-qm", "First");
  git(folder, "push", "-q", "origin", "HEAD:main");
  const joinAs = async (answer, ai = "1") => {
    const input = new PassThrough(), words = [];
    input.end(["Ana", ai, "y", ...answer, "n"].join("\n"));
    await joinCommand("ana/plants", { folder, input, output: new Writable({ write(part, _, done) { words.push(String(part)); done(); } }) });
    return { text: words.join(""), calls: readFileSync(calls, "utf8").trim().split("\n") };
  };
  // The program of the test has no number, so only a version with a name counts as known. "v0.4.0" is one.
  const [known, other] = ["v0.4.0", "v0.3.0"].map((version) => `${RUNTHROUGH}#${version}`);
  process.env.PATH = [bin, before].join(delimiter);
  try {
    // A version that nobody knows: the command starts nothing here, and only says what to do.
    claude(old);
    const strange = await joinAs([]);
    assert.match(strange.text, /this command has not run it\.[^]*your own entry comes first and keeps its old version\. This removes it, in the folder [^\n]+:\n  claude mcp remove --scope local runthrough\n/);
    assert.deepEqual(strange.calls, [""]);
    for (const file of files) writeFileSync(join(folder, file), readFileSync(join(folder, file), "utf8").replace(old, known));
    claude(known);
    assert.deepEqual((await joinAs([])).calls, ["mcp get runthrough"]); // The same version: no question.
    claude(other);
    const yes = await joinAs(["y"]);
    assert.match(yes.text, /also has an entry of your own for this project, with a different version\.[^]*✓ Your own entry is gone/);
    assert.deepEqual(yes.calls, ["mcp get runthrough", "mcp remove --scope local runthrough"]);
    claude(other);
    const no = await joinAs(["n"]);
    assert.match(no.text, /Your own entry is still there\. To remove it, run this in \S+: claude mcp remove --scope local runthrough/);
    assert.deepEqual(no.calls, ["mcp get runthrough"]);
    // Codex adds "always allow" of the project to an own entry too. So each friend hears it, also when the file has nothing else.
    writeFileSync(join(bin, "codex"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(folder, files[1]), '[mcp_servers.runthrough.tools.plan_work]\napproval_mode = "approve"\n');
    assert.deepEqual([readProjectFiles(folder).codex, readProjectFiles(folder).allowed], ["", ["plan_work"]]);
    assert.match((await joinAs(["y"], "2")).text, /without a question, because somebody in the team chose “always allow”: plan_work\.[^]*✓ Codex is connected/);
  } finally { process.env.PATH = before; }
});
