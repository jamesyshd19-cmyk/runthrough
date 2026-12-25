# Use a different AI

Runthrough works with each AI that can do two things: work in the files on your computer, and use MCP tools. An AI in a browser cannot do this.
Runthrough gives no AI usage. You use your own AI, with its own limits and prices.

## Which AIs

| AI | How you connect it | Tested |
| --- | --- | --- |
| Claude Code | The join command does it | Yes, a small project with a shared folder |
| Codex | The join command does it | Yes, a small project on GitHub |
| [opencode](#opencode) | The join command does it | Only the connection, with version 2.5.1 on a Mac |
| [Antigravity CLI from Google](#antigravity-cli) | The join command does it | Not yet |
| [GitHub Copilot CLI](#github-copilot-cli) | The join command does it | Not yet |
| [Muse Code from Meta](#muse-code) | The join command shows a text for its settings file | Not yet |
| [GitHub Copilot in VS Code](#github-copilot-in-vs-code) | By hand | Not yet |
| [Cursor, now Grok Build](#cursor-now-grok-build) | By hand | Not yet |
| [A different one](#an-ai-that-is-not-in-the-list) | By hand | Not yet |

The settings come from the official page of each tool, as it was on 24 December 2026. The pages can change.
Did you try one? [Tell us how it went](https://github.com/jamesyshd19-cmyk/runthrough/issues/11).

## The steps

1. Run the join command of your team, for example `npx -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal`.
2. It shows a list of AIs. Type the number of yours. It copies the project, adds you to the team and asks before it connects your AI.
3. Is your AI not in the list? Choose **a different one**, and connect it with one of the parts below.
4. Open the project folder in your AI and say: **Show the Runthrough team status.** The answer must have your name.
5. When a task is ready for you, say: **Do my next Runthrough task.** The sentence is the same for each AI.

The first start downloads Runthrough and can be slow. If it fails, start your AI again.
If the start line that the join command shows ends in `#` and a long number, it is exactly the version that you ran. Use that line if you do not want a newer version later.

## GitHub Copilot in VS Code

1. Open the project folder in VS Code. In the chat, choose **Copilot** as the session target and **Agent** as the agent. **Ask** only answers questions.
2. Open the Command Palette and run **MCP: Add Server**. Choose **Command (stdio)**.
3. Type this command: `npx -y github:jamesyshd19-cmyk/runthrough`
4. Type the name `runthrough`. Choose **Global**, then **Copilot Global**. This is for all your projects.

VS Code can ask you before it starts the server or uses a tool. Read the request before you agree.

Copilot Free costs nothing and has a limited amount of use. Copilot Student is free for students that GitHub has verified.
Sources: [MCP servers in VS Code](https://code.visualstudio.com/docs/agent-customization/mcp-servers), [plans of Copilot](https://docs.github.com/en/copilot/get-started/plans).

## GitHub Copilot CLI

Run this in a terminal. It is for all your projects:

```sh
copilot mcp add runthrough -- npx -y github:jamesyshd19-cmyk/runthrough
```

Then run `copilot` in the project folder. It asks if you trust the folder, and it asks before it uses a tool.
The plans are the same as for Copilot in VS Code. To remove the server, run `copilot mcp remove runthrough`.
Source: [MCP servers in Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers).

## Cursor, now Grok Build

Cursor has a [new name](https://grok.com/news/cursor-is-now-grok-build) since 30 November 2026: Grok Build. The file still has the name `.cursor/mcp.json`.
Make this file in the project folder. It is only for this project. If the file is there already, add only the `runthrough` part:

```json
{
  "mcpServers": {
    "runthrough": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:jamesyshd19-cmyk/runthrough"],
      "env": { "RUNTHROUGH_REPOSITORY": "${workspaceFolder}" }
    }
  }
}
```

Restart the program. It can use a tool without a question, because its **Auto-review** mode is the recommended one. Look at **Settings > Agents > Approvals & Execution** first.
Do not commit the file, unless your team wants it. It can start a program on the computer of each teammate.

The free plan has a limited number of agent requests.
Sources: [MCP](https://docs.grok.com/build/agents-window/mcp), [modes](https://docs.grok.com/build/agents-window/agent/security/run-modes), [prices](https://grok.com/pricing).

## Antigravity CLI

Since June 2026, Gemini CLI has no free plan and does not work with Google AI Pro or Ultra. Google moved these users to Antigravity CLI.
Run this in a terminal. It is for all your projects:

```sh
agy mcp add runthrough -- npx -y github:jamesyshd19-cmyk/runthrough
```

Then run `agy` in the project folder. It asks before it uses a tool. To remove the server, run `agy mcp remove runthrough`.

The plan for individuals costs nothing and has limits.
Sources: [MCP in Antigravity](https://antigravity.google/docs/mcp/), [prices](https://antigravity.google/pricing/), [the change from Gemini CLI](https://github.com/google-gemini/gemini-cli#readme).

## opencode

Run this in a terminal. It is for all your projects. Without `--global`, the command writes a file into the project:

```sh
opencode mcp add runthrough --global -- npx -y github:jamesyshd19-cmyk/runthrough
opencode mcp list
```

The list must show `runthrough` as connected. The first time, run the second line again if the list is empty.

**opencode normally runs commands and MCP tools without a question.** It asks only for a few things, for example before it reads most `.env` files. You can [change this](https://opencode.ai/docs/permissions/).
It also starts the servers that a file in the project names, without a question. So open only projects of people you know. If the project has such a file, the join command says so and does not start opencode.
The command replaces an older entry with the name `runthrough`.

The program is open source. You need an AI model for it. Some models are free for a limited time.
Sources: [MCP in opencode](https://opencode.ai/docs/mcp-servers/), [models and prices](https://opencode.ai/docs/console/models/).

## Muse Code

Muse Code from Meta has no command that adds a server. Put this text into the file `~/.config/muse/settings.json`. It is for all your projects. If the file has text already, add only the `runthrough` part:

```json
{
  "schema_version": 1,
  "mcp_servers": {
    "runthrough": {
      "mode": "optional",
      "transport": "stdio",
      "command": "npx",
      "args": ["-y", "github:jamesyshd19-cmyk/runthrough"]
    }
  }
}
```

Then run `muse` in the project folder and type `/mcp`. The list must have `runthrough`. Without `"mode": "optional"`, Muse Code stops when a server does not start.
By its documentation, it asks before it uses a tool that can change something. To remove Runthrough, delete the part from the file.
Sources: [MCP in Muse Code](https://dev.meta.ai/docs/muse-code/extending), [settings](https://dev.meta.ai/docs/muse-code/configuration), [plans](https://dev.meta.ai/docs/muse-code/subscriptions).

## An AI that is not in the list

Find the page about MCP servers in the documentation of your AI. Add a local server (also called stdio) with these values:

- Name: `runthrough`
- Command: `npx`
- Arguments: `-y` and `github:jamesyshd19-cmyk/runthrough`

## If your team ran "runthrough setup"

Then the project has a file `.mcp.json` that starts Runthrough. By its documentation, Copilot CLI reads this file too. Copilot in VS Code can perhaps use it.
So first trust the project and ask for the team status. If that works, you do not have to connect Runthrough yourself. We have not tested this.

## Problems

| You see | Do this |
| --- | --- |
| "This folder is not a Git repository", or a different team | Your AI starts Runthrough in a different folder. Add an environment variable to the server: `RUNTHROUGH_REPOSITORY`, with the full path of your project folder |
| The server does not start on Windows | On Windows, the join command uses `cmd /c npx`. Try that if `npx` does not start: the command is `cmd`, and the arguments are `/c`, `npx`, `-y` and `github:jamesyshd19-cmyk/runthrough` |
| Your AI answers without a tool | Say the name: "Use the tool team_status of Runthrough" |
| "Join the team first" | Run the join command first, or say "Join the Runthrough team as" and your name |

These tools are independent. Their makers do not make or endorse Runthrough.
