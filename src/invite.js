// The words that bring a friend into the team. Pure functions: the page and the terminal give the same text.
import { TeamError } from "./team.js";

export const RUNTHROUGH = "github:jamesyshd19-cmyk/runthrough";
const SOURCE = "https://github.com/jamesyshd19-cmyk/runthrough";

/** "owner/name" or the address on GitHub. Everything else is refused, because it goes into a command. */
export function readRepository(value = "") {
  const found = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,99}?)(?:\.git)?\/?$/.exec(String(value).trim());
  if (!found) throw new TeamError('Write the repository as owner/name, for example "ana/plant-pal".');
  return { owner: found[1], name: found[2], full: `${found[1]}/${found[2]}` };
}

export const joinCommand = (repository) => `npx -y ${RUNTHROUGH} join ${readRepository(repository).full}`;

/** Where the owner lets friends push. Each friend must accept on GitHub. */
export const accessPage = (repository) => `https://github.com/${readRepository(repository).full}/settings/access`;

/** One message for the team chat. It gives no access: only GitHub does that. */
export function invitation({ repository, from = "" }) {
  const { full } = readRepository(repository);
  return [
    `${from.trim() ? `${from.trim()} invites you` : "You are invited"} to build ${full} together. Each person uses their own AI.`,
    "",
    `1. Accept the invitation from GitHub: https://github.com/${full}/invitations`,
    "2. You need Node.js 22 or newer (https://nodejs.org), Git, and Claude Code or Codex.",
    "3. Open a terminal and run:",
    "",
    `   ${joinCommand(full)}`,
    "",
    "The command copies the project and connects your AI. It shows you what it will do and asks you first.",
    `Runthrough is free and open source: ${SOURCE}`,
  ].join("\n");
}
