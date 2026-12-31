#!/usr/bin/env node
// One command for people and for assistants. In a terminal it opens the page.
// An assistant starts it without a terminal, and gets the tools.
const [major] = process.versions.node.split(".");
if (Number(major) < 22) {
  console.error(`Runthrough needs Node.js 22 or newer. This computer has ${process.versions.node}. Install a newer one from https://nodejs.org/`);
  process.exit(1);
}
const [mode = process.stdin.isTTY ? "open" : "mcp", ...words] = process.argv.slice(2);

const { requestedAddress, withoutProjectPrograms } = await import("./team/connect.mjs");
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
  const [{ folderOf, open }, { command }] = await Promise.all([import("./serve.mjs"), import("./join.mjs")]);
  await command(() => open({ show: true, folder: folderOf(...words) }));
} else if (mode === "join" || mode === "setup") {
  const [{ folderOf }, { command, joinCommand, setupCommand }] = await Promise.all([import("./serve.mjs"), import("./join.mjs")]);
  await command(() => (mode === "join" ? joinCommand(words[0]) : setupCommand({ folder: folderOf(...words) })));
} else if (mode === "app") {
  const [{ appCommand }, { command }] = await Promise.all([import("./app.mjs"), import("./join.mjs")]);
  await command(() => appCommand(words));
} else {
  const isHelp = ["help", "--help", "-h"].includes(mode);
  const { startLine, versionNote } = await import("../src/invite.js");
  const { command } = await import("./join.mjs");
  await command(() => {
    const address = requestedAddress();
    (isHelp ? console.log : console.error)(`Write one of these after “${startLine(address)}”.\n${versionNote(address)}\nIn place of “folder”, write the name of the folder of your project:\n  join owner/name    joins a team\n  open folder        opens your team's page\n  app folder         puts Runthrough with your other apps\n  setup folder       connects the AI of each teammate\n  mcp                starts the tools for an AI`);
  });
  if (!isHelp) process.exitCode = 1;
}
