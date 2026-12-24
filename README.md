# Runthrough

Plan a hackathon demo, practise it against a clock and check if you are ready to show it.

**Early beta.** No hackathon team has tested it yet.

![A practice run with a timer and the current speaker](docs/practice-run.png)

## Quick start

1. On GitHub, select **Code → Download ZIP**. Extract the ZIP.
2. Install [Node.js](https://nodejs.org/) 22 or newer. Open a terminal in the folder with `package.json`.
3. Run `npm start`. There are no packages to install.

The app opens in your browser. If it does not, open the address in the terminal.
The server runs only on your computer. It tries port 4173 first, then the next free port.
Set `NO_OPEN=1` to skip the browser launch. Press Ctrl+C to stop the server.

## Try a demo

- Start with the example or make your own plan. Write the moment the judges must see.
- Give each step a speaker, a time and optional notes. Keep the total within the event limit.
- Decide when to switch to a backup and what to show. Practise the switch.
- Run the demo. Record what happened. To pass the practice checks, use the backup at least once and finish two successful live runs in a row within the limit. A successful run must take at least half the planned time to count.
- Change a step, the key moment, the limit or the backup and practise again. Earlier runs stay in the history.
- Track submission tasks and deadlines. Write answers to questions from judges, then practise with the answers hidden.

## Saving and sharing

You can keep several plans in one browser. Tabs on the same address share saved plans.
A different port, browser or device has separate storage. Clearing browser data can erase your plans.
Use **Share or save → Save file** to keep a JSON copy with runs and answers.
Use **Your plans → Open file** to restore it. A file with the same plan ID replaces the text and combines the run histories.
You can also print a run sheet.

A share link contains a copy of the plan, including notes. It leaves out runs and answers.
Anyone with the link can read it. Check the contents before you share it.
A link to 127.0.0.1 only works if the recipient also runs the app at that address.

There is no account or live sync between devices. Each plan keeps up to 50 runs.
Runthrough relies on your report of what worked. It cannot test your demo or record your screen.

## Code map

| Path | Purpose |
| --- | --- |
| `index.html`, `styles.css` | App layout and appearance |
| `src/app.js`, `src/ui/` | Screen updates and user actions |
| `src/plan.js`, `src/starters.js` | Plan data, limits and examples |
| `src/session.js`, `src/readiness.js` | Timing and readiness checks |
| `src/submission.js` | Checklist progress and deadline |
| `src/share.js`, `src/storage.js` | Files, links and browser storage |
| `site/` | Project website |
| `scripts/` | Local server and build |

## Tests and build

- `npm test` runs the rule tests in `test/`.
- `npm run test:browser` runs the app tests in `e2e/` with an installed Chrome, Chromium or Edge. It skips them if it finds none. Set `CHROME_PATH` to the browser executable if needed.
- `npm run build` replaces `dist/` with the website and the app in `dist/app/`. The output is ready for static hosting such as GitHub Pages. The command does not publish it.

See [How it works](docs/how-it-works.md) and [Contributing](CONTRIBUTING.md).

## License

[MIT](LICENSE)
