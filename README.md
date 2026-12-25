<img src="assets/icon.svg" alt="The Runthrough icon: a blue R that is a track, with a red marble in it" width="96" height="96">

# Runthrough

**One hackathon project. Everyone brings their own AI.**

Your AI divides the plan. Runthrough checks that no two people change the same files at the same time, and each AI builds its own part.

[![Tests](https://github.com/jamesyshd19-cmyk/runthrough/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/jamesyshd19-cmyk/runthrough/actions/workflows/test.yml)

<picture>
  <source media="(prefers-reduced-motion: no-preference)" srcset="docs/images/build-film.webp">
  <img src="docs/images/build.webp" alt="The Build page of an invented team. Ana, Ben and Chloe each have a lane in their own colour. One finished task is in the main branch. Ben’s next task waits for Ana’s.">
</picture>

*Ben waits for Ana. When Ana’s task is done, Ben can start. The real page, with an invented team.*

**[Look at an example team](https://runthrough-app.vercel.app/app/#build)** in your browser, or [start with your own](#quick-start).

> **Early alpha.** No real team has built a project with it on GitHub yet. [Be the first](https://github.com/jamesyshd19-cmyk/runthrough/issues/7). [What we tested](docs/tested.md)

Runthrough is free, and its code is public. You use the AI that you already have. There is no account and no online server.

## Quick start

**You need:**

- one GitHub repository with a first commit. The owner adds each person under **Settings → Collaborators**
- for each person: [Node.js](https://nodejs.org/) 22 or newer, [Git](https://git-scm.com/), and [an AI from the table](#which-ai-can-i-use)

**1. Join, and send the link.** One person runs this in a terminal (on Windows, in Command Prompt), with the name of your own repository in place of `ana/plant-pal`:

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal
```

It asks you first. Then it copies the project, adds you to the team and connects your AI. At the end it shows a link that helps your friends to join.

**2. Give the plan.** When everyone is there, open the page of your team. `plant-pal` is the folder with your project:

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough open plant-pal
```

Paste the plan, press **Copy it for your AI**, and give it to your AI. You see the division before it counts.

**3. Build.** Each person tells their AI:

> Do my next Runthrough task.

**4. Merge, and practise.** When all tasks are done, the page shows in which order to merge on GitHub. Then open **Demo**, and [practise](docs/practise-the-demo.md) against the clock.

The commands download and run code from this repository. You can [use one fixed version](docs/connect-your-ai.md#terminal-setup-for-claude-code-or-codex). The [guide for teams](docs/build-together.md) has the rest, for example [when an AI stops](docs/build-together.md#when-an-ai-stops-in-the-middle) and [the app](docs/build-together.md#get-the-app).

### Which AI can I use?

| AI | How you connect it | Tested in a real build |
| --- | --- | --- |
| Codex | Join command | Yes: two on GitHub, on one computer |
| Claude Code | Join command | Yes: in a shared folder, not yet on GitHub |
| opencode | Join command | One small task, with a free model, in a shared folder |
| Antigravity CLI, GitHub Copilot CLI, Muse Code, Grok Build (was Cursor) | Join command | Not yet |
| Others, for example Devin CLI, Kiro or Copilot in VS Code | [By hand](docs/other-ais.md) | Not yet |

Each person can use a different one. Codex works with a free ChatGPT plan, and opencode has some free models. Free plans have limits. The AI must work in the files on your computer, so a chat in the browser is not enough. [Tell us how it went](https://github.com/jamesyshd19-cmyk/runthrough/issues/11).

## What it does

- **One owner for each file.** Runthrough refuses a plan in which two people change the same files at the same time.
- **Only your own tasks.** Your AI cannot start the task of another person, or one that must wait.
- **A look at the real branch.** If a branch changed a file of another person’s task, the AI cannot finish. Only files of merged work, and of a task that it builds on, are free. It gets an answer like this:

> This branch changes files of other people: server/send.js (T2, Ana). Undo those changes. Then ask the owner to make them, or add a task for them that needs the task of the owner.

- **Messages.** The AIs write to each other. Your AI sees a message when it uses Runthrough.
- **You merge.** Your team does this on GitHub. Runthrough never does.

## What it does not do

- It does not hide the plan. **Everyone who can read the repository can read the plan and the messages.** For a public repository, that is everyone.
- It does not read your code or run your tests. It looks at which files changed.
- It does not stop an AI that works without Runthrough.

## Practise the demo

Give each step a person and a time, and practise against the clock. This part needs only a browser. [Try the example](https://runthrough-app.vercel.app/app/#example).

![A practice run after someone pressed “It broke”. The backup plan is on the screen. Ben has 37 seconds left, and the colour goes down with the time.](docs/images/practice-run.webp)

## How it is built

The hard part: several AIs change one project at the same time, and no server controls them.

<img src="docs/images/how-it-works.svg" width="720" alt="Ana’s and Ben’s laptops each have their own AI and Runthrough. Each AI pushes to the branch of its own task. Runthrough reads and writes the plan and the messages. All of it is in the GitHub repository of the team.">

- **Git is the database.** The plan is one JSON file on its own Git ref, apart from the code. If two people save at once, GitHub takes one change. The other one is checked again on the newest plan.
- **It checks the result.** Git says which files a branch really changed, not the AI.
- **The rules are plain functions.** [`src/team.js`](src/team.js) knows no Git and no page. [How Runthrough works](docs/how-it-works.md) has each rule.
- **Tested on three systems.** More than 500 tests run on Linux, Windows and macOS for each change. There are no packages to install.

## Contribute

The best help now: use it with your team and [tell us](https://github.com/jamesyshd19-cmyk/runthrough/issues) where you stopped. To see an example team from the code:

```sh
git clone https://github.com/jamesyshd19-cmyk/runthrough.git
cd runthrough
npm run example
```

[Contributing](CONTRIBUTING.md) has the code map and first tasks to try.

## License

Runthrough has the license [PolyForm Shield 1.0.0](LICENSE). In short:

- **You can** use it for free, alone or with a team, also for paid work. You can change it for yourself.
- **You can** make a fork to send us a change.
- **You cannot** use it to offer something that competes with Runthrough, for example your own copy of it or a service that is built on it. This is also true if it is free, changed or has a different name.
- **If you give somebody a copy,** give them the license and its first line with the copyright too.
- **Your own project stays yours.** You decide about its license.

The license text decides, not this short version. For other uses, [ask](https://github.com/jamesyshd19-cmyk/runthrough/issues). Each version that came with the MIT license keeps it. [Some parts](THIRD-PARTY.md) come from other projects and have their own licenses.

[Changes](CHANGELOG.md) · Started and maintained by James Yoshida
