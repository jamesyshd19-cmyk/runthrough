<img src="assets/icon.svg" alt="The Runthrough icon: a blue R that is a track, with a red marble in it" width="96" height="96">

# Runthrough

**One hackathon project. Everyone brings their own AI.**

Your AI divides the plan. Runthrough checks the division, and each AI builds only its own part.

![The Build page of an invented team. Ana, Ben and Chloe each have a lane in their own colour. Ana’s AI works on T2. Ben’s next task waits for it. One finished task is in the main branch.](docs/images/build.webp)

**[Look at an example team](https://runthrough-app.vercel.app/app/#build)** in your browser, or [start with your own](#quick-start).

> **Early alpha.** It passes its tests, but no real team has built a project with it on GitHub yet. [Be the first](https://github.com/jamesyshd19-cmyk/runthrough/issues/7). [What we tested](docs/tested.md) · [Tell us what broke](https://github.com/jamesyshd19-cmyk/runthrough/issues)

Runthrough is free, and its code is public. It gives no AI usage: you use the AI that you already have. There is no Runthrough account and no online server.

## Quick start

**You need:**

- one GitHub repository with a first commit. The owner adds each person under **Settings → Collaborators**
- for each person: [Node.js](https://nodejs.org/) 22 or newer, [Git](https://git-scm.com/), and Claude Code or Codex. You can also connect [a different AI](docs/other-ais.md) yourself. We have not tested a task with one

**1. Join, and send the link.** One person runs this, with the name of your own repository in place of `ana/plant-pal`:

```sh
npx -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal
```

It copies the project, adds you to the team, and connects your AI or shows you how. It asks you first. Then it shows a link for your friends. The page behind the link shows them each step.

**2. Give the plan.** When everyone is there, open the page of your team, in the same place in the terminal. `plant-pal` is the folder with your project:

```sh
npx -y github:jamesyshd19-cmyk/runthrough open plant-pal
```

Paste the plan, press **Copy it for your AI**, and paste it into your AI. You see the division before it counts.

**3. Build.** Each person tells their AI:

> Do my next Runthrough task.

![The pages of two people, side by side. Ana’s AI works on T2. Ben’s page says that he waits for Ana, and it has a button to write to her.](docs/images/two-laptops.webp)

*The real page, with an invented team.*

**4. Merge, and practise.** When all tasks are done, the page shows in which order to merge on GitHub. Then open **Demo**, and [practise](docs/practise-the-demo.md) against the clock.

The commands download and run code from this repository. You can read it first and [use one fixed version](docs/connect-your-ai.md#terminal-setup-for-claude-code-or-codex). The [guide for teams](docs/build-together.md) has the rest, for example what to do when an AI stops in the middle.

## Get the app

Runthrough can have its own icon and its own window. Run this where the folder of your project is:

```sh
npx -y github:jamesyshd19-cmyk/runthrough app plant-pal
```

The app opens this one project. Without Chrome or Edge, it opens a browser tab. For a new version or a different project, run the command again. To remove the app, write `--remove` in place of the folder. On Windows and Linux, only automatic tests check it.

## What it does

- **One owner for each file.** Runthrough refuses a plan in which two people change the same files at the same time.
- **Only your own tasks.** Your AI cannot start a task of another person, or one that waits for other work.
- **A look at the real branch.** If a branch changed a file of another person’s task, the AI cannot finish. It gets an answer like this:

> This branch changes files of other people: server/send.js (T2, Ana). Undo those changes. Then ask the owner to make them, or add a task for them that needs the task of the owner.

- **The AIs send messages.** Your AI sees them when it uses Runthrough, for example when it starts or finishes a task.
- **You merge.** Your team reviews and merges the branches on GitHub. Runthrough never does.

## What it does not do

- It does not hide the plan. **Everyone who can read the repository can read the plan and the messages.** For a public repository, that is everyone. The page tells you when GitHub shows yours to everyone.
- It does not read your code or run your tests. It looks at which files changed.
- It does not stop an AI that works without Runthrough.

## How it works

The plan and the messages are in your team’s own repository, apart from the code.

```mermaid
flowchart LR
  subgraph ana["Ana's laptop"]
    A["Claude Code"] <--> RA["Runthrough"]
  end
  subgraph ben["Ben's laptop"]
    B["Codex"] <--> RB["Runthrough"]
  end
  subgraph repo["Your team's GitHub repository"]
    P["Plan and messages<br/>refs/runthrough/state"]
    C["Code<br/>one branch for each task"]
  end
  RA <--> P
  RB <--> P
  RA -. checks .-> C
  RB -. checks .-> C
  A --> C
  B --> C
```

The rules are plain functions: [`src/team.js`](src/team.js), with their [tests](test/team.test.js). [How Runthrough works](docs/how-it-works.md) has each rule.

## Practise the demo

Give each step a person and a time. Then practise against the clock. Press **It broke**, and your backup plan is on the screen. This part needs only a browser. [Try the example](https://runthrough-app.vercel.app/app/#example) or read the [guide for the demo](docs/practise-the-demo.md).

![A practice run after someone pressed “It broke”. The backup plan is on the screen. Ben has 37 seconds left, and the colour goes down with the time.](docs/images/practice-run.webp)

## Contribute

The best help now: use it with your team and [tell us](https://github.com/jamesyshd19-cmyk/runthrough/issues) where you stopped. [Contributing](CONTRIBUTING.md) has the code map and first tasks to try. There are no packages to install:

```sh
git clone https://github.com/jamesyshd19-cmyk/runthrough.git
cd runthrough
npm start
```

## License

Runthrough is free, and everyone can read the code. Its license is [PolyForm Shield 1.0.0](LICENSE). In short:

- **You can** use it for free, alone or with a team, also for paid work. You can change it for yourself.
- **You can** make a fork to send us a change.
- **You cannot** use it to offer something that competes with Runthrough, for example your own copy of it or a service that is built on it. This is also true if it is free, changed or has a different name.
- **If you give somebody a copy,** give them the license and its first line with the copyright too.
- **Your own project stays yours.** You decide about its license.

The license text decides, not this short version. If you want to do something else with the code, [ask](https://github.com/jamesyshd19-cmyk/runthrough/issues). Each version that came with the MIT license keeps it. [Some parts](THIRD-PARTY.md) come from other projects and have their own licenses.

[Changes](CHANGELOG.md) · Started and maintained by James Yoshida
