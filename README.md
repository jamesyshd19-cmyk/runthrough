<img src="assets/icon.svg" alt="The Runthrough icon: a blue R that is a track, with a red marble in it" width="96" height="96">

# Runthrough

**Hack together. Don’t collide.**

Each person on your hackathon team can use a different coding assistant. Runthrough shows who owns each task, which files it covers and what’s merged on GitHub.

**[Open the Plant Pal example](https://runthrough-app.vercel.app/app/#build)** · [Quick start](#quick-start) · [What we tested](docs/tested.md)

> **Early alpha.** Two Codex sessions built a small page together on GitHub. They shared one account and one computer. We also tested two computers with scripts and a private Git repository. A team with separate computers and GitHub accounts is still untested. [Try it with your team](https://github.com/jamesyshd19-cmyk/runthrough/issues/7).

![Plant Pal on the Build page. Ana, Ben and Chloe each have a lane. Ben’s sensor code is merged.](docs/images/build.webp)

*Ben’s sensor code (T1) is merged. His next task (T4) depends on Ana’s alert (T2).*

Runthrough is free and open source. You do not need an account with us. Runthrough saves your team’s plan and messages in your GitHub repository.

## Quick start

**Before you start**

- Use a GitHub repository with at least one commit. A README is enough. The owner gives everyone write access under **Settings → Collaborators**. Each teammate accepts the GitHub invitation.
- On each computer, install [Node.js](https://nodejs.org/) 22 or newer, [Git](https://git-scm.com/) and [a coding assistant](#which-ai-can-i-use).

**Choose a version together.** The examples below are unpinned. The default branch can include unreleased changes. To use one [release](https://github.com/jamesyshd19-cmyk/runthrough/releases), enter its tag in team setup or put it after `runthrough` in the package name, for example `github:jamesyshd19-cmyk/runthrough#v0.5.0-alpha.2`. [See the full join command](docs/connect-your-ai.md#terminal-setup-for-claude-code-or-codex).

This checkout carries the tag into invitations and copied commands. **Releases through v0.5.0-alpha.2 can omit it.** Check the same tag on every computer, including the AI settings and installed app. [Update together](docs/build-together.md#get-a-new-version) before anyone saves. Even marking a message as read can save the plan.

**1. Everyone joins once.** Each person, including the repository owner, runs this command in a terminal outside the project folder. On Windows, use Command Prompt. Replace `ana/plant-pal` with your repository’s owner and name.

Use only code you trust. `npx -y` downloads and runs code from this repository without asking.

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal
```

Runthrough asks before it copies the project or changes your AI settings. The first person to join shares the invitation link with the team. The link gives instructions. Only GitHub grants access.

**2. Open the board if needed.** Before you have a plan, `join` offers to open the team board in your browser. If it’s already open, skip this command. Otherwise, run it from the folder that contains your project. Replace `plant-pal` with the project folder’s name.

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough open plant-pal
```

Leave the terminal open while you use the board. Start your coding assistant in the project folder.

**3. Agree on a plan.** Once everyone has joined, choose one person to enter the team’s ideas on **Plan**. That person selects **Copy it for your AI** and pastes the result into their assistant. Review the proposed tasks, owners and files together before you approve the plan.

**4. Build.** Each person asks their assistant for the next task.

> Do my next Runthrough task.

On **Build**, **No task blockers** means no other task stands in the way. Version **v0.5.0-alpha.1** calls this **Ready to start**. Runthrough still checks Git when you start the task. For example, if a branch you need is missing, you can’t start yet.

**5. Merge and practise.** Test each branch. Follow the merge order on **Build** and choose **Create a merge commit** on GitHub. Squashing can cause conflicts when another branch builds on that work. Test the whole project, then open **Demo** and [practise](docs/practise-the-demo.md) against the clock.

The [guide for teams](docs/build-together.md) covers [what to do when an AI stops](docs/build-together.md#when-an-ai-stops-in-the-middle) and [how to get the app](docs/build-together.md#get-the-app).

### Which AI can I use?

| AI | How to connect | What we tested |
| --- | --- | --- |
| Codex | Join command | Two sessions on GitHub with one account and one computer |
| Claude Code | Join command | A project with Codex in a shared folder |
| opencode | Join command | One small task in a shared folder with a free model |
| Antigravity CLI, GitHub Copilot CLI, Muse Code, Grok Build (was Cursor) | Join command | Not yet |
| Others, for example Devin CLI, Kiro or Copilot in VS Code | [By hand](docs/other-ais.md) | Not yet |

Teammates can use different assistants. Each assistant needs access to the project files on its computer. A browser chat alone cannot do the work. [Tell us how it went](https://github.com/jamesyshd19-cmyk/runthrough/issues/11).

## What it does

- **Checks the plan.** Runthrough rejects a plan that assigns two people the same files at the same time.
- **Checks ownership.** Runthrough checks your board name against the task owner. It refuses to start a task that belongs to someone else or still depends on unfinished work.
- **Checks the branch.** Runthrough refuses to mark a task done if the branch changes another person’s files. It makes exceptions for merged work and tasks you depend on. Here’s what Ben’s assistant sees if it edits Ana’s file.

> This branch changes files of other people: server/send.js (T2, Ana). Undo those changes. Then ask the owner to make them, or add a task for them that needs the task of the owner.

- **Shares messages.** Assistants can send each other messages. Your assistant sees them the next time it uses Runthrough.

## What it does not do

- **Verify identities.** Board names are labels. They do not authenticate users. Anyone with write access can use another person’s name.
- **Hide the plan.** Everyone who can read the repository can read the plan and messages. In a public repository, that means everyone. Keep secrets out of tasks, notes and messages. [Who can read what](docs/build-together.md#who-can-read-what)
- **Review, test or merge your code.** Your team does that. Runthrough checks which files changed. It cannot stop an assistant that works outside Runthrough.

## Practise the demo

Choose who presents each step and how long they have. Rehearse in your browser. If a step fails, press **It broke** to see your backup plan. [Try the example](https://runthrough-app.vercel.app/app/#example).

![A practice run after someone pressed “It broke”. The backup plan is on the screen. Ben has 37 seconds left, and the colour goes down with the time.](docs/images/practice-run.webp)

## How it is built

[![Tests](https://github.com/jamesyshd19-cmyk/runthrough/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/jamesyshd19-cmyk/runthrough/actions/workflows/test.yml)

The board runs on each teammate’s computer. GitHub stores the shared state.

<img src="docs/images/how-it-works.svg" width="720" alt="Ana’s and Ben’s laptops each have their own AI and Runthrough. Each AI pushes to the branch of its own task. Runthrough reads and writes the plan and the messages. All of it is in the GitHub repository of the team.">

- **Storage.** Runthrough saves the plan and messages in one JSON file on `refs/runthrough/state`, separate from your code. If two people save at once, Runthrough checks the second change against the latest plan before it retries.
- **Rules.** [`src/team.js`](src/team.js) checks tasks, owners and files without calling Git or the browser. [How Runthrough works](docs/how-it-works.md) explains the checks.
- **Tests.** GitHub Actions runs tests on Linux, Windows and macOS for pull requests and pushes to `main`. The browser checks in that workflow run on Linux.

## Contribute

**Help is always welcome.** We really appreciate your changes and fixes, big or small. [See how to contribute](CONTRIBUTING.md) for a map of the code and some first tasks to try.

You can also try Runthrough with your team and [tell us where you got stuck](https://github.com/jamesyshd19-cmyk/runthrough/issues). To open the example from a local copy, run these commands.

```sh
git clone https://github.com/jamesyshd19-cmyk/runthrough.git
cd runthrough
npm run example
```

## License

Runthrough is open source under the [Apache License 2.0](LICENSE). You can use, change, share and sell it. If you share a copy or a changed version, include the license, mark the files that you changed, keep the copyright, patent, trademark and attribution notices in the source code, and keep the credit from [NOTICE](NOTICE). Section 4 of the license has the full conditions. The easiest way to keep the credit is to include the NOTICE file. The license does not let you use the Runthrough name as your own brand.

Version `v0.5.0-alpha.2` is the first release with this license. Each older version keeps the license that it came with.

[Third-party components](THIRD-PARTY.md) have their own licenses. [Ask a question](https://github.com/jamesyshd19-cmyk/runthrough/issues).

[Changes](CHANGELOG.md) · Started and maintained by James Yoshida
