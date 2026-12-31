// "runthrough join owner/repository": the one command in an invitation. It copies the project,
// adds the person to the team and connects their own AI, or shows how. "runthrough setup" does the part for the whole team.
// It says what it will do and asks first, never overwrites a folder, and looks for Git and the AI outside of the repository.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { AIS } from "../src/ais.js";
import { ALLOW, OTHER_AIS, RUNTHROUGH, isCommit, isPlainRef, isRelease, joinPage, readRepository, repositoryName, startLine, startWords, updateLine, versionNote } from "../src/invite.js";
import { NAME_TAKEN, TEAM_LIMITS, TeamError, nextTask } from "../src/team.js";
import { RELEASE, boardLines, connectWords, filesFor, findProgram, isKnown, isNewer, isProgramPlace, linesIn, linesTo, needsNewerNpm, ownAddress, ownWords, packageAddress, readProjectFiles, readSmall, requestedAddress, runProgram, versionFromSettings, writeProjectFiles } from "./team/connect.mjs";
import { open } from "./serve.mjs";
import { findRemote, openRepository, shown } from "./team/git.mjs";
import { openSession } from "./team/session.mjs";
import { checkAccess } from "./team/sign-in.mjs";

/** The same repository, whatever form its address has. */
const isSame = (address, { full }) => {
  const found = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(address);
  return found?.[1].toLowerCase() === full.toLowerCase();
};

/**
 * Questions and answers in the terminal. It reads only while it waits for an answer, so Git can ask
 * for a login in between. Lines that arrive early wait for their question.
 */
function openTalk(input = process.stdin, output = process.stdout) {
  const lines = createInterface({ input, terminal: false });
  const early = [];
  let waiting = null, isOver = false;
  const answer = (line) => { const next = waiting; waiting = null; next(line); };
  lines.on("line", (line) => { if (waiting) answer(line); else early.push(line); });
  lines.on("close", () => { isOver = true; if (waiting) answer(null); });
  lines.pause();
  const say = (text = "") => { output.write(`${text}\n`); };
  async function ask(question) {
    output.write(question);
    const line = early.length ? early.shift() : isOver ? null : await new Promise((resolve) => { waiting = resolve; lines.resume(); });
    if (!isOver) lines.pause();
    if (line === null) throw new TeamError("Stopped. Run the same command again to continue.");
    return line.trim();
  }
  /** Enter alone gives the answer in capitals. Without one (null), the person must write it. */
  const agree = async (question, isYes = true) => {
    for (;;) {
      const words = (await ask(`${question} ${isYes === null ? "[y/n]" : isYes ? "[Y/n]" : "[y/N]"} `)).toLowerCase();
      if (words || isYes !== null) return words ? words.startsWith("y") : isYes;
    }
  };
  // Only a person at a terminal can sign in to GitHub.
  const isTerminal = Boolean(input.isTTY && output.isTTY);
  return { say, ask, agree, isTerminal, close: () => lines.close() };
}

async function addressOf(folder) {
  const git = openRepository(folder);
  try {
    // The address as it was written. "remote get-url" changes it if the person has rules for addresses.
    return { top: await git(["rev-parse", "--show-toplevel"]), address: await git(["config", "--get", `remote.${await findRemote(git)}.url`]), name: await git(["config", "--default", "", "--get", "runthrough.me"]) };
  } catch { return null; }
}

/** The person's copy of the project: this folder, the folder with its name, or a new copy. */
async function findCopy(repository, folder) {
  const here = await addressOf(folder);
  if (here && isSame(here.address, repository)) return { path: here.top, isNew: false, name: here.name };
  const path = resolve(folder, repository.name);
  if (!existsSync(path)) {
    if (isProgramPlace(path)) throw new TeamError(`Programs can start from the folder ${path} without a question. So Runthrough copies no project to it. Nothing changed. Run the same command in a different folder, for example on your desktop.`);
    return { path, isNew: true };
  }
  const there = await addressOf(path);
  if (there && resolve(there.top) === path && isSame(there.address, repository)) return { path, isNew: false, name: there.name };
  throw new TeamError(`The folder ${path} exists already, and it is not a copy of ${repository.full}. Run this in a different folder.`);
}

/** Ctrl+C in the middle of a copy leaves a folder in which Git has no list of files. Then each file looks deleted, and the next commit would delete it for the team. */
async function isHalf(path) {
  const git = openRepository(path);
  if (!await git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { ok: true }).catch(() => false)) return false; // From before the first commit.
  return !await git(["ls-files"]) && Boolean(await git(["ls-tree", "--name-only", "HEAD"]));
}

async function clone(repository, address, path, folder) {
  // The person can push already, so Git has nothing to ask. A question for a password would not help: GitHub does not take it.
  // Git shows the names of some files as they are, and a stranger can hide a false screen in a name. So its words get a mark and lose such characters.
  const { ok, text } = await runProgram(findProgram("git") || "git", ["clone", "--quiet", "--", address, basename(path)], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (!ok) {
    throw new TeamError([`Git did not copy ${repository.full}. It says:`, ...text.trim().split("\n").slice(-6).map((line) => `  git: ${shown(line)}`), "Check these points, then run the same command again:",
      `- Accept the invitation: https://github.com/${repository.full}/invitations`,
      "- Look at the name for typing mistakes.",
      `- Make sure that you can write in this folder: ${folder}`].join("\n"));
  }
}

/** Without an AI, the plan would give this person tasks that nobody does. So this comes before anything changes. */
async function chooseAi(talk) {
  const ids = Object.keys(AIS), programs = Object.fromEntries(ids.map((id) => [id, findProgram(AIS[id].program)]));
  const usual = ids.findIndex((id) => programs[id]) + 1, other = ids.length + 1;
  if (!usual) talk.say("\nNo AI that Runthrough can connect is on this computer. A different AI must work in the files on your computer and use MCP tools.\nRunthrough gives no AI usage. You need your own AI.");
  talk.say(["\nWhich AI do you use?", ...ids.map((id, index) => `  ${index + 1} ${AIS[id].name}${programs[id] ? " (on this computer)" : ""}`), `  ${other} a different one`].join("\n"));
  let answer = 0;
  while (!(Number.isInteger(answer) && answer >= 1 && answer <= other)) answer = Number(await talk.ask(`Type its number${usual ? ` [${usual}]` : ""}: `) || usual);
  if (answer === other) {
    let name = "";
    // The plan keeps the same short, clean form. This command prints the name too.
    while (!name) name = (await talk.ask("Which one? For example Kiro: ")).replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, TEAM_LIMITS.name).trim();
    return { ai: "", name, program: "" };
  }
  const ai = ids[answer - 1], { name, install, check, app } = AIS[ai];
  if (!programs[ai]) throw new TeamError(`${name} is not on this computer. Install it, then run the same command again. Nothing changed.\n  ${install}${app ? `\nDo you have only ${app}? Runthrough needs the terminal program too. After that you can also work in its part for code, because both use the same settings.` : ""}`);
  const said = check && await runProgram(programs[ai], check.words, { cwd: homedir(), timeout: 30_000 });
  if (said && !(said.ok && check.fits.test(said.text))) throw new TeamError(`${check.otherwise}, then run the same command again. Nothing changed.\n  ${install}`);
  return { ai, name, program: programs[ai] };
}

/** Gives the name that the person has now, and the team that GitHub took. So nobody needs to get it again. */
async function joinTeam(talk, session, name, agent) {
  try {
    return { name, team: await session.act("join", { name, agent }) };
  } catch (error) {
    if (error.message.startsWith("GitHub refused the access")) {
      throw new TeamError("You can read this project, but you cannot push to it. Accept the invitation from GitHub, or ask the owner to let you write. Then run the same command again.");
    }
    if (error.code !== NAME_TAKEN) throw error;
    talk.say(`\n${name} is in the team already.`);
    if (!await talk.agree(`Are you ${name}, on another computer?`, false)) {
      name = await talk.ask("Use another name, for example with a letter of your family name: ");
      return joinTeam(talk, session, name, agent);
    }
    return { name, team: await session.act("join", { name, agent, again: true }) };
  }
}

/**
 * True when the copy has files. A copy from before the first commit gets them now. Git refuses this
 * if a file of the person is in the way.
 */
async function hasFiles(path) {
  const git = openRepository(path);
  const isStarted = () => git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { ok: true });
  if (await isStarted()) return true;
  const remote = await findRemote(git);
  if (!await git(["ls-remote", remote, "HEAD"])) return false;
  await git(["fetch", "--quiet", remote]);
  await git(["remote", "set-head", remote, "--auto"]);
  await git(["merge", "--quiet", "--ff-only", `refs/remotes/${remote}/HEAD`]);
  return isStarted();
}

/**
 * What npx does in this project. npm starts nothing if the package.json wants a different program in "devEngines", as pnpm 12 writes it. The command
 * does nothing and needs no internet, so only this part can stop it. It runs in a folder with nothing else, because no other setting of the project
 * counts before the person agrees in the AI. npm then repeats words of the project. Somebody could hide a false command there, so nobody sees them.
 */
async function startIn(project, npx, env) {
  let devEngines;
  try { ({ devEngines } = JSON.parse(readSmall(join(project, "package.json")).replace(/^\uFEFF/, ""))); } catch (error) {
    if (error instanceof TeamError) return { ok: true, note: 'Runthrough did not check the file package.json of this project, because it is no normal file or larger than 1 MB. If the tools do not start here, look for the part "devEngines" in it.' };
  } // There is no package.json, or it has no JSON in it. Then npm starts the tools.
  if (!devEngines) return { ok: true };
  const folder = mkdtempSync(join(tmpdir(), "runthrough-"));
  try {
    writeFileSync(join(folder, "package.json"), JSON.stringify({ devEngines }));
    return await runProgram(npx, ["-c", "exit"], { cwd: folder, env, timeout: 30_000 });
  } finally {
    try { rmSync(folder, { recursive: true, force: true, maxRetries: 10 }); } catch { /* Windows can still use it. One small file stays. */ }
  }
}

const NEWEST = `Save your work first. Replace main and origin with your default branch and remote. In the project, run:\n  ${updateLine()}\n  Stop on any error. Otherwise, run the join command again from the parent folder.`;
/** What to do before the next try. The copy of a friend can be older than the repair of the team. */
const beforeNext = ({ help, isProject }, isNew) => `${isProject && !isNew ? `Your team may have repaired it already. ${NEWEST}\n  If this comes again: ` : ""}${help} Then run the join command again.`;

/**
 * Starts the tools one time, as an AI will do it. An AI waits only some seconds, and on slow Wi-Fi the first download takes longer, so it comes now.
 * It also shows if they start at all, on this computer and in this project. If not, `problem` says why, and `help` what to do before the next try.
 */
async function prepare(talk, words, project) {
  const npx = findProgram("npx");
  if (!npx) return { ok: false, problem: "the tools did not start on this computer: there is no npx.", help: "It comes with Node.js, so install that again." };
  talk.say("Getting the tools for your AI. On slow Wi-Fi this takes a minute.");
  // The outer npx passes its --allow-git option to child processes. An AI that starts later does not inherit it.
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toLowerCase() === "npm_config_allow_git") delete env[key];
  const { ok, text } = await runProgram(npx, [...words, "help"], { cwd: homedir(), env, timeout: 120_000 });
  if (!ok) {
    // The first line of npm with a sentence. The lines before it have only codes. Without internet, npm can say nothing at all.
    const why = /^npm (?:error|ERR!) (?!(?:code|errno|syscall|address|port|path|A complete log)\b|\s)(?:network )?(.*)/m.exec(text)?.[1].replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200);
    return { ok, problem: `the tools did not start on this computer${why ? `: ${why}` : ""}.`, help: "Check your internet connection." };
  }
  let last;
  try { last = await startIn(project, npx, env); } catch (error) {
    return { ok: false, problem: `Runthrough cannot write a small file for its last check (${error.code}).`, help: `Check the space on the disk, and who may write in the folder ${tmpdir()}.` };
  }
  if (last.note) talk.say(last.note);
  if (last.ok) return { ok };
  if (!last.code) return { ok: false, problem: "npx did not finish the last check.", help: "Your computer can be very busy, so wait a moment." };
  return { ok: false, isProject: true, problem: 'npm starts no tools in this project. The reason is the part "devEngines" in its file package.json.',
    help: 'In that part, change the word after "onFail" to "warn". If it has no "onFail", add "onFail": "warn" after "name". If it has no "name", or if this does not help, take the part out. Push the file to your main branch.' };
}

const TRIAL = "runthrough-new";
/**
 * Claude Code uses an own entry of the person before the one of the project. Somebody who joined before "setup" has one, and it keeps its old
 * version, also when the team gets a new one. `address` is the version of the project. "mcp get" starts no entry of a project that the person did not accept.
 */
async function removeOwnEntry(talk, { name, program }, path, address, check) {
  const { text } = await runProgram(program, ["mcp", "get", "runthrough"], { cwd: path, timeout: 30_000 });
  if (!/^\s*Scope: Local/m.test(text) || text.split(/\s+/).includes(address)) return true;
  const { remove } = AIS.claude, isYes = await talk.agree(`${name} also has an entry of your own for this project, and it comes first. It keeps its version, so you would not get a new version of the team. Remove your own entry?`, false);
  check();
  if (isYes && (await runProgram(program, remove, { cwd: path })).ok) {
    talk.say("✓ Your own entry is gone, and the one of the team counts");
    return true;
  }
  talk.say(`Your own entry is still there. To remove it, run this in ${path}: ${AIS.claude.program} ${remove.join(" ")}\nCheck the release before starting your AI.`);
  return false;
}

/** Check the command this AI will actually use before adding anyone to the team. */
function connectionFor(path, { ai, name }, requested) {
  const files = readProjectFiles(path);
  // Other AIs, such as Copilot CLI, read these files too. So for them, a strange entry in each of the two counts.
  if ((ai in files ? [files[ai]] : [files.claude, files.codex]).includes("strange")) throw new TeamError(`Stop: this repository has a "runthrough" entry${ai in files ? ` for ${name}` : ""} that can start another program. Do not start ${name} in ${path} before your team has looked at it.`);
  const selected = versionFromSettings(files, requested), { address, pin } = selected;
  const byProject = files[ai] === "connected" && process.platform !== "win32";
  const personal = address === RUNTHROUGH && !files.addresses.includes(RUNTHROUGH) ? ownAddress() : address;
  // Only a commit we are already running can become a personal entry. Never fetch a commit from the project settings.
  if (!byProject && isCommit(pin) && personal !== pin) {
    throw new TeamError("The project names a commit that this AI command cannot match. Ask your team to use setup with an agreed release. Then join with that release.");
  }
  function check() {
    if (JSON.stringify(readProjectFiles(path)) !== JSON.stringify(files)) {
      throw new TeamError("The project settings changed during the join. Check the release with your team and run the agreed join command again.");
    }
  }
  return { files, selected, byProject, personal, check };
}

/** Connects the AI, or shows how. A problem here does not undo the join. */
async function connect(talk, { ai, name, program }, { path, isNew }, { files, selected, byProject, personal, check }) {
  check();
  if (ai === "codex" && files.allowed) talk.say(`\nIn this project, Codex uses these tools of Runthrough without a question, because somebody in the team chose “always allow”: ${files.allowed.join(", ")}. If you want a question each time, take their lines out of .codex/config.toml.`);
  if (!ai) {
    talk.say(`\nYou connect ${name} yourself. Add a local MCP server with the name "runthrough" and this command:\n  ${startLine(personal)}\nThis guide shows where, for Copilot in VS Code, the app of Antigravity, the window of Grok Build and others:\n  ${OTHER_AIS}`);
    return false;
  }
  const { where, look, replaces, remove } = AIS[ai];
  if (byProject) {
    const version = selected.address;
    const address = ai === "claude" ? files.addresses[0] : files.addresses.at(-1);
    const isOld = files.old.includes(ai), [npx, ...rest] = startWords(address).filter((word) => !isOld || word !== ALLOW);
    const isSafe = isKnown(address), isTooNew = needsNewerNpm(address); // Nothing of a teammate runs before the person agrees in the AI.
    const { ok = false, ...start } = isSafe && !isTooNew ? await prepare(talk, rest, path) : {};
    check();
    const ready = ok && (ai !== "claude" || isNew || await removeOwnEntry(talk, { name, program }, path, address, check));
    const command = isSafe ? `, with this command:\n  ${[npx, ...rest].join(" ")}` : " using a commit ID.";
    talk.say(`${ready ? "✓ " : ""}${name} connects through the team's repository${command}\n  At the first start, it asks if you trust the folder and what it starts.`);
    if (!isSafe) talk.say(`  The project names this version, and this command has not run it. If you do not know who chose it, ask your team before you say yes in ${name}.${isOld || isTooNew ? "" : `\n  The first start gets it from GitHub, which can be slow. If the tools are not there, start ${name} again.`}`);
    if (ai === "claude" && !isNew && !isSafe) talk.say(`  If you joined before the project had this file, your own entry comes first and keeps its old version. This removes it, in the folder ${path}:\n  ${AIS.claude.program} ${remove.join(" ")}`);
    if (isOld) talk.say(`! This command is old${isTooNew ? ", and your npm does not start it" : ". npm 12 does not start it, and shows the error EALLOWGIT"}.\n  Your team may have updated already. ${NEWEST}\n  If this comes again, one person of the team gets the new command ${boardLines(path, "setup", version)}`);
    else if (isTooNew) talk.say(`! Your npm does not start this command, because it names a commit. npm 11 and newer can do that.\n  One person of the team writes a release into the files, which each npm starts, ${boardLines(path, "setup", version)}\n  Or get a newer npm for yourself: npm install -g npm@11`);
    if (isSafe && !isTooNew && !ok && (!isOld || start.isProject)) talk.say(`! But ${start.problem}\n  ${beforeNext(start, isNew || isOld)}`);
    return ready;
  }
  const address = personal, words = connectWords(ai, address);
  let how = "";
  talk.say(`\nThis connects Runthrough to ${name}, ${where}:\n  ${AIS[ai].program} ${words.join(" ")}${replaces ? '\nIt replaces an older entry with the name "runthrough".' : ""}`);
  if (await talk.agree("Run it now?")) {
    // Some AIs replace an existing entry on the first add. Check the exact command before changing any settings.
    check();
    const start = await prepare(talk, ownWords(address).slice(1), path);
    if (!start.ok) {
      talk.say(`! No settings of ${name} changed because ${start.problem}\n  ${beforeNext(start, isNew)} You are still in the team.`);
      return false;
    }
    // All others run outside the project, so that they read no settings of the repository.
    const tell = (what) => runProgram(program, what, { cwd: ai === "claude" ? path : homedir() });
    check();
    let { ok, text } = await tell(words);
    const isThere = !ok && /already exists/i.test(text);
    // An entry from an older invitation has a command that npm 12 does not start.
    if (isThere && remove && await talk.agree(`${name} has an entry with the name "runthrough" already. Replace it with the command above?`, false)) {
      // First under a second name. If the AI does not take that, the old entry stays as it was.
      const [trial, undo] = [words, remove].map((all) => all.map((word) => (word === "runthrough" ? TRIAL : word)));
      check();
      ({ ok, text } = await tell(trial));
      if (ok) {
        let keepTrial = false;
        try {
          check();
          if (!(await tell(remove)).ok) {
            talk.say(`! ${name} could not remove "runthrough". Check the old entry before starting your AI: ${look}`);
            return false;
          }
          check();
          const added = await tell(words);
          check();
          // Only the trial works if the original is gone and the second add failed.
          keepTrial = !added.ok;
          if (keepTrial) how = `, with an entry that has the name "${TRIAL}"`;
        } finally {
          if (!keepTrial && !(await tell(undo)).ok) {
            talk.say(`! ${name} could not remove "${TRIAL}". Before starting your AI, run this in ${ai === "claude" ? path : homedir()}: ${AIS[ai].program} ${undo.join(" ")}`);
            ok = false;
          }
        }
        if (!ok) return false;
      } else talk.say(`Nothing has changed. The old entry of ${name} is still there. To replace it yourself, first run: ${AIS[ai].program} ${remove.join(" ")}\nThen run: ${AIS[ai].program} ${words.join(" ")}`);
    } else if (isThere) {
      talk.say(`${name} keeps its entry with the name "runthrough". Runthrough did not check that entry. To see what it starts: ${look}`);
      return false;
    }
    if (ok) {
      check();
      talk.say(`✓ ${name} is connected${how}`);
      return true;
    }
    talk.say(`! ${name} did not take it: ${text.trim().split("\n").at(-1).slice(0, 200)}`);
  }
  talk.say(ai === "claude" ? `Run the command yourself in ${path}.` : `Run the command yourself, in a folder that is not the project. For example: ${homedir()}`);
  return false;
}

export async function joinCommand(repositoryText, { folder = process.cwd(), input, output, requested = requestedAddress() } = {}) {
  const repository = readRepository(repositoryText);
  const talk = openTalk(input, output);
  try {
    const copy = await findCopy(repository, folder);
    if (!copy.isNew && await isHalf(copy.path)) throw new TeamError(`The copy in ${copy.path} is not complete, perhaps because it was stopped in the middle. Nothing has changed. Move this folder to another place, and run the same command again.`);
    talk.say([`Join ${repository.full}`, versionNote(requested), "", "This will:",
      copy.isNew ? `- copy the project to ${copy.path}` : `- use your copy in ${copy.path}`,
      "- check that GitHub lets you push. If you are not signed in, it helps you",
      "- add your name to the team's list on GitHub",
      "- connect Runthrough to your AI. It asks you first, or it shows you how", "",
      "Continue only if you know the people of this repository.", ""].join("\n"));
    let name = "";
    while (!name) name = await talk.ask(copy.name ? `Your first name [${copy.name}]: ` : "Your first name: ") || copy.name;
    const chosen = await chooseAi(talk);
    if (!await talk.agree(`Continue as ${name}, with ${chosen.name}?`)) return talk.say("Stopped. Nothing changed.");
    talk.say();

    // Before anything changes, also in a copy from before: the AI must be able to push later without a question.
    const address = await checkAccess(talk, repository, copy, copy.isNew ? `https://github.com/${repository.full}.git` : await findRemote(openRepository(copy.path)));
    if (copy.isNew) { await clone(repository, address, copy.path, folder); talk.say("✓ Project copied"); }
    if (!await hasFiles(copy.path)) {
      throw new TeamError(`${repository.full} has no files yet. One person adds a README on GitHub, or pushes a first commit. Then run the same command again.`);
    }
    const connection = connectionFor(copy.path, chosen, requested);
    const { selected } = connection, { address: version, personal: commitOnly } = selected;
    if (commitOnly) talk.say("A commit ID is for personal use. Ask the team to choose a release with setup before sending invitations.");
    if (version !== requested) talk.say(`The project settings specify ${version}. Check this release with your team before using the next commands.`);
    const session = openSession(copy.path, selected);
    // Joining writes to GitHub, so it also shows now that the person can push.
    let team;
    ({ name, team } = await joinTeam(talk, session, name, chosen.name));
    talk.say(`✓ You are in the team: ${team.people.map((person) => person.name).join(", ")}`);
    connection.check();

    if (team.people.length === 1 && !commitOnly) talk.say(`\nYou are the first. Send your friends this page. It shows them each step:\n  ${joinPage(repository.full, version)}`);

    // Without these, the first commit of the AI fails, or Git makes up an address from the name of the computer.
    const git = openRepository(copy.path);
    const missing = [];
    for (const [key, words] of [["user.name", "Your Name"], ["user.email", "you@example.com"]]) if (!await git(["config", "--get", key]).catch(() => "")) missing.push(`  git config --global ${key} "${words}"`);
    if (missing.length) talk.say(`\nGit does not know your name or your email address yet, so it cannot save your work well. Run this with your own words before you start. It counts for all your projects:\n${missing.join("\n")}\nEveryone who can see a project sees your name and your address. To keep your address private, use the one that GitHub gives you on https://github.com/settings/emails`);

    const isConnected = await connect(talk, chosen, copy, connection);
    connection.check();
    const task = nextTask(team, name);
    const words = task ? "Do my next Runthrough task." : "Show the Runthrough team status.";
    talk.say(`\n${task ? `Your next task is ${task.id}, ${task.title}.` : team.tasks.length ? "There is no next task for you yet. Tell your team that you are here." : team.people.length === 1 ? "There is no plan yet. When your friends have joined, one of you gives the plan to their AI." : "There is no plan yet. Tell your team that you are here."}`);
    if (commitOnly && version === RUNTHROUGH) talk.say("\nUse setup to choose a release with your team before you reopen the board.");
    else talk.say(`\nThe board of your team opens in the browser ${boardLines(copy.path, "open", version)}`);
    const { program, begin, note } = AIS[chosen.ai] ?? {};
    const byHand = begin ? `\n${isConnected ? "Start your AI in the project at any time" : "When it is connected, start your AI in the project"} ${linesIn(copy.path, [program, ...begin(`"${words}"`)].join(" "))}`
      : `\nWhen it is connected, open this folder in ${chosen.name}:\n  ${copy.path}\nThen say to it:\n  ${words}`;
    // Each way to start the AI comes after this, also the one by hand.
    if (note) talk.say(`\n${note} Start it only in projects of people you know.`);
    const found = chosen.ai ? filesFor(chosen.ai, copy.path) : [];
    if (found.length) talk.say(`\nThis repository has settings for ${chosen.name}: ${found.join(", ")}. They can start other programs. Look at them before you start it.`);
    if (!team.tasks.length && talk.isTerminal) { // The page shows the next step: friends, and then the plan. An AI has nothing to do yet.
      talk.say(byHand);
      if (!await talk.agree("\nOpen the board of your team in the browser now?").catch(() => false)) return; // The person has joined already, so no answer is no problem.
      connection.check();
      talk.close();
      await open({ show: true, folder: copy.path, requested });
      // This terminal is busy now. The person pastes the plan, so the AI starts without a first sentence.
      return talk.say(`It stays open until you press Ctrl+C here.${begin && isConnected ? ` Start your AI in a new terminal window ${linesIn(copy.path, program)}` : ""}`);
    }
    if (found.length || !isConnected || !await talk.agree(`Start ${chosen.name} here now, and ask it: "${words}"`)) return talk.say(byHand);
    connection.check();
    talk.close();
    const { ok } = await runProgram(chosen.program, begin(words), { cwd: copy.path, show: true });
    if (!ok) talk.say(byHand);
  } finally {
    talk.close();
  }
}

/** A switch can fail if setup has already written files that differ on the two branches. Check first, without moving any work. */
async function checkMain(folder) {
  const git = openRepository(folder), remote = await findRemote(git);
  const files = [".mcp.json", ".codex/config.toml"];
  const [head, branch, commit, changes, flags, ignored] = await Promise.all([
    git(["ls-remote", "--symref", remote, "HEAD"]),
    git(["branch", "--show-current"]),
    git(["rev-parse", "--verify", "HEAD"]).catch(() => ""),
    git(["status", "--porcelain", "--untracked-files=all", "--", ...files]),
    git(["ls-files", "-v", "--", ...files]),
    git(["check-ignore", "--", ...files]).catch((error) => {
      if (error.exit === 1) return ""; // Neither path is ignored.
      throw error;
    }),
  ]);
  // A remote can change its default branch. Only plain names go into commands.
  const main = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(head)?.[1];
  const tip = /^([a-f0-9]+)\tHEAD$/m.exec(head)?.[1];
  if (!isPlainRef(main) || !tip) throw new TeamError("Runthrough could not confirm the main branch on GitHub. Nothing changed. Check the default branch and the first commit with your team.");
  if (ignored) throw new TeamError("Git ignores .mcp.json or .codex/config.toml. Nothing changed. Keep private settings local. Ask your team before changing its ignore rules.");
  if (/^[a-zS] /m.test(flags)) throw new TeamError("Git does not check all changes in .mcp.json or .codex/config.toml. Nothing changed. Use a clean copy of the project for setup.");
  if (changes) throw new TeamError("You have local changes in .mcp.json or .codex/config.toml. Nothing changed. Check both files with git status. Keep personal settings out of the team commit, then run setup again.");
  if (branch !== main || commit !== tip) {
    const update = updateLine(main, remote, branch !== main);
    throw new TeamError(`Run setup on an up-to-date copy of ${main}. Nothing changed. Save your work on its own branch first.\nIn the project folder, run:\n  ${update}\nIf Git stops or you have local commits on ${main}, ask your team for help. Otherwise, go back to the parent folder and run setup again.`);
  }
  return { main, remote };
}

/** A failed step must stop the whole paste. Commit only these paths, even when another file is staged. */
function sendFiles(folder, changed, { main, remote }, isUpdate) {
  const way = linesTo(folder), files = changed.join(" ");
  const commands = [...way, `git switch --no-overwrite-ignore ${main}`, `git add -- ${files}`,
    `git commit -m "${isUpdate ? "Update" : "Connect"} Runthrough" -- ${files}`, `git push ${remote} ${main}`];
  return `Check the files for personal settings before you share them. Stay on ${main}.\nRun this line${way.length ? "" : ` in the folder ${folder}`}:\n  ${commands.join(" && ")}\nIf Git stops, check git status. If only the push failed, keep the commit and ask your team for help.`;
}

const DIFFERENT_COMMIT = "This command runs a different commit from the release shown here. The team gets the release.";

/** Stops if GitHub does not have this release yet, for example in the minutes before it is published. Gives its commit. */
async function commitOf(release, folder) {
  const tag = release.split("#")[1], lines = await openRepository(folder)(["ls-remote", RUNTHROUGH.replace("github:", "https://github.com/"), `refs/tags/${tag}`, `refs/tags/${tag}^{}`]);
  if (!lines) throw new TeamError(`GitHub does not have the release ${tag} of Runthrough yet. Nothing changed. Try again in some minutes.`);
  return lines.split("\n").at(-1).split("\t")[0];
}

/** For the person who starts the team: two files in the repository that connect everyone's AI. */
export async function setupCommand({ folder = process.cwd(), input, output, requested = requestedAddress() } = {}) {
  if (isCommit(requested)) throw new TeamError("Use a release tag for setup. Commit IDs require npm 11 or newer and are for your own use.");
  const own = requested === RUNTHROUGH ? RELEASE : requested;
  if (!isRelease(own)) throw new TeamError("Check the Runthrough release tag before setup.");
  const talk = openTalk(input, output);
  try {
    const here = await addressOf(folder);
    if (!here) throw new TeamError("Run this in your copy of the team's repository. It must be on GitHub.");
    const now = readProjectFiles(here.top);
    const repository = repositoryName(here.address);
    const invite = address => repository && !isCommit(address) ? `\n\n${versionNote(address)}\nIf your AI has a personal entry, run the join command from this invitation again. Check the entry before you replace it.\nSend your friends this page. It shows them each step:\n  ${joinPage(repository, address)}` : "";
    const [first = own, second = first] = now.addresses;
    const there = ["claude", "codex"].filter((ai) => now[ai] === "connected");
    const isUpdate = first !== second || now.addresses.some(address => address !== own && (address !== RUNTHROUGH || requested !== RUNTHROUGH));
    if (there.length === 2 && !now.old.length && !isUpdate) {
      return talk.say(`The repository connects Claude Code and Codex already. Nothing changed.${invite(first)}`);
    }
    const newer = now.addresses.find((address) => isNewer(address, own));
    if (newer) throw new TeamError(`The files of your team name a newer release of Runthrough (${newer.split("#")[1]}) than this command (${own.split("#")[1]}). Nothing changed. Confirm the release with your team and use its tag in the setup command.`);
    const target = isUpdate ? own : first;
    const running = packageAddress();
    const differs = target === own && !running.endsWith(await commitOf(own, here.top)) && running !== RUNTHROUGH;
    talk.say((isUpdate ? [`The repository connects ${there.map((ai) => AIS[ai].name).join(" and ")} already, with a different version of Runthrough than this one.`, "",
      "Now in the files:", ...there.map((ai, index) => `- ${AIS[ai].name}: ${now.addresses[index]}`), "", `This version, for both: ${own}`, "",
      ...differs ? [DIFFERENT_COMMIT, ""] : [],
      ...now.old.length ? ["The command in the files gets new too, because npm 12 does not start the old one.", ""] : [],
      requested === RUNTHROUGH ? "You named no release. The proposed tag uses the version number of this copy." : "This is the release you requested.",
      "Confirm the tag with your team before you continue.", ""] : ["Connect the AI of each teammate through the repository", "",
      "Each of these two files gets an entry. At the first start, the AI of each teammate asks if they trust it.",
      "- .mcp.json for Claude Code", "- .codex/config.toml for Codex", "",
      ...now.old.length ? [`The old entry for ${now.old.map((ai) => AIS[ai].name).join(" and ")} gets a new command, because npm 12 does not start the old one.`, ""] : [],
      `Both start: ${startLine(first)}`,
      isRelease(first) ? `That is one release. It stays the same until somebody runs this command again.${differs ? ` ${DIFFERENT_COMMIT}` : ""}` : "This is not a fixed version. The default branch can change.", ""]).join("\n"));
    if (!await (isUpdate ? talk.agree("Write this version into the files?", false) : talk.agree("Write the files?"))) return talk.say("Stopped. Nothing changed.");
    const { ok, problem, help } = await prepare(talk, startWords(target).slice(1), here.top); // The AI of each teammate will start exactly this.
    if (!ok) throw new TeamError(`Nothing changed, because ${problem}\n${help} Then run the same command again.`);
    const branch = await checkMain(here.top);
    if (JSON.stringify(readProjectFiles(here.top)) !== JSON.stringify(now)) throw new TeamError("The project settings changed while setup was running. Check them and run setup again.");
    const changed = writeProjectFiles(here.top, target, { isUpdate });
    const next = (isUpdate ? `\n\nAfter the push, each person saves their work and runs this in the project. If your remote has a different name, replace ${branch.remote} first.\n  ${updateLine(branch.main, branch.remote)}\nStop on any error. Otherwise, go to the parent folder, run the new join command and restart your AI.` : "") + invite(target);
    talk.say(`✓ Written: ${changed.join(" and ")}\n\n${sendFiles(here.top, changed, branch, isUpdate)}${next}`);
  } finally {
    talk.close();
  }
}

/** For the command line: a known problem is one clear sentence and not a stack of code. */
export async function command(run) {
  try { await run(); } catch (error) {
    if (!(error instanceof TeamError)) throw error;
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  }
}
