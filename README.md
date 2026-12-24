# Runthrough

**Build your hackathon project together. Each with your own AI.**

Runthrough is a free, open-source tool for hackathon teams. One person pastes the plan. Runthrough divides the work evenly, and each person's own AI does its own tasks, each on its own branch in your GitHub repository. The AIs send each other messages. Then you plan and practise the demo in the same app.

You bring your own Claude Code or Codex. Runthrough has no AI, no account and no online server.

**[Open Runthrough](https://runthrough-app.vercel.app/app/)**, [try the example team](https://runthrough-app.vercel.app/app/#build) or see the [website](https://runthrough-app.vercel.app/).

![The Build page with an example team. Ben has finished the soil sensor. Ana and Chloe work on their tasks. The task that connects the parts waits for Ana.](site/images/build-1040.webp)

**Early beta.** No hackathon team has used it yet. [Tell us what is wrong or missing](https://github.com/jamesyshd19-cmyk/runthrough/issues).

We tested it with one Claude Code and one Codex in two copies of a small test project on one computer. They built it from one pasted plan, and their branches joined without a conflict. The shared repository was a folder on that computer. We have not tested it on GitHub itself yet.

## Start with your team

You need a GitHub repository with a first commit. Each person must be able to push to it, and needs [Node.js](https://nodejs.org/) 22 or newer, [Git](https://git-scm.com/) and Claude Code or Codex.

1. **Each person connects their AI.** Run one of these once in a terminal:

   ```sh
   claude mcp add --scope user runthrough -- npx -y github:jamesyshd19-cmyk/runthrough
   codex mcp add runthrough -- npx -y github:jamesyshd19-cmyk/runthrough
   ```

2. **Each person joins.** Start your AI in your copy of the repository. Say: "Join the Runthrough team as Ana", with your own first name.
3. **One person gives the plan.** Open the page with the command below. Paste your plan there, press "Copy it for your AI", and paste it into your AI. Your AI shows you the division before it saves it.
4. **Each person builds.** Say: "Do my next Runthrough task".

To open the page with the plan and the board, run this in a terminal in the repository:

```sh
npx -y github:jamesyshd19-cmyk/runthrough
```

The [guide for teams](docs/build-together.md) has the rest: what the tools refuse, what to do when the plan changes, and problems.

## How it works

1. **Plan.** The AI makes tasks from your plan. Each task has its files, its minutes and a check that shows when it is done. Runthrough divides them by minutes. It refuses a plan in which two people change the same files at the same time.
2. **Build.** Your AI gets one task that is yours, with the finished work under it. It cannot take a task of another person or one that waits for other work. When the task is done, your AI pushes the branch. Runthrough refuses the branch if it changed files of another person's task. Then the next task that waited is ready.
3. **Practise.** Plan the demo with owners and times, and practise it with a timer and a backup.

The shared plan and the messages are in your GitHub repository, apart from the code. **Anyone who can read the repository can read them.** For a public repository, that is everyone.

What it does not do:

- An AI that does not use Runthrough can still edit any file on its own laptop.
- An AI sees a message the next time it uses Runthrough, not at once.
- Runthrough does not merge branches. Your team does that on GitHub.

## Practise the demo

This part needs only a browser. It works without an AI and without GitHub. Look at the [example demo](https://runthrough-app.vercel.app/app/#example) first.

![A practice run after someone pressed “It broke”. The backup is on the screen, Ben has 37 seconds left, and his colour drains as the time runs out.](docs/practice-run.png)

1. **Plan.** Write the one thing judges must see. Give each step an owner, a time and notes on what to say.
2. **Decide on a backup.** Write when you switch to it and what you show then.
3. **Practise.** Start a run. Press **It broke** to practise the backup. After each run, compare the planned times with the real times.
4. **Get ready.** The side panel shows six checks. When all six pass, it turns green:

| Check | It passes when |
| --- | --- |
| The one thing to see | You wrote it down |
| Steps and owners | Each step has a title and an owner |
| Fits the time limit | The planned time is within the limit |
| A backup plan | You wrote when to switch and what to do |
| Backup practised | You used the backup in a run of this version that took at least 10 seconds |
| Two good runs in a row | Both runs worked, were within the limit, took at least half of the planned time and skipped no step |

If you change the demo, the two practice checks start again. A run of the old version proves nothing about the new one.

The app also has a submission list with a deadline, questions that judges can ask with a practice mode, and a run sheet to print.

### Let your AI write the demo plan

- **Copy and paste, with any assistant.** Select **Use your AI** in the app and copy the prompt. Paste the answer back, look at the draft, and open it as a new plan.
- **Ask Claude Code or Codex.** The connection from [Start with your team](#start-with-your-team) also makes demo plans. Your AI gives you a link that opens the draft.
- **Claude Desktop** has a [file to install](https://runthrough-app.vercel.app/runthrough.mcpb). It makes demo plans only. It does not have the team tools.

Runthrough never sees your login. [Connect your AI](docs/connect-your-ai.md) shows what is sent where, and how to remove it.

## Run it on your computer

After you download it, the demo part also works without internet. You need [Node.js](https://nodejs.org/) 22 or newer and a browser. There are no packages to install and no account.

```sh
git clone https://github.com/jamesyshd19-cmyk/runthrough.git
cd runthrough
npm start
```

No Git? Select **Code → Download ZIP** on GitHub, extract it, open a terminal in that folder and run `npm start`.

The app opens in your browser. If it does not, open the address that the terminal shows. The server runs only on your computer. It tries port 4173 first, then the next free port. Set `NO_OPEN=1` to keep the browser closed. Press Ctrl+C to stop.

## Saving and sharing a demo plan

You can keep several plans in one browser. Tabs on the same address share saved plans.
A different port, browser or device has separate storage. Clearing browser data can erase your plans. Safari can also delete them after a week without a visit.
Use **Share or save → Save file** to keep a JSON copy with runs and answers.
Use **Your plans → Open file** to restore it. If you have that plan already, you can join the two: the newest edit of each part stays, and so do the newest 50 runs. So two laptops can work on one plan.
You can also print a run sheet.

A share link contains a copy of the plan, including notes. It leaves out runs and answers.
Anyone with the link can read it. Check the contents before you share it.
A link to 127.0.0.1 only works if the recipient also runs the app at that address.

There is no account, and demo plans do not sync between devices. Each plan keeps up to 50 runs.
Runthrough relies on your report of what worked. It cannot test your demo or record your screen.

## Code map

| Path | Purpose |
| --- | --- |
| `index.html`, `styles.css` | App layout and appearance |
| `src/app.js`, `src/ui/` | Screen updates and user actions |
| `src/plan.js`, `src/starters.js` | Plan data, limits and examples |
| `src/session.js`, `src/readiness.js` | Timing and readiness checks |
| `src/submission.js` | Checklist progress and deadline |
| `src/team.js`, `src/team-example.js` | Rules for the team's tasks and messages, and the example team |
| `scripts/team/` | The shared plan and the branches in Git |
| `src/share.js`, `src/storage.js` | Files, links and browser storage |
| `src/assist.js` | Prompts and AI answers |
| `scripts/cli.mjs`, `scripts/mcp/` | The command, and the tools for Claude Code and Codex |
| `scripts/mcp.mjs` | The demo tools for Claude Desktop |
| `site/` | Project website |
| `scripts/` | Local server and build |

## Tests and build

- `npm test` runs the rule tests in `test/`.
- `npm run test:browser` runs the app tests in `e2e/` with an installed Chrome, Chromium or Edge. It skips them if it finds none. Set `CHROME_PATH` to the browser executable if needed.
- `npm run build` replaces `dist/` with the website and the app in `dist/app/`. The command does not publish it.
- The website runs on Vercel. `vercel.json` has the settings. A maintainer publishes it with `vercel --prod`.

See [Build together](docs/build-together.md), [How the demo part works](docs/how-it-works.md), [Contributing](CONTRIBUTING.md) and [Changes](CHANGELOG.md).

## License

[MIT](LICENSE)
