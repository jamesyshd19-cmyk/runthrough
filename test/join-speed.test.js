// What a friend waits for: the page for friends gets only the scripts that it needs, and the join asks GitHub only once for the team.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AIS } from "../src/ais.js";
import { RUNTHROUGH, readRepository } from "../src/invite.js";
import { TeamError } from "../src/team.js";
import { connectWords } from "../scripts/team/connect.mjs";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-join-speed-")));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

test("the page for friends does not get the rules of a team", () => {
  const seen = new Set();
  const look = (file) => {
    if (seen.has(file.href)) return;
    seen.add(file.href);
    // On the website, the folder src/ is in the folder app/.
    for (const [, from] of readFileSync(file, "utf8").matchAll(/^import .* from "([^"]+)";/gm)) look(new URL(from.replace("../app/", "../../"), file));
  };
  look(new URL("../site/join/join.js", import.meta.url));
  const names = [...seen].map((address) => address.split("/").at(-1));
  assert.ok(names.includes("invite.js") && names.includes("team-error.js"), names.join());
  assert.ok(!names.includes("team.js"), names.join());
});

test("a bad name of a repository is still the known kind of problem", () => {
  assert.throws(() => readRepository("ana"), (error) => error instanceof TeamError && error.code === "" && /owner\/name/.test(error.message));
});

test("an AI starts a fixed version from the copy on this computer, and asks GitHub only for the newest one", () => {
  const fixed = `${RUNTHROUGH}#${"a1".repeat(20)}`;
  for (const ai of Object.keys(AIS)) {
    assert.match(connectWords(ai, fixed).join(" "), new RegExp(`npx --prefer-offline --allow-git=root -y ${fixed}`), ai);
    assert.match(connectWords(ai, RUNTHROUGH).join(" "), new RegExp(`npx --allow-git=root -y ${RUNTHROUGH}(?!#)`), ai);
  }
});

test("after the join, the command does not get the team from GitHub again", () => {
  const trace = join(root, "trace.txt"), config = join(root, "gitconfig");
  const gitFolder = dirname(execFileSync(process.platform === "win32" ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0]);
  const env = {
    ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1", GH_CONFIG_DIR: join(root, "gh"), GH_TOKEN: "", GITHUB_TOKEN: "",
    GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_SSH: "", GIT_SSH_COMMAND: "",
    PATH: [gitFolder, dirname(process.execPath), ...process.platform === "win32" ? [`${process.env.SystemRoot}\\System32`] : ["/usr/bin", "/bin"]].join(delimiter), Path: undefined,
  };
  writeFileSync(config, `[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[url "${pathToFileURL(join(root, "hub")).href}/"]\n insteadOf = https://github.com/\n`);
  const git = (folder, ...args) => execFileSync("git", args, { cwd: join(root, folder), env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  git(".", "init", "-q", "--bare", "hub/ana/plants.git");
  git(".", "clone", "-q", "hub/ana/plants.git", "made");
  writeFileSync(join(root, "made", "README.md"), "Plants\n");
  git("made", "add", "-A");
  git("made", "commit", "-qm", "First");
  git("made", "push", "-q", "origin", "HEAD:main");
  /** Joins with an AI that Runthrough does not connect. Gives the text, and what Git did on the network after the push of the team. */
  const joinAs = (folder, answers) => {
    mkdirSync(join(root, folder));
    writeFileSync(trace, "");
    const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url)), "join", "ana/plants"],
      { cwd: join(root, folder), env: { ...env, GIT_TRACE: trace }, input: answers.map((answer) => `${answer}\n`).join(""), encoding: "utf8", timeout: 60_000 });
    assert.equal(status, 0, stdout + stderr);
    const lines = readFileSync(trace, "utf8").split("\n").filter((line) => /trace: built-in: git /.test(line)), push = lines.findLastIndex((line) => /git push .*refs\/runthrough\/state/.test(line));
    assert.ok(push >= 0, lines.join("\n"));
    return { text: stdout, later: lines.slice(push + 1).filter((line) => /built-in: git (?:ls-remote|fetch|push|clone) /.test(line)) };
  };
  const other = String(Object.keys(AIS).length + 1);
  const first = joinAs("ana", ["Ana", other, "Kiro", "y"]);
  assert.match(first.text, /You are in the team: Ana\n[^]*You are the first/);
  assert.deepEqual(first.later, []);
  // The team has the people from before too, and the name that the person chose at the end.
  const second = joinAs("ben", ["Ana", other, "Kiro", "y", "n", "Ben"]);
  assert.match(second.text, /You are in the team: Ana, Ben\n/);
  assert.deepEqual(second.later, []);
  const again = joinAs("laptop", ["Ben", other, "Kiro", "y", "y"]);
  assert.match(again.text, /You are in the team: Ana, Ben\n/);
  assert.deepEqual(again.later, []);
});
