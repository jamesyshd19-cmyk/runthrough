// The words that bring a friend into the team. Pure functions: the page and the terminal give the same text.
import { TeamError } from "./team.js";

export const RUNTHROUGH = "github:jamesyshd19-cmyk/runthrough";
const SOURCE = "https://github.com/jamesyshd19-cmyk/runthrough";
const EXAMPLE = "https://runthrough-app.vercel.app/app/#build";

/** "owner/name" or the address on GitHub. Everything else is refused, because it goes into a command. */
export function readRepository(value = "") {
  const found = /^(?:(?:https:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([A-Za-z0-9][A-Za-z0-9_-]{0,38})\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,99}?)(?:\.git)?\/?$/.exec(String(value).trim());
  if (!found) throw new TeamError('Write the repository as owner/name, for example "ana/plant-pal".');
  return { owner: found[1], name: found[2], full: `${found[1]}/${found[2]}` };
}

/** "owner/name", or nothing if nobody can be invited to it. */
export function repositoryName(value) {
  try { return readRepository(value).full; } catch { return ""; }
}

export const joinCommand = (repository) => `npx -y ${RUNTHROUGH} join ${readRepository(repository).full}`;

/** Where the owner lets friends push. Each friend must accept on GitHub. */
export const accessPage = (repository) => `https://github.com/${readRepository(repository).full}/settings/access`;

/** One message for the team chat. It gives no access: only GitHub does that. */
export function invitation({ repository, from = "" }) {
  const { full } = readRepository(repository);
  return [
    `${from.trim() ? `${from.trim()} invites you` : "You are invited"} to build ${full} together. Each person uses their own AI.`,
    `Runthrough divides the plan, and gives your AI only your tasks. An example: ${EXAMPLE}`,
    "",
    `1. Sign in to GitHub and accept the invitation: https://github.com/${full}/invitations`,
    "   If GitHub does not find the page, ask the owner to add you.",
    "2. Install these on your computer, if you do not have them:",
    "   - Node.js 22 or newer: https://nodejs.org",
    "   - Git: https://git-scm.com",
    "   - Claude Code (https://code.claude.com/docs/en/overview) or Codex (https://developers.openai.com/codex/)",
    "   Claude or ChatGPT in a browser is not enough, because it cannot work in the files on your computer.",
    "3. Open a terminal (Terminal on a Mac, Command Prompt on Windows) and run:",
    "",
    `   ${joinCommand(full)}`,
    "",
    "The command copies the project and connects your AI. It shows you what it will do and asks you first.",
    `Runthrough is free and open source: ${SOURCE}`,
  ].join("\n");
}
