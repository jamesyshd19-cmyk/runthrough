// "runthrough setup" in a project that names an older version: it offers its own release, and changes nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { RUNTHROUGH } from "../src/invite.js";
import { joinCommand, setupCommand } from "../scripts/join.mjs";
import { RELEASE as own, readProjectFiles, writeProjectFiles } from "../scripts/team/connect.mjs";
import { bin, calls, env, git, root } from "./join-command.js"; // GitHub is a folder there, with the release of this number.

for (const [name, value] of Object.entries(env)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
process.env.PATH = env.PATH; // On Windows deleting "Path" can also delete "PATH". Keep the test programs first.
const old = `${RUNTHROUGH}#v0.1.0`;
const files = [".mcp.json", ".codex/config.toml"];

/** A project whose two files name these versions, with settings of the team around them. */
function project(name, claude, codex) {
  const folder = join(root, name);
  mkdirSync(join(folder, ".codex"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: folder });
  git(".", "init", "-q", "--bare", `hub/ana/${name}.git`);
  git(name, "remote", "add", "origin", `https://github.com/ana/${name}.git`);
  writeFileSync(join(folder, files[0]), JSON.stringify({ more: 1, mcpServers: { other: { command: "x", account: JSON.rawJSON("1234567890123456789"), share: JSON.rawJSON("1.0") }, runthrough: { command: "npx", args: ["--allow-git=root", "-y", claude] } } }));
  writeFileSync(join(folder, files[1]), `model = "m"\r\n\r\n[mcp_servers.runthrough]\r\ncommand = "npx"\r\nargs = ["--allow-git=root", "-y", "${codex}"]\r\nstartup_timeout_sec = 60\r\n\r\n[other]\r\nx = 1\r\n`);
  const read = () => files.map((file) => readFileSync(join(folder, file), "utf8"));
  const setup = async (answer = "", requested) => {
    const input = new PassThrough(), words = [];
    input.end(answer);
    await setupCommand({ folder, requested, input, output: new Writable({ write(part, _, done) { words.push(String(part)); done(); } }) });
    return words.join("");
  };
  const share = () => {
    git(name, "add", ...files);
    git(name, "commit", "-qm", "Team settings");
    git(name, "push", "-q", "origin", "HEAD:main");
  };
  share();
  return { folder, read, setup, share };
}

test("setup brings its own release into the files of the team, after a yes", async () => {
  const { folder, read, setup } = project("update", old, old), before = read();
  assert.match(await setup("\n"), /with a different version of Runthrough than this one\.[^]*- Claude Code: \S+#v0\.1\.0\n- Codex: \S+#v0\.1\.0\n[^]*for both: \S+#v[\w.-]+\n[^]*\[y\/N\] Stopped\. Nothing changed\./);
  assert.deepEqual(read(), before); // Enter alone changes nothing.
  assert.match(await setup("y\n"), /Written: \.mcp\.json and \.codex\/config\.toml[^]*git commit -m "Update Runthrough"[^]*git fetch origin && git -c checkout\.defaultRemote=origin switch --no-overwrite-ignore main && git merge --ff-only --no-overwrite-ignore origin\/main\nStop on any error\.[^]*parent folder, run the new join command/);
  assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [own, own], old: [] });
  const [json, toml] = read();
  assert.equal(json.replace(/\s/g, ""), before[0].replace(old, own)); // Also a number with more digits than JavaScript can count.
  assert.equal(toml, before[1].replace(old, own)); // Nothing else moves, also not the ends of the lines.
  assert.match(await setup(), /Nothing changed/);
});

test("setup explains the source of its proposed release without claiming it is the newest", async () => {
  const { setup, read } = project("choice", old, old), before = read();
  const bare = await setup("\n"), pinned = await setup("\n", own);
  assert.doesNotMatch(bare + pinned, /newest release|last release/i);
  assert.match(bare, /version number of this copy/i);
  assert.match(pinned, /release you requested/i);
  assert.deepEqual(read(), before);
});

test("files from 0.4.0-alpha.1 get the new command and the new version in one step", async () => {
  // That version named its full commit, without the word that npm 12 needs.
  const { folder, read, setup, share } = project("from-0.4", old, old), before = `${RUNTHROUGH}#393b4f7a04a8de13edfaa20b120b5c84f3de0f51`;
  for (const [index, file] of files.entries()) writeFileSync(join(folder, file), read()[index].replace('"--allow-git=root",', "").replace(old, before).replace("[ ", "["));
  share();
  assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [before, before], old: ["claude", "codex"] });
  assert.match(await setup("y\n"), /- Claude Code: \S+#393b4f7\w+\n- Codex: \S+#393b4f7\w+\n\nThis version, for both: \S+#v[\w.-]+\n\nThe command in the files gets new too, because npm 12 does not start the old one\./);
  assert.deepEqual(readProjectFiles(folder), { claude: "connected", codex: "connected", addresses: [own, own], old: [] });
});

test("setup changes the entry itself, and not an example of it before", () => {
  const { folder } = project("example", old, old), toml = join(folder, files[1]);
  const entry = (...words) => `[mcp_servers.runthrough]\ncommand = "npx"\nargs = [${words.map((word) => `"${word}"`).join(", ")}]\nstartup_timeout_sec = 60\n`;
  const example = entry("-y", old), allow = "--allow-git=root";
  for (const start of [`notes = """\n${example}"""\n`, `notes = '''\n${example}'''\n`, `# It's an example: """\n# ${example.replaceAll("\n", "\n# ")}\n`]) for (const end of ["\n", "\r\n"]) {
    const text = (...words) => `${start}\n${entry(...words)}\n[other]\nx = 1\n`.replaceAll("\n", end);
    // A new version, and the old command that gets only its new word.
    for (const [before, after, options] of [[[allow, "-y", old], [allow, "-y", own], { isUpdate: true }], [["-y", old], [allow, "-y", own], { isUpdate: true }], [["-y", old], [allow, "-y", old], {}]]) {
      writeFileSync(toml, text(...before));
      writeProjectFiles(folder, own, options);
      assert.equal(readFileSync(toml, "utf8"), text(...after));
      assert.equal(readProjectFiles(folder).codex, "connected");
    }
  }
});

test("setup offers nothing if the files name no version, and brings two different ones together", async () => {
  assert.match(await project("newest", RUNTHROUGH, RUNTHROUGH).setup(), /connects Claude Code and Codex already\. Nothing changed/);
  const { folder, setup } = project("different", old, own);
  await setup("y\n");
  assert.deepEqual(readProjectFiles(folder).addresses, [own, own]);
});

test("setup never advertises one release while the other file still uses the default branch", async () => {
  const { folder, read, setup, share } = project("mixed", RUNTHROUGH, own);
  writeFileSync(join(folder, files[0]), read()[0].replace('"--allow-git=root",', ""));
  share();
  const before = read();
  assert.match(await setup("\n"), /\[y\/N\] Stopped\. Nothing changed/);
  assert.deepEqual(read(), before);
  assert.ok((await setup("y\n")).includes("#ana/mixed?version=" + own.split("#")[1]));
  assert.deepEqual(readProjectFiles(folder).addresses, [own, own]);
});

test("an explicit release can replace two unpinned settings only with permission", async () => {
  const { folder, read, setup } = project("explicit", RUNTHROUGH, RUNTHROUGH), before = read();
  assert.match(await setup("\n", own), /\[y\/N\] Stopped\. Nothing changed/);
  assert.deepEqual(read(), before);
  assert.ok((await setup("y\n", own)).includes("#ana/explicit?version=" + own.split("#")[1]));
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
  // Stop before writing either file if the path to the second one cannot be read.
  const empty = join(root, "empty");
  mkdirSync(empty);
  writeFileSync(join(empty, ".codex"), "a file, not a folder");
  assert.throws(() => writeProjectFiles(empty, own), /cannot read \.codex\/config\.toml\..*Check the file/);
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
  const { folder, read, setup, share } = project("allowed", old, old), toml = join(folder, files[1]);
  const allow = (tool, more = "") => `\r\n[mcp_servers.runthrough.tools.${tool}]\r\napproval_mode = "approve"\r\n${more}`;
  const before = `${read()[1]}${allow("join_team")}${allow("plan_work")}`;
  writeFileSync(toml, before);
  share();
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

for (const name of ["changed", "unreadable"]) {
  test(name + " settings after joining stop the AI connection and keep the team membership", async () => {
    const { folder } = project(name, own, own);
    renameSync(join(folder, ".codex"), join(folder, "backup")); // Only Claude Code has project settings.
    const input = new PassThrough();
    input.end("Ana\n2\ny\ny\nn\n");
    writeFileSync(calls, "");
    let changed = false;
    const output = new Writable({ write(part, _, done) {
      if (name === "changed" && String(part).includes("Run it now?")) {
        writeFileSync(join(folder, files[0]), readFileSync(join(folder, files[0]), "utf8").replace(own, old));
        changed = true;
      } else if (name === "unreadable" && String(part).includes("You are in the team")) {
        writeFileSync(join(folder, ".codex"), "Cannot read through this file");
        changed = true;
      }
      done();
    } });
    await assert.rejects(joinCommand("ana/" + name, { folder, input, output }), error =>
      /settings changed|different versions|cannot read/i.test(error.message) && !/Nothing changed/i.test(error.message));
    assert.ok(changed);
    assert.doesNotMatch(readFileSync(calls, "utf8"), /"codex"/);
    assert.equal(JSON.parse(git("hub/ana/" + name + ".git", "show", "refs/runthrough/state:team.json")).people[0].name, "Ana");
  });
}

test("the join command finds an older entry of the person in Claude Code", { skip: process.platform === "win32" && "On Windows each person has an own entry, and the join command replaces it" }, async () => {
  /** Claude Code with an own entry of the person for this version. */
  const claude = (version) => {
    writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$*" >> "${calls}"\n[ "$2" = get ] && printf 'runthrough:\\n  Scope: Local config (private to you in this project)\\n  Command: npx\\n  Args: --prefer-offline --allow-git=root -y ${version}\\n'\nexit 0\n`, { mode: 0o755 });
    writeFileSync(calls, "");
  };
  const npx = (code) => writeFileSync(join(bin, "npx"), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
  npx(0);
  const unknown = `${RUNTHROUGH}#${"a1".repeat(20)}`, { folder } = project("plants", unknown, unknown);
  const joinAs = async (answer, ai = "1") => {
    const input = new PassThrough(), words = [];
    input.end(["Ana", ai, "y", ...answer, "n"].join("\n"));
    await joinCommand("ana/plants", { folder, input, output: new Writable({ write(part, _, done) { words.push(String(part)); done(); } }) });
    return { text: words.join(""), calls: readFileSync(calls, "utf8").trim().split("\n") };
  };
  // The program of the test has no number, so only a release counts as known.
  const known = own, other = `${RUNTHROUGH}#v0.3.0`;
  // A version that nobody knows: the command starts nothing here, and only says what to do.
  claude(unknown);
  const strange = await joinAs([]);
  assert.match(strange.text, /this command has not run it\.[^]*your own entry comes first and keeps its old version\. This removes it, in the folder [^\n]+:\n  claude mcp remove --scope local runthrough\n/);
  assert.deepEqual(strange.calls, [""]);
  for (const file of files) writeFileSync(join(folder, file), readFileSync(join(folder, file), "utf8").replace(unknown, known));
  claude(known);
  assert.deepEqual((await joinAs([])).calls, ["mcp get runthrough"]); // The same version: no question.
  // The version of the team does not start here: the own entry, which works, stays without a question.
  npx(1);
  claude(other);
  const broken = await joinAs([]);
  assert.match(broken.text, /! But the tools did not start on this computer\.\n {2}Check your internet connection\. Then run the join command again\./);
  assert.doesNotMatch(broken.text, /✓ Claude Code connects|Start Claude Code here now/);
  assert.deepEqual(broken.calls, [""]);
  npx(0);
  claude(other);
  const yes = await joinAs(["y"]);
  assert.match(yes.text, /also has an entry of your own for this project, and it comes first\. It keeps its version[^]*✓ Your own entry is gone/);
  assert.deepEqual(yes.calls, ["mcp get runthrough", "mcp remove --scope local runthrough"]);
  claude(other);
  const no = await joinAs(["n"]);
  assert.ok(no.text.includes(`Your own entry is still there. To remove it, run this in ${folder}: claude mcp remove --scope local runthrough`), no.text);
  assert.deepEqual(no.calls, ["mcp get runthrough"]);
  // Codex adds "always allow" of the project to an own entry too. So each friend hears it, also when the file has nothing else.
  writeFileSync(join(bin, "codex"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(folder, files[1]), '[mcp_servers.runthrough.tools.plan_work]\napproval_mode = "approve"\n');
  assert.deepEqual([readProjectFiles(folder).codex, readProjectFiles(folder).allowed], ["", ["plan_work"]]);
  assert.match((await joinAs(["y"], "2")).text, /without a question, because somebody in the team chose “always allow”: plan_work\.[^]*✓ Codex is connected/);
});
