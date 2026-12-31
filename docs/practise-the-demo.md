# Practise the demo

This part needs only a browser. It works without an AI and without GitHub. Look at the [example demo](https://runthrough-app.vercel.app/app/#example) first.

![A practice run after someone pressed “It broke”. The backup plan is on the screen. Ben has 37 seconds left, and the colour goes down with the time.](images/practice-run.webp)

Open **Demo** at the top of the page. It has four parts called **Steps**, **Practice**, **Questions** and **Submission**. If the page has your team’s plan and the demo is empty, the first visit fills in the goal and one step for each person. To start with an empty demo, choose **Your plans** and then **New plan**.

On a phone, look for **AI**, **Plans** and **Share** beside the project name. They open the same menus as **Use your AI**, **Your plans** and **Share or save**. Tap the name or the pencil to rename the project.

If the browser cannot save your plan, choose **Save a copy** in the warning. The file includes your runs and answers. Download another copy after you make changes. To open the file later, go to **Your plans** and choose **Open file**.

1. **Plan.** In **Steps**, write the one thing judges must see. Give each step an owner, a time and notes on what to say. If the plan is too long, choose **Review step** to go to the first step that ends after the limit.
2. **Decide on a backup.** Write when you switch to it and what you show then.
3. **Practise.** Press **Start a run** at the top, and then **Start the clock**. Press **It broke** to practise the backup. When you finish, check which steps took at least five seconds longer than planned. After a full run that worked, **Practice** shows the planned times next to the real times.
4. **Get ready.** The top of **Demo** says what to do next. Under it, a line such as **0 of 6 done** opens the six checks. When all six pass, the top turns green and says **Ready to show**:

| Check | It passes when |
| --- | --- |
| The goal | You wrote down the one thing that judges must see |
| Steps and owners | Each step has a title and an owner |
| Fits the time limit | Each step has a title and the total planned time is within the limit |
| A backup plan | You wrote when to switch and what to do |
| Backup practised | You used the backup in a run of this version that took at least 10 seconds |
| Two good runs in a row | Both runs worked and finished within the limit. Each took at least half of the planned time, with at least 3 seconds per step. |

The two practice checks start again if you change the goal, time limit or backup plan. They also start again if you add, remove or reorder steps, or change a step’s title, owner or time. Editing only your speaker notes keeps both checks.

Did you only correct a word in the goal or in the title of a step? Then the top has the button **Only fixed the wording? Keep your earlier runs**. It shows the old and the new words and asks if the demo still works the same way. If you say yes, your runs count for the new words too. **Undo** takes that back. The button does not show if a person, a time, the backup, or the number or order of the steps changed too, or if an older version of Runthrough saved the run.

**Questions** has questions that judges can ask, with a practice mode. **Submission** has a list with a deadline. **Share or save** has a run sheet to print.

## Let your AI write the demo plan

- **Copy and paste, with any assistant.** Go to **Demo**, select **Use your AI** and copy the prompt. Paste the answer back, look at the draft, and open it as a new plan.
- **Ask Claude Code or Codex.** The connection from [Quick start](../README.md#quick-start) also makes demo plans. Your AI gives you a link that opens the draft.
- **Claude Desktop** has a [file to install](https://runthrough-app.vercel.app/runthrough.mcpb). It makes demo plans only. It does not have the team tools.

Runthrough never sees your login. [Connect your AI](connect-your-ai.md) shows what is sent where, and how to remove it.

## Save and share a demo plan

You can keep several plans in one browser. Tabs on the same address share saved plans.
A different port, browser or device has separate storage. Clearing browser data can erase your plans. Safari can also delete them after a week without a visit.
Use **Share or save → Save file** to keep a JSON copy with runs and answers.
Use **Your plans → Open file** to restore it. If you have that plan already, you can join the two: the newest edit of each part stays, and so do the newest 50 runs. So two laptops can work on one plan.
You can also print a run sheet with **Share or save → Print a run sheet**, or with the print command of your browser.
Clear **Print speaker notes** to leave the notes off the paper. They stay in your plan. Answers to written questions always print.
The choice is for all plans in this tab. After a reload, the notes print again.

A share link contains a copy of the demo: the goal, steps, names, times and backup. It leaves out runs and answers.
It has your speaker notes, questions and submission only if you tick that.
It opens on the website as a separate copy, so later changes do not reach it. Anyone with the link can read it.

There is no account, and demo plans do not sync between devices. Each plan keeps up to 50 runs.
Runthrough relies on your report of what worked. It cannot test your demo or record your screen.

## Use it without internet

After you download it, the demo part also works without internet. You need [Node.js](https://nodejs.org/) 22 or newer and a browser. There are no packages to install and no account.

```sh
git clone https://github.com/jamesyshd19-cmyk/runthrough.git
cd runthrough
npm run example
```

No Git? Select **Code → Download ZIP** on GitHub, extract it, open a terminal in that folder and run `npm run example`.

Open the address that the terminal shows, and press **Demo**. The server runs only on your computer. It tries port 4180 first, then the next free port. Press Ctrl+C to stop.

Your browser saves the plans for each address, so a plan from the website is not there. Bring it with **Share or save**.
