#!/usr/bin/env node
// One command for people and for assistants. In a terminal it opens the page.
// An assistant starts it without a terminal, and gets the tools.
const [mode = process.stdin.isTTY ? "open" : "mcp"] = process.argv.slice(2);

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
} else {
  console.error("Use: runthrough, runthrough open, or runthrough mcp");
  process.exitCode = 1;
}
