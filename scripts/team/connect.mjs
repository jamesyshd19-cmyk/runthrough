// Connects a person's own AI to Runthrough: with two small files in the team's repository,
// or with the command of the AI itself. Runthrough never sees a login.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNTHROUGH } from "../../src/invite.js";
import { TeamError } from "../../src/team.js";

const PROJECT_FILES = { claude: ".mcp.json", codex: ".codex/config.toml" };
export const AI_NAMES = { claude: "Claude Code", codex: "Codex" };

/** The commit that runs now, if npx got it from GitHub. Then a team can pin exactly the version that the person tried. */
export function packageAddress(folder = fileURLToPath(new URL("../..", import.meta.url))) {
  try {
    const lock = JSON.parse(readFileSync(join(folder, "..", ".package-lock.json"), "utf8"));
    const commit = /#([0-9a-f]{40})$/.exec(lock.packages["node_modules/runthrough"].resolved)?.[1];
    if (commit) return `${RUNTHROUGH}#${commit}`;
  } catch { /* Not started by npx. */ }
  return RUNTHROUGH;
}

const isOurs = (command, args) => command === "npx" && args?.length === 2 && args[0] === "-y"
  && (args[1] === RUNTHROUGH || new RegExp(`^${RUNTHROUGH}#(?:[0-9a-f]{40}|v\\d+\\.\\d+\\.\\d+)$`).test(args[1]));

const tomlEntry = (address) => `[mcp_servers.runthrough]\ncommand = "npx"\nargs = ["-y", "${address}"]\nstartup_timeout_sec = 60\n`;

/**
 * Which AIs the files in this repository connect. Another person wrote the files, so an entry with
 * the name "runthrough" that starts something else is "strange" and never counts.
 */
export function readProjectFiles(folder) {
  const read = (file) => { try { return readFileSync(join(folder, file), "utf8"); } catch { return ""; } };
  let claude = "";
  const json = read(PROJECT_FILES.claude);
  if (json) {
    try {
      const entry = JSON.parse(json).mcpServers?.runthrough;
      // Every other field, such as "env", can change what starts.
      if (entry) claude = Object.keys(entry).sort().join() === "args,command" && isOurs(entry.command, entry.args) ? "connected" : "strange";
    } catch { claude = "strange"; }
  }
  const toml = read(PROJECT_FILES.codex).replaceAll("\r\n", "\n");
  const entry = /^\[mcp_servers\.runthrough\]\ncommand = "npx"\nargs = \["-y", "([^"\n]+)"\]\nstartup_timeout_sec = 60\n(?=\s*(?:\[|$))/m.exec(toml);
  const rest = entry ? toml.replace(entry[0], "") : toml;
  // TOML can write the same entry in many forms. Only our own form counts, and only if no other line can change it.
  const isStrange = /mcp_servers\s*=|\[\s*["']?mcp_servers["']?\s*\]|mcp_servers[^\n]*(?:runthrough|\\)|["'][^"'\n]*\\[^"'\n]*["']\s*[.\]]/i.test(rest);
  const codex = isStrange || (entry && !isOurs("npx", ["-y", entry[1]])) ? "strange" : entry ? "connected" : "";
  return { claude, codex };
}

/** Writes the two files. Everything else in them stays. Gives the files that changed. */
export function writeProjectFiles(folder, address = packageAddress()) {
  const changed = [];
  const save = (file, text) => { mkdirSync(dirname(join(folder, file)), { recursive: true }); writeFileSync(join(folder, file), text); changed.push(file); };
  const now = readProjectFiles(folder);
  for (const [ai, file] of Object.entries(PROJECT_FILES)) {
    if (now[ai] === "strange") throw new TeamError(`The file ${file} has a Runthrough entry that this version does not know. Look at it, remove the entry, and try again.`);
  }
  if (!now.claude) {
    const path = join(folder, PROJECT_FILES.claude);
    const old = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    save(PROJECT_FILES.claude, `${JSON.stringify({ ...old, mcpServers: { ...old.mcpServers, runthrough: { command: "npx", args: ["-y", address] } } }, null, 2)}\n`);
  }
  if (!now.codex) {
    const path = join(folder, PROJECT_FILES.codex);
    const old = existsSync(path) ? readFileSync(path, "utf8").trimEnd() : "";
    save(PROJECT_FILES.codex, `${old}${old ? "\n\n" : ""}${tomlEntry(address)}`);
  }
  return changed;
}

/** The full path of a program, or "". Windows adds endings such as ".cmd". Never looks in the present folder. */
export function findProgram(name, env = process.env) {
  const endings = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD").split(";") : [""];
  for (const folder of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!folder || folder === ".") continue;
    for (const ending of endings) if (existsSync(join(folder, name + ending))) return join(folder, name + ending);
  }
  return "";
}

/** Runs a program of the person. All words come from Runthrough, never from the repository or a teammate. */
export function runProgram(path, args, { cwd, show = false } = {}) {
  return new Promise((resolve) => {
    const isScript = /\.(cmd|bat)$/i.test(path); // Windows can start these only through its command line.
    const child = isScript
      ? spawn(`"${path}" ${args.map((word) => `"${word}"`).join(" ")}`, { cwd, shell: true, stdio: show ? "inherit" : "pipe" })
      : spawn(path, args, { cwd, stdio: show ? "inherit" : ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout?.on("data", (part) => { text += part; });
    child.stderr?.on("data", (part) => { text += part; });
    child.on("error", (error) => resolve({ ok: false, text: error.message }));
    child.on("close", (code) => resolve({ ok: code === 0, text }));
  });
}

/** The words that connect an AI by hand. Claude Code keeps it for this one folder. Codex can only keep it for all projects. */
export function connectWords(ai, address = packageAddress()) {
  // Without "cmd /c", Claude Code on Windows cannot start npx.
  const start = [...(process.platform === "win32" ? ["cmd", "/c"] : []), "npx", "-y", address];
  return ai === "claude" ? ["mcp", "add", "--scope", "local", "runthrough", "--", ...start] : ["mcp", "add", "runthrough", "--", ...start];
}
