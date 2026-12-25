// The AIs that Runthrough can connect. One list for the join command, the page and the guide.
// Runthrough gives no AI usage and never sees a login: each AI is the person's own.
import { RUNTHROUGH } from "./invite.js";

/**
 * `program` is its name in a terminal. `add` has the words that give it the tools of Runthrough, and `begin` the words that start it with a first sentence.
 * `reads` names files of a project that can start other programs in this AI. The people of the team write them, so a person looks at them first.
 * `file` is for an AI that has no command for this: the person adds `entry` to that file.
 */
export const AIS = {
  claude: {
    name: "Claude Code", program: "claude", where: "only for this project",
    add: (start, scope = "local") => ["mcp", "add", "--scope", scope, "runthrough", "--", ...start], begin: (words) => [words],
    look: "claude mcp get runthrough", install: "https://code.claude.com/docs/en/overview",
  },
  codex: {
    name: "Codex", program: "codex", where: "for all your projects",
    // Without the setting, Codex starts after one second, also when the tools of the team are not there yet.
    add: (start) => ["mcp", "add", "runthrough", "--", ...start], begin: (words) => ["-c", "mcp_optional_startup_grace_ms=0", words],
    look: "codex mcp get runthrough", install: "https://developers.openai.com/codex/cli/",
  },
  opencode: {
    name: "opencode", program: "opencode", where: "for all your projects",
    add: (start) => ["mcp", "add", "runthrough", "--global", "--", ...start], begin: (words) => ["--prompt", words],
    reads: ["opencode.json", "opencode.jsonc", ".opencode"], note: "opencode normally uses tools and runs commands without a question.",
    look: "opencode mcp list", install: "https://opencode.ai/docs/",
  },
  antigravity: {
    name: "Antigravity CLI", program: "agy", where: "for all your projects",
    add: (start) => ["mcp", "add", "runthrough", "--", ...start], begin: (words) => ["-i", words],
    reads: [".agents/mcp_config.json"],
    look: "agy mcp list", install: "https://antigravity.google/docs/cli/",
  },
  copilot: {
    name: "GitHub Copilot CLI", program: "copilot", where: "for all your projects",
    add: (start) => ["mcp", "add", "runthrough", "--", ...start], begin: (words) => ["-i", words],
    reads: [".github/mcp.json"],
    look: "copilot mcp get runthrough", install: "https://docs.github.com/en/copilot/how-tos/copilot-cli",
  },
  muse: {
    name: "Muse Code", program: "muse", where: "for all your projects",
    file: "~/.config/muse/settings.json", entry: { schema_version: 1, mcp_servers: { runthrough: { mode: "optional", transport: "stdio", command: "npx", args: ["-y", RUNTHROUGH] } } },
    look: "/mcp", install: "https://dev.meta.ai/docs/muse-code",
  },
};

/** The text for the settings file, with a short list on one line. */
export const entryText = ({ entry }) => JSON.stringify(entry, null, 2).replace(/\[\s+([^\]]+?)\s+\]/g, (_, words) => `[${words.replace(/\s+/g, " ")}]`);

/** What a person types in a terminal to connect an AI by hand, or the text for its settings file. For all their projects, because the page does not know the folder. */
export const connectLine = (id) => {
  const { add, program } = AIS[id];
  return add ? [program, ...add(["npx", "-y", RUNTHROUGH], "user")].join(" ") : entryText(AIS[id]);
};
