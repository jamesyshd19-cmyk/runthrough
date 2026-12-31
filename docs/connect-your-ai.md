# Connect your AI

This page shows how to connect an AI by hand, and how it plans the demo with you. To divide and build the whole project with your team, read [Build together](build-together.md).

Your assistant writes the draft. Runthrough checks the timing, owners and backup.
Open the draft to practise and complete the six checks. Your usual assistant limits apply.

## Copy and paste with ChatGPT or Claude

1. Open [the demo part of Runthrough](https://runthrough-app.vercel.app/app/#demo) and select **Use your AI**.
2. Choose **Draft a demo plan**. Describe the project and team. Check what the prompt includes, then select **Copy the prompt**.
3. Paste it into your assistant. Copy its whole reply and paste it below **Paste the answer here**.
4. Select **Check the answer**. Review the draft before you open it.

## Claude Desktop on Mac or Windows

Claude Desktop includes the software you need. You can skip the terminal, Node.js and Git.
This way is new. We tested the program inside the file, but nobody has reported an install in Claude Desktop yet. [Tell us how it went](https://github.com/jamesyshd19-cmyk/runthrough/issues).

1. [Download Runthrough for Claude Desktop](https://runthrough-app.vercel.app/runthrough.mcpb).
2. Double-click `runthrough.mcpb` to open it in Claude Desktop. Review the tools and select **Install**.
   This extension comes directly from Runthrough. Anthropic has not verified it. Install it only if you trust the source.
3. Start a new chat. Try this request and approve the tool if asked.

> Plan my hackathon demo with Runthrough. We have two minutes. Jo shows how Sprout waters a dry plant. If the pump fails, Jo can play a video. Give me the draft link.

If the file does not open, go to **Settings → Desktop app**. Next to **Extensions**, select **Manage**.
Choose **Advanced settings → Install Extension…** and select the file.
In older versions, start at **Settings → Extensions**.
To remove it, return to the extensions list, select **Runthrough** and uninstall it.
See [Claude’s guide to local extensions](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

## Terminal setup for Claude Code or Codex

To build with a team, use [the join command](build-together.md#join-once-for-each-person). It does this for you. The commands here connect an AI by hand, for all your projects.

Both commands below need [Node.js 22 or later](https://nodejs.org/), npm and [Git](https://git-scm.com/).
Choose one setup below. For GitHub Copilot, Cursor (now Grok Build) and others, see [Use a different AI](other-ais.md). The assistant starts a small local program using the Model Context Protocol (MCP).
[`npx -y`](https://docs.npmjs.com/cli/v11/commands/npx/) downloads and runs code from the repository without asking. Use only code you trust.
From version 12, npm needs `--allow-git=root` to get a package from GitHub. Without it, you see the error `EALLOWGIT`. The word allows only the package in the command.
To [pin a version](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#git-urls-as-dependencies), write one of the [releases](https://github.com/jamesyshd19-cmyk/runthrough/releases) after `github:jamesyshd19-cmyk/runthrough`, with a `#` between them. The join command takes it too:

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough#v0.5.0-alpha.2 join ana/plant-pal
```

Use your team's tag for `setup`, `join`, `open` and `app`. The current checkout keeps the tag in copied commands and in the invitation link. The example above starts a released client that predates this change. Check the tag yourself when you copy from v0.5.0-alpha.2 or earlier.

The examples below are unpinned. If you connect by hand, put the same `#` and tag after `runthrough` in the package name. Check which entry your AI uses, especially if you joined before the team added shared settings. An older personal entry in Claude Code can take priority. Restart the AI after a change.

If you join without a tag and the project has no shared settings, npm 11 and newer can keep the commit you ran in your personal AI entry. On npm 10 that entry stays unpinned. The default branch can change between starts.

For your own use you can specify a full 40-character commit ID that you reviewed. This needs npm 11 or newer. Runthrough keeps commit IDs out of shared invitations. Use a release tag for team setup.

Some older projects specify a commit in their settings. Runthrough stops if npm reports a different commit or if your personal AI command cannot match it. Have one teammate run `setup` with the agreed release tag and share both updated files. Get the new settings, then run `join` with the same tag and restart your AI.

### [Claude Code](https://code.claude.com/docs/en/mcp)

Run this once in a terminal. The `--scope user` option makes Runthrough available in every folder.

```sh
claude mcp add --scope user runthrough -- npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough
claude mcp list
```

To remove it, run `claude mcp remove --scope user runthrough`. If you used the join command, run `claude mcp remove --scope local runthrough` in the folder of the project instead. If the repository has the file `.mcp.json` from `runthrough setup`, the connection comes from this file. Then use `/mcp` in Claude Code to turn it off for you.
Claude Desktop uses the same settings for local sessions of Claude Code. The chat of Claude Desktop needs the extension at the top of this page, and has no tools for a team.

### [Codex](https://developers.openai.com/codex/mcp/)

Run this once with the Codex CLI. The desktop app, CLI and IDE extension share the settings on the same Codex host.

```sh
codex mcp add runthrough -- npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough
codex mcp list
```

To remove it, run `codex mcp remove runthrough`.

Start a new chat and try the request above. Approve the tool if asked.
If the first download times out, restart your assistant and try again.

## Open or review a plan

Open the link and check the steps. A short link works on this computer while the assistant
keeps the local program open. It keeps the last 32 short links in memory.
For a one-off command, a remote session or another device, ask for **a full link**
(`link: "full"`). Copy it exactly. If the assistant cuts it short, use the paste method above.
To review a plan, give your assistant its share link and ask it to use `read_demo_plan`.

## What stays private?

Your assistant sees what you send, including links and tool results. **Anyone with the full
link can read the speaker notes.** Leave out secrets. Links omit practice runs and answers to judges' questions.
The demo tools read no project files and send no network requests. With Claude Code or Codex, the team tools also use Git to read
and change your team's repository on GitHub. See [Who can read what](build-together.md#who-can-read-what).
For short links, the program listens only on this computer. Opening a link loads
the app from its host. The browser keeps the plan after `#` and sends none of that part
to the host. The app reads the plan in your browser.

There is no **Sign in with Claude** button. [Anthropic’s rules](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)
do not allow third-party apps to offer Claude.ai sign-in. You sign in with your assistant.
Runthrough never receives your login or an API key.

Runthrough is an independent project. Neither Anthropic nor OpenAI makes or endorses it.
