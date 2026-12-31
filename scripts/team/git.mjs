// The team's shared project lives in the team's own GitHub repository, next to the code.
// It is one JSON file in commits on a separate ref, refs/runthrough/state. It is not a branch,
// so it starts no builds, shows no pull request and never touches anyone's files.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TeamError, absentOf, emptyTeam, fileName, isFileOf, placesMeet } from "../../src/team.js";
import { readState, unsupportedState, writeState } from "./state.mjs";

const REF = "refs/runthrough/state";
const FILE = "team.json";
const MAX_BYTES = 16 * 1024 * 1024; // Never push a file larger than the Git reader's buffer.
const HERE = "RUNTHROUGH_HEAD"; // A file in the Git folder, next to HEAD: the last commit of the project that this folder has. It is no branch, so no list and no picture of the history shows it.
const TRIES = 8;
const RECENT = 30_000; // An older project is mostly not the newest one any more, and a try with it would only cost time.
// Windows looks for a program in the present folder first. That is the team's repository, and a "git.exe" in it must not run.
if (process.platform === "win32") process.env.NoDefaultCurrentDirectoryInExePath = "1";
// Commits of the shared project carry no name or email of a person.
const AUTHOR = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((role) => [[`GIT_${role}_NAME`, "Runthrough"], [`GIT_${role}_EMAIL`, "runthrough@localhost"]]));

/**
 * Names of branches and remotes come from other people, and the assistant gets them inside commands.
 * So only plain names pass. A name such as "main;rm -rf ~" is a legal branch name in Git.
 */
const isPlainName = (name) => /^[A-Za-z0-9_][\w./-]*$/.test(name);
function plain(name, what) {
  if (isPlainName(name)) return name;
  throw new TeamError(`The name of the ${what} has characters that are not safe in a command. Use only letters, numbers, ".", "_", "/" and "-".`);
}

/** The commit of exactly this ref. Git also lists longer names that end the same way. */
async function findRef(git, remote, ref, options) {
  const row = (await git(["ls-remote", remote, ref], options)).split("\n").map((text) => text.split(/\s+/)).find(([, name]) => name === ref);
  return row?.[0] ?? "";
}

/** Runs Git without a shell. It cannot wait for a password, because nobody would see the question: it stops after 30 seconds. */
export function openRepository(folder) {
  // Personal settings that add lines to an answer of Git, or leave files out of it.
  const steady = ["-c", "log.showSignature=false", "-c", "diff.relative=false"];
  // On a Mac, "git" is mostly a small program that looks for the real one each time, and that takes longer than most questions here.
  let program;
  const findProgram = () => new Promise((resolve) => {
    if (process.platform !== "darwin") return resolve("git");
    execFile("git", ["--exec-path"], { timeout: 30_000 }, (error, stdout) => {
      const real = join(stdout.trim(), "git");
      resolve(!error && stdout.startsWith("/") && existsSync(real) ? real : "git");
    });
  });
  async function git(args, { input = "", env = {}, ok = false, signal } = {}) {
    const name = await (program ??= findProgram());
    return new Promise((resolve, reject) => {
      // windowsHide: without it, each Git command can show a black window for a moment on Windows.
      // GCM_INTERACTIVE: the login helper of Git must not open its own window each time that the board looks at GitHub.
      const child = execFile(name, [...steady, ...args], {
        cwd: folder, timeout: 30_000, signal, maxBuffer: MAX_BYTES, windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C", ...env },
      }, (error, stdout, stderr) => {
        if (!error) return resolve(ok ? true : stdout.replace(/\n$/, ""));
        // An update of Git can take the real program away while this one runs.
        if (error.code === "ENOENT" && name !== "git" && !existsSync(name)) {
          program = "git";
          return resolve(git(args, { input, env, ok, signal }));
        }
        if (error.code !== 1 && error.code !== 129) git.troubles += 1; // 1 is a clear "no", and 129 is an option that an old Git does not know.
        if (ok) return resolve(false);
        if (error.code === "ENOENT") return reject(new TeamError("Git is not installed, or the project folder is gone. If Git is missing, get it from https://git-scm.com, and open a new terminal window."));
        reject(Object.assign(new TeamError(explain(error, stderr)), { git: stderr, output: stdout, exit: error.code }));
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  }
  git.troubles = 0; // For example no answer in time. What Git says about commits then is not a fact to remember.
  return git;
}

const UNKNOWN = "Git could not do this:";

/** One line of an answer, short, and without a login or a token. An address can have them, for example "https://ana:secret@github.com". */
export const shown = (text) => text.replace(/\/\/[^\s/]*@/g, "//").replace(/\b(gh[pousr]_|github_pat_)\w+/g, "...").replace(/ for user \S*[^\s.,:;]/gi, "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 200).trim();

// The address of a remote can include the name of a private project. The reason is enough.
const withoutAddress = text => shown(text
  .replace(/failed to push some refs to .+$/i, "failed to push some refs")
  .replace(/\bgit@[^\s:]+:[^\s]+/gi, "[address]")
  .replace(/\b(?:https?|ssh|git|file):\/\/[^\s]+/gi, "[address]"));

const remoteFailure = /^remote:[ \t]*(?:error:|fatal:|GH\d+:)[ \t]*\S/im;

/** The reason that GitHub gives itself, in the lines after "remote:". For broken rules, the rule stands in the first line with a "-". */
function reasonOf(stderr) {
  // Skip notices before a failure, but keep the lines that explain a rule.
  const failure = remoteFailure.exec(stderr);
  const response = failure ? stderr.slice(failure.index) : stderr;
  const lines = [...response.matchAll(/^remote:[ \t]*(.*)$/gim)].map(([, text]) => text.replace(/^(error|fatal):\s*/i, "").trim())
    .filter((text) => /[\p{L}\p{N}]/u.test(text) && !/^(?:warning:|(?:Enumerating|Counting|Compressing|Resolving|Total) )/i.test(text));
  const [first = ""] = lines, rule = /rule violations/i.test(first) && lines.find((text) => /^- /.test(text));
  return withoutAddress(rule ? `${first.replace(/ for refs\/\S*$/, "")}: ${rule.slice(2)}` : lines.slice(0, /^GH\d+:/.test(first) ? 2 : 1).join(" ")); // With a number of GitHub, the next line has the real reason.
}

export function explain(error, stderr) {
  // Only whole phrases of Git count. A branch can have the name "fix/connection", and a commit number can have 403 in it.
  if (error.killed) return "GitHub did not answer in 30 seconds. Check the connection, then try again.";
  if (/not a git repository/i.test(stderr)) return "This folder is not a Git repository. Start your AI in the folder of your team's project. To open the page, go to its parent folder and use the open command from your team's invitation.";
  if (/detected dubious ownership/i.test(stderr)) return "Git does not trust this folder, because another user of this computer owns it. Clone the repository again as yourself, or run `git status` here and do what Git says.";
  // A missing folder gets the same advice about access rights as an SSH refusal.
  if (/^fatal: '(?:\/|[a-z]:[\\/]|\\\\|file:\/\/|\.{1,2}[\\/])[^\n]*' does not appear to be a git repository/im.test(stderr)) return "Git cannot find the shared repository. Check its location. If it is on a shared drive, reconnect the drive and try again.";
  if (/^(?:remote:\s*)?(?:error:\s*)?(?:permission to \S+ denied to |write access to repository not granted)/im.test(stderr)) return "GitHub refused the access. This account needs write access. Check your account and invitation, or ask the owner of the repository for access.";
  // The order matters. HTTPS says "unable to access" for a refused access too, and SSH ends each lost connection with "access rights".
  const reason = reasonOf(stderr), known = /^(permission to .* denied|(repository )?not found|repository not found|invalid username)/i.test(reason);
  const refused = `GitHub refused the access. Run the join command of your team again in a terminal: it checks the access and helps you to sign in.${reason && !known ? ` GitHub says: “${reason}”.` : ""}`;
  if (/could not read (username|password)|authentication failed|permission denied \(|permission to \S+ denied|returned error: 40[13]|repository not found|repository '.*' not found/i.test(stderr)) return refused;
  // GitHub got the push and said no. The last line of Git says only that "some refs" failed.
  const no = /\[remote rejected\][^\n]*\(([^\n]*)\)\s*$/m.exec(stderr);
  if (no) {
    const isRule = /declined|protected|rule|denied|not allowed|prohibited/i.test(`${no[1]} ${reason}`);
    return `GitHub refused this change. GitHub says: “${reason || withoutAddress(no[1])}”. ${isRule ? "Ask the owner of the repository to look at its rules on GitHub." : "Wait one minute, then try again. If it stays, show this text to the owner of the repository."}`;
  }
  // A server can explain a failure before it closes the connection.
  const hungUp = /^(?:fatal: )?the remote end hung up unexpectedly\.?\s*$/im.test(stderr);
  if (hungUp && reason && remoteFailure.test(stderr)) return `${UNKNOWN} ${reason}`;
  if (/could not resolve (host|proxy)|unable to access 'https?:|failed to connect|(connection|operation) timed out|connection (refused|reset|closed)|closed by remote host|broken pipe|no route to host|network is (unreachable|down)/i.test(stderr)) return "GitHub cannot be reached. Check the connection, then try again.";
  const detail = /^(?:error|fatal):[ \t]+(?!the remote end hung up unexpectedly|could not read from remote|failed to push some refs)(\S.*)$/im.exec(stderr);
  if (hungUp) {
    if (detail) return `${UNKNOWN} ${withoutAddress(detail[1])}`;
    if (reason) return `${UNKNOWN} ${reason}`;
    return "GitHub cannot be reached. Check the connection, then try again.";
  }
  if (/could not read from remote|access rights/i.test(stderr)) return refused;
  // A Git command that somebody stopped hard leaves its lock, and then each new one stops at once. The last line of Git does not name the file.
  const lock = /Unable to create '(?:.*\/)?(\.git\/[^'\n]+\.lock)': File exists/i.exec(stderr)?.[1];
  if (lock && shown(lock) === lock) return `${UNKNOWN} another Git command works in this folder, or an old one stopped in the middle. Wait one minute, then try again. If it stays and no Git command runs, delete this file: ${lock}`;
  if (detail && /^(?:remote:|error: failed to push some refs)/im.test(stderr) && !remoteFailure.test(stderr)) return `${UNKNOWN} ${withoutAddress(detail[1])}`;
  return `${UNKNOWN} ${reason || withoutAddress(stderr.trim().split("\n").at(-1)) || "no reason given"}`;
}

const remoteOf = new WeakMap(); // One name for each open repository.
export async function findRemote(git) {
  if (!remoteOf.has(git)) remoteOf.set(git, await askRemote(git));
  return remoteOf.get(git);
}

async function askRemote(git) {
  const remotes = (await git(["remote"])).split("\n").filter(Boolean);
  if (!remotes.length) throw new TeamError("This repository is not on GitHub yet. Push it to GitHub first, then the team can share it.");
  return remotes.includes("origin") ? "origin" : plain(remotes[0], "remote");
}

/** Git says itself that the push did not arrive: it found no way to GitHub, had no access, or got a no. */
const NOT_SENT = /could not resolve (host|proxy)|failed to connect|connection refused|no route to host|network is (unreachable|down)|could not read (username|password)|authentication failed|permission denied|not found|rejected\]/i;
const MAYBE_SAVED = "The connection to GitHub stopped while Runthrough saved this change. It can be saved already, so do not do it again yet. When GitHub answers again, look at the board of the team first (an AI calls team_status). Do it again only if the change is not there.";

/** The team's shared project: `read` gets the newest one, and `update` changes it safely. */
export function openProject(git, beforePush) {
  let last = { at: 0 }; // The project that this program got from GitHub or saved there last.
  const keepLast = (commit, team) => {
    if (commit && commit !== last.commit) git(["update-ref", HERE, commit]).catch(() => {}); // For the next program in this folder. Without it, that one only needs more time.
    last = { commit, team, at: Date.now() };
    return last;
  };
  let before;
  const fromBefore = () => before ??= git(["rev-parse", "--verify", "--quiet", `${HERE}^{commit}`]).catch(() => "");

  /**
   * `signal` stops the question to GitHub, for a person who does not wait any more. A project that is probably new (`isNew`) comes at the
   * same time as its number, because each question can take a second. If that brings nothing, the usual way below still does it.
   * A folder that never had a project asks for the number first.
   */
  async function newest({ signal, isNew } = {}) {
    const [remote, known] = await Promise.all([findRemote(git), last.commit || fromBefore()]);
    // No branch has the commits of the project. So Git does not tell GitHub by itself that they are here, and each change would bring the whole history again.
    const tips = known ? [`--negotiation-tip=${known}`, `--negotiation-tip=refs/remotes/${remote}/*`] : [];
    // --no-filter: in a partial clone, the file of the project comes with its commit, and not with one more question.
    const get = (here = tips) => git(["fetch", "--quiet", "--no-tags", "--no-filter", "--no-write-fetch-head", ...here, remote, REF], { signal }).catch((problem) => {
      if (!here.length || !problem.message.startsWith(UNKNOWN)) throw problem;
      return get([]); // Somebody can have cleaned the folder, and Git stops if it does not find that commit.
    });
    const early = (isNew ?? (known && Date.now() - last.at > RECENT)) && get().catch((problem) => problem);
    const found = await findRef(git, remote, REF, { signal });
    if (!found) return keepLast("", null);
    if (found === last.commit) return keepLast(found, last.team); // A commit never changes.
    // The page and the assistant use the same folder. While one of them gets a new project, its commit can be there before its file.
    // GIT_NO_LAZY_FETCH: in a partial clone, Git would get a missing commit by itself, and with it the whole history.
    const read = (env = { GIT_NO_LAZY_FETCH: "1" }) => git(["cat-file", "blob", `${found}:${FILE}`], { env }).catch(() => "");
    let text = await read(); // The other one can have it already. Then nobody waits for the early question.
    const problem = !text && await early;
    if (!text && early) text = await read();
    if (!text) {
      if (problem instanceof TeamError && !problem.message.startsWith(UNKNOWN)) throw problem; // No connection: a second try would only wait again.
      await get();
      text = await read({});
    }
    // A save builds a one-file tree. Refuse an unfamiliar layout before that could discard another file.
    const team = readState(text);
    if (!/^100644 blob (?:[0-9a-f]{40}|[0-9a-f]{64})\tteam\.json$/.test(await git(["ls-tree", "--full-tree", found]))) unsupportedState();
    return keepLast(found, team);
  }

  /**
   * The result of `rule` on the project of a moment ago, without a question to GitHub. That is safe, because GitHub takes the push
   * only if nobody changed the project since then. An error, or no change, can come from the old project, so it does not count here.
   */
  function early(rule) {
    const { commit, team, at } = last;
    if (Date.now() - at > RECENT) return null;
    try {
      const next = rule(team ?? emptyTeam());
      return next === team ? null : { commit, team, next };
    } catch { return null; }
  }

  async function fresh(rule, options) {
    const { commit, team } = await newest(options);
    return { commit, team, next: rule(team ?? emptyTeam()) };
  }

  /**
   * Applies `rule` to the newest project and pushes the result. GitHub takes it only if nobody
   * else changed the project in the meantime. If somebody did, the rule runs again on their
   * result, so of two people who take the same task only one gets it.
   * `keep` is a commit with finished work. The project holds on to it, so that everyone gets it
   * together with the project, also after somebody deleted its branch.
   * `signal` stops the change, as long as GitHub does not have it.
   */
  async function update(rule, why, keep = "", { signal } = {}) {
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      signal?.throwIfAborted();
      const { commit, team, next } = early(rule) || await fresh(rule, { signal }); // After a lost race, this is the project that the last lines of this loop read.
      if (next === team) return team;
      const text = writeState(next, MAX_BYTES);
      const saved = readState(text); // A project that nobody can read again never gets to GitHub.
      const blob = await git(["hash-object", "-w", "--stdin"], { input: text });
      const tree = await git(["mktree"], { input: `100644 blob ${blob}\t${FILE}\n` });
      // Without its own number, the same change by two people in the same second is one and the same commit, and both would win.
      const mine = await git(["commit-tree", tree, ...[commit, keep].filter(Boolean).flatMap((parent) => ["-p", parent]), "-m", why, "-m", `Change: ${randomUUID()}`], { env: AUTHOR }).catch(async (problem) => {
        if (!commit || await git(["cat-file", "-e", commit], { ok: true })) throw problem;
      });
      if (!mine) { // Somebody cleaned the folder with "git gc --prune=now" while this program runs, and no branch keeps the last project. It comes again from GitHub.
        last = { at: 0 };
        continue;
      }
      // A pull can change local settings while a rule runs or Git retries. A refusal here is a definite non-write.
      beforePush?.();
      try {
        // --no-verify: a check that the team runs before it pushes code has nothing to do with this file.
        await git(["-c", "push.followTags=false", "push", "--quiet", "--no-verify", "--recurse-submodules=no", `--force-with-lease=${REF}:${commit}`, await findRemote(git), `${mine}:${REF}`], { signal });
        keepLast(mine, saved);
        return next;
      } catch (error) {
        signal?.throwIfAborted();
        // The wait comes before the look, so that the next push stands on a project that is as new as possible.
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 150 * (attempt + 1)));
        // The answer can get lost after GitHub took the change. Then the project already has it.
        const now = await newest({ signal, isNew: true }).catch((problem) => {
          signal?.throwIfAborted();
          // GitHub does not answer now, so nobody knows if it has the change. A second try could save the same task or message two times.
          throw typeof problem.git === "string" && !NOT_SENT.test(error.git ?? "") ? new TeamError(MAYBE_SAVED, "MAYBE_SAVED") : problem;
        });
        if (now.commit && (now.commit === mine || await git(["merge-base", "--is-ancestor", mine, now.commit], { ok: true }))) return now.team;
        if (now.commit === commit) throw error; // Nobody was faster, so the push itself failed.
      }
    }
    throw new TeamError("The team changes the project very often at this moment. Try again.");
  }

  return { read: async (options) => (await newest(options)).team, update };
}

// ---------- The code on the branches ----------

export function openBranches(git) {
  let main, mainTurn = 0;
  const here = new Set(); // Full commit numbers that this computer has. A commit that came stays, but a name can move, and a missing commit can still come.
  async function has(ref) {
    if (here.has(ref)) return true;
    const isHere = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { ok: true });
    if (isHere && /^[0-9a-f]{40,64}$/.test(ref)) here.add(ref);
    return isHere;
  }
  /** The commit that this name has now. The answers about a commit stay true, so later questions need no new look. */
  const commitAt = (ref) => git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  /** `work` for each item, four at a time, so that a long plan does not start hundreds of Git processes at once. The results keep the order of the items. */
  async function fourAtATime(items, work) {
    const results = [], waiting = [...items.entries()];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) results[next[0]] = await work(next[1]);
    }));
    return results;
  }
  /** The commit of the branch on this computer, or "" if there is none. No answer of Git is an error, because it is not the same as "no work". */
  const ownCommit = ({ branch }) => git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]).catch((error) => {
    if (error.exit !== 1) throw error;
    return "";
  });

  /** The page and the assistant use the same folder. When both get a new commit at once, Git refuses one of them, and a new try finds the work done. */
  async function getBranches(remote) {
    for (let left = TRIES; ; left -= 1) {
      // All branches by name, also in a copy of the repository that has only one branch or only the last commits.
      const isShort = await git(["rev-parse", "--is-shallow-repository"]) === "true";
      try {
        return await git(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", ...(isShort ? ["--unshallow"] : []), remote, `+refs/heads/*:refs/remotes/${remote}/*`]);
      } catch (error) {
        // Each version of Git has other words for it. Only a problem with the access or the connection is no reason to try again.
        if (left <= 1 || !error.message.startsWith(UNKNOWN)) throw error;
        if (/remote prune|cannot create/.test(error.git)) await dropOldNames(remote);
      }
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 200));
    }
  }

  /**
   * This computer remembers a branch that somebody deleted. An old "fix" leaves no place for a new "fix/login", so no try would
   * help. Only such names go, and not all old ones: a remembered branch can still show that a finished task is merged.
   */
  async function dropOldNames(remote) {
    const place = `refs/remotes/${remote}/`;
    const there = (await git(["ls-remote", remote, "refs/heads/*"])).split("\n").map((row) => row.split("\trefs/heads/")[1]).filter(Boolean);
    const known = (await git(["for-each-ref", "--format=%(refname)", place])).split("\n").map((ref) => ref.slice(place.length));
    const holds = (folder, name) => name.toLowerCase().startsWith(`${folder}/`.toLowerCase()); // "Fix" and "fix" are one name on most Macs.
    const isInTheWay = (name) => !there.includes(name) && there.some((other) => holds(name, other) || holds(other, name));
    for (const name of known.filter(isInTheWay)) await git(["update-ref", "--no-deref", "-d", place + name], { ok: true });
  }

  let turns = 0;
  /**
   * Gets all branches from GitHub. Never changes a file, the index or a branch of the person. `there` has the commit of each branch
   * that is on GitHub now, because this computer still remembers a branch that somebody deleted. `turn` counts the looks in the order of their start.
   */
  async function refresh() {
    const turn = turns += 1, remote = await findRemote(git);
    const [answer] = await Promise.all([git(["ls-remote", "--symref", remote, "HEAD", "refs/heads/*"]), getBranches(remote)]);
    const name = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(answer)?.[1];
    const own = name && plain(name, "main branch"); // An empty repository has no name yet. The first push decides it, so nobody keeps a guess.
    if (turn > mainTurn) [main, mainTurn] = [own, turn]; // A slow old look must not bring an old name back.
    const there = new Map(answer.split("\n").map((row) => row.split("\trefs/heads/")).filter((row) => row.length === 2).map(([commit, branch]) => [branch, commit]));
    // A remote may still have a branch named "main" after losing a different default branch.
    return { remote, main: `${remote}/${own ?? "main"}`, tip: there.get(own) ?? "", there, turn };
  }

  /** One look for all steps of an action. It can start before somebody waits for it, so its error stays quiet until then. */
  function look() {
    const answer = refresh();
    answer.catch(() => {});
    return answer;
  }

  /** The newest commit of a branch on GitHub, or "". The two questions of a look can get their answers a moment apart. */
  async function commitOf(branch, { remote, there }) {
    const commit = there.get(branch) ?? "";
    if (commit && !await has(commit)) await getBranches(remote);
    return commit;
  }

  /** Commits never change, so an answer about two of them stays true. The key has two full commit numbers, never a name that can move. */
  const answers = new Map();
  async function remember(question, find) {
    if (answers.has(question)) return answers.get(question);
    const before = git.troubles, answer = await find();
    if (git.troubles === before) answers.set(question, answer);
    return answer;
  }

  /** A merge of the work into this version would change nothing. Git ends with an error when the two conflict. */
  const addsNothing = (work, version, tree) => remember(`nothing ${work} ${version}`, async () =>
    await git(["merge-tree", "--write-tree", version, work]).catch(() => "") === tree);

  /** The commits that these arguments of "git log" give, each with its tree. */
  const versions = async (...args) => (await git(["log", "--format=%H %T", ...args])).split("\n").filter(Boolean).map((row) => row.split(" "));

  /** Everything in the finished commit is in the main branch, also after a "squash and merge". */
  async function isMerged(work, ref) {
    const find = () => versions("--max-count=1", ref);
    const [[base, tree]] = await (/^[0-9a-f]{40,64}$/.test(ref) ? remember(`version ${ref}`, find) : find());
    return remember(`merged ${work} ${base}`, async () => {
      if (await git(["merge-base", "--is-ancestor", work, base], { ok: true })) return true;
      if (await addsNothing(work, base, tree)) return true;
      // Later work can change the same lines again. Then only the moment of the squash shows that the work went in.
      const started = await git(["merge-base", base, work]).catch(() => "");
      if (!started) return false;
      const files = (await git(["diff", "--name-only", "--no-renames", "-z", started, work])).split("\0").filter(Boolean).slice(0, 50);
      if (!files.length) return false;
      const moments = await versions("--first-parent", "--max-count=200", `${started}..${base}`, "--", ...files.map((file) => `:(top,literal)${file}`));
      for (const [moment, then] of moments) if (await addsNothing(work, moment, then)) return true;
      return false;
    });
  }

  /** The files in which these two versions conflict. An old Git cannot say it, and then there are none. */
  const conflictsOf = (one, two) => git(["merge-tree", "--write-tree", "--no-messages", "--name-only", "-z", one, two])
    .then(() => [], (error) => (/^[0-9a-f]{40,64}\0/.test(error.output) ? error.output.split("\0").filter(Boolean).slice(1) : []));

  /**
   * The same for a finished task. Its work can conflict with the main branch, for example in package.json. A person repairs that
   * on the branch, also with "Resolve conflicts" on GitHub, and then uses "squash and merge". Only the newer version of the
   * branch shows this. It counts only with a clear sign: a merge with the main branch on it, in which each file with a conflict
   * still has something of the work.
   */
  async function isTaskMerged({ commit: work, branch }, ref, newest) {
    if (await isMerged(work, ref)) return true;
    // A full number needs no question, only a look if its commit is here.
    const [tip, base] = await Promise.all([newest, ref].map(async (name) => /^[0-9a-f]{40,64}$/.test(name) ? (await has(name) ? name : "") : name && commitAt(name).catch(() => "")));
    if (!branch || !tip || tip === work || !await isIn(work, tip)) return false;
    return remember(`repaired ${work} ${tip} ${base}`, async () => {
      if (!(await conflictsOf(base, work)).length || !await isMerged(tip, base)) return false;
      // The files that still have something of their own at the end of the branch, next to the newest main branch in it.
      const own = await between(await git(["merge-base", base, tip]), tip);
      for (const row of (await git(["rev-list", "--merges", "--parents", `${work}..${tip}`])).split("\n").filter(Boolean)) {
        const [, before, other] = row.split(" ");
        if (!await isIn(other, base) || !await isIn(work, before)) continue;
        const files = await conflictsOf(before, other);
        const kept = files.length ? await between(other, tip) : new Set();
        if (files.length && files.every((file) => own.has(file) && kept.has(file))) return true;
      }
      return false;
    });
  }

  /** The commit of each branch of GitHub that this computer knows, by the name of the branch. */
  async function knownBranches(remote) {
    const place = `refs/remotes/${remote}/`;
    return new Map((await git(["for-each-ref", "--format=%(refname) %(objectname)", place])).split("\n").map((row) => row.slice(place.length).split(" ")));
  }

  const isMainWords = ({ id, branch }) => `${branch} is the main branch of this repository, so ${id} cannot use it. Ask your team to add a new task.`;

  /** Refuses early if this task cannot start: there is nothing to start from, or its work would go straight into the main branch. */
  async function check(task, found = refresh()) {
    const { remote, main: base, tip, there } = await found;
    if (!there.size) throw new TeamError("The repository on GitHub is empty. One person pushes a first commit to the default branch, then everyone starts from it.");
    if (!tip || !await has(base)) throw new TeamError("Runthrough cannot confirm the default branch on GitHub. Ask the owner to check the default branch, then try again.");
    if (task && `${remote}/${task.branch}` === base) throw new TeamError(isMainWords(task));
    return { remote, base, there };
  }

  /** The commands that give a person the right starting point for a task, with the finished work under it. */
  async function startCommands(task, earlier, finished, found) {
    const { remote, base, there } = await check(task, found);
    const commands = [`git fetch ${remote}`];
    const old = [`refs/heads/${task.branch}`, `${remote}/${task.branch}`];
    const isHere = await has(old[0]), isThere = await has(old[1]);
    if (isHere) commands.push(`git switch ${task.branch}`);
    else if (isThere) commands.push(`git switch -c ${task.branch} --track ${remote}/${task.branch}`);
    else commands.push(`git switch -c ${task.branch} --no-track ${base}`);
    // The old branch gets what it does not have: the work of another person on the same task, and the main branch.
    // Without the main branch, a task that opens again after a "squash and merge" would conflict with its own first work.
    const start = isHere ? old[0] : isThere ? old[1] : "";
    for (const newer of start ? [...(isThere ? [old[1]] : []), base] : []) {
      if (!await git(["merge-base", "--is-ancestor", newer, start], { ok: true })) commands.push(`git merge --no-edit ${newer}`);
    }
    for (const { commit } of await missing(earlier, await commitAt(base), finished)) commands.push(`git merge --no-edit ${commit}`);
    // The commands can use a branch that this computer remembers. Only GitHub knows if the branch is still there.
    return { commands, isHere, push: `git push -u ${remote} ${task.branch}`, isThere: there.has(task.branch), base };
  }

  /** The files in a stash: the open version, the prepared one, and the new files, which have their own commit. */
  async function stashed(commit) {
    const names = async (args) => (await git([...args, "-z"])).split("\0").filter(Boolean);
    const changed = (other) => names(["diff-tree", "-r", "--no-renames", "--name-only", `${commit}^1`, other]);
    const added = await has(`${commit}^3`) ? await names(["ls-tree", "-r", "--full-tree", "--name-only", `${commit}^3`]) : [];
    return [...new Set([...await changed(commit), ...await changed(`${commit}^2`), ...added])];
  }

  /** The files of this folder that are not in a commit. No lock: the assistant can use Git here at the same moment. The other two options keep a personal setting out. */
  const openFiles = async () => (await git(["--no-optional-locks", "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=dirty"]))
    .split("\0").filter(Boolean).map((row) => ({ file: row.slice(3), isOpen: row[1] !== " ", isRemoved: row.startsWith("D ") }));

  /** What only this folder has, as far as this computer knows. It does not ask GitHub: after each push, Git itself notes what is there. */
  async function onlyHere({ branch }) {
    const names = [];
    for (const name of ["HEAD", `refs/heads/${branch}`]) if (await has(name)) names.push(name);
    return {
      files: (await openFiles()).map(({ file }) => file), isOn: await git(["branch", "--show-current"]) === branch,
      commits: names.length ? Number(await git(["rev-list", "--count", ...names, "--not", `--remotes=${await findRemote(git)}`])) : 0,
    };
  }

  const ASIDE = "Files of other tasks"; // The page finds them again by this name.
  const MANY = 10; // More files of other tasks than this do not fit in one line of a terminal, or in the window.

  /**
   * What this folder has for a task and its branch on GitHub does not, with the commands that save it. It changes no file,
   * index or own branch. `isMine` says that the open files here can be work for this task. `finished` has all finished tasks.
   * `isOwn` says if a file belongs to this task. Of the open files, `foreign` finds the ones of other tasks, and `left` the ones of this task when the person works on another one.
   */
  async function unsaved({ id, branch, files }, { isMine = true, finished = [], foreign = () => [], left: findLeft = () => [], isOwn = () => false } = {}) {
    const remote = await findRemote(git);
    const ref = `refs/heads/${branch}`;
    // One question to GitHub, because this computer can still remember a branch that somebody deleted.
    const rows = (await git(["ls-remote", "--symref", remote, "HEAD", ref])).split("\n").map((row) => row.split(/\s+/));
    const tip = (name) => rows.find((row) => row[1] === name && row[0] !== "ref:")?.[0] ?? "";
    const there = tip(ref), isThere = Boolean(there);
    if (rows.some((row) => row[0] === "ref:" && row[1] === ref)) throw new TeamError(isMainWords({ id, branch }));
    // The next person gets the branch of the task, the main branch and finished work. Work anywhere else is not safe.
    let safe = [there, tip("HEAD"), ...finished.map((task) => task.commit)].filter(Boolean);
    if ((await Promise.all(safe.map(has))).includes(false)) await getBranches(remote);
    safe = (await Promise.all(safe.map(async (commit) => await has(commit) && `^${commit}`))).filter(Boolean);
    const isSent = async (name, places = []) => await git(["rev-list", "--max-count=1", "--stdin"], { input: [name, ...safe, ...(places.length ? ["--", ...places.map((place) => `:(top,literal)${place}`)] : [])].join("\n") + "\n" }) === "";

    const here = await git(["branch", "--show-current"]);
    const isLocal = await has(ref);
    // Branches that these commands made before. An error in the middle can leave work on one of them.
    const saves = (await git(["for-each-ref", "--format=%(refname:lstrip=2)", `${ref}-saved*`])).split("\n").filter((name) => /^-saved(-\d+)?$/.test(name.slice(branch.length)));
    const waiting = [];
    for (const name of saves) if (name !== here && !await isSent(`refs/heads/${name}`)) waiting.push(name);
    const isLocalSent = !isLocal || await isSent(ref);
    const isHere = here === branch, isOn = isHere || saves.includes(here), counts = isMine || isOn;
    // Another own branch can have work on the same files. Only the person knows if it is for this task, so there is no command for it.
    const elsewhere = [];
    const names = counts ? (await git(["for-each-ref", "--count=100", "--sort=-committerdate", "--format=%(refname:lstrip=2)", "refs/heads"])).split("\n") : [];
    for (const name of names) if (name && ![here, branch, ...saves].includes(name) && !await isSent(`refs/heads/${name}`, files)) elsewhere.push(name);
    let others = [], left = [], isStuck = false, aside = "", bringBack = "", apart = [];
    const answer = (commands, conflicts = []) => ({
      isMine: counts || !isLocalSent || waiting.length > 0 || left.length > 0 || apart.length > 0, isThere, here: isOn ? "" : here,
      isSafe: !commands.length && !conflicts.length && !elsewhere.length && !left.length && !apart.length && !isStuck, conflicts, elsewhere, others: others.slice(0, MANY), left: left.slice(0, MANY), isStuck, aside, back: bringBack, apart: apart.slice(0, MANY), commands,
    });

    const conflicts = counts ? (await git(["diff", "--name-only", "--diff-filter=U", "-z"])).split("\0").filter(Boolean) : [];
    if (conflicts.length) return answer([], [...new Set(conflicts)]);
    const isMerging = await has("MERGE_HEAD");
    const open = await openFiles();
    // In the middle of a merge, the files that Git has ready come from the merge, so they are no work of this person.
    if (counts) others = foreign(open.filter(({ isOpen }) => isOpen || !isMerging).map(({ file }) => file));
    if (!isMerging && !counts) left = findLeft(open.map(({ file }) => file));
    const otherNames = new Set(others.map(({ file }) => file)), isOther = ({ file }) => otherNames.has(file);
    // Each stash that the line above made. First comes one with files of this task, and then the newest.
    const stashes = (await git(["stash", "list", "--format=%H %gs"])).split("\n").map((row, number) => ({ commit: row.split(" ")[0], number, isOurs: row.endsWith(`: ${ASIDE}`) })).filter(({ isOurs }) => isOurs);
    for (const stash of stashes) stash.own = (await stashed(stash.commit)).filter(isOwn);
    const found = stashes.find(({ own }) => own.length) ?? (counts ? stashes[0] : null);
    if (found) {
      apart = found.own;
      bringBack = `git stash pop --index${found.number ? ` "stash@{${found.number}}"` : ""}`;
    }
    const isDirty = counts && (isMerging || !open.every(isOther));
    const isHereSent = !counts || (!isDirty && await isSent("HEAD"));
    if (isHereSent && isLocalSent && !waiting.length) return answer([]);

    // The files of other tasks stay out of the commit. If a terminal could read one of the names wrong, or if there are many, the person moves them first.
    const isPlain = others.length <= MANY && others.every(({ file }) => /^[\p{L}\p{M}\p{N} _.,/@+()[\]-]+$/u.test(file));
    isStuck = isDirty && !isPlain;
    if (isStuck) return answer([]);
    // Open files can stop Git at a change of the branch or at a merge. This line keeps their prepared and their open version apart, and touches nothing else.
    // Git cannot find a file that "git rm" took away. So this change is no longer prepared first.
    if (others.length && isPlain) {
      const place = ({ file }) => `":(top,literal)${file}"`, removed = open.filter((item) => item.isRemoved && isOther(item));
      aside = `${removed.length ? `git reset -q -- ${removed.map(place).join(" ")} && ` : ""}git stash push -u -m "${ASIDE}" -- ${others.map(place).join(" ")}`;
    }
    const only = others.length ? ` -- ":(top)" ${others.map(({ file }) => `":(top,literal,exclude)${file}"`).join(" ")}` : "";
    // The commit names the files too. So a file of another task that somebody prepared with "git add" stays as it is. Git does not take names in the middle of a merge.
    const commit = isDirty ? [`git add -A${only}`, `git commit -m "Unfinished work on ${id}"${isMerging ? "" : only}`] : [];
    // GitHub refuses a push that does not have the newest work of the branch.
    const isBehind = isThere && isLocal && !await isIn(there, ref);
    const end = [...(isBehind ? [`git fetch ${remote}`, `git merge --no-edit ${remote}/${branch}`] : []), ...waiting.map((name) => `git merge --no-edit ${name}`), `git push -u ${remote} ${branch}`];
    if (isHere) return answer([...commit, ...end]);
    // Git does not leave a branch in the middle of a merge. So a commit ends the merge first.
    const make = (name) => isMerging ? [...commit, `git switch -c ${name}`] : [`git switch -c ${name}`, ...commit];
    if (!isLocal && !isThere) return answer([...make(branch), ...end]);
    const change = isLocal ? [`git switch ${branch}`] : [`git fetch ${remote}`, `git switch -c ${branch} --track ${remote}/${branch}`];
    // A person who works on another task goes back to it. Without that, the open files of that task would come to this branch.
    const back = () => !counts && here ? [`git switch ${plain(here, "present branch")}`] : [];
    if (isHereSent) return answer(end.length > 1 ? [...change, ...end, ...back()] : end); // A push by name works from each branch.
    // The work gets its own branch first. The main branch stays clean, and Git can change to the branch of the task without a crossing.
    let name = isOn ? here : `${branch}-saved`;
    for (let number = 2; !isOn && saves.includes(name); number += 1) name = `${branch}-saved-${number}`;
    return answer([...(isOn ? commit : make(name)), ...change, `git merge --no-edit ${name}`, ...end]);
  }

  /** The earlier tasks whose work is not in this version of the code yet, also not inside the work of another finished task. */
  async function missing(earlier, ref, finished = earlier) {
    const found = [];
    if (!earlier.some((item) => item.commit)) return found;
    const tips = await knownBranches(await findRemote(git)), isIn = (task) => isTaskMerged(task, ref, tips.get(task.branch) ?? "");
    for (const task of earlier.filter((item) => item.commit)) {
      if (!await has(task.commit)) throw new TeamError(`The finished work of ${task.id} is not on GitHub any more. Ask ${task.owner} to push ${task.branch} again.`);
      if (!await isIn(task)) found.push(task);
    }
    if (!found.length) return found;
    const others = finished.filter((task) => task.commit && !found.includes(task));
    const isThere = await fourAtATime(others, async (task) => await has(task.commit) && await isIn(task));
    const inOthers = await within(found, others.filter((_, index) => isThere[index]));
    return found.filter(({ commit }) => !inOthers.includes(commit));
  }

  /** The files that differ. Three dots, as in "main...branch", give only what the second one changed. */
  const between = async (...range) => new Set((await git(["diff", "--name-only", "--no-renames", "-z", ...range])).split("\0").filter(Boolean));
  const isIn = (one, other) => git(["merge-base", "--is-ancestor", one, other], { ok: true });

  /**
   * The files that this branch changed itself. To see them, Git makes the version that the branch is built on, in the
   * same way as "git merge": the main branch at that time, with the finished earlier tasks that it got.
   */
  async function ownWork(started, ref, commits, isInRef) {
    const got = [];
    for (const commit of new Set(commits)) if (await isInRef(commit) || await isMerged(commit, ref)) got.push(commit);
    // The commits that are not inside another one. Git gives them in its own order, but a conflict depends on the order here.
    const last = got.length > 1 ? (await git(["merge-base", "--independent", ...got]).catch(() => got.join("\n"))).split("\n") : got;
    const tops = [];
    // In this order: work that puts everything back looks as if it is in the main branch, but it comes after other work.
    for (const commit of got) if (last.includes(commit) && !await isMerged(commit, started)) tops.push(commit);
    const conflicts = new Map(); // For each file, the versions that a person could choose from.
    let version = started;
    for (const commit of tops) {
      if (await isIn(version, commit)) { version = commit; continue; }
      const answer = await git(["merge-tree", "--write-tree", "--no-messages", "--name-only", "-z", version, commit])
        .catch((error) => /^[0-9a-f]{40,64}\0/.test(error.output) ? error.output : ""); // When they conflict, Git still gives the files.
      if (!answer) return ownWorkByFile(started, ref, tops);
      const [tree, ...files] = answer.split("\0").filter(Boolean);
      for (const file of files) conflicts.set(file, [...(conflicts.get(file) ?? [version]), commit]);
      version = await git(["commit-tree", tree, "-p", version, "-p", commit, "-m", "Runthrough"], { env: AUTHOR });
    }
    // A person merged a conflict by hand. That is own work only if the file differs from each side of the conflict.
    // The version from before both sides is no side: to choose it takes away the work of both.
    const others = new Map();
    for (const one of new Set([...conflicts.values()].flat())) others.set(one, await between(one, ref));
    return [...await between(version, ref)].filter((file) => (conflicts.get(file) ?? []).every((one) => others.get(one).has(file)));
  }

  /** The same for Git before 2.38, which cannot make that version. If only one side changed a file, the answer is still sure. */
  async function ownWorkByFile(started, ref, tops) {
    const main = { moved: new Set(), other: await between(started, ref) };
    const sides = [main];
    for (const top of tops) {
      for (const file of await between(`${top}...${started}`)) main.moved.add(file);
      sides.push({ moved: await between(`${started}...${top}`), other: await between(top, ref) });
    }
    return [...new Set(sides.flatMap((side) => [...side.other]))].filter((file) => {
      const from = sides.filter((side) => side.moved.has(file));
      if (!(from.length ? from : [main]).every((side) => side.other.has(file))) return false;
      if (from.length > 1) throw new TeamError(`The Git on this computer is too old to check ${fileName(file)}, because two finished branches changed it. Install Git 2.38 or newer, then finish the task again.`);
      return true;
    });
  }

  /** The files that this commit changed itself and that are not in the main branch yet. */
  async function newFiles(ref, base, earlier, finished) {
    const started = await git(["merge-base", base, ref]).catch(() => base);
    const commits = earlier.map((item) => item.commit).filter(Boolean);
    // One list of all commits of the branch, and not one question for each task. A list that is too long for this program is no answer.
    const all = await git(["rev-list", ref]).then((rows) => new Set(rows.split("\n")), () => null);
    const isInRef = (commit) => all ? all.has(commit) : isIn(commit, ref);
    for (const { commit } of finished) if (await isInRef(commit)) commits.push(commit);
    const [own, inMain, notInMain] = await Promise.all([ownWork(started, ref, commits, isInRef), between(started, base), between(base, ref)]);
    return own.filter((file) => !inMain.has(file) || notInMain.has(file));
  }

  /**
   * The lines for work that is not committed, when its branch is not on this computer. Git cannot push a branch that is not there.
   * If GitHub has the branch, the work gets its own branch first, because open files can stop the change to it. Git must also not write
   * over a file that it ignores here, for example one with a password. In a clone of only one branch, "--track" would fail.
   */
  async function makeWay(branch, remote, isOnGitHub) {
    // In a rebase, no branch is the present one.
    const isBusy = !await git(["branch", "--show-current"]) || (await Promise.all(["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].map(has))).includes(true);
    let name = isOnGitHub ? `${branch}-saved` : branch;
    for (let number = 2; isOnGitHub && await has(`refs/heads/${name}`); number += 1) name = `${branch}-saved-${number}`;
    return [`${isBusy ? "If Git is in the middle of a merge, a rebase or a cherry-pick, end that first. Then run" : "Run"}:`, `git switch -c ${name}`, "Commit your work there, then run:",
      ...(isOnGitHub ? [`git fetch ${remote}`, `git switch --no-overwrite-ignore -c ${branch} --no-track ${remote}/${branch}`, `git merge --no-edit ${name}`] : []), `git push -u ${remote} ${branch}`].join("\n");
  }

  /** The files that are not committed. A person does one task at a time, so the ones in the places of the task belong to it, also on another branch. */
  async function checkOpen(task, { remote, there }, own, unsavedOk) {
    const open = (await openFiles()).map(({ file }) => file), files = open.filter((file) => isFileOf(task, file));
    if (files.length && !unsavedOk) throw new TeamError(`These files of ${task.id} are not committed, so the team would not get them: ${shorten(files.map(fileName))}. ${own ? `Commit them on ${task.branch}, then run: git push -u ${remote} ${task.branch}` : `The branch ${task.branch} is not on this computer. ${await makeWay(task.branch, remote, there.has(task.branch))}`}\nIf they should stay only on this computer, for example a file with a password, ask the user. After a yes, finish the task again with unsaved_ok.`);
    return open;
  }

  /** The commits of the branch on GitHub that were the last one of the branch here before, for example before an amend. A merge would bring back what the person removed. */
  async function removedHere(branch, own, ref) {
    const missing = (await git(["rev-list", `${own}..${ref}`])).split("\n").filter(Boolean);
    const before = missing.length ? (await git(["log", "--walk-reflogs", "--format=%H", `refs/heads/${branch}`, "--"]).catch(() => "")).split("\n") : [];
    return missing.filter((commit) => before.includes(commit));
  }

  /** The email of this person in lower case, as Git writes it into a commit, or undefined. */
  const myEmail = async () => /<([^>]*)>/.exec(await git(["var", "GIT_AUTHOR_IDENT"]).catch(() => ""))?.[1].toLowerCase();

  /**
   * Says whose work a replacement of `ref` with `own` can delete on GitHub, or "". It is no loss if another branch on GitHub has the commit, or if `own` has the same change and the same files.
   * The change alone is not enough: for Git, two changes with different spaces are the same. One question too many is better than lost work.
   */
  async function friendWords(branch, there, own, ref) {
    const range = [`${own}...${ref}`, ...[...there].filter(([name]) => name !== branch).map(([, commit]) => `^${commit}`)];
    const start = `\x01${randomUUID()}`; // A friend chooses the names of files, so only a word that nobody can know starts a commit.
    const [me, different, log] = await Promise.all([
      myEmail(),
      git(["diff", "--name-only", "--no-renames", "--no-ext-diff", "-z", own, ref]).then((text) => new Set(text.split("\0"))),
      // For a merge, "--cc" names only the files that are different from both sides, for example after a conflict.
      git(["log", "--cherry-mark", "--right-only", "--ignore-missing", `--format=${start}%x00%m%x00%ae%x00%an%x00%ce%x00%cn`, "--cc", "--name-only", "--no-renames", "-z", "--stdin"], { input: range.join("\n") + "\n" }),
    ]);
    const rows = [], authors = new Set(), files = new Set();
    for (const text of log.split("\0")) {
      if (text === start) rows.push([]);
      else rows.at(-1)?.push(text);
    }
    // Git can have no email here now. Then each person counts. GitHub itself commits a change that somebody makes on its page.
    const isOther = (email) => !me || ![me, "noreply@github.com"].includes(email.toLowerCase());
    for (const [mark, email, author, byEmail, by, ...changed] of rows) {
      // Git writes one line break before the first name.
      const lost = changed.map((file, index) => index ? file : file.replace(/^\n/, "")).filter((file) => file && (mark !== "=" || different.has(file)));
      // A friend can also change a commit of this person: then the friend is only the one who committed it.
      const name = isOther(email) ? author : isOther(byEmail) ? by : "";
      if (!name || !lost.length) continue;
      authors.add(fileName(name));
      for (const file of lost) files.add(fileName(file));
    }
    const people = shorten([...authors]);
    return people && `It also has work of ${people}: ${shorten([...files])}. A replacement can delete it there, so ask ${people} too. `;
  }

  /** The lines that bring the own commits of the branch to GitHub. GitHub refuses a push without the newest work of the branch, and a force push would delete that work. */
  async function pushWay(branch, { remote, there }, own, ref) {
    const push = `git push -u ${remote} ${branch}`;
    if (!ref || await isIn(ref, own)) return `Run: ${push}`;
    const removed = await removedHere(branch, own, ref), key = "If a password or key was in it, make a new one: GitHub can still have the old commit.";
    // A pull puts commits of a friend in the reflog too, so only the user can say yes. The line fails if somebody pushed in the meantime.
    if (removed.includes(ref)) return [`The branch ${branch} on GitHub has a version that this computer had before. Commits were changed or removed here after the push. ${await friendWords(branch, there, own, ref)}Ask the user if the version on GitHub can be replaced. After a yes, run:`,
      `git push --force-with-lease=${branch}:${ref} ${remote} ${branch}`,
      `After a no, merge ${remote}/${branch} into ${branch}, and then push. ${key}`].join("\n");
    const isOn = await git(["branch", "--show-current"]) === branch;
    const lines = [...(isOn ? [] : [`git switch ${branch}`]), `git fetch ${remote}`, `git merge --no-edit ${remote}/${branch}`, push];
    if (removed.length) return [`The branch ${branch} on GitHub has commits that were removed here (${shorten(removed.map((commit) => commit.slice(0, 7)))}), and newer work on top of them. Ask the user. If the removed commits may come back, run:`, ...lines,
      `If not, do not run these lines. Ask the person who pushed the newer work, and make the branch right together. ${key}`].join("\n");
    return [`The branch ${branch} on GitHub also has work that this computer does not have. Run:`, ...lines,
      "If the merge conflicts, keep the work of both, commit, and then push. Do not use a force push: it deletes the other work on GitHub."].join("\n");
  }

  /** The first five of these words. */
  const shorten = (words) => `${words.slice(0, 5).join(", ")}${words.length > 5 ? ` and ${words.length - 5} more` : ""}`;

  const DAY = 86_400;
  /**
   * Work for this task that is in commits, but not on its branch: somebody forgot "git switch", or used an own name for the branch.
   * It looks at the present place of this folder, and with `isEverywhere` also at the other branches here and on GitHub. A commit counts if it changes
   * files of this task and is not in the main branch, in finished work, or on the branch of a teammate's task, also not as the same change or the same file.
   * `ref` and `own` are the commits of the branch on GitHub and here. `others` has the other tasks of the team.
   * `authors` has the other people who made the commits, and `isMine` is false if this person made none. `picks` has the commits of a place that come to the
   * branch: they change files of this task, or only files that no task names. `left` has the unfinished ones of other tasks, and `unclear` the ones for two tasks.
   */
  async function strays(task, { remote, main: base, there }, { ref = "", own = "", finished = [], others = [], isEverywhere = false }) {
    if (!task.files.length) return []; // Without a place, each commit would count.
    const theirs = `refs/remotes/${remote}/`, mainBranch = base.slice(remote.length + 1);
    const all = (await git(["for-each-ref", "--sort=-committerdate", "--format=%(HEAD)%(objectname) %(committerdate:unix) %(refname)", "refs/heads", theirs])).split("\n").filter(Boolean).map((row) => {
      const [commit, at, ref] = row.slice(1).split(" "), isLocal = ref.startsWith("refs/heads/");
      return { commit, at: Number(at), isLocal, isHead: row[0] === "*", name: ref.slice(isLocal ? "refs/heads/".length : theirs.length) };
    });
    let head = all.find(({ isHead }) => isHead);
    if (!head) {
      const commit = await git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).catch((error) => {
        if (error.exit !== 1) throw error;
        return ""; // No commit yet.
      });
      if (commit) head = { commit, isLocal: true, isHead: true, name: "" };
    }
    // An old branch, one of an earlier plan or one that only GitHub has is mostly other work. It counts only with commits from the time of this task.
    const start = Math.floor((task.startedAt ?? 0) / 1000), taskOf = (name) => others.find(({ branch }) => branch === name), open = others.filter(({ state }) => state !== "done");
    const since = ({ name, isLocal, isHead }) => (isHead || (isLocal && name === mainBranch) ? 0 : !isLocal || taskOf(name) || /^(\d+-)?t\d+(-|$)/.test(name) ? start : start - DAY);
    const rest = isEverywhere ? all.filter((place) => !place.isHead && (place.isLocal || (place.name !== mainBranch && there.has(place.name))) && place.at >= since(place)) : [];
    const safePlaces = [base, ref, own].filter(Boolean), known = finished.map(({ commit }) => commit).filter(Boolean);
    const newest = rest.slice(0, 50);
    const places = [...(head ? [head] : []), ...newest.filter(({ isLocal }) => isLocal), ...newest.filter(({ isLocal }) => !isLocal)]
      .filter(({ name, commit }, index, list) => name !== task.branch && ![...safePlaces, ...known].includes(commit) && list.findIndex((other) => other.commit === commit) === index);
    if (!places.length) return [];
    const safe = [...safePlaces, ...known, ...others.filter(({ owner }) => owner !== task.owner).map(({ branch }) => there.get(branch)).filter(Boolean)].map((commit) => `^${commit}`);
    const paths = ["--", ...task.files.map((file) => `:(top,literal,icase)${file}`)];
    const list = async (options, names, places = paths) => (await git([...options, "--ignore-missing", "--no-merges", "--stdin"], { input: [...names, ...places].join("\n") + "\n" })).split("\n").filter(Boolean);
    if (!(await list(["rev-list", "--max-count=1"], [...places.map(({ commit }) => commit), ...safe])).length) return [];

    // From here on, there is something to look at. The same change or the same file on a safe place is no lost work.
    const versions = [...safePlaces];
    for (const other of finished) if (other.commit && other.files?.some((one) => task.files.some((two) => placesMeet(one, two))) && await has(other.commit)) versions.push(other.commit);
    const me = await myEmail();
    const found = await fourAtATime(places, async (place) => {
      const { commit: tip, name } = place;
      let commits = await list(["rev-list", ...(since(place) > 0 ? [`--max-age=${since(place)}`] : [])], [tip, ...safe]);
      for (const version of commits.length ? versions : []) {
        const fresh = new Set(await list(["rev-list", "--cherry-pick", "--right-only"], [`${version}...${tip}`]));
        commits = commits.filter((commit) => fresh.has(commit));
      }
      if (!commits.length) return null;
      // Everything here that is not finished, the oldest one first, with the files of each commit.
      const rows = new Map(), names = [tip, ...[...safePlaces, ...known].map((commit) => `^${commit}`)];
      let row;
      for (const text of (await git(["log", "--reverse", "--no-merges", "--ignore-missing", "--format=%x01%H%x00%ae%x00%an%x00%s", "--name-only", "--no-renames", "-z", "--stdin"], { input: names.join("\n") + "\n" })).split("\0")) {
        if (/^\x01[0-9a-f]{40,64}$/.test(text)) rows.set(text.slice(1), row = []);
        else row?.push(text.replace(/^\n+/, ""));
      }
      const filesOf = (commit) => rows.get(commit)?.slice(3).filter(Boolean) ?? [];
      // A branch of another open task of this person can have its own work in the same files.
      const home = open.find(({ branch }) => branch === name), isOurs = (file) => isFileOf(task, file) && !(home && isFileOf(home, file));
      let files = [...new Set(commits.flatMap(filesOf).filter(isOurs))];
      for (const version of files.length ? versions : []) {
        const differs = await between(version, tip);
        files = files.filter((file) => differs.has(file));
      }
      if (!files.length) return null;
      for (const version of safePlaces) if (await isMerged(tip, version)) return null;
      const people = commits.map((commit) => rows.get(commit) ?? []), strangers = people.filter(([email]) => me && email?.toLowerCase() !== me);
      const answer = { ...place, commits, files, authors: [...new Set(strangers.map(([, author]) => fileName(author)))], isMine: strangers.length < people.length };
      // Which commits come to the branch of this task? Not the ones of a teammate, and not a change that the branch has already: Git stops at such a commit.
      const notTheirs = await list(["rev-list"], [tip, ...safe], []), fresh = await list(["rev-list", "--cherry-pick", "--right-only"], [`${own || ref || base}...${tip}`], []);
      const pushed = open.filter(({ owner, branch }) => owner === task.owner && there.has(branch)).map(({ branch }) => `^${there.get(branch)}`);
      const loose = pushed.length ? await list(["rev-list"], [tip, ...safe, ...pushed], []) : notTheirs;
      const picks = [], left = [], unclear = [];
      for (const commit of rows.keys()) {
        const changed = filesOf(commit), isOf = (tasks) => changed.some((file) => !isOurs(file) && tasks.some((other) => isFileOf(other, file)));
        const note = { commit, title: rows.get(commit)[2], files: changed };
        if (!changed.length) continue;
        if (!notTheirs.includes(commit)) left.push(note);
        else if (!fresh.includes(commit)) continue;
        else if (changed.some(isOurs)) (isOf(open) ? unclear : picks).push(note);
        else (isOf(others) || !loose.includes(commit) ? left : picks).push(note);
      }
      // A merge can have changes of its own, and a cherry-pick would lose them.
      const merges = left.length ? (await git(["rev-list", "--merges", "--ignore-missing", "--stdin"], { input: names.join("\n") + "\n" })).split("\n").filter(Boolean) : [];
      return { ...answer, picks, left, unclear, merges };
    });
    // A place that has nothing more than another one says nothing new. The present place of the folder comes first.
    const real = found.filter(Boolean), holds = (one, two) => two.commits.every((commit) => one.commits.includes(commit));
    return real.filter((place, index) => !real.some((other, at) => other !== place && holds(other, place) && (!holds(place, other) || at < index))).sort((one, two) => two.isMine - one.isMine || isDark(one) - isDark(two));
  }

  /** No safe line can bring the work of this place to the branch. */
  const isDark = ({ unclear, merges }) => unclear.length > 0 || merges.length > 0;

  /** What to do with work that is not on the branch of its task. `isPart` says that the branch has other work already. */
  async function strayWords({ id, branch }, places, { remote, main: base }, { ref, own, isPart = false }) {
    const where = ({ name, isLocal, authors }) => `${!name ? "a commit without a branch on this computer" : `${fileName(name)} ${isLocal ? "on this computer" : "on GitHub"}`}${authors.length ? `, with commits by ${authors.slice(0, 3).join(", ")}` : ""}`;
    const what = ({ files }) => shorten(files.map(fileName));
    // A merge would bring the unfinished commits of other tasks to this branch.
    const [first, ...more] = places, isNew = (place, { commit }) => places.slice(0, places.indexOf(place)).every(({ picks }) => !picks.some((pick) => pick.commit === commit));
    const merge = (place) => (place.left.length ? `git cherry-pick ${place.picks.filter((pick) => isNew(place, pick)).map(({ commit }) => commit).join(" ")}` : `git merge --no-edit ${place.commit}`); // The number, because a tag can have the name of the branch.
    const lines = own || ref ? [own ? `git switch ${branch}` : `git switch -c ${branch} --track ${remote}/${branch}`, ...(own && ref && !await isIn(ref, own) ? [`git merge --no-edit ${remote}/${branch}`] : []), merge(first)]
      : first.left.length ? [`git switch -c ${branch} --no-track ${base}`, merge(first)]
      : [`git switch -c ${branch}${first.isHead ? "" : ` --no-track ${first.commit}`}`];
    const without = isPart ? "unsaved_ok" : "withoutCode and unsaved_ok";
    const start = first.isMine ? `${isPart ? `The branch ${branch} does not have all the work on ${id}` : `The work on ${id} is not on its branch ${branch}`}. There are commits with files of ${id} on ${where(first)}: ${what(first)}.`
      // The same person can have a different email on each computer. So this is a question, and not silence.
      : `${first.name ? "The branch " : ""}${where(first)}, also changes files of ${id}: ${what(first)}. Ask the user first if this is work on ${id}. If not, finish ${id} again with ${without}${isPart ? "" : ", or push its real work first"}.`;
    const others = more.length && `There are also commits with files of ${id} on ${more.slice(0, 3).map((place) => `${where(place)}: ${what(place)}`).join("; ")}. Ask the user if they are for ${id} too.`;
    const end = `After a yes, finish ${id} again with ${without}${isPart ? "" : " if it has no code, or push its real work first"}.`;
    // No line can divide a commit, and a later commit can need it.
    const doubt = ({ name, unclear, merges }) => (!unclear.length ? `${name ? "This branch" : "This place"} also has unfinished work of other tasks, and merges (${shorten(merges.map((commit) => commit.slice(0, 7)))}). So no line can copy only the work on ${id}. Ask the user. Then compare the files of ${id} there with its branch, and commit the newest ones on ${branch}.` : `These commits also change files of other open tasks: ${unclear.slice(0, 3).map(({ commit, files }) => `${commit.slice(0, 7)} (${shorten(files.map(fileName))})`).join("; ")}${unclear.length > 3 ? ` and ${unclear.length - 3} more` : ""}. Do not merge or copy them as they are. Ask the user, and divide each one: the files of each task go into a commit on the branch of that task.`);
    if (isDark(first)) return [`${start} ${doubt(first)}`, `Then push ${branch}, and finish ${id} again, without withoutCode.`, others,
      first.isMine && `If the commits are not for ${id}, or if nobody needs them, tell the user what is there, and ask. ${end}`].filter(Boolean).join("\n");
    const leaves = first.left.length ? ` This place also has unfinished commits that are not for ${id}, and these lines leave them out: ${shorten(first.left.map(({ commit, title }) => `${commit.slice(0, 7)} “${fileName(title).slice(0, 60)}”`))}.` : "";
    const steps = more.slice(0, 3).filter((place) => !isDark(place)).map(merge).filter((line) => line !== "git cherry-pick "), dark = more.slice(0, 3).filter(isDark);
    const conflict = first.left.length ? "If the cherry-pick conflicts, repair the files, add them, run git cherry-pick --continue, and then push. " : own || ref ? "If the merge conflicts, repair the files, commit, and then push. " : "";
    return [
      `${start}${leaves} ${first.isMine ? "Run:" : "Only after a yes, run:"}`,
      ...lines, `git push -u ${remote} ${branch}`,
      `${conflict}Then finish ${id} again, without withoutCode.`,
      others && [others, ...dark.map(doubt), steps.length && `If yes, run this before the push:\n${steps.join("\n")}`].filter(Boolean).join(" "),
      first.isMine && `If the commits${more.length ? "" : ` on ${where(first)}`} are not for ${id}, or if nobody needs them, do not run these lines. Tell the user what is there, and ask. ${end}`,
    ].filter(Boolean).join("\n");
  }

  /**
   * The answer for a task that ends without code. If its branch still has work, nobody would merge it, and the board would
   * say that the main branch has everything. The same for work that nobody pushed. A branch that is merged, empty or gone is fine.
   */
  async function noWork(task, earlier, finished, { found = refresh(), unsavedOk = false, others = [] } = {}) {
    const { remote } = await found, own = await ownCommit(task), open = await checkOpen(task, await found, own, unsavedOk);
    const ref = await commitOf(task.branch, await found);
    // Git remembers what was on GitHub, so a branch that the user deleted there is no work that nobody pushed.
    const isUnsent = own && !unsavedOk && await git(["rev-list", "--max-count=1", own, "--not", `--remotes=${remote}`]) !== "";
    const workOf = async (commit) => {
      const { base } = await check(null, found);
      return await isMerged(commit, base) ? [] : newFiles(commit, base, earlier, finished);
    };
    if (isUnsent) {
      const files = await workOf(own);
      if (files.length) throw new TeamError(`The branch ${task.branch} on this computer has work that the team would not get: ${files.slice(0, 5).map(fileName).join(", ")}. ${await pushWay(task.branch, await found, own, ref)}\nThen finish ${task.id} without withoutCode. If the work should stay only on this computer, ask the user. After a yes, finish the task again with withoutCode and unsaved_ok.`);
    }
    if (ref) {
      const files = await workOf(ref);
      if (files.length) throw new TeamError(`The branch ${task.branch} on GitHub has work that is not in the main branch: ${files.slice(0, 5).map(fileName).join(", ")}. Finish ${task.id} without withoutCode, so that the team can merge it. If the main branch has this work in another form, or if nobody needs it, tell the user. Only the user decides that: they delete the branch on GitHub, and then you finish ${task.id} again.`);
    }
    const lost = unsavedOk ? [] : await strays(task, await found, { ref, own, finished, others, isEverywhere: true });
    if (lost.length) throw new TeamError(await strayWords(task, lost, await found, { ref, own }));
    return { files: [], open, commit: "", link: "" };
  }

  /**
   * What the pushed branch of a task changed, without the work that it got from other branches. `earlier` has the tasks
   * that must be in it. `finished` has all finished tasks: a branch that came from another person can stand on their earlier work.
   */
  async function pushedWork(task, earlier, finished = earlier, { found = refresh(), unsavedOk = false, others = [] } = {}) {
    const { remote, base } = await check(null, found);
    const own = await ownCommit(task), open = await checkOpen(task, await found, own, unsavedOk);
    const ref = await commitOf(task.branch, await found), isThere = Boolean(ref) && await has(ref);
    /** Stops the end of the task if its work is on another branch. */
    const checkStrays = async (options) => {
      const places = unsavedOk ? [] : await strays(task, await found, { ref, own, finished, others, ...options });
      if (places.length) throw new TeamError(await strayWords(task, places, await found, { ref, own, isPart: !options.isEverywhere }));
    };
    const IS_MERGED = "in the main branch on GitHub already";
    if (!isThere) {
      // The own branch has work that waits for a push. That comes first.
      const isWaiting = own && await git(["rev-list", "--ignore-missing", "--max-count=1", own, "--not", base, ...finished.map(({ commit }) => commit).filter(Boolean)]) !== "";
      if (!isWaiting) await checkStrays({ isEverywhere: true });
      throw new TeamError(`${own || ref ? `The branch ${task.branch} is not on GitHub yet. Commit your work, then run: git push -u ${remote} ${task.branch}` : `The branch ${task.branch} is not on this computer, and not on GitHub yet. ${await makeWay(task.branch, remote, false)}`}\nIf the work is ${IS_MERGED}, finish the task with withoutCode.`);
    }
    if (own) {
      const waiting = Number(await git(["rev-list", "--count", `${ref}..${own}`]));
      // Without a new commit, a removed one counts too: the team would get it.
      if (waiting || (own !== ref && (await removedHere(task.branch, own, ref)).length)) throw new TeamError(`${waiting ? `${waiting} ${waiting === 1 ? "commit is" : "commits are"} not on GitHub yet. ` : ""}${await pushWay(task.branch, await found, own, ref)}`);
    }
    const [lost] = await missing(await missing(earlier, await commitAt(base), finished), ref, finished);
    if (lost) throw new TeamError(`Your branch does not have the finished work of ${lost.id} (${lost.owner}). Run: git merge --no-edit ${lost.commit}`);
    const [files, all] = await Promise.all([newFiles(ref, base, earlier, finished), git(["ls-tree", "-r", "--full-tree", "-z", "--name-only", ref])]);
    await checkStrays({ isEverywhere: !files.length });
    if (!files.length) throw new TeamError(`The branch ${task.branch} on GitHub has no new work. Commit and push it first. If this task has no files, or its work is ${IS_MERGED}, finish it with withoutCode.`);
    return { files, open, absent: absentOf(task, all.split("\0")), commit: ref, link: pullRequestLink(await git(["remote", "get-url", remote]), base.slice(remote.length + 1), task.branch) };
  }

  /**
   * One look at GitHub: `commits` has the ones of these tasks that are in the main branch, `tip` is the main branch, and `there` has the
   * commit of each branch. `newer` and `inside` get the same look, because another one can end in the meantime. A board that asks all the time gets a short memory.
   */
  let lastLook = { at: 0, turn: 0 }, running = { at: 0 };
  async function merged(tasks, { maxAge = 0, found } = {}) {
    const key = tasks.map(({ commit }) => commit).join(), isEnough = (look) => !found && look.key === key && Date.now() - look.at < maxAge;
    if (isEnough(lastLook)) return lastLook;
    // The same look goes on already, for example the one from the start of the page.
    if (isEnough(running)) return running.answer;
    const own = running = { at: Date.now(), key, answer: lookAt(tasks, key, found) };
    try { return await own.answer; } finally { if (running === own) running = { at: 0 }; }
  }

  async function lookAt(tasks, key, found) {
    const { remote, tip, there, turn } = await (found ?? refresh());
    const commits = new Set(), before = git.troubles;
    // A deleted task branch can still tell us what was merged. Only GitHub can tell us where the main branch is now.
    const known = await knownBranches(remote);
    const tips = new Map([...known, ...there]), here = [...known.values()];
    for (const commit of [tip, ...tasks.map(({ branch }) => tips.get(branch))]) {
      if (!commit || here.includes(commit) || await has(commit)) continue;
      await getBranches(remote);
      break;
    }
    await fourAtATime(tip ? tasks : [], async (task) => {
      // Nothing new in the main branch and in the branch of the task: the answer of the last look is still true, yes or no.
      const branch = tips.get(task.branch) ?? "", question = `task ${task.commit} ${tip} ${branch}`;
      if (answers.get(question) ?? (await has(task.commit) && await remember(question, () => isTaskMerged(task, tip, branch)))) commits.add(task.commit);
    });
    const seen = { at: git.troubles === before ? Date.now() : 0, turn, key, commits, tip, there };
    if (turn >= lastLook.turn) lastLook = seen; // A slow look must not hide a newer one that ended first.
    return seen;
  }

  /** The last commit of the branch of each task at this look. A branch that somebody deleted has only the finished work. */
  const tipsOf = (tasks, { there }) => tasks.map(({ branch, commit }) => there.get(branch) ?? commit);

  /** Everything of this commit is in at least one of the others. An error, for example a commit that is not here, is not an answer to remember. */
  const isInside = async (commit, others) => others.length > 0 && await remember(`inside ${commit} ${others}`, async () =>
    await git(["rev-list", "--max-count=1", commit, "--not", ...others]) === "").catch(() => false);

  /** The commits of these tasks that are in the finished work of a merged task. After a "squash and merge" of that one, Git does not see them in the main branch. */
  async function within(tasks, merged) {
    const found = [], there = merged.map(({ commit }) => commit);
    for (const { commit } of there.length ? tasks : []) if (await isInside(commit, there)) found.push(commit);
    return found;
  }

  /** The merged tasks whose branch has newer work that is not in the main branch, for example a repair after the end. */
  async function newer(tasks, seen) {
    const tips = tipsOf(tasks, seen), found = [];
    for (const [index, task] of tasks.entries()) {
      const tip = tips[index];
      if (tip === task.commit || await isInside(tip, tasks.map(({ commit }) => commit))) continue;
      // A commit that is not here yet is new for sure. Git cannot compare it, so that is no answer to remember.
      if (!await has(tip) || !await isMerged(tip, seen.tip)) found.push(task);
    }
    return found;
  }

  /** The open tasks whose whole branch is in the branch of another open task. A merge of the other one brings them too. Nobody can merge a branch that is gone, so it hides no other one. */
  async function inside(tasks, seen) {
    const open = tasks.filter(({ branch }) => seen.there.has(branch)), tips = tipsOf(open, seen);
    if (open.length < 2) return [];
    const needed = await remember(`needed ${tips}`, async () => (await git(["merge-base", "--independent", ...tips])).split("\n")).catch(() => tips);
    // Two branches can have the same last commit. Then the first one stays.
    return open.filter((task, index) => !needed.includes(tips[index]) || tips.indexOf(tips[index]) !== index);
  }

  /**
   * The time of the newest own commit on the branch of each task at this look, and 0 if there is none. `finished` are the commits that a
   * branch can have from its start. A task without an answer is not in it. It asks only this computer, and one time for each new commit.
   */
  async function lastPush(tasks, { there, tip }, finished) {
    const from = [tip, ...finished].filter(Boolean);
    const rows = await Promise.all(tasks.map(async ({ id, branch }) => {
      const now = there.get(branch);
      if (!now) return [id, 0];
      // A merge brings work of others, and Git makes it at the start too.
      return [id, await remember(`push ${now} ${from}`, async () => Number(await git(["log", "--ignore-missing", "--no-merges", "--max-count=1", "--format=%ct", now, "--not", ...from])) * 1000).catch(() => undefined)];
    }));
    return Object.fromEntries(rows.filter(([, at]) => at !== undefined));
  }

  /** True when this copy knows the branch of a task already, for example "origin/t3-map". It does not ask GitHub. */
  const knowsTasks = async () => /\/(\d+-)?t\d+(-[^/\n]*)?$/m.test(await git(["for-each-ref", "--format=%(refname)", `refs/remotes/${await findRemote(git)}/`]));

  /** Which of these branches are on GitHub. */
  const pushed = async (names) => {
    if (!names.length) return [];
    // This computer can still remember a branch that somebody deleted.
    const there = (await git(["ls-remote", await findRemote(git), "refs/heads/*"])).split("\n").map((row) => row.split("\t")[1]);
    return names.filter((name) => there.includes(`refs/heads/${name}`));
  };

  /** The files of the project that have one of these names, in the main branch at the last look. */
  const filesNamed = async (isWanted) => (await git(["ls-tree", "-r", "--full-tree", "--name-only", "-z", `${await findRemote(git)}/${await mainName()}`])).split("\0").filter((file) => file && isWanted(file));

  /** The name of the main branch on GitHub. */
  const mainName = async () => main ?? (await refresh(), main ?? "main");

  return { look, check, startCommands, unsaved, pushedWork, noWork, onlyHere, merged, within, newer, inside, lastPush, knowsTasks, pushed, filesNamed, mainName };
}

/** The "owner/name" of a repository on GitHub, or "". Never contains a login from the address. */
export function repositoryOf(address) {
  const found = /^(?:https:\/\/(?:[^/@]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(address);
  return found ? `${found[1]}/${found[2]}` : "";
}

/** The page on GitHub that opens a pull request. */
function pullRequestLink(address, base, branch) {
  const repository = repositoryOf(address);
  return repository ? `https://github.com/${repository}/compare/${encodeURIComponent(base)}...${branch}?expand=1` : "";
}
