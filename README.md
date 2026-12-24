# Runthrough

**Build your hackathon project together, in one GitHub repository. Each person uses their own AI.**

One person pastes the plan. Runthrough divides the work evenly, gives each task its own branch, and shows which tasks can start. Your AI does only your tasks. When the project works, you practise the demo in the same app.

**[See an example team](https://runthrough-app.vercel.app/app/#build)** · [Practise a demo](https://runthrough-app.vercel.app/app/#example) · [Website](https://runthrough-app.vercel.app/)

![Two pages of one project, side by side. Ana and Ben each have their own tasks. Ben's task T3 waits for Ana's task T1. When T1 is done, T3 becomes ready on Ben's page.](docs/images/two-laptops.gif)

*The real app, with two copies of one project on one computer. A script did the tasks here in place of the AIs.*

> **Early beta.** One Claude Code and one Codex built a small test project from one pasted plan, in two copies on one computer, with a shared folder in place of GitHub. In one more test, a real Claude Code stopped in the middle, and a real Codex finished its task from the saved work. In another run, it was the other way around. These tests also used a shared folder on one computer. The rule and Git tests run on Linux, Windows and macOS. Nobody has used it with a shared repository on GitHub, on a Windows laptop or in a real team yet. [Tell us what is wrong or missing](https://github.com/jamesyshd19-cmyk/runthrough/issues).

Runthrough is free and open source. It has no AI, no account of its own and no online server. You use the AI that you already have.

When a task is done, Runthrough looks at its branch. If the branch changed a file that is reserved for another person, the AI gets an answer like this:

> This branch changes files of other people: server/send.js (T2, Ana). Undo those changes. Then ask the owner to make them, or add a task for them that needs the task of the owner.

## Quick start

Your team needs one GitHub repository with a first commit, and each person must be able to push to it. On GitHub, the owner adds people under **Settings → Collaborators**. Each person needs [Node.js](https://nodejs.org/) 22 or newer, [Git](https://git-scm.com/), and Claude Code or Codex. Do you have a different AI, such as GitHub Copilot or Cursor (now Grok Build)? You can [connect it yourself](docs/other-ais.md). We have not tested a task with those yet.

**1. One person joins and sends the link.** Run this in a terminal, with the name of your own repository:

```sh
npx -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal
```

The command copies the project, adds you to the team and connects your AI. It shows you what it will do and asks you first.

**For developers:** the command downloads and runs code from this repository. You can read the code first and [use one fixed version](docs/connect-your-ai.md#terminal-setup-for-claude-code-or-codex).

Then send your friends the link that the command shows, for example `https://runthrough-app.vercel.app/join/#ana/plant-pal`. That page shows each friend every step, also a person who never used a terminal. The **Build** page has it too, under **Copy the invitation**. The link gives no access: only GitHub does that.

**2. One person gives the plan.** Wait until everyone has joined. Then open the page in the folder of the project:

```sh
npx -y github:jamesyshd19-cmyk/runthrough
```

Paste the plan, select **Copy it for your AI**, and paste it into your AI. The AI shows the division before it saves it.

**3. Each person builds.** Tell your AI:

> Do my next Runthrough task.

The page shows who does what, what waits, and the messages of the AIs:

![The Build page with an example team. Ben has finished the soil sensor. Ana and Chloe work on their tasks. The task that connects the parts waits for Ana.](site/images/build-1040.webp)

The [guide for teams](docs/build-together.md) has the rest: what to do when an AI stops in the middle or the plan changes, and help with problems.

## How it works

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

- **One owner for each file.** Each task names its files, its minutes and a check that shows when it is done. Runthrough refuses a plan in which two people change the same files at the same time.
- **Only your own work.** Your AI cannot take a task of another person, or one that waits for other work.
- **A look at the real branch.** When a task ends, Runthrough looks at the files on the pushed branch. It refuses the branch if it changed files of another person's task.
- **The AIs talk to each other.** Your AI sees new messages when it looks at the team or starts a task. It also gets the notes of the tasks that its own task needs.
- **You stay in control.** Your team reviews and merges the branches on GitHub. Runthrough never merges.

The rules are plain functions without Git or a page: [`src/team.js`](src/team.js), with their [tests](test/team.test.js). The part that uses Git is [`scripts/team/git.mjs`](scripts/team/git.mjs). [How Runthrough works](docs/how-it-works.md) has each rule.

## Limits

- **Anyone who can read the repository can read the plan and the messages.** For a public repository, that is everyone.
- An AI that does not use Runthrough can still edit any file on its own laptop.
- Runthrough looks at which files changed. It does not read the code or run your tests.
- The minutes are an estimate, so an even division on paper can feel uneven later.

## Practise the demo

This part needs only a browser. It works without an AI and without GitHub.

![A practice run after someone pressed “It broke”. The backup is on the screen, Ben has 37 seconds left, and his colour drains as the time runs out.](docs/practice-run.png)

Give each step an owner and a time, decide on a backup, and practise with a timer until six checks turn green. The app also has a submission list, questions that judges can ask, and a run sheet to print. The [guide for the demo](docs/practise-the-demo.md) shows how.

## Contribute

You can help without knowing the code: use it with your team, and [tell us](https://github.com/jamesyshd19-cmyk/runthrough/issues) where you got stuck. [Contributing](CONTRIBUTING.md) has the code map, the tests and first tasks to try. There are no packages to install:

```sh
git clone https://github.com/jamesyshd19-cmyk/runthrough.git
cd runthrough
npm start
```

[Changes](CHANGELOG.md) · [MIT license](LICENSE) · Made by James Yoshida
