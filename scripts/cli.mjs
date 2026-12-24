#!/usr/bin/env node
// One command for people and for assistants. In a terminal it opens the page.
// An assistant starts it without a terminal, and gets the tools.
const [mode = process.stdin.isTTY ? "open" : "mcp", ...words] = process.argv.slice(2);

const { withoutProjectPrograms } = await import("./team/connect.mjs");
const PATH = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH"); // Windows writes it as "Path".
if (PATH) process.env[PATH] = withoutProjectPrograms(process.env[PATH]);

if (mode === "mcp") {
  const [{ serveTools }, demo, team, { closeLinks }] = await Promise.all(
    ["server", "tools", "team-tools", "links"].map((name) => import(`./mcp/${name}.mjs`)));
  const isTeamTool = (name) => team.teamTools.some((tool) => tool.name === name);
  try {
    await serveTools({
      tools: [...team.teamTools, ...demo.tools], instructions: team.instructions,
      callTool: (name, args) => (isTeamTool(name) ? team.callTeamTool : demo.callTool)(name, args),
    });
  } finally {
    closeLinks();
  }
} else if (mode === "open") {
  const { open } = await import("./serve.mjs");
  await open({ show: true });
} else if (mode === "join" || mode === "setup") {
  const { command, joinCommand, setupCommand } = await import("./join.mjs");
  await command(() => (mode === "join" ? joinCommand(words[0]) : setupCommand()));
} else if (mode === "app") {
  const [{ appCommand }, { command }] = await Promise.all([import("./app.mjs"), import("./join.mjs")]);
  await command(() => appCommand(words));
} else {
  console.error("Use one of these:\n  runthrough                    opens your team's page\n  runthrough join owner/name    joins a team\n  runthrough setup              connects the AI of each teammate\n  runthrough app                puts Runthrough with your other apps\n  runthrough mcp                starts the tools for an AI");
  process.exitCode = 1;
}
