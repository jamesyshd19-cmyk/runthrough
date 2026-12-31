// One person, in one repository: joins the rules in src/team.js to Git.
// The assistant's tools and the page on this computer both use it, so they always agree.
import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import {
  TeamError, addTask, checkBranch, checkName, checkTaskChoice, findPerson, findTask, finish, hand, isAllMerged, isFileOf, join, leave, list, nextTask, isPackageFile, numbersOf, packagesOfOthers, release, removeTask, reopen, say, setDue, setPlan, start, startersOf, strayFiles, under, waitsFor,
} from "../../src/team.js";
import { folderWord, linesTo, teamVersion } from "./connect.mjs";
import { findRemote, openBranches, openProject, openRepository, repositoryOf } from "./git.mjs";

const ME = "runthrough.me";

/** A time as people in the team read it, with the difference to UTC, for example "2026-12-25 14:00 (UTC-05:00)". */
function clock(at) {
  const ahead = -new Date(at).getTimezoneOffset(), two = (number) => String(number).padStart(2, "0"), far = Math.abs(ahead);
  return `${new Date(at + ahead * 60_000).toISOString().slice(0, 16).replace("T", " ")} (UTC${ahead < 0 ? "-" : "+"}${two(Math.floor(far / 60))}:${two(far % 60)})`;
}

export function openSession(folder = process.cwd(), version = teamVersion(folder)) {
  function checkVersion() {
    try {
      const current = teamVersion(folder, version.requested);
      if (current.pin !== version.pin || current.address !== version.address) {
        throw new TeamError("The project's Runthrough version changed. Copy your drafts and reopen the board with the team's command. Restart your AI.");
      }
    } catch (error) {
      if (error instanceof TeamError) error.code = "VERSION_CHANGED";
      throw error;
    }
  }
  const git = openRepository(folder);
  const project = openProject(git, checkVersion);
  const branches = openBranches(git);

  // The name stays in this copy of the repository, in its own Git settings.
  const who = () => git(["config", "--local", "--default", "", "--get", ME]);
  async function me() {
    const name = await who();
    if (!name) throw new TeamError("Join the team first. Say who you are, for example Maya.");
    return name;
  }
  let folderName;
  const nameOfFolder = async () => folderName ??= folderWord(basename(await git(["rev-parse", "--show-toplevel"])));
  const theTeam = (team) => team ?? (() => { throw new TeamError("This repository has no team yet. The first person joins, then the others."); })();

  /**
   * True when GitHub has no commit to start from. This computer mostly knows the answer, so it asks GitHub
   * only when it does not. After the first commit it never asks again.
   */
  let hasFiles = false;
  async function isEmpty() {
    if (hasFiles) return false;
    const remote = await findRemote(git);
    const isKnown = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/HEAD^{commit}`], { ok: true });
    // A missing default does not mean the repository has no branches.
    const branches = isKnown || await git(["ls-remote", remote, "refs/heads/*"]).catch(() => null);
    hasFiles = Boolean(branches);
    return branches === ""; // No answer is not the same as no files.
  }

  /**
   * The newest project, and a look at all branches on GitHub at the same time, because each question can take seconds on slow Wi-Fi.
   * An error of the look comes only when somebody uses it, so the rules give their reason first.
   */
  async function both() {
    const look = branches.look();
    const [team] = await Promise.all([project.read(), look.catch(() => {})]);
    return { team, look };
  }

  /** The same, but it leaves the branches alone until the team needs them. A copy that knows the branch of a task needs them from the start. */
  let needsBranches;
  const readAll = async () => ((needsBranches ??= await branches.knowsTasks()) ? both() : { team: await project.read() });

  /** All that the board needs. `maxAge` allows an older answer about merges. `merged` has the finished tasks whose work is in the main branch, and `newer` the ones that would be there too, but with newer work on the branch. `inside` has the open ones that come with the branch of another open task. `pushed` has the time of the last own commit on GitHub for tasks in work, if this copy knows the branches. `found` is a look at the branches from a moment ago, from the same action. `empty` is true when nobody can start yet. `folder` is the name of this copy for a command, and it can be different from the name on GitHub. */
  async function view(known, { maxAge = 0, found } = {}) {
    // A page asks all the time, and mostly nothing is new. So its question to GitHub stays small.
    const { team, look } = known || maxAge ? { team: known ?? await project.read({ isNew: false }), look: found } : await readAll();
    const name = await who();
    const remote = await findRemote(git), address = await git(["remote", "get-url", remote]);
    const isMember = Boolean(team?.people.some((person) => person.name === name));
    const [{ merged, newer, inside, pushed }, empty, inThisFolder] = await Promise.all([mergedTasks(team, { maxAge, found: look }), isEmpty(), nameOfFolder()]);
    return {
      me: isMember ? name : "", repository: repositoryOf(address), folder: inThisFolder || null, team,
      merged, newer, inside, pushed, empty, main: team && isAllMerged(team, merged) ? await branches.mainName() : "",
      waits: Object.fromEntries((team?.tasks ?? []).map((task) => [task.id, waitsFor(team, task)]).filter(([, needs]) => needs.length)),
      next: team && isMember ? nextTask(team, name)?.id ?? "" : "",
      checkedAt: Date.now(),
    };
  }

  const finished = (team) => (team?.tasks ?? []).filter((task) => task.state === "done" && task.commit);

  /** The commits of these tasks that are in the main branch, also inside the work of another task, and the look at GitHub that says it. */
  async function lookFor(tasks, options) {
    needsBranches = true;
    const seen = await branches.merged(tasks, options), isIn = ({ commit }) => seen.commits.has(commit);
    return { seen, commits: [...seen.commits, ...await branches.within(tasks.filter((task) => !isIn(task)), tasks.filter(isIn))] };
  }
  // [] means we checked and none are merged. With no default branch to compare against, we cannot tell.
  async function mergedOf(tasks, options) {
    if (!tasks.length) return [];
    const { commits, seen } = await lookFor(tasks, options);
    return seen.tip ? commits : null;
  }
  const mergedCommits = (team, options) => mergedOf(finished(team), options);

  async function mergedTasks(team, options) {
    const all = finished(team);
    // Without finished work or work that goes on, no branch says anything, and this is no reason to ask GitHub.
    if (!all.length && !team?.tasks.some((task) => task.state === "doing" && task.branch)) return { merged: [], newer: [], inside: [], pushed: {} };
    const { commits, seen } = await lookFor(all, options), isIn = (task) => commits.includes(task.commit);
    // No main branch to compare with. An empty list would say we know none of the finished work is merged.
    if (!seen.tip) return { merged: all.length ? undefined : [], newer: [], inside: [], pushed: {} };
    const newer = await branches.newer(all.filter(isIn), seen), merged = all.filter((task) => isIn(task) && !newer.includes(task));
    const inside = await branches.inside(all.filter((task) => !merged.includes(task)), seen);
    const doing = team.tasks.filter((task) => task.state === "doing"), times = await branches.lastPush(doing, seen, all.map((task) => task.commit));
    // Work from before the start, for example of the person who had the task first, is no sign that this one goes on. Git knows only whole seconds.
    const pushed = Object.fromEntries(doing.filter(({ id }) => id in times).map(({ id, startedAt }) => [id, times[id] + 1000 > startedAt ? times[id] : 0]));
    return { pushed, ...Object.fromEntries(Object.entries({ merged, newer, inside }).map(([name, tasks]) => [name, tasks.map(({ id }) => id)])) };
  }

  async function mergedNow() {
    await me();
    const { team, look } = await readAll();
    return mergedCommits(theTeam(team), { found: look });
  }

  /** The division that a plan would give now, with a code for exactly this division in exactly this team and its present plan. */
  function dividePlan(team, plan) {
    const next = setDue(setPlan(theTeam(team), plan), plan.dueAt ?? team.dueAt, Date.now());
    const code = createHash("sha256").update(JSON.stringify([team.tasks, team.dueAt, next.planned, next.people.map((person) => person.name), next.name, next.goal, next.tasks, next.dueAt])).digest("hex").slice(0, 8);
    const renamed = numbersOf(plan.tasks).map((was, index) => [was, next.tasks[index].id]).filter(([was, id]) => was !== id);
    return { team: next, code, replaces: theTeam(team).tasks.length, old: team.tasks.filter((task) => task.branch), renamed };
  }

  /** Saves a plan only if it is the division that the person saw. Someone else can have saved a plan in the meantime. */
  async function savePlan(plan, code) {
    const from = await me(), at = Date.now();
    const before = (await project.read())?.tasks.filter((task) => task.branch) ?? [];
    const onGitHub = await branches.pushed(before.map((task) => task.branch)), merged = await mergedOf(before.filter((task) => task.commit)); // Also of a task that somebody opened again.
    return project.update((team) => {
      const now = dividePlan(team, plan);
      if (now.code !== code) throw new TeamError("This is not the division that the user agreed to. The team or the plan changed. Call plan_work without division, and show the new division to the user.");
      const told = tellDue(team, now.team, from, at);
      if (!now.old.length) return told;
      // A message has a limit, so a long list goes into more than one. No branch may get lost.
      const isThere = (task) => onGitHub.includes(task.branch), isIn = (task) => merged?.includes(task.commit), gone = now.old.filter((task) => !isThere(task));
      const parts = (start, tasks) => Array.from({ length: Math.ceil(tasks.length / 10) }, (_, index) => `${start} ${tasks.slice(index * 10, index * 10 + 10).map((task) => `${task.branch} (${task.id}, ${task.owner})`).join(", ")}.`);
      return [
        "The team has a new plan. The old tasks are not on the board any more. Do not work on them.",
        ...parts("These old branches stay on GitHub:", now.old.filter(isThere)),
        ...parts("These old branches are gone, but their finished work is in the main branch:", gone.filter(isIn)),
        ...parts(merged === null
          ? "These old branches are gone from GitHub. Runthrough cannot confirm the default branch. Check it for this work:"
          : "These old branches are gone from GitHub, and Runthrough does not see their finished work in the main branch. Look there first. If it is missing, ask that person to push the branch again:", gone.filter((task) => task.commit && !isIn(task))),
        ...parts("These old branches are not on GitHub. If there is work on them, it is only on the computer of that person:", gone.filter((task) => !task.commit)),
      ].reduce((all, text) => say(all, { from, text }, at), told);
    }, "Plan the work");
  }

  /** Tells the people of a task what somebody else did with it. Otherwise their AI only sees that it changed, and not why. */
  const tell = (team, from, people, task, text, at) => [...new Set(people)].filter((to) => to && to !== from && team.people.some((person) => person.name === to))
    .reduce((all, to) => say(all, { from, to, task, text }, at), team);

  /** A new deadline goes to everyone as a message too. An older Runthrough removes the deadline when it saves, but it keeps the messages. */
  const tellDue = (old, team, from, at) => (team.dueAt === old.dueAt ? team
    : say(team, { from, text: team.dueAt ? `The project is due on ${clock(team.dueAt)}.` : "The project has no deadline any more." }, at));

  /** Read this copy's name once per send. Git runs the rule synchronously on each attempt, with the team for that attempt. */
  async function writeAsMe({ fromPage, reviewedBy }, rule, why) {
    if (fromPage && (typeof reviewedBy !== "string" || !reviewedBy)) {
      throw new TeamError("This page did not send your name. Copy your draft, then reload the page and check your name.", "WRITER_CHANGED");
    }
    const from = fromPage ? await who() : await me(), now = Date.now();
    return project.update((old) => {
      const team = theTeam(old);
      // A shared file can list two spellings that a typed name would match. The message must keep the chosen one.
      if (fromPage && (reviewedBy !== from || !team.people.some(person => person.name === from) || findPerson(team, from).name !== from)) {
        throw new TeamError("Your name on this board changed. Nothing was saved. Select “Check now” and confirm your name.", "WRITER_CHANGED");
      }
      return rule(team, from, now);
    }, why);
  }

  const recipientChanged = () => new TeamError("Message not sent. Check the team and choose one person, Everyone or Decision for all.", "RECIPIENT_CHANGED");

  /** For a person who worked on this task and lost it. Their last work can still be only on their computer. */
  const SAVE_IT = (id) => `If you have work on ${id} that is not on GitHub, save it now: open the Build page, and then ${id} on it. It shows how, also without an AI.`;

  const actions = {
    /** `again` is true only when the person says that they are in the team already, on another computer. */
    async join({ name, agent, again = false }) {
      const before = await who();
      const team = await project.update((old) => {
        checkName(old, name, { before, again });
        return join(old, { name, agent });
      }, "Join the team");
      const known = findPerson(team, name).name;
      await git(["config", "--local", ME, known]);
      return team;
    },
    /** The new owner hears it, because Runthrough chooses a person when the task names nobody. */
    async add({ task }) {
      const merged = await mergedNow(), from = await me(), at = Date.now();
      return project.update((old) => {
        const next = addTask(theTeam(old), task, merged), { id, owner, title } = next.tasks.at(-1);
        return tell(next, from, [owner], id, `You have a new task, ${id}: ${title}.`, at);
      }, "Add a task");
    },
    async remove(choice) {
      const { task } = choice;
      const from = await me(), at = Date.now();
      return project.update((old) => {
        checkTaskChoice(theTeam(old), from, choice);
        const { id, title, owner } = findTask(theTeam(old), task);
        return tell(removeTask(old, id), from, [owner], "", `I removed your task ${id}: ${title}.`, at); // No number with it, because the task is gone.
      }, "Remove a task");
    },
    /**
     * `task` is one number, or a list of tasks that move in one step. `stopped` is true only when a person says that the work on a
     * started task stopped, for example because an AI has no usage left. In a list, `stopped` has the numbers of these tasks.
     */
    async hand(choice) {
      const { task, to, note = "", stopped = false } = choice;
      const merged = await mergedNow(), from = await me(), at = Date.now();
      return project.update((old) => {
        checkTaskChoice(theTeam(old), from, choice);
        const tasks = [...new Set([task].flat().map((id) => findTask(theTeam(old), id)))], ids = tasks.map(({ id }) => id);
        const halted = tasks.filter(({ id }) => stopped === true || [stopped].flat().includes(id));
        const next = hand(halted.reduce((team, { id }) => release(team, id, note), old), ids, to, merged, note), now = findPerson(next, to).name;
        const isOne = ids.length === 1, about = isOne ? ids[0] : "";
        const told = [...new Set(tasks.map(({ owner }) => owner))].reduce((team, owner) => {
          const theirs = tasks.filter((item) => item.owner === owner).map(({ id }) => id), begun = tasks.filter((item) => item.owner === owner && item.branch && item.starters.includes(owner)).map(({ id }) => id);
          return tell(team, from, [owner], about, `${now} has ${list(theirs)} now. Do not work on ${theirs.length === 1 ? "it" : "them"} any more.${note && ` ${note}`}${begun.length ? `\n${SAVE_IT(list(begun))}` : ""}`, at);
        }, next);
        return tell(told, from, [now], about, `You have ${list(ids)} now${isOne ? `: ${tasks[0].title}` : ""}. ${halted.map(({ id, owner }) => `${owner} started ${isOne ? "it" : id}. `).join("")}${note}`, at);
      }, "Hand a task over");
    },
    async leave({ name }) {
      const from = await me(), at = Date.now();
      return project.update((old) => {
        const gone = findPerson(theTeam(old), name).name, next = leave(old, gone);
        return gone === from ? next : say(next, { from, text: `I took ${gone} out of the team.` }, at); // For everyone, because a person who is out gets no message.
      }, "Take a person out");
    },
    async release(choice) {
      const { task, note = "" } = choice;
      const from = await me(), at = Date.now();
      return project.update((old) => {
        checkTaskChoice(theTeam(old), from, choice);
        const { id, owner } = findTask(theTeam(old), task);
        return tell(release(old, id, note), from, [owner], id, `${id} is not in progress any more.${note && ` ${note}`}\n${SAVE_IT(id)}`, at);
      }, "Put a task back");
    },
    async reopen(choice) {
      const { task, note = "" } = choice;
      const merged = await mergedNow(), from = await me(), at = Date.now();
      return project.update((old) => {
        checkTaskChoice(theTeam(old), from, choice);
        const { id, owner } = findTask(theTeam(old), task);
        return tell(reopen(old, id, note, merged), from, [owner], id, `${id} is open again. ${note}`, at);
      }, "Open a task again");
    },
    /** `at` is a time in milliseconds, and 0 takes the deadline away. */
    due(choice) {
      const { at, seenDue } = choice;
      return writeAsMe(choice, (old, from, now) => {
        const next = setDue(old, at, now, seenDue);
        return next === old ? old : tellDue(old, next, from, now);
      }, "Set the deadline");
    },
    say(choice) {
      const { to, text, task, decision = false } = choice;
      return writeAsMe(choice, (team, from, now) => {
        if (choice.fromPage) {
          const addressed = decision === false && (to === "" || team.people.some(person => person.name === to));
          const teamDecision = decision === true && to === undefined;
          if (!addressed && !teamDecision) throw recipientChanged();
        }
        const next = say(team, { from, to, text, task, decision }, now);
        // A typed name could match a different spelling or even mean the whole team.
        if (choice.fromPage && to && next.messages.at(-1).to !== to) throw recipientChanged();
        return next;
      }, "Send a message");
    },
  };

  /** The people who worked on a task before its owner. Anyone can write the shared plan, so only names of the team count. */
  const earlier = (team, task) => [...new Set(startersOf(task).filter((name) => name !== task.owner).map((name) => team.people.some((person) => person.name === name) ? name : "another person"))];

  /**
   * Takes a task for this person. Gives the Git commands for the right starting point. If another person started the task and
   * GitHub has no work of it, nobody takes it (`stopped`) before a person decides to begin again (`beginAgain`).
   */
  async function startTask(id, { beginAgain = false } = {}) {
    const name = await me();
    const { team: read, look } = await both(), old = theTeam(read);
    const next = nextTask(old, name);
    const wanted = id ? findTask(old, id).id : next?.id;
    if (!wanted) return { team: old, task: null, commands: [], push: "", again: false, before: [] };
    const again = findTask(old, wanted).state === "doing" && findTask(old, wanted).owner === findPerson(old, name).name;
    // One ID for this start, including every Git retry. Resuming work keeps its ID.
    const now = Date.now(), workId = again ? undefined : randomUUID();
    const planned = again ? old : start(old, name, wanted, now, workId);
    checkBranch(planned, wanted);
    // Check the repository too, so that a task is not taken when the work cannot start.
    const { there } = await branches.check(findTask(planned, wanted), look);
    const known = findTask(old, wanted);
    // A finished task that opened again can have no branch any more, because its work is in the main branch.
    if (!again && !beginAgain && !known.commit && earlier(old, known).length && !there.has(known.branch)) {
      const ready = old.tasks.filter((task) => task.id !== wanted && task.state === "todo" && task.owner === known.owner && !waitsFor(old, task).length).map((task) => task.id);
      return { team: old, task: known, stopped: true, ready, before: earlier(old, known), commands: [], push: "", again };
    }
    const team = again ? old : await project.update((current) => {
      const next = start(theTeam(current), name, wanted, now, workId);
      // Another person can start the task and put it back after the look above. Then their work can be missing too.
      const latest = findTask(current, wanted);
      if (latest.workId !== known.workId || startersOf(latest).join() !== startersOf(known).join()) throw new TeamError(`Somebody worked on ${wanted} at this moment. Look at team_status, then try again.`);
      return next;
    }, `Start ${wanted}`);
    const task = findTask(team, wanted);
    const commands = await branches.startCommands(task, under(team, wanted), finished(team), look);
    const packages = packagesOfOthers(team, wanted, await branches.filesNamed(isPackageFile), await mergedCommits(team, { found: look }));
    return { team, task, again, before: earlier(team, task), packages, ...commands };
  }

  /**
   * Looks at the shared project until `isIt` is true for it, for at most `limit` milliseconds. It ends at once when `signal` says so.
   * Bad Wi-Fi does not end it. `team` is the last project that it got, and `problem` says why the last look gave none.
   */
  async function waitUntil(isIt, { every, limit, signal }) {
    const stop = new AbortController(), end = () => stop.abort(), timer = setTimeout(end, limit);
    signal?.addEventListener("abort", end);
    if (signal?.aborted) end();
    let team = null, problem = "";
    try {
      while (!stop.signal.aborted) {
        const answer = await project.read({ signal: stop.signal }).then((found) => ({ found }), (error) => ({ error }));
        if (stop.signal.aborted) break;
        if (answer.error && !(answer.error instanceof TeamError)) throw answer.error;
        problem = answer.error?.message ?? "";
        if (!problem) {
          team = theTeam(answer.found);
          if (isIt(team)) return { team, isIt: true, problem };
        }
        await pause(every, undefined, { signal: stop.signal }).catch(() => {});
      }
      return { team, isIt: false, problem };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
    }
  }

  /** Marks a task as done, after a look at what its branch on GitHub really changed. `look` is this look, for the board after it: the end of a task changes no branch. */
  async function finishTask({ task: id, note, checked, withoutCode = false, unsaved_ok: unsavedOk = false }) {
    const name = await me();
    const { team: read, look } = await both(), old = theTeam(read);
    const wanted = id ? findTask(old, id).id : old.tasks.find((task) => task.state === "doing" && task.owner === findPerson(old, name).name)?.id;
    if (!wanted) throw new TeamError("You have no task in progress. Start one first. If you worked on one, somebody may have put it back: look at team_status.");
    const task = findTask(old, wanted);
    // Someone else's task, or one that nobody started, gets the clear answer of the rule before a look at Git.
    finish(old, name, wanted, {}, 0);
    const work = await branches[withoutCode ? "noWork" : "pushedWork"](task, under(old, wanted), finished(old), { found: look, unsavedOk, others: old.tasks.filter((other) => other !== task) });
    const now = Date.now();
    const merged = await mergedCommits(old, { found: look });
    const team = await project.update((current) => {
      const next = finish(theTeam(current), name, wanted, { note, checked, changed: work.files, commit: work.commit, merged, seen: old }, now);
      // The people whose work waited for this hear it from their own AI.
      const waiting = new Set(next.tasks.filter((item) => item.needs.includes(wanted) && item.owner !== task.owner).map((item) => item.owner));
      return [...waiting].reduce((all, to) => say(all, { from: name, to, task: wanted, text: `${wanted} is done. ${note ?? ""}` }, now), next);
    }, `Finish ${wanted}`, work.commit);
    const { others, unplanned } = strayFiles(team, wanted, work.files, merged);
    return { team, task: findTask(team, wanted), link: work.link, others, unplanned, open: work.open, absent: work.absent ?? [], look };
  }

  /**
   * Is the work on this task safe on GitHub? The page asks only when a person opens the task. `isMine` is true when
   * this folder can have work for it. Then `commands` save what the next person would not get.
   */
  async function work(id) {
    const name = await me();
    const team = theTeam(await project.read());
    const task = findTask(team, id);
    if (task.state === "done" || !task.branch) return { isMine: false, isThere: false, isSafe: true, commands: [] };
    checkBranch(team, id);
    // After a hand-over, the open files of the first person still count, until that person works on another task.
    const isBusy = team.tasks.some((other) => other !== task && other.state === "doing" && other.owner === name);
    const isMine = (task.state === "doing" && task.owner === name) || (task.starters.includes(name) && !isBusy);
    const now = team.tasks.find((other) => other.state === "doing" && other.owner === name);
    const merged = await mergedCommits(team, { maxAge: 60_000 });
    const found = await branches.unsaved(task, {
      isMine, finished: finished(team),
      isOwn: (file) => isFileOf(task, file),
      foreign: (files) => strayFiles(team, id, files, merged).taken,
      // This person works on another task now. Open files of this one get no lines, but nobody may lose them from view.
      left: (files) => (isBusy && task.starters.includes(name) ? files.filter((file) => isFileOf(task, file) && !isFileOf(now, file)) : []),
    });
    if (!found.commands.length) return found;
    const way = linesTo(folder); // The terminal of the person is mostly in another folder.
    return { ...found, folder: way.length ? "" : folder, commands: [...way, ...found.commands] };
  }

  return {
    me, view, work, onlyHere: branches.onlyHere, startTask, finishTask, savePlan, waitUntil, checkVersion,
    async previewPlan(plan) {
      await me();
      const { team: read, look } = await both(), team = theTeam(read);
      const next = dividePlan(team, plan), merged = await mergedOf(next.old.filter((task) => task.commit), { found: look });
      // If GitHub does not answer, nobody knows, so there is no warning.
      const names = await isEmpty() ? [] : await branches.check(null, look).then(() => branches.filesNamed((file) => file === ".gitignore" || isPackageFile(file))).catch(() => null);
      const hasIgnore = !names || names.includes(".gitignore"), hasPackages = !names || names.some(isPackageFile);
      const unmerged = merged === null ? null : next.old.filter((task) => task.commit && !merged.includes(task.commit));
      return { ...next, hasIgnore, hasPackages, unmerged };
    },
    read: () => project.read(),
    update: project.update,
    async act(action, values) {
      if (!Object.hasOwn(actions, action)) throw new TeamError("Runthrough does not know this action.");
      return actions[action](values);
    },
  };
}
