# Practise the demo

This part needs only a browser. It works without an AI and without GitHub. Look at the [example demo](https://runthrough-app.vercel.app/app/#example) first.

![A practice run after someone pressed “It broke”. The backup is on the screen, Ben has 37 seconds left, and his colour drains as the time runs out.](practice-run.png)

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

## Let your AI write the demo plan

- **Copy and paste, with any assistant.** Select **Use your AI** in the app and copy the prompt. Paste the answer back, look at the draft, and open it as a new plan.
- **Ask Claude Code or Codex.** The connection from [Quick start](../README.md#quick-start) also makes demo plans. Your AI gives you a link that opens the draft.
- **Claude Desktop** has a [file to install](https://runthrough-app.vercel.app/runthrough.mcpb). It makes demo plans only. It does not have the team tools.

Runthrough never sees your login. [Connect your AI](connect-your-ai.md) shows what is sent where, and how to remove it.

## Save and share a demo plan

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

## Use it without internet

After you download it, the demo part also works without internet. You need [Node.js](https://nodejs.org/) 22 or newer and a browser. There are no packages to install and no account.

```sh
git clone https://github.com/jamesyshd19-cmyk/runthrough.git
cd runthrough
npm start
```

No Git? Select **Code → Download ZIP** on GitHub, extract it, open a terminal in that folder and run `npm start`.

The app opens in your browser. If it does not, open the address that the terminal shows. The server runs only on your computer. It tries port 4173 first, then the next free port. Set `NO_OPEN=1` to keep the browser closed. Press Ctrl+C to stop.
