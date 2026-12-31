// Runs the command in an invitation as a person does. Node's test runner gives each test file its own process, so each one has its own folder.
// GitHub is a folder, and Claude Code and Codex are small programs that write down how they were called.
import { after } from "node:test";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RELEASE } from "../scripts/team/connect.mjs";

export const cli = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url));
export const isWindows = process.platform === "win32";
export const root = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough-join-")));
export const bin = join(root, "bin"), calls = join(root, "calls.txt");
export const gitFolder = dirname(execFileSync(isWindows ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0]);
export const system = isWindows ? [process.env.SystemRoot + "\\System32"] : ["/usr/bin", "/bin"];
export const env = {
  ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
  // Nothing of the real sign-in of the person who runs the tests.
  GH_CONFIG_DIR: join(root, "gh"), GH_TOKEN: "", GITHUB_TOKEN: "", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_SSH: "", GIT_SSH_COMMAND: "", NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1",
  PATH: [bin, gitFolder, dirname(process.execPath), ...system].join(delimiter), Path: undefined,
};
export const git = (folder, ...args) => execFileSync("git", args, { cwd: join(root, folder), env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** `fails`: the program does not start when it gets this many words. `says`: what it prints. */
export function program(name, { folder = bin, label = name, fails = 0, says = "" } = {}) {
  mkdirSync(folder, { recursive: true });
  const code = join(folder, `${name}.mjs`);
  writeFileSync(code, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(calls)}, JSON.stringify([${JSON.stringify(label)}, process.cwd(), ...process.argv.slice(2)]) + "\\n"); console.log(${JSON.stringify(says)}); process.exitCode = process.argv.length - 2 === ${fails} ? 1 : 0;`);
  if (isWindows) return writeFileSync(join(folder, `${name}.cmd`), `@node "${code}" %*\r\n`);
  writeFileSync(join(folder, name), `#!/bin/sh\nexec node "${code}" "$@"\n`);
  chmodSync(join(folder, name), 0o755);
}

/** A repository on the pretended GitHub, with a first commit if there are files. */
export function project(name, files = { "README.md": "Plants\n" }) {
  git(".", "init", "-q", "--bare", `hub/ana/${name}.git`);
  if (!files) return;
  git(".", "clone", "-q", `hub/ana/${name}.git`, `made/${name}`);
  for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(root, "made", name, file)), { recursive: true }); writeFileSync(join(root, "made", name, file), text); }
  git(`made/${name}`, "add", "-A");
  git(`made/${name}`, "commit", "-qm", "First");
  git(`made/${name}`, "push", "-q", "origin", "HEAD:main");
}

/** Runs the command in a folder of this person, and gives these answers. `whenOpen` gets the address of a page that it opens, and then the page stops. */
export function run(folder, words, answers = [], change = {}, node = [], whenOpen) {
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
export const people = (name) => JSON.parse(git(`hub/ana/${name}.git`, "show", "refs/runthrough/state:team.json")).people.map((person) => `${person.name}, ${person.agent}`);
export const address = "github:jamesyshd19-cmyk/runthrough";
export const allow = "--allow-git=root"; // Without it, npm 12 stops with EALLOWGIT.
/** A direct start has no npx request or resolved commit, so a personal entry stays unpinned. */
export const start = [...(isWindows ? ["cmd", "/c"] : []), "npx", allow, "-y", address];

for (const folder of [bin, join(root, "hub"), join(root, "made")]) mkdirSync(folder);
writeFileSync(env.GIT_CONFIG_GLOBAL, `[user]\n name = Test\n email = test@example.com\n[init]\n defaultBranch = main\n[url "${pathToFileURL(join(root, "hub")).href}/"]\n insteadOf = https://github.com/\n[core]\n fsync = none\n[gc]\n auto = 0\n[maintenance]\n auto = false\n`);
// Runthrough itself, with this release.
const own = "hub/jamesyshd19-cmyk/runthrough.git";
git(".", "init", "-q", "--bare", own);
git(own, "update-ref", `refs/tags/${RELEASE.split("#")[1]}`, git(own, "commit-tree", git(own, "mktree"), "-m", "Release"));
program("claude");
program("codex");
program("npx"); // The real one would download Runthrough.
after(() => rm(root, { recursive: true, force: true, maxRetries: 10 }));
