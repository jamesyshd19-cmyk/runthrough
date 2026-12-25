// The repositories and people of the "team-git" tests. Node's test runner gives each test file its own process, so each one has its own home.
import assert from "node:assert/strict";
import { exec, execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { openSession } from "../scripts/team/session.mjs";
import { TeamError } from "../src/team.js";

export const run = promisify(execFile);
export const ref = "refs/runthrough/state";
const original = { ...process.env };

// Both the fixture commands and the sessions must use the same isolated Git environment, even from a Git hook.
// The full name: on Windows the temporary folder can have a short one, such as RUNNER~1.
export const home = realpathSync.native(mkdtempSync(join(tmpdir(), "team git ")));
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, {
  HOME: home, GIT_CONFIG_GLOBAL: join(home, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
  GIT_CEILING_DIRECTORIES: home, GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Tester", GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Tester", GIT_COMMITTER_EMAIL: "test@example.invalid",
});
// The folders live for a moment only: Git waits for no disk, and starts no process that looks for work to clean up.
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[core]\n fsync = none\n[gc]\n auto = 0\n[maintenance]\n auto = false\n");
// Stands on the other side of a push, only in the clones that ask for it. A failed real push must stay a failure.
const receiver = join(home, "receive").replaceAll("\\", "/");
writeFileSync(receiver, `if test -f .git/race; then
  mv .git/race .git/ready
  n=0
  while ! test -f "../first clone/.git/ready" || ! test -f "../second Ana/.git/ready"; do
    n=$((n + 1))
    test "$n" -le 400 || exit 2
    sleep 0.05
  done
fi
git receive-pack "$@" || exit $?
if test -f .git/drop-reply; then
  mv .git/drop-reply .git/reply-dropped
  exit 1
fi
`);

after(async () => {
  for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
  Object.assign(process.env, original);
  await rm(home, { recursive: true, force: true, maxRetries: 10 });
});

export const gitAt = (cwd) => async (...args) => (await run("git", args, { cwd, timeout: 30_000 })).stdout.trimEnd();
export const task = (owner, file, needs = []) => ({ owner, title: "Build " + file, files: [file], needs, done: "It runs." });
export const refused = (promise, message) => assert.rejects(promise, (error) => {
  assert.ok(error instanceof TeamError, String(error));
  assert.match(error.message, message);
  return true;
});

export function person(folder) {
  const git = gitAt(folder);
  const write = (file, text) => writeFileSync(join(folder, file), text);
  const session = openSession(folder);
  return {
    folder, git, write, ...session,
    /** The next push goes through the receiver, which does what this file says. */
    async onPush(file) {
      write(".git/" + file, "");
      await git("config", "remote.origin.receivepack", `sh '${receiver}'`);
    },
    plan: async (plan) => session.savePlan(plan, (await session.previewPlan(plan)).code),
    async commit(file, text = "new work") {
      write(file, text);
      await git("add", "--", file);
      await git("commit", "-qm", "Work");
      return git("rev-parse", "HEAD");
    },
    async follow(commands) {
      for (const command of commands) {
        const [program, verb, ...args] = command.split(" ");
        assert.equal(program, "git");
        assert.ok(["fetch", "switch", "merge"].includes(verb), command);
        await git(verb, ...args);
      }
    },
  };
}

const FIRST = "first clone", EMPTY = "empty", FULL = "full";

/** A shared repository and its first clone. */
async function make(root, empty = false) {
  mkdirSync(root);
  const remote = join(root, "shared.git"), git = gitAt(root);
  await git("init", "--bare", "-q", "-b", "main", remote);
  await git("clone", "-q", pathToFileURL(remote).href, FIRST);
  if (empty) return;
  const a = person(join(root, FIRST));
  await a.commit("base", "original");
  await a.git("push", "-q", "origin", "main");
}
await make(join(home, EMPTY), true);
await make(join(home, FULL));

/** Each test gets its own copy, because to make one starts more than ten processes. Only the address of the shared repository is different. */
export async function repo(empty = false) {
  const root = mkdtempSync(join(home, "team ")), model = join(home, empty ? EMPTY : FULL);
  cpSync(model, root, { recursive: true });
  const remote = join(root, "shared.git"), git = gitAt(root), url = pathToFileURL(remote).href;
  const config = join(root, FIRST, ".git", "config"), text = readFileSync(config, "utf8"), before = pathToFileURL(join(model, "shared.git")).href;
  assert.ok(text.includes(before), text);
  writeFileSync(config, text.replace(before, () => url));
  async function clone(name, ...options) {
    await git("clone", "-q", ...options, url, name);
    return person(join(root, name));
  }
  return { root, remote, bare: gitAt(remote), a: person(join(root, FIRST)), clone };
}

export async function begin(a, rows = [task("Ana", "a")]) {
  await a.act("join", { name: "Ana" });
  await a.plan({ tasks: rows });
  const start = await a.startTask();
  await a.follow(start.commands);
  return start.task.branch;
}

// The person has only a terminal: each line goes through the real shell of this computer, as they would type it.
export const type = async (person, lines) => { for (const line of lines) await promisify(exec)(line, { cwd: person.folder, timeout: 30_000 }); };
export const T1 = "t1-build-a", T2 = "t2-build-b";

/** Runs the lines of an answer as a person does: each one exactly as it stands there. */
export const runLines = async (person, promise) => {
  const words = await promise.then(() => assert.fail("The task ended"), (error) => error.message);
  const lines = words.split("\n").filter((line) => line.startsWith("git "));
  assert.ok(lines.length, words);
  for (const line of lines) await person.git(...line.split(" ").slice(1));
  return words;
};

export const twoTasks = async () => {
  const all = await repo(), b = await all.clone("Ben");
  await b.act("join", { name: "Ben" });
  await all.a.act("join", { name: "Ana" });
  await all.a.plan({ tasks: [task("Ana", "a"), task("Ben", "b"), task("Ana", "c")] });
  await all.a.startTask();
  return { ...all, b };
};
export const onGitHub = (a, branch) => a.git("ls-tree", "-r", "--name-only", "origin/" + branch);
