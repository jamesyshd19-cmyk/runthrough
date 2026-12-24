# Contributing to Runthrough

Clone the repository or extract the ZIP. Use Node.js 22 or newer.
Run `npm start` in the project folder. No install step is needed.

## Follow a change through the code

Start with [the rules](docs/how-it-works.md). For example, `src/readiness.js` takes a plan and returns check results.
It does not read the page. The code in `src/app.js` and `src/ui/` connects the rules to the page.
Keep the rules independent so they can run in Node. The separate website lives in `site/`.

Building together has three layers:

- `src/team.js` has the rules: who does what, what waits, and when work crosses. It does not know Git.
- `scripts/team/` reads and changes the shared plan in the team's Git repository.
- `scripts/mcp/team-tools.mjs` has the tools that Claude Code and Codex call. `src/ui/team.js` shows the same plan on the Build page.

To try it without GitHub, make a shared folder and two copies of it. Then run `node <path to this project>/scripts/cli.mjs` in each copy, in two terminals. Each one opens its own page:

```sh
git init --bare -b main shared.git
git clone shared.git ana
git -C ana commit --allow-empty -m "First commit"
git -C ana push origin HEAD:main
git clone shared.git ben
```

## Add a rule test first

1. Find the matching file in `test/`. Read a nearby test and reuse its sample data.
2. Add a case that shows the missing behaviour. Give it a name that states the expected result.
   For a good pattern, see `the time check passes at the time limit and fails above it` in `test/readiness.test.js`.
3. Run `node --test test/readiness.test.js`. For a bug fix, check that the new case fails for the reason you expect.
4. Change the rule in `src/` and run the test again. Update the rules document if the behaviour changed.
5. Run `npm test`, `npm run test:browser` and `npm run build`. Check for skipped browser tests. Use Chrome, Chromium or Edge for those tests.

For screen changes, add a case in `e2e/`. Use visible controls when possible.
Describe the change and your checks in the pull request. Use fictional demo data in examples and screenshots.

## First tasks to try

- Tell us how building together went with your own team, on Windows, macOS or Linux. This helps the most now.
- Show on the Build page how long a task took, next to its estimate.
- Add a guide for one more AI tool that supports MCP. Test it with the tool first.
- Add a short guide to moving a saved demo between two laptops.
- Add a print option to hide speaker notes on the run sheet.
- Add a count of remaining characters to the speaker notes field.
- Add a second example plan for a software demo.
- Add a button to copy only the unfinished submission tasks.
- Add a test that opens a plan with right-to-left text and checks the saved file.

Check open issues first. For a new feature, open an idea before you start coding.
