// The words that bring a friend into the team. Pure functions: the page and the terminal give the same text.
// team.js has the rules of a team, and the page for friends does not need them. So the kind of error comes from its own file.
import { TeamError } from "./team-error.js";

export const RUNTHROUGH = "github:jamesyshd19-cmyk/runthrough";
/** From version 12, npm gets nothing from GitHub without this word. "root" allows only the package that the command names. npm 10 and 11 take the word too. */
export const ALLOW = "--allow-git=root";
// Git also recognizes descriptions such as v1.0.0-1-gabcdef0. Only exact release names belong in a link.
const tag = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.(?:0|[1-9]\d*))?$/;
const refOf = address => typeof address === "string" && address.startsWith(RUNTHROUGH + "#") ? address.slice(RUNTHROUGH.length + 1) : "";
export const isRelease = address => refOf(address).length <= 64 && tag.test(refOf(address));
export const isCommit = address => /^[0-9a-f]{40}$/.test(refOf(address));
export const isAddress = address => address === RUNTHROUGH || isRelease(address) || isCommit(address);

export function releaseAddress(version) {
  if (typeof version !== "string" || !isRelease(`${RUNTHROUGH}#${version}`)) throw new TeamError("Use an exact Runthrough release tag, such as v0.5.0-alpha.2.");
  return `${RUNTHROUGH}#${version}`;
}

export function versionNote(address) {
  if (address === RUNTHROUGH) return "Unpinned. The default branch can change.";
  if (isCommit(address)) return "This command uses a personal commit. Choose a release with your team before inviting people.";
  if (isRelease(address)) return `Runthrough ${refOf(address)}. Use this release on every computer.`;
  throw new TeamError("Choose a Runthrough release with your team before you send an invitation.");
}

/** Check the whole package name before it can reach a shell or a file of settings. */
export function startWords(address = RUNTHROUGH) {
  if (!isAddress(address)) throw new TeamError("Invalid Runthrough version. Check the release tag or full commit ID.");
  return ["npx", ALLOW, "-y", address];
}
export const startLine = (address) => startWords(address).join(" ");
const JOIN = "https://runthrough-app.vercel.app/join/";
/** How to connect an AI that Runthrough cannot connect itself. */
export const OTHER_AIS = "https://github.com/jamesyshd19-cmyk/runthrough/blob/main/docs/other-ais.md";

/** "owner/name" or the address on GitHub. Everything else is refused, because it goes into a command. */
export function readRepository(value = "") {
  const found = /^(?:(?:https:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([A-Za-z0-9][A-Za-z0-9_-]{0,38})\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,99}?)(?:\.git)?\/?$/.exec(String(value).trim());
  // GitHub allows no name that ends with ".git". With two of them, the page and the command would show different projects.
  if (!found || /\.git$/i.test(found[2])) throw new TeamError('Write the repository as owner/name, for example "ana/plant-pal".');
  // The copy gets this name. npx looks in "node_modules" first, and on Windows, each new window of PowerShell starts a file in such a folder in the documents.
  // So a stranger could start their own program. Windows leaves out dots at the end.
  if (/^(?:node_modules|(?:windows)?powershell)\.*$/i.test(found[2])) throw new TeamError(`Programs can start from a folder with the name ${found[2]} without a question. So Runthrough copies no project with this name. Give the repository a different name on GitHub first.`);
  return { owner: found[1], name: found[2], full: `${found[1]}/${found[2]}` };
}

/** "owner/name", or nothing if nobody can be invited to it. */
export function repositoryName(value) {
  try { return readRepository(value).full; } catch { return ""; }
}

export const joinCommand = (repository, address) => `${startLine(address)} join ${readRepository(repository).full}`;

/** For the place where the folder of the project is. The join command gives it the name of the project; the page of a team knows its real name. `word` is "open" or "app". */
export function folderCommand(word, repository, folder = readRepository(repository).name, address) {
  // A local folder is already one quoted word from folderWord. Never treat it as an option or a second command.
  if (!["open", "app"].includes(word) || typeof folder !== "string" || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(folder)
    || !/^(?:\w[\w.-]*|'(?!-)(?:[^']|'\\'')+'|"(?!-)[^"%!$`“”„]+")$/.test(folder)) {
    throw new TeamError("This folder name cannot go in a command. Use a simple folder name.");
  }
  return `${startLine(address)} ${word} ${folder}`;
}

/**
 * The page that shows a friend each step. A browser does not send the part after "#", so no server learns the
 * name of the project. The link has no name of a person, because anyone could write any name there.
 * `encodeURI` changes no name that `readRepository` accepts. It is the second guard of a link that a person writes.
 */
export function joinPage(repository, address = RUNTHROUGH) {
  if (address !== RUNTHROUGH && !isRelease(address)) throw new TeamError("Only a Runthrough release can go in an invitation.");
  const version = address === RUNTHROUGH ? "" : "?version=" + refOf(address);
  return encodeURI(`${JOIN}#${readRepository(repository).full}${version}`);
}

/** Keep the release after the hash, too. A broken pin must never turn into an unpinned command. */
export function readInvitation(hash) {
  const [name, option, ...more] = decodeURIComponent(hash.slice(1)).split("?");
  if (more.length || (option !== undefined && !option.startsWith("version="))) throw new TeamError("Check the Runthrough release in the link.");
  const repository = readRepository(name).full;
  return { repository, address: option === undefined ? RUNTHROUGH : releaseAddress(option.slice(8)) };
}

/** Where the owner lets friends push. Each friend must accept on GitHub. */
export const accessPage = (repository) => encodeURI(`https://github.com/${readRepository(repository).full}/settings/access`);

/** A Git name can contain shell operators. Use only simple, complete names in commands. */
export const isPlainRef = name => typeof name === "string" && /^\w[\w./-]*$/.test(name)
  && !name.includes("..") && !name.endsWith(".")
  && name.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".lock"));

/** Bring in the shared settings without replacing a private file that Git ignores. */
export function updateLine(main = "main", remote = "origin", switchBranch = true) {
  if (!isPlainRef(main) || !isPlainRef(remote)) throw new TeamError("Check the branch and remote names before updating the project.");
  const commands = [`git fetch ${remote}`];
  if (switchBranch) commands.push(`git -c checkout.defaultRemote=${remote} switch --no-overwrite-ignore ${main}`);
  commands.push(`git merge --ff-only --no-overwrite-ignore ${remote}/${main}`);
  return commands.join(" && ");
}

/** One short message for the team chat. It gives no access: only GitHub does that. */
export function invitation({ repository, from = "", address = RUNTHROUGH }) {
  const { full } = readRepository(repository);
  return [
    `${from.trim() ? `${from.trim()} invites you` : "You are invited"} to build ${full} together.`,
    joinPage(full, address),
    "",
    `${versionNote(address)} Each person uses their own AI: Claude Code, Codex, opencode or another one.`,
    "",
    "With Node.js 22+, Git and GitHub access, run this in a terminal (Windows Command Prompt):",
    joinCommand(full, address),
  ].join("\n");
}
