// Finds out if this person can push to the repository on GitHub, and helps them to sign in if not.
// The sign-in itself is always GitHub's own program "gh" or the login helper of Git.
// Runthrough never asks for, reads, prints or keeps a password or a token.
import { existsSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { accessPage } from "../../src/invite.js";
import { TeamError } from "../../src/team.js";
import { findProgram, runProgram } from "./connect.mjs";
import { openRepository } from "./git.mjs";

const AGAIN = "Then run the same command again.";
const isWindows = process.platform === "win32";
// Git Bash can look like a program and not like a person. Then nobody could answer a question.
const TERMINAL = isWindows ? "Command Prompt, not in Git Bash" : "a terminal";

/**
 * The question to GitHub: can this person push? "--dry-run" sends nothing, and GitHub checks the right to
 * write before it answers. No branch or tag has this name, so there is also nothing to send.
 */
const question = (address) => ["-c", "push.followTags=false", "push", "--dry-run", "--quiet", "--no-verify", "--recurse-submodules=no",
  address, "refs/runthrough/look/*:refs/runthrough/look/*"];
// Later the AI pushes when nobody is there. So a sign-in without the help of this one terminal is the best.
const SILENT = { GIT_ASKPASS: "" };
// A new host key is never accepted, and nothing waits for a passphrase.
const SSH = { ...SILENT, GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10" };

/**
 * Git asks only inside a repository. Before the project is copied, this is an empty one that is deleted at once.
 * It is next to the place of the copy, because Git can have other settings for each folder, such as an account for work.
 */
async function inRepository(copy, address, run) {
  if (!copy.isNew) return run(copy.path, address);
  const folder = await mkdtemp(join(dirname(copy.path), ".runthrough-")).catch(() => mkdtemp(join(tmpdir(), "runthrough-")));
  const clean = () => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  const leave = () => { clean(); process.exit(130); }; // Ctrl+C
  process.once("SIGINT", leave);
  try {
    const git = openRepository(folder);
    await git(["init", "--quiet", "--template="]);
    await git(["remote", "add", "look", address]);
    return await run(folder, "look");
  } finally {
    process.off("SIGINT", leave);
    clean();
  }
}

/** What the answer of Git and GitHub means. GitHub says "not found" also for a private project that this account may not see. */
export function readAnswer(said, message = "") {
  const account = /denied to ([\w-]+)\.?\s*$/m.exec(said)?.[1] ?? "";
  if (/no refs in common/i.test(said)) return { kind: "open" }; // The project is empty, but GitHub let the person in.
  if (/could not read (username|password)|authentication failed|returned error: 401|permission denied \(/i.test(said)) return { kind: "signed out" };
  if (/repository not found|repository '.*' not found/i.test(said)) return { kind: "hidden" };
  if (account) return { kind: "read only", account };
  if (/denied to deploy key|marked as read only/i.test(said)) return { kind: "read only", account: "" }; // A key of one project.
  // GitHub has more reasons, for example an archived project or the rules of a company. Only GitHub can explain them.
  if (/returned error: 403/i.test(said)) return { kind: "refused", reason: [...said.matchAll(/^remote: (.+)$/gm)].map(([, line]) => line.replace(/[^\x20-\x7e]/g, "").trim()).join(" ").slice(0, 400) };
  return { kind: /^GitHub cannot be reached/.test(message) ? "offline" : /^GitHub did not answer/.test(message) ? "waiting" : "unknown" };
}

const look = (copy, address, env = SILENT) => inRepository(copy, address, async (folder, remote) => {
  const git = openRepository(folder);
  const answer = await git(question(remote), { env }).then(() => ({ kind: "open" }), (error) => readAnswer(error.git ?? "", error.message));
  const helper = await git(["config", "--get-urlmatch", "credential.helper", "https://github.com"]).catch(() => "");
  const isSsh = /^(ssh:\/\/|[\w.-]+@|github\.com:)/.test(await git(["remote", "get-url", "--push", remote]).catch(() => ""));
  return { ...answer, helper, isSsh };
});

/** An SSH key that works already. People with their own way to start SSH keep it, so they are left out. */
async function hasSshAccess(copy, address) {
  if (!existsSync(join(homedir(), ".ssh")) || process.env.GIT_SSH_COMMAND || process.env.GIT_SSH) return false;
  const own = await inRepository(copy, address, (folder) => openRepository(folder)(["config", "--get", "core.sshCommand"])).catch(() => "");
  return !own && (await look(copy, address, SSH)).kind === "open";
}

/** The account of "gh". It asks GitHub, so an old sign-in that ended does not count. */
async function accountOf(gh) {
  const { ok, text } = gh ? await runProgram(gh, ["api", "--hostname", "github.com", "user", "--jq", ".login"], { cwd: homedir(), timeout: 30_000 }) : {};
  return ok && /^[\w-]+$/.test(text.trim()) ? text.trim() : "";
}

const SETUP = ["auth", "setup-git", "--hostname", "github.com"];
async function loginWords(gh) {
  // Older versions, for example in Debian 12, do not know the flag. They ask, and HTTPS is their first answer.
  const { text } = await runProgram(gh, ["auth", "login", "--help"], { cwd: homedir() });
  return ["auth", "login", "--hostname", "github.com", ...(text.includes("--git-protocol") ? ["--git-protocol", "https"] : []), "--web"];
}

const NO_SIGN_IN = "Git has no GitHub sign-in that works on this computer.";
const install = () => ["Install GitHub CLI, GitHub's own program: https://cli.github.com",
  ...({ darwin: ["  If you have Homebrew: brew install gh"], win32: ["  With one command: winget install --id GitHub.cli --source winget"] }[process.platform] ?? [])];

function deniedWords({ kind, reason, isSsh }, { full }, account, gh) {
  const who = account ? `the account ${account}` : "the account that Git uses here";
  return [{
    hidden: `GitHub does not show ${full} to ${who}. The access is missing, or the name is wrong. GitHub does not say which.`,
    "read only": `${who[0].toUpperCase()}${who.slice(1)} can read ${full}, but cannot push to it.`,
    refused: `GitHub refuses the access to ${full}${reason ? `. GitHub says: ${reason}` : "."}`,
  }[kind], `Check these points. ${AGAIN}`,
  `- Accept the invitation in your browser: https://github.com/${full}/invitations`,
  `- Is there no invitation? The owner gives ${account || "your account"} the right to write: ${accessPage(full)}`,
  ...(kind === "hidden" ? ["- Look at the name for typing mistakes."] : []),
  `- Is this the wrong account? ${isSsh ? "Your copy uses SSH, so use the SSH key of the right account."
    : gh ? "Sign in with the right one: gh auth login" : `${install()[0]}. ${AGAIN} It can sign you in with a different account.`}`];
}

/**
 * Comes back only if this person can push, or if Git gave an answer that nobody knows. Gives the address for the copy.
 * Each way to sign in is offered one time, and only if a person is at the terminal.
 */
export async function checkAccess(talk, repository, copy, address) {
  const gh = findProgram("gh"), tried = new Set();
  const tokens = ["GH_TOKEN", "GITHUB_TOKEN"].filter((name) => process.env[name]);
  let isByGh = false, isAsked = false;
  const stop = (...lines) => { throw new TeamError([...lines.flat(), tried.size ? "Apart from the sign-in, Runthrough changed nothing." : "Runthrough changed nothing."].join("\n")); };
  /** Shows the command, asks, and gives the terminal to the program. */
  async function offer(way, lines, { ask = "Run it now?", isYes = null, run }) {
    talk.say(`\n${lines.join("\n")}`);
    if (!await talk.agree(ask, isYes)) stop("Stopped.");
    tried.add(way);
    talk.say();
    await run();
    talk.say();
  }
  const start = (words) => () => runProgram(gh, words, { cwd: homedir(), show: true });

  for (;;) {
    let state = await look(copy, address);
    // An editor or a wallet can answer for Git. It worked before, so it still counts.
    if (state.kind === "signed out" && !isAsked) {
      isAsked = true;
      const other = await look(copy, address, {});
      if (other.kind === "open") {
        talk.say(`✓ GitHub lets you push to ${repository.full}${process.env.GIT_ASKPASS ? "\n  This sign-in can belong to this terminal alone. So start your AI from here too." : ""}`);
        return address;
      }
      if (!["signed out", "unknown"].includes(other.kind)) state = other; // For example an account that can only read.
    }
    const { kind, helper, isSsh } = state;
    if (kind === "unknown") { // A person whose access works must not stop here. If it does not work, the next step of Git says why.
      talk.say("! Runthrough could not see if GitHub lets you push. It tries to continue.");
      return address;
    }
    if (kind === "offline") stop("GitHub cannot be reached. Check the connection.", AGAIN);
    if (kind === "waiting") stop("GitHub did not answer in 30 seconds. Look for a window that asks for your permission, and answer it. Or check the connection.", AGAIN);
    // "gh" answers for Git if Git has it as its helper, or if a sign-in with it just helped.
    isByGh ||= /\bgh(\.exe)?['"]? auth git-credential/.test(helper) || (tried.size > 0 && !tried.has("git") && kind !== "signed out");
    const account = isSsh ? state.account : state.account || (isByGh ? await accountOf(gh) : "");
    if (kind === "open") {
      talk.say(`✓ GitHub lets you push to ${repository.full}${account ? `, as ${account}` : ""}`);
      return address;
    }

    if (copy.isNew && !isSsh && !tried.size) {
      const other = `git@github.com:${repository.full}.git`;
      if (await hasSshAccess(copy, other)) { talk.say(`✓ GitHub lets you push to ${repository.full}, with your SSH key`); return other; }
    }

    const token = tokens.length && gh && !isSsh ? [`This terminal has the variable ${tokens.join(" and ")}. GitHub CLI uses it in place of your own sign-in.`,
      `Remove it where it is set, or only in this ${isWindows ? "Command Prompt" : "terminal"}: ${tokens.map((name) => (isWindows ? `set ${name}=` : `unset ${name}`)).join(isWindows ? "& " : "; ")}`] : [];

    if (kind !== "signed out") {
      const words = deniedWords(state, repository, account, gh);
      if (token.length || !gh || isSsh || !talk.isTerminal || tried.has("login")) stop(words, token);
      const login = await loginWords(gh);
      await offer("login", [...words, "", "Runthrough can start the sign-in for a different account:", `  gh ${login.join(" ")}`,
        "Your browser chooses the account. So first change to the right one on github.com."], { ask: "Is this the wrong account, and do you want to change it now?", isYes: false, run: start(login) });
      continue;
    }

    if (isSsh) stop("Your copy uses SSH, and GitHub did not accept an SSH key of this computer.", "This page of GitHub helps: https://docs.github.com/en/authentication/connecting-to-github-with-ssh", AGAIN);
    if (/manager/i.test(helper) && !tried.has("git")) {
      if (!talk.isTerminal) stop(NO_SIGN_IN, `Run the same command yourself in ${TERMINAL}. Then Git opens the sign-in of GitHub.`);
      await offer("git", [NO_SIGN_IN, "Git can open the sign-in of GitHub now, in a window or in your browser. Runthrough does not see your password."], {
        ask: "Sign in now?",
        run: () => inRepository(copy, address, (folder, remote) => runProgram(findProgram("git") || "git", question(remote), { cwd: folder, show: true, env: { ...process.env, ...SILENT, GIT_TERMINAL_PROMPT: "0" } })),
      });
      continue;
    }
    if (!gh) stop(`${NO_SIGN_IN} The password of your GitHub account does not work in a terminal.`, install(), "After that, open a new terminal window and run the same command again. It helps you to sign in.");
    if (token.length) stop(NO_SIGN_IN, token, AGAIN);
    const known = tried.has("setup") ? "" : await accountOf(gh);
    const words = known ? SETUP : await loginWords(gh);
    if (!talk.isTerminal || tried.has("login")) stop(NO_SIGN_IN, `Run this yourself in ${TERMINAL}: gh ${words.join(" ")}`, AGAIN);
    if (known) {
      await offer("setup", [`GitHub CLI is signed in as ${known}, but Git does not use that sign-in yet. This changes your Git settings for github.com, so that Git uses it:`, `  gh ${words.join(" ")}`], { run: start(words) });
    } else {
      await offer("login", [`${NO_SIGN_IN} GitHub's own program can sign you in:`, `  gh ${words.join(" ")}`,
        "It shows a code and opens github.com in your browser. Type the code there. Runthrough does not see your password.",
        "If it asks something first, press Enter. The first answer is right."], { run: start(words) });
    }
  }
}
