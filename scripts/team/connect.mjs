// Connects a person's own AI to Runthrough: with two small files in the team's repository,
// or with the command of the AI itself. Runthrough never sees a login.
import { accessSync, chmodSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AIS } from "../../src/ais.js";
import { ALLOW, RUNTHROUGH, isAddress, isCommit, isRelease, releaseAddress, startLine, startWords } from "../../src/invite.js";
import { TeamError } from "../../src/team.js";

const PROJECT_FILES = { claude: ".mcp.json", codex: ".codex/config.toml" };

/**
 * The release with the number of this program. The files of a team name a release, because each npm starts one, and nobody knows which npm
 * a teammate has: npm 10, which comes with Node.js 22, cannot start a full commit.
 */
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const RELEASE = releaseAddress("v" + JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);

/** The commit that runs now, if npx got it from GitHub. */
export function packageAddress(folder = ROOT) {
  try {
    const lock = JSON.parse(readSmall(join(folder, "..", ".package-lock.json")));
    const resolved = lock.packages["node_modules/runthrough"].resolved;
    const commit = typeof resolved === "string" && /^git\+(?:ssh:\/\/git@|https:\/\/)github\.com\/jamesyshd19-cmyk\/runthrough(?:\.git)?#([0-9a-f]{40})$/.exec(resolved)?.[1];
    if (commit) return `${RUNTHROUGH}#${commit}`;
  } catch { /* Not started by npx. */ }
  return RUNTHROUGH;
}

/** The npx request, not the commit it resolved to. Never take this from the team's own package.json. */
export function requestedAddress(folder = ROOT) {
  const modules = dirname(folder), cache = dirname(modules);
  if (basename(folder) !== "runthrough" || basename(modules) !== "node_modules" || basename(dirname(cache)) !== "_npx"
    || !/^[a-f0-9]{16}$/.test(basename(cache))) return RUNTHROUGH;
  let address;
  try { address = JSON.parse(readSmall(join(cache, "package.json"))).dependencies?.runthrough; } catch { /* Checked below. */ }
  const running = packageAddress(folder);
  if (!isAddress(address) || running === RUNTHROUGH || (isCommit(address) && address !== running)
    || (isRelease(address) && address !== RELEASE)) {
    throw new TeamError("Runthrough cannot verify the requested version. Check the release with your team and run npx again from outside the project.");
  }
  return address;
}

/** An AI can start below the project root. A linked worktree has a .git file instead of a directory. */
function projectFiles(folder) {
  let start;
  try { start = realpathSync.native(folder); } catch {
    throw new TeamError("Runthrough cannot open the project folder. Check that it exists and that RUNTHROUGH_REPOSITORY points to it.");
  }
  for (let here = start; ; here = dirname(here)) {
    if (projectEntry(join(here, ".git"), ".git")) return readProjectFiles(here);
    if (here === dirname(here)) return { addresses: [] };
  }
}

export function teamVersion(folder, requested = requestedAddress()) {
  return versionFromSettings(projectFiles(folder), requested);
}

/** Use one reading of the settings for the AI entry and the version. Never resolve differing choices by file order. */
export function versionFromSettings({ addresses, claude, codex }, requested) {
  if (claude === "strange" || codex === "strange") {
    throw new TeamError("Cannot verify this project's Runthrough command. Check .mcp.json and .codex/config.toml with your team before continuing.");
  }
  const [first, second = first] = addresses;
  if (!isAddress(requested)) throw new TeamError("Invalid Runthrough version. Check the release with your team.");
  // A bare npx request can still tell us which commit it fetched. Check it before any team tool or join can write.
  if (requested === RUNTHROUGH && isCommit(first)) {
    const resolved = packageAddress();
    if (isCommit(resolved) && resolved !== first) {
      throw new TeamError("This copy of Runthrough is at a different commit from the project. Ask your team to use setup with an agreed release. Get the new settings and restart with that tag.");
    }
  }
  const running = requested === RUNTHROUGH ? RELEASE : requested;
  // A bare join can store the current commit in a personal AI entry. An unpinned project has no release to compare it to.
  const different = first && requested !== RUNTHROUGH && first !== requested && !(first === RUNTHROUGH && isCommit(requested));
  if (first !== second || different || (isRelease(first) && first !== running)) {
    throw new TeamError(`The commands name different versions of Runthrough. Project settings: ${[...new Set(addresses)].join(", ")}. Running: ${running}. Check .mcp.json and .codex/config.toml with your team. If the files need updating, use setup with the agreed release. For a personal entry, run the team's join command again and check which entry your AI uses. Restart your AI. Reinstall the desktop app with the team's release tag.`);
  }
  // Keep the project pin separate. A commit in project settings is never a command to pass to somebody else.
  return { requested, pin: first ?? RUNTHROUGH, address: requested === RUNTHROUGH && isRelease(first) ? first : requested, personal: isCommit(first) || isCommit(requested) };
}

/**
 * False for a commit that is not the one of this program. GitHub gives a commit from anyone's copy of a project also under the name of the
 * project itself, so the name alone does not say who wrote it. A release such as v0.4.0 is safe: only the project can have one.
 */
export const isKnown = (address, own = packageAddress()) => address === RUNTHROUGH || isRelease(address) || (isCommit(address) && address === own);
/** The first number of the npm that started this program. Not a number if a different program did. */
const npmOf = (agent = process.env.npm_config_user_agent) => Number(/^npm\/(\d+)\./.exec(agent ?? "")?.[1]);
/** True if we know that the npm of this person cannot start this version. */
export const needsNewerNpm = (address, agent) => isCommit(address) && npmOf(agent) < 11;
/** A bare join can keep the commit it tried on npm 11+. Otherwise stay unpinned. The release may be older. */
export const ownAddress = (agent, running = packageAddress()) => (isCommit(running) && npmOf(agent) >= 11 ? running : RUNTHROUGH);
/** True if both name a release, and the first one is newer. A number alone, such as v0.5.0, comes after its "alpha" and "beta". */
export function isNewer(...addresses) {
  const [first, second] = addresses.map((address) => /#v(.+)$/.exec(address)?.[1].replace(/^[\d.]+$/, "$&-zz"));
  return Boolean(first && second) && first.localeCompare(second, "en", { numeric: true }) > 0;
}
/** "new", "old" or nothing. `words` is the command and its arguments. The old command, until 0.4.0-alpha.1, had no ALLOW. It is ours too, but npm 12 does not start it. */
function formOf(words) {
  const address = words.at(-1);
  if (!isAddress(address)) return "";
  const ours = startWords(address), isSame = (others) => JSON.stringify(words) === JSON.stringify(others);
  return isSame(ours) ? "new" : isSame(ours.filter((word) => word !== ALLOW)) ? "old" : "";
}

const tomlEntry = (address) => `[mcp_servers.runthrough]\ncommand = "npx"\nargs = [${startWords(address).slice(1).map((word) => `"${word}"`).join(", ")}]\nstartup_timeout_sec = 60\n`;

/** The text of a file, also through a link. A project can lead to a place without an end, such as /dev/zero, and no file of settings is this long. */
export function readSmall(path) {
  const file = statSync(path);
  if (!file.isFile() || file.size >= 1_000_000) throw new TeamError("This is no file of settings.");
  return readFileSync(path, "utf8");
}

/**
 * The places in a TOML file where something can hide: long texts, texts and comments. It reads from left to right, so a quote in a comment starts no text.
 * A text without an end goes to the end of the line or the file. No AI reads such a file, and no search starts again and again.
 */
const HIDDEN = /"""(?:\\[^]|(?!""")[^\\])*(?:"{3,5}|\\?$)|'''(?:(?!''')[^])*(?:'{3,5}|$)|"(?:\\.|[^"\\\n])*"?|'[^'\n]*'|#[^\n]*/g;
/** Long texts and the words of comments go away. A name with an escape, such as "\u005f", gets its real letters, in the quotes that we never write. */
const openToml = (text) => text.replace(HIDDEN, (part) => {
  if (part[0] === "#") return "#";
  if (/^(?:"""|''')/.test(part)) return '""';
  if (part[0] === "'" || !part.includes("\\")) return part;
  const name = part.slice(1, -1).replace(/\\(?:u([\da-fA-F]{4})|U0{0,3}([\da-fA-F]{5})|x([\da-fA-F]{2})|.)/g, (_, four, eight, two) => String.fromCodePoint(parseInt(four ?? eight ?? two ?? "0", 16)));
  return /^[\w-]+$/.test(name) ? `'${name}'` : "''";
});
/**
 * The names of the tables and keys, without the values. A value ends with its line, but in brackets it can have more lines. A name in quotes loses them, and
 * one with special letters goes away. So the path "/opt/mcp_servers" is never an entry, in a value or in a name.
 */
function namesOf(toml) {
  let depth = 0, isValue = false;
  return toml.replace(/"[^"\n]*"|'[^'\n]*'|[^"'=[\]{}\n]+|[^]/g, (part) => {
    if (isValue && (part === "[" || part === "{")) depth++;
    if (isValue && depth && (part === "]" || part === "}")) depth--;
    if (part === "\n" && !depth) isValue = false;
    if (isValue) return "";
    if (part === "=") isValue = true;
    if (!/^["'][^]/.test(part)) return part;
    const name = part.slice(1, -1);
    return /^[\w-]+$/.test(name) ? name : '""';
  });
}
/**
 * True if there is an entry of ours in a different form: with its full name, as a key in the table "mcp_servers", or perhaps in braces. A server such as
 * "runthrough-demo" is a different one. It looks at each line one time, so a long file of a stranger does not hold the command.
 */
function hasOtherForm(toml) {
  let isOpen = false; // Is this line in the table "mcp_servers"?
  return namesOf(toml).split("\n").some((line) => {
    if (/^\s*\[/.test(line)) isOpen = /(?<![\w-])mcp_servers[ \t]*\]/i.test(line);
    return (isOpen && /^\s*runthrough(?![\w-])/i.test(line)) || /(?<![\w-])mcp_servers[ \t]*(?:=|\.[ \t]*runthrough(?![\w-]))/i.test(line);
  });
}
/** Changes the arguments of our entry, and nothing else. A long text can have an example of the same entry before the real one. */
const changeEntry = (text, change) => text.replace(new RegExp(`^(\\[mcp_servers\\.runthrough\\]\\r?\\ncommand = "npx"\\r?\\nargs = \\[)([^\\]\\r\\n]*)|${HIDDEN.source}`, "gm"), (all, start, words) => (start ? start + change(words) : all));

const unreadable = file => new TeamError(`Runthrough cannot read ${file}. Check the file, its folder and your access before trying again.`);

/** Only a missing entry counts as absent. A dangling link still has an entry. */
function projectEntry(path, file) {
  try { return lstatSync(path, { throwIfNoEntry: false }); } catch { throw unreadable(file); }
}

/**
 * Which AIs the files in this repository connect. Another person wrote the files, so an entry with
 * the name "runthrough" that starts something else is "strange" and never counts.
 * `addresses` has the versions of Runthrough that the entries start, and `old` the AIs whose entry has the old command.
 * `allowed`, if it is there, has the tools of Runthrough that Codex uses here without a question. Codex writes them into this file when a person answers "always allow".
 */
export function readProjectFiles(folder) {
  const read = (file) => {
    const path = join(folder, file);
    if (file === PROJECT_FILES.codex) {
      let parent = projectEntry(dirname(path), file);
      if (!parent) return "";
      // A missing config inside a directory is fine. A broken .codex link or a file in its place is not.
      if (parent.isSymbolicLink()) {
        try { parent = statSync(dirname(path)); } catch { throw unreadable(file); }
      }
      if (!parent.isDirectory()) throw unreadable(file);
    }
    if (!projectEntry(path, file)) return "";
    try { return readSmall(path); } catch (error) {
      if (error instanceof TeamError) return null; // Not a regular settings file.
      throw unreadable(file);
    }
  };
  let claude = "";
  const addresses = [], old = [];
  const json = read(PROJECT_FILES.claude), text = read(PROJECT_FILES.codex)?.replaceAll("\r\n", "\n");
  if (json === null) claude = "strange";
  if (json) {
    try {
      const entry = JSON.parse(json).mcpServers?.runthrough;
      // Every other field, such as "env", can change what starts.
      const form = entry && Object.keys(entry).sort().join() === "args,command" && Array.isArray(entry.args) ? formOf([entry.command, ...entry.args]) : "";
      if (entry) claude = form ? "connected" : "strange";
      if (form) addresses.push(entry.args.at(-1));
      if (form === "old") old.push("claude");
    } catch { claude = "strange"; }
  }
  const allowed = [], seen = new Set();
  const toml = openToml(text ?? "").replace(/^\[mcp_servers\.runthrough\.tools\.(\w+)\]\napproval_mode = "(approve|auto|prompt|writes)"\n?(?=[\s#]*(?:\[|$(?![\s\S])))/gm, (all, tool, mode) => {
    if (seen.has(tool)) return all; // Codex does not read a file with the same table twice, so this one is strange.
    seen.add(tool);
    if (mode === "approve") allowed.push(tool);
    return "";
  });
  const entry = /^\[mcp_servers\.runthrough\]\ncommand = "npx"\nargs = \[("[^"\n]+"(?:, "[^"\n]+")*)\]\nstartup_timeout_sec = 60\n(?=[\s#]*(?:\[|$(?![\s\S])))/m.exec(toml); // A blank line or a comment does not end an entry.
  const rest = entry ? toml.replace(entry[0], "") : toml;
  // TOML can write the same entry in many forms. Only our own form counts, and only if no other line can change it. TOML allows no control characters.
  const isStrange = text === undefined || /[^\P{Cc}\t\n]/u.test(text) || hasOtherForm(rest);
  const words = entry ? ["npx", ...entry[1].slice(1, -1).split('", "')] : [];
  const form = entry && formOf(words);
  const codex = isStrange || (entry && !form) ? "strange" : entry ? "connected" : "";
  if (codex === "connected") addresses.push(words.at(-1));
  if (codex === "connected" && form === "old") old.push("codex");
  return { claude, codex, addresses, old, ...(allowed.length && { allowed }) };
}

const isThere = (path) => { try { return lstatSync(path); } catch { return null; } };

/** The files of a project that can start programs in this AI. A teammate can write them, so a person looks at them before the AI starts here. */
export const filesFor = (ai, folder) => (AIS[ai].reads ?? []).filter((file) => isThere(join(folder, file)) && !(file === PROJECT_FILES.claude && hasOnlyOurs(folder)));

/** The file of "runthrough setup", with nothing else in it and a version that this program knows. */
function hasOnlyOurs(folder) {
  const { claude, addresses } = readProjectFiles(folder);
  if (claude !== "connected" || !isKnown(addresses[0])) return false;
  const all = JSON.parse(readFileSync(join(folder, PROJECT_FILES.claude), "utf8"));
  return Object.keys(all).join() === "mcpServers" && Object.keys(all.mcpServers).join() === "runthrough";
}

/**
 * Writes these texts, all or none. With only one of the two files, the AIs of a team would start different versions.
 * Everything that needs space or a right comes first, next to the old files. So a full disk or a locked file stops it before anything is different.
 */
function writeAll(folder, texts) {
  const parts = texts.map(([file, text]) => ({ file, text, path: join(folder, file) }));
  const changed = [], lost = [];
  let part;
  try {
    for (part of parts) {
      const { path, text } = part, place = dirname(path);
      part.made = mkdirSync(place, { recursive: true });
      part.own = mkdtempSync(join(place, ".runthrough-")); // A new folder that only this person can read, because the settings can have secrets.
      part.next = join(part.own, "new");
      if (lstatSync(path, { throwIfNoEntry: false })) {
        accessSync(path, constants.W_OK);
        part.old = join(part.own, "old");
        copyFileSync(path, part.old);
      }
      writeFileSync(part.next, text);
      if (part.old) chmodSync(part.next, statSync(path).mode);
    }
    for (part of parts) {
      renameSync(part.next, part.path);
      changed.push(part);
    }
  } catch (problem) {
    for (const { path, old } of changed) try { if (old) renameSync(old, path); else rmSync(path); } catch { lost.push(old ?? path); }
    throw new TeamError(`Runthrough cannot write ${part.file} (${problem.code}). ${lost.length ? `Look at this file, because it could not go back: ${lost.join(", ")}.` : "Nothing changed. Check the space on the disk and who may write this file and its folder. Then run the command again."}`);
  } finally {
    for (const { own, old, made } of parts) {
      if (own && !lost.includes(old)) try { rmSync(own, { recursive: true, force: true }); } catch { /* A copy that stays does no harm. */ }
      if (made && changed.length < parts.length) try { rmdirSync(made); } catch { /* Something is in it. */ }
    }
  }
}

/** Writes the two files. An old entry of ours gets the new command and keeps its version, but with `isUpdate` each entry gets the version `wanted`. Everything else in the files stays. Gives the files that changed. */
export function writeProjectFiles(folder, wanted = RELEASE, { isUpdate = false } = {}) {
  const texts = [], save = (file, text) => texts.push([file, text]);
  const now = readProjectFiles(folder);
  const address = isUpdate ? wanted : now.addresses[0] ?? wanted; // If one entry is there, the other AI gets the same version.
  for (const [ai, file] of Object.entries(PROJECT_FILES)) {
    if ([dirname(join(folder, file)), join(folder, file)].some((path) => path !== folder && projectEntry(path, file)?.isSymbolicLink())) throw new TeamError(`${file} is a link to a different place. Runthrough changes only files in the project.`);
    if (now[ai] === "strange") throw new TeamError(`The file ${file} has a Runthrough entry that this version does not know. Look at it, remove the entry, and try again.`);
  }
  if (!now.claude || now.old.includes("claude") || isUpdate) {
    const path = join(folder, PROJECT_FILES.claude);
    // The other entries stay exactly: a number can have more digits than JavaScript can count.
    const old = projectEntry(path, PROJECT_FILES.claude) ? JSON.parse(readFileSync(path, "utf8"), (_, value, { source }) => (typeof value === "number" ? JSON.rawJSON(source) : value)) : {};
    const [command, ...args] = startWords(now.claude && !isUpdate ? old.mcpServers.runthrough.args.at(-1) : address);
    save(PROJECT_FILES.claude, `${JSON.stringify({ ...old, mcpServers: { ...old.mcpServers, runthrough: { command, args } } }, null, 2)}\n`);
  }
  if (now.codex && (isUpdate || now.old.includes("codex"))) {
    const old = readFileSync(join(folder, PROJECT_FILES.codex), "utf8"), words = startWords(address).slice(1).map((word) => `"${word}"`).join(", ");
    save(PROJECT_FILES.codex, changeEntry(old, (before) => (isUpdate ? words : `"${ALLOW}", ${before}`)));
  } else if (!now.codex) {
    const path = join(folder, PROJECT_FILES.codex);
    const old = projectEntry(path, PROJECT_FILES.codex) ? readFileSync(path, "utf8").trimEnd() : "";
    save(PROJECT_FILES.codex, `${old}${old ? "\n\n" : ""}${tomlEntry(address)}`);
  }
  writeAll(folder, texts);
  return texts.map(([file]) => file);
}

const PATH_AT_START = process.env.PATH ?? ""; // Later, cli.mjs takes some places out.

/**
 * True if programs can start from this new folder, or from a folder in it. A PATH often keeps places that are gone, for example "~/go/bin", and Linux and
 * Git Bash add "bin" at home when it is there. A Mac has apps in "Applications", also at home, and our own app looks for a browser there. Each of them is
 * a folder. In such a place, a project could replace a program.
 */
export function isProgramPlace(path, folder = process.cwd()) {
  const real = (place, links = 9) => {
    try { return realpathSync.native(place); } catch { /* It is not there yet, or it is a link to a place that is gone. */ }
    try {
      const to = links && readlinkSync(place); // Its ".." counts from the real folder of the link.
      if (to) return real(resolve(real(dirname(place), links - 1), to), links - 1);
    } catch { /* It is no link. */ }
    return dirname(place) === place ? place : join(real(dirname(place), links), basename(place));
  };
  const places = PATH_AT_START.split(delimiter).filter(Boolean).map((place) => place.replaceAll('"', "").replace(/^~(?=[\\/])/, () => homedir())), top = `${real(path)}${sep}`.toLowerCase();
  const apps = join(homedir(), "Applications"), isApp = /\.app$/i.test(path) && [apps, "/Applications"].some((place) => real(place) === real(dirname(path)));
  return isApp || [...places, join(homedir(), "bin"), apps].some((place) => `${real(resolve(folder, place))}${sep}`.toLowerCase().startsWith(top));
}

/**
 * npx puts the programs of the present project first. A repository can bring its own "git" or "claude" there,
 * so Runthrough takes these folders away before it starts anything.
 */
export function withoutProjectPrograms(path, folder = process.cwd()) {
  const real = (place) => { try { return realpathSync.native(place); } catch { return place; } };
  const isInside = (top) => { const way = relative(real(top), real(folder)); return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way); };
  return path.split(delimiter).filter((place) => isAbsolute(place.replace(/^"/, ""))
    && !(/[\\/]node_modules[\\/]\.bin[\\/]?$/i.test(place) && isInside(dirname(dirname(place))))).join(delimiter);
}

const canRun = (path) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } };

/** The full path of a program, or "". Windows adds endings such as ".cmd". Never looks in the present folder. */
export function findProgram(name, env = process.env) {
  const endings = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD").split(";") : [""];
  for (const folder of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!folder || folder === ".") continue;
    for (const ending of endings) if (canRun(join(folder, name + ending))) return join(folder, name + ending);
  }
  return "";
}

/**
 * The lines that bring the terminal of a person to a folder. There are none if a terminal reads a character of the path
 * as a command. Then the page or the command shows the folder, and the person goes there first.
 */
const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
export function linesTo(folder, isWindows = process.platform === "win32") {
  if (controls.test(folder) || (isWindows ? /["%$`!“”„]/ : /["$`\\!]/).test(folder)) return [];
  return [...(isWindows ? /^[a-z]:/i.exec(folder) ?? [] : []), `cd "${folder}"`]; // In the Command Prompt, "cd" stays on its drive.
}

/** The end of a sentence for the terminal: "… with these lines:", and then what a person types for this folder. */
export function linesIn(folder, ...commands) {
  const way = linesTo(folder);
  return `with these lines${way.length ? "" : controls.test(folder) ? ", in the parent folder" : `, in the folder ${folder}`}:\n  ${[...way, ...commands].join("\n  ")}`;
}

/** The name of a folder as exactly one word of a command, for the page. Inside of these quotation marks, a terminal changes nothing. (The Command Prompt of Windows still reads a name such as %TEMP%.) */
export function folderWord(name, isWindows = process.platform === "win32") {
  if (controls.test(name) || (isWindows && !linesTo(name, true).length)) return "";
  if (/^\w[\w.-]*$/.test(name)) return name;
  const path = name.startsWith("-") ? `./${name}` : name; // A folder with the name "--remove" is not an option.
  return isWindows ? `"${path}"` : `'${path.replaceAll("'", "'\\''")}'`;
}

/** How a person opens the board by hand, or uses a different `word` of Runthrough for this folder. Never from inside the project: npx reads settings of the folder in which it starts, and a teammate can push them. */
export function boardLines(folder, word = "open", address = requestedAddress()) {
  if (!["open", "setup"].includes(word)) throw new TeamError("Use open or setup.");
  if (controls.test(folder)) return "after you choose a simple project path without control characters.";
  const name = basename(folder), canType = linesTo(name).length > 0;
  return `${linesIn(dirname(folder), `${startLine(address)} ${word}${canType ? ` "${name}"` : ""}`)}${canType ? "" : `\nAt the end of the last line, write the name of this folder: ${name}`}`;
}

/**
 * Runs a program of the person. All words come from Runthrough, never from the repository or a teammate.
 * After `timeout` it does not wait any more, also if the program started others that still work.
 */
export function runProgram(path, args, { cwd, show = false, env = process.env, timeout = 0 } = {}) {
  return new Promise((resolve) => {
    const isScript = /\.(cmd|bat)$/i.test(path); // Windows can start these only through its command line.
    const child = isScript
      ? spawn(`"${path}" ${args.map((word) => `"${word}"`).join(" ")}`, { cwd, env, shell: true, stdio: show ? "inherit" : "pipe" })
      : spawn(path, args, { cwd, env, stdio: show ? "inherit" : ["ignore", "pipe", "pipe"] });
    let text = "", timer;
    const end = (answer) => { clearTimeout(timer); resolve(answer); };
    if (timeout) timer = setTimeout(() => {
      child.kill();
      setTimeout(() => child.kill(), 500); // npm can stay after the first one, and then the next npm waits for it.
      for (const pipe of child.stdio) pipe?.destroy();
      child.unref();
      end({ ok: false, text });
    }, timeout);
    child.stdout?.on("data", (part) => { text += part; });
    child.stderr?.on("data", (part) => { text += part; });
    child.on("error", (error) => end({ ok: false, text: error.message }));
    child.on("close", (code) => end({ ok: code === 0, code, text })); // Without a number, the program did not end by itself.
  });
}

/**
 * How an own entry starts the tools. A fixed commit never changes, so npx takes the copy on this computer first. Without internet, npm asks
 * GitHub for more than a minute, and an AI gives up before.
 */
export function ownWords(address = ownAddress()) {
  const [npx, ...rest] = startWords(address);
  return [npx, ...(isCommit(address) ? ["--prefer-offline"] : []), ...rest];
}

/** The words that connect an AI. Claude Code keeps it for this one folder. The others keep it for all projects. Without "cmd /c", Claude Code on Windows cannot start npx. */
export const connectWords = (ai, address = ownAddress()) => AIS[ai].add([...(process.platform === "win32" ? ["cmd", "/c"] : []), ...ownWords(address)]);
