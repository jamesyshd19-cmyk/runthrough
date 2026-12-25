# Contributing to Runthrough

Clone the repository or extract the ZIP. Use Node.js 22 or newer.
Run `npm run example` in the project folder. It shows the page with an example team. No install step is needed.
`npm start` is for the project of a real team, so it does not help here.

## Who decides

James Yoshida started Runthrough and maintains it. Everyone can suggest a change with a pull request, and James decides what goes in. Your name stays on your commits.

## Follow a change through the code

Start with [the rules](docs/how-it-works.md). For example, `src/readiness.js` takes a plan and returns check results.
It does not read the page. The code in `src/app.js` and `src/ui/` connects the rules to the page.
Keep the rules independent so they can run in Node. The separate website lives in `site/`.

Building together has three layers:

- `src/team.js` has the rules: who does what, what waits, and when work crosses. It does not know Git.
- `scripts/team/` reads and changes the shared plan in the team's Git repository.
- `scripts/mcp/team-tools.mjs` has the tools that Claude Code and Codex call. `src/ui/team.js` shows the same plan on the pages Plan and Build.

To try a real team without GitHub, make a shared folder and two copies of it. Then run `node <path to this project>/scripts/cli.mjs` in each copy, in two terminals. Each one opens its own page:

```sh
git init --bare -b main shared.git
git clone shared.git ana
git -C ana commit --allow-empty -m "First commit"
git -C ana push origin HEAD:main
git clone shared.git ben
```

The page then needs an AI for the plan. The line on the page connects the published Runthrough, and not your copy. To test your own code, run this in `ana` and in `ben`, and start the AI again after each change:

```sh
claude mcp add --scope local runthrough -- node <path to this project>/scripts/cli.mjs mcp
```

To remove it, run `claude mcp remove --scope local runthrough` in the same folder. For Codex, use `codex mcp add runthrough -- node …`, but this entry is for all your projects.

## Add a rule test first

1. Find the matching file in `test/`. Read a nearby test and reuse its sample data.
2. Add a case that shows the missing behaviour. Give it a name that states the expected result.
   For a good pattern, see `the time check passes at the time limit and fails above it` in `test/readiness.test.js`.
3. Run `node --test test/readiness.test.js`. For a bug fix, check that the new case fails for the reason you expect.
4. Change the rule in `src/` and run the test again. Update the rules document if the behaviour changed.
5. Run `npm test`, `npm run test:browser` and `npm run build:site`. Check for skipped browser tests. Use Chrome, Chromium or Edge for those tests.

For screen changes, add a case in `e2e/`. Use visible controls when possible.
Describe the change and your checks in the pull request. Use fictional demo data in examples and screenshots.

## Code map

| Path | Purpose |
| --- | --- |
| `index.html`, `styles.css` | App layout and appearance |
| `src/app.js`, `src/ui/` | Screen updates and user actions |
| `src/plan.js`, `src/starters.js` | Plan data, limits and examples |
| `src/session.js`, `src/readiness.js` | Timing and readiness checks |
| `src/submission.js` | Checklist progress and deadline |
| `src/team.js`, `src/team-example.js` | Rules for the team's tasks and messages, and the example team |
| `src/ui/views.js` | The places Plan, Build and Demo, and the parts of Demo |
| `src/ui/team-board.js`, `src/ui/team-words.js` | The lanes of the team, and what the page says |
| `src/ui/marble.js`, `assets/` | The marble with eyes, the icon and the typeface |
| `scripts/team/` | The shared plan and the branches in Git |
| `src/share.js`, `src/storage.js` | Files, links and browser storage |
| `src/assist.js` | Prompts and AI answers |
| `scripts/cli.mjs`, `scripts/mcp/` | The command, and the tools for Claude Code and Codex |
| `scripts/app.mjs` | The app for a computer: its icon, its launcher and its window |
| `scripts/mcp.mjs` | The demo tools for Claude Desktop |
| `site/`, `site/join/` | Project website, and the page behind the link of an invitation. It uses `src/invite.js` and `src/phone.js`, so look at it after `npm run build:site`. `site/marbles.svg` is the one source of the drawings of the website |
| `scripts/example.mjs` | The page with an example team, for a developer |
| `scripts/` | Local server and build |

## Tests and build

- `npm test` runs the rule tests in `test/`.
- `npm run test:browser` runs the app tests in `e2e/` with an installed Chrome, Chromium or Edge. It skips them if it finds none. Set `CHROME_PATH` to the browser executable if needed.
- `npm run build:site` replaces `dist/` with the website and the app in `dist/app/`. The command does not publish it. It puts the styles into each page and all scripts of the app into one file, so that they load fast. So in `src/`, write each import on one line with names, `import { one, two } from "./file.js";`. The build stops at most other forms.
- The website runs on Vercel. `vercel.json` has the settings. A maintainer publishes it with `vercel --prod`.

## First tasks to try

- Tell us how building together went with your own team, on Windows, macOS or Linux. This helps the most now.
- Show on the Build page how long a task took, next to its estimate.
- Do one task with an AI from [Use a different AI](docs/other-ais.md), and correct the guide. You can also add one more AI. Test it first.
- Add a short guide to moving a saved demo between two laptops.
- [Print the run sheet without speaker notes](https://github.com/jamesyshd19-cmyk/runthrough/issues/41).
- [Show how many characters are left in the speaker notes](https://github.com/jamesyshd19-cmyk/runthrough/issues/42).
- Add a second example plan for a software demo.
- Add a button to copy only the unfinished submission tasks.
- [Test a plan with right-to-left text](https://github.com/jamesyshd19-cmyk/runthrough/issues/43).

These need a person with the right computer or team: [a first real team](https://github.com/jamesyshd19-cmyk/runthrough/issues/7), [a Windows laptop](https://github.com/jamesyshd19-cmyk/runthrough/issues/8), [a screen reader](https://github.com/jamesyshd19-cmyk/runthrough/issues/9), [Firefox and Safari](https://github.com/jamesyshd19-cmyk/runthrough/issues/10) and [more AIs](https://github.com/jamesyshd19-cmyk/runthrough/issues/11).

Check open issues first. For a new feature, open an idea before you start coding.

## License of your contribution

You keep the copyright of your work. Runthrough has the [PolyForm Shield license](LICENSE): everyone can use and change it, but not to offer something that competes with it.

When you send a pull request, you say yes to this: James Yoshida may use, change and publish your work as a part of Runthrough, under this license or a different one, now and later, for free. Without this, one old change could stop a new license for the whole project.

You can make a fork for your pull request, and keep it. Send only work that you have the right to share. If you copy code or pictures from another project, name the source and its license.
