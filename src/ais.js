// The AIs that Runthrough can connect. One list for the join command, the page and the guide.
// Runthrough gives no AI usage and never sees a login: each AI is the person's own.
import { startWords } from "./invite.js";

/**
 * `program` is its name in a terminal. `add` has the words that give it the tools of Runthrough, and `begin` the words that start it with a first sentence.
 * `reads` names files of a project that can start other programs in this AI. The people of the team write them, so a person looks at them first.
 * `check` finds a program that is too old, or a different one with the same name. `replaces` is for an AI that overwrites an entry with the same name and says nothing.
 * `remove` is for an AI that takes no second entry with the same name.
 */
export const AIS = {
  claude: {
    name: "Claude Code", program: "claude", where: "only for this project",
    add: (start, scope = "local") => ["mcp", "add", "--scope", scope, "runthrough", "--", ...start], begin: (words) => [words], remove: ["mcp", "remove", "--scope", "local", "runthrough"],
    look: "claude mcp get runthrough", install: "https://code.claude.com/docs/en/overview", app: "Claude Desktop",
  },
  codex: {
    name: "Codex", program: "codex", where: "for all your projects",
    // Without the setting, Codex starts after one second, also when the tools of the team are not there yet.
    add: (start) => ["mcp", "add", "runthrough", "--", ...start], begin: (words) => ["-c", "mcp_optional_startup_grace_ms=0", words],
    look: "codex mcp get runthrough", install: "https://developers.openai.com/codex/cli/", app: "the ChatGPT desktop app",
  },
  opencode: {
    name: "opencode", program: "opencode", where: "for all your projects",
    add: (start) => ["mcp", "add", "runthrough", "--global", "--", ...start], begin: (words) => ["--prompt", words],
    check: { words: ["--version"], fits: /(?:^|[^\d.])v?(?:[2-9]|\d{2,})\.\d+\.\d+/, otherwise: "Runthrough needs opencode 2 or newer. Update it" }, replaces: true,
    reads: ["opencode.json", "opencode.jsonc", ".opencode"], note: "opencode normally uses tools and runs commands without a question.",
    look: "opencode mcp list", install: "https://opencode.ai/docs/",
  },
  antigravity: {
    name: "Antigravity CLI", program: "agy", where: "for all your projects",
    add: (start) => ["mcp", "add", "runthrough", "--", ...start], begin: (words) => ["-i", words],
    reads: [".agents/mcp_config.json", ".agents/hooks.json"], replaces: true,
    look: "agy mcp list", install: "https://antigravity.google/docs/cli/",
  },
  copilot: {
    name: "GitHub Copilot CLI", program: "copilot", where: "for all your projects",
    add: (start) => ["mcp", "add", "runthrough", "--", ...start], begin: (words) => ["-i", words],
    remove: ["mcp", "remove", "runthrough"], reads: [".mcp.json", ".github/mcp.json", ".github/hooks", ".copilot/mcp-config.json"],
    look: "copilot mcp get runthrough", install: "https://docs.github.com/en/copilot/how-tos/copilot-cli",
  },
  muse: {
    name: "Muse Code", program: "muse", where: "for all your projects",
    add: (start) => ["mcp", "add", "runthrough", "--user", "--", ...start], begin: (words) => [words],
    remove: ["mcp", "remove", "runthrough"], reads: [".mcp.json"],
    look: "type /mcp in Muse Code", install: "https://dev.meta.ai/docs/muse-code",
  },
  grok: {
    name: "Grok Build", program: "grok", where: "for all your projects",
    add: (start) => ["mcp", "add", "--scope", "user", "runthrough", "--", ...start], begin: (words) => [words],
    check: { words: ["mcp", "add", "--help"], fits: /--scope/, otherwise: 'The program "grok" on this computer is too old, or it is not Grok Build. Get the newest one' }, replaces: true,
    reads: [".mcp.json", ".grok/config.toml", ".cursor/mcp.json"], note: "Grok Build can use a tool without a question.",
    look: "grok mcp list", install: "https://docs.grok.com/build/overview",
  },
};

/** What a person types in a terminal to connect an AI by hand. For all their projects, because the page does not know the folder. */
export const connectLine = (id, address) => [AIS[id].program, ...AIS[id].add(startWords(address), "user")].join(" ");
