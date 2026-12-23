# Runthrough

Practise your hackathon demo until it is ready to show.

Teams often finish the build and then rush the demo. Runthrough helps you agree on the one thing judges must see, decide who shows each part, and practise against the clock.

![A practice run. The screen is the timer, and its colour shows whose turn it is.](docs/practice-run.png)

**This is an early beta.** No hackathon team has tested it yet.

## What it does

- **Plan the demo.** Write the one thing judges must see. Give each step an owner and a time.
- **Practise it.** During a run, the whole screen is the timer. Each teammate has a colour, so everyone can see whose turn it is from across the room.
- **Plan for failure.** Decide when to switch to a backup and what to do. Then practise it.
- **Know if you are ready.** You need one backup practice, and your last two live runs must work inside the time limit. If you change the demo, those checks start again.

There is no login and no server. Your plan stays in your browser. Use **Save file** to move it to another laptop.

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing else to install.

```sh
npm start
```

Open http://127.0.0.1:4173 in your browser.

## Run the tests

```sh
npm test
```

## Find your way around the code

| File | What it does |
| --- | --- |
| `index.html`, `styles.css` | The page and how it looks |
| `src/app.js` | Reads the page, calls the rules, draws the result |
| `src/plan.js` | The plan, its limits, and cleaning of files people open |
| `src/session.js` | The clock for one practice run |
| `src/readiness.js` | Decides if the demo is ready |
| `src/share.js`, `src/storage.js` | Copying, saving and loading |
| `test/` | One test file for each rule file |

[How it works](docs/how-it-works.md) lists every rule. Start there, then read `src/readiness.js`. It is short, and it holds the main idea.

## Known limits

- One plan per browser. Teammates do not see changes live. Use one tab at a time, because every tab shows the plan that was saved last.
- The readiness result depends on honest answers. It cannot check that your app works.
- It does not record your screen.

## License

[MIT](LICENSE)
