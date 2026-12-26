// The words that bring a friend into the team. Pure functions: the page and the terminal give the same text.
// team.js has the rules of a team, and the page for friends does not need them. So the kind of error comes from its own file.
import { TeamError } from "./team-error.js";

export const RUNTHROUGH = "github:jamesyshd19-cmyk/runthrough";
/** From version 12, npm gets nothing from GitHub without this word. "root" allows only the package that the command names. npm 10 and 11 take the word too. */
export const ALLOW = "--allow-git=root";
/** The start of every command. */
export const startWords = (address = RUNTHROUGH) => ["npx", ALLOW, "-y", address];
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

export const joinCommand = (repository) => `${startLine()} join ${readRepository(repository).full}`;

/** For the place where the folder of the project is. The join command gives it the name of the project; the page of a team knows its real name. `word` is "open" or "app". */
export const folderCommand = (word, repository, folder = readRepository(repository).name) => `${startLine()} ${word} ${folder}`;

/**
 * The page that shows a friend each step. A browser does not send the part after "#", so no server learns the
 * name of the project. The link has no name of a person, because anyone could write any name there.
 * `encodeURI` changes no name that `readRepository` accepts. It is the second guard of a link that a person writes.
 */
export const joinPage = (repository) => encodeURI(`${JOIN}#${readRepository(repository).full}`);

/** Where the owner lets friends push. Each friend must accept on GitHub. */
export const accessPage = (repository) => encodeURI(`https://github.com/${readRepository(repository).full}/settings/access`);

/** Bring in the shared settings without replacing a private file that Git ignores. */
export function updateLine(main = "main", remote = "origin", switchBranch = true) {
  const commands = [`git fetch ${remote}`];
  if (switchBranch) commands.push(`git -c checkout.defaultRemote=${remote} switch --no-overwrite-ignore ${main}`);
  commands.push(`git merge --ff-only --no-overwrite-ignore ${remote}/${main}`);
  return commands.join(" && ");
}

/** One short message for the team chat. It gives no access: only GitHub does that. */
export function invitation({ repository, from = "" }) {
  const { full } = readRepository(repository);
  return [
    `${from.trim() ? `${from.trim()} invites you` : "You are invited"} to build ${full} together. This page shows you each step:`,
    joinPage(full),
    "",
    "Each person uses their own AI: Claude Code, Codex, opencode or another one.",
    "",
    "Do you have Node.js 22 or newer, Git, your AI and access on GitHub? Then run this in a terminal (on Windows, Command Prompt):",
    joinCommand(full),
  ].join("\n");
}
