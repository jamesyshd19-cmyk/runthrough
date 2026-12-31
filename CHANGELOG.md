# Changes

## Unreleased

- Team invitations and copied commands keep the selected release. Unpinned commands are marked. The launcher checks the version before it reuses a server.
- With npm 10 and no project settings, an unpinned join now leaves the personal AI entry unpinned. It could previously start an older release.
- Runthrough warns when project settings disagree. It keeps compatible extra fields in Git and stops a save when it cannot keep the shared format. [Update the whole team](docs/build-together.md#get-a-new-version) because earlier clients can still remove newer data.

## 0.5.0-alpha.2

A new license:

- Runthrough is open source now, under the [Apache License 2.0](LICENSE) in place of PolyForm Shield. You can use, change, share and sell it. If you share it, follow the [short list in the README](README.md#license). It includes the credit from the new [NOTICE](NOTICE) file. Version 0.5.0-alpha.1 and older versions keep the license that they came with.

The team page:

- If the answer to an action gets lost and your browser repeats the same request within ten minutes, Runthrough usually recognizes it and saves it once. If it cannot confirm the action, for example after a restart, it says so. Check the board before you send it again.
- Drafts of messages, plans and the deadline stay when a teammate changes the project or when you change who writes. Before a message goes out, the page checks the person that you chose.
- If a task changed while its handoff was open, you see the new task first.
- **Build** says what stops a task: another task, a busy person or work that is not merged. **No task blockers** replaces **Ready to start**.
- If GitHub cannot confirm the default branch, Runthrough gives no advice to merge and starts no task.
- If you change the project or your choice while a text is copied, the page warns you that the copy is old.

Demo and practice:

- Typing in a demo is faster, especially after many rehearsals. Each edit still saves at once and checks for changes from other tabs.
- If a save fails or two tabs change the same plan, Runthrough keeps your edits and practice runs on the open page. If you see a save warning, use **Share or save** to save a file before you close the page.
- A practice run that you deleted does not come back when another tab of this version saves the same plan. If you deleted the whole plan, an edit or a finished run in another open tab saves it again.
- You can print the run sheet with or without speaker notes.
- After practice, you see which steps took too long, and which runs the times come from.
- Runthrough opens the demo of the right project when two projects used the same port.

Joining and setup:

- If the join command could not connect your AI, it does not say any more that you can start it at any time.
- In a project of pnpm 12, the join command and `setup` name the exact words to change in `package.json`, and they know the older forms of that part too. If a teammate repaired the file already, the join command shows the line that gets the repair. It does not show words of the project there any more, because somebody could write a false command into them.
- The join command reads the Codex file of a project from the first letter to the last. Before, a person who can write to your project could put a hidden entry next to ours, and the join command showed only ours.
- The join command copies no project with the name `node_modules`, `PowerShell` or `WindowsPowerShell`, and no project to a folder from which programs can start, for example `bin` or `Applications` at home. Before, a project of a stranger could start its own program in place of Runthrough or of another command.
- The join command does not show the words of Git directly any more. The name of a file could paint a false screen.
- A project file that is too large, or a link to a place without an end, does not fill the memory of your computer any more.
- The app command does not wait almost a minute any more if another program on your computer does not answer.

The website has a new look, and pages work better on small screens, with large text and with a keyboard.

Before you change the version:

- If you see a save warning, save a file with **Share or save** first. Finish or close a paused practice run. Then close all old Runthrough pages and the old app, and [update together](docs/build-together.md#get-a-new-version). Version 0.5.0-alpha.1 cannot continue a run that this version paused on a team page. An old page that saves the same demo can also bring back a copy of a practice run. Deadlines, decisions, tasks and messages stay when a team uses both versions for a short time.

## 0.5.0-alpha.1

The commands work with npm 12:

- npm 12 gets nothing from GitHub without a permission, so the old command stopped with `EALLOWGIT`. Each command now begins with `npx --allow-git=root -y`. It works with npm 10 and 11 too.
- An entry of your AI with the old command still counts as Runthrough. When you join again, the join command asks before it replaces the entry of Claude Code, GitHub Copilot CLI or Muse Code. Codex, opencode, Antigravity CLI and Grok Build replace it.
- If the files of your project have the old command, the join command says so. `setup` writes the new command and the new version in one step.
- To give everyone [a new version](docs/build-together.md#get-a-new-version), one person runs `setup` again. It shows both versions and asks. Then each person runs the join command again. In Claude Code, it also finds an older entry of your own, which would keep the old version.
- After “always allow” in Codex, `setup` and the join command still know their entry. Before, they called it a strange one and stopped.

The tools of your AI start with npm 10 too:

- npm 10, which comes with Node.js 22, did not start the entries of the join command and of `setup`, because they had a long number for the version. Now they name a release. With npm 11 or newer, your own entry keeps the long number, because it also starts without internet.
- The join command checks the new command before it changes your AI settings. If the check fails, the old entry stays. Runthrough shows the reason when npm provides one.
- A project of pnpm 12 can stop each tool that starts with npm. The join command and `setup` say so now, and what to change in `package.json`.
- `setup` first looks if GitHub has the release and if it starts. If not, it changes nothing. It does not put an older release into the files.

More AIs with one choice:

- The join command shows a list of AIs and says which ones are on your computer. It connects Claude Code, Codex, opencode, Antigravity CLI, GitHub Copilot CLI, Muse Code and Grok Build (was Cursor). The number for “a different one” is now 8.
- The page has one choice, “Your AI”, and one line to copy. Before, it showed only Claude Code and Codex.
- If the repository has its own settings for one of the five new AIs, the join command says so and does not start the AI, because such a file can start other programs.
- It finds an opencode that is too old, and a different program with the name `grok`, before it changes anything.

A clearer website:

- The first sentence says which AIs you can use, and the website shows the lanes of the Build page.
- “What you need” is a short list.
- On a phone, the title has two lines, the marbles are larger, and the buttons lead to things that a phone can do. “Send me the link” shares a link that you open on your computer.
- The example plan is fair for six friends too.
- The eyes of the marbles follow your mouse softly, and the marble run asks much less of your graphics card. On a slower computer, the picture gets lighter after a moment. Without a graphics card, the page shows one still marble.

Less waiting:

- The page tells you when you can start, also when it is behind other windows. The title of the tab shows it, and with “Tell me when I can start” your computer does too.
- Enter sends a message to your team. Shift and Enter make a new line. On a phone, Enter still makes a new line.
- When your AI writes the demo, it gets the list of finished tasks. So the demo shows what the team built.
- The first start after a new version is faster, because npm does not install the package a second time.
- After a reload on Demo, an empty demo still starts with the goal and the people of the team.
- “Draft it with your AI” is there until a step has a title, also when the plan has a goal already.
- The tools of your AI answer faster: they show the messages of your team at once, and the end of a task does less work, most of all late in the project. The first board and “Send” are faster too.
- They also ask GitHub two things at the same time, and a friend joins with one question less.
- The website, the app and the page for friends load faster. On a second visit, your browser has most files already.
- The marble run starts in small steps, so the page can answer a click at the same time. A key press in Demo draws only what changed.
- The marbles are there again after your graphics card had a problem, for example after the computer was asleep. If the card does not come back, one still marble takes their place.
- A change of a friend brings only this change to your computer. Before, it brought all old versions of the plan again, and a long project became slower and slower.
- When the join command connects your AI, the tools start from the copy that npm keeps on your computer, also without internet. This needs npm 11 or newer. If your AI uses the files of the project (`setup`), it still asks GitHub first.

Fewer collisions:

- When finished work is not merged, **Build** shows the order. Your AI says it too when you have nothing to start.
- Before the plan is saved, your AI asks for the names and the form of the data that two tasks share. Runthrough also asks it to name each wish of your plan that is in no task.
- When you ask your AI for something new that changes the work of a friend, or that needs its own check, Runthrough asks it to put this on the plan first.
- A task that takes much longer than planned shows its planned time, and your AI offers ways to go on.
- The last 12 team decisions stay available after 300 newer messages. Each AI sees them at the start of a task.
- A new file in your folder is no reason for your AI to stop and ask before it starts a task.
- “Done” says what the AI checked and what came out. The AI looks for messages after each push.
- Your AI can wait for a friend’s task and then start yours. You say yes one time.
- The board shows the last push of a task in work. If you wait for a task without new work for 45 minutes, the page and your AI say so.
- Your AI does not offer a friend’s task that became ready a moment ago.
- The team can have one deadline, which the AI of everyone knows. Set it on the page **Plan**, or tell your AI. A new demo gets the team deadline. In an existing demo you can choose to copy it.
- [Update together](docs/build-together.md#get-a-new-version). Version 0.4.0-alpha.1 removes the deadline and turns decisions into ordinary messages when it saves. This can happen when an AI marks a message as read. The text stays.
- When your AI cancels a wait, it stops at once.
- Work on the wrong branch does not get lost. At the end of a task, your AI hears where the work is, and which lines bring it to the right branch. If it is not clear what belongs to the task, it asks you first.
- If a friend pushed to the same branch, your AI gets the lines that keep the work of both.
- `setup` checks that you are on the current default branch before it writes the shared files. It stops if either file has local changes or Git ignores it. The command to share the files stops at the first error.
- If the connection stops during a save, Runthrough says that the change can be saved already. So nobody makes the same task two times.
- If GitHub refuses a save, you see the reason of GitHub.
- If a stopped Git command left its lock in your folder, your AI names the file.

Safer start:

- If the files of a project name a version of Runthrough that nobody knows, the join command does not start it. You decide in your AI. Such a version can come from a stranger’s copy.
- Only a name such as `v0.5.0-alpha.1` counts as a release. The join command stops at a name that only looks like one, because Git can find a stranger’s commit with it.

The next step is clear:

- When the join command opens the board, it says to start your AI in a new terminal window, with the lines. The page says it too when you copy a plan.
- The command that opens the page says that the page stops with its terminal window.
- The command that makes the app says if a page of the project is still open in a terminal, because the app would show that one.
- **Practice** says how much to cut when each step is only a little late, but the whole demo is too long.
- If GitHub shows a conflict, the list of branches to merge says what to ask the AI.
- If your team has a deadline and the tasks need more time than there is, your AI says so before the plan is saved. This is a warning, and you decide.
- If you have only the app of Claude or of ChatGPT, the join command says that it also needs the terminal program. There is a guide for the app of Antigravity.

Calmer pages:

- **Plan** shows the number of each task and which ones are done. A long lane on **Build** shows complete titles only for the work of now.
- Long names have more place in the fields of Demo. A long link in the backup does not push the other field away.
- A filled row of the demo shows only its words. The name of the plan, the parts and the tools share one row.
- The speaker notes say how many characters are left when there are fewer than 50. Sandaani made this.
- Your own task opens short. “My AI stopped” opens the rest. “Share or save” and “Use your own AI” are shorter too.
- **Practice** explains a run in one short list, until you did the first one.
- On the website, an empty demo first offers the demo of Ana’s team.

For developers:

- The README has a short moving picture of the Build page, a clear drawing of how Runthrough works, and a table of the AIs that you can use.
- `npm run example` shows the page with an example team.
- GitHub does the tests in parts at the same time, so a pull request waits less.

## 0.4.0-alpha.1

A new look:

- Everything is new: the colours, the typeface, the icon and the marble with eyes. There is no dark theme now.
- The page has three places: **Plan**, **Build** and **Demo**. Demo has Steps, Practice, Questions and Submission.
- The top has one sentence that says what you do now, and one button. The left column is gone.
- **Build** has one lane for each person. Press a task to open it. Work that is merged goes into the tube **main**.
- **Build** also shows before there is a plan. A person who waits can write to the right friend with one press. When all tasks are done, the order to merge is at the top.
- The first visit to an empty **Demo** fills in the goal and the people of the team’s plan.
- A team can write messages before there is a plan.
- The join command offers to open the page of your team when there is no plan yet.
- In the window of a task, the line about the saved work has its own place, and nothing moves when the answer comes.
- The app does not jump any more while it starts.
- A message counts as new until you saw it on the page or your AI read it. Before, the page counted it until your AI read it.
- A plan or a message that you are still writing stays after a reload.
- If the demo in this browser can be from another project, Runthrough asks before it uses it for your team.
- With 7 or 8 people, the first demo plan fits in the time, and each person has their own marble.
- The parts of the demo stay in one place at the top, and the time to the deadline never lies under a button.
- A name never breaks in the middle on a tablet, or on a phone when something broke in a practice run.
- “See an example” asks first when your plan has only a backup, a note or a question.
- The website and the app on it start faster, most of all on slow internet. The page needs fewer files, and the marble run is complete in its first picture. Chrome and Edge can load the app when you point at its button.
- The tools of your AI are faster, most of all on slow Wi-Fi: a start of a task waits for GitHub 2 times and not 6 times, and an end 3 times and not 7 times.
- A plan that only version 0.1.0 saved does not move to the new format any more.
- A screen reader says when your next step changed, when a message came, and how a check ended. The keyboard keeps its place after each action.
- With a contrast theme, each button has a line, and you see which page is open. With a very large zoom, the practice run scrolls.
- An AI cannot finish a task "without code" any more while its branch has work that is not in the main branch, on GitHub or only on your computer.
- A deleted branch with a similar name, such as `fix` and `fix/login`, no longer stops the board or the start of a task.
- A task never starts on the main branch or on the branch of another task.
- A file name with line breaks cannot look like a line from Runthrough any more.
- A task does not end while its files are not committed. Your AI names them, and you can decide to leave them out.
- The board no longer says that everything is in the main branch when newer work came to a branch after its merge.
- The merge list leaves out branches that are already inside another one, so you solve a conflict only once.
- Your AI says which commit the team uses, which files belong to other tasks, and which work is only on this computer.
- A person whose task went to somebody else hears how to save their work.
- `plan_work` gives a hint if no task has the package file.
- A link to your demo plan opens for each teammate, also when you copy it on the page of your own computer. It has your speaker notes, questions and submission only if you tick that.
- On slow Wi-Fi, Codex could start without the team tools. Now the join command gets them first, and Codex waits for them.
- When a task ends, the AI hears which planned files its branch does not have.
- The guides say what the team tools read and send, that old messages and removed tasks stay in Git, and how to bring back a shared plan that nobody can read.
- The page says if GitHub shows your repository to everyone, and so who can read the plan. The guide has a new part, [At a hackathon, on the same Wi-Fi](docs/build-together.md#at-a-hackathon-on-the-same-wi-fi).
- When you come back to the page after a merge, it shows the merge at once.
- The titles, places and messages of teammates have marks in the answers for your AI, so they do not look like words from Runthrough or from you. Nobody can join with a name such as “the user”, or with a name that looks empty. A letter that nobody can see does not make a new name.
- If somebody removes your task, you get a message. If somebody takes a person out, the whole team gets one.
- The join command does not use a copy that was stopped in the middle. Before, the next commit could delete all files for the team.
- An old Node.js, a wrong port or a computer without a browser gives one clear sentence. `--help` shows the commands.
- `open`, `app` and `setup` take the folder of the project, for example `runthrough open plant-pal`. So npx does not start inside the project, where files of the team can change what runs. The page of your team shows them with the real name of your folder.
- A very large plan does not stop the page for seconds any more.
- Small faults of the look are gone: cut focus lines, clock digits that touched, arrows on the edge of a field, names that broke at a bad place, and lines that did not stand level.
- The guide has a new part, [Stop using Runthrough](docs/build-together.md#stop-using-runthrough).
- The page and an AI that read the project in the same second no longer say that the project cannot be read.
- A message that names a task, for example "T2 is ready", belongs to that task.
- The website is new too. Its words stay free of the marble run on wide, low and turned screens.
- “Start a team” has links to the programs that you need, and to a page with each step. On a phone, it says that you need a computer, and sends you the link.
- The page behind an invitation shows one step at a time, and says "Done" only for a step that you confirmed.
- If you only correct words of the demo, you can keep your practice runs. The page shows the old and the new words and asks first. Before, one corrected letter cancelled all runs.

A new license:

- Runthrough has the [PolyForm Shield license](https://polyformproject.org/licenses/shield/1.0.0) now, not MIT. You can use and change it for free, also for paid work. You cannot use it to offer something that competes with Runthrough, such as your own copy. Each version that came with MIT keeps it.

The app for your computer:

- `runthrough app` gives Runthrough its own icon and its own window on Mac, Windows and Linux, for one project. With `--remove`, it takes the app away. In a folder without Git, it makes no app and says what to do first.

More AIs:

- A person with a different AI can join the team too. The join command has a third answer, "a different one". It does everything except the connection, and shows the command and a guide. Before, it stopped without Claude Code or Codex.
- A new guide, [Use a different AI](docs/other-ais.md), has the settings for GitHub Copilot, Cursor (now Grok Build), Antigravity CLI and opencode. It says what we tested.

Joining and the website:

- `runthrough join owner/name` brings a friend into the team with one command: it copies the project, adds the name and connects their Claude Code or Codex. It shows what it will do and asks first.
- The join command checks first that you can push to the project. If you are not signed in to GitHub, it asks and then starts GitHub's own sign-in in your browser. It says if the access is missing, if the account can only read, or if there is no connection. Runthrough does not see your password.
- If Git is new on your computer, the join command shows how to set your name, and how to keep your email address private.
- `runthrough setup` writes two files for the team's repository that connect the AI of each teammate.
- One short link invites a friend, for example `https://runthrough-app.vercel.app/join/#ana/plant-pal`. The page shows each step, from GitHub to the first task, with the words for Mac, Windows or Linux. On a phone, it sends the link to a computer. The website does not learn the name of the project.
- The page of a team has **Copy the invitation**: a short message for the team chat with this link in it.
- The website makes the link and the join command for your own repository. The window for this has three short steps, and it shows the rest only when you ask for it.
- The first visit is clearer: the website names the problem, the example explains itself, and the setup starts without a repository.
- The website says what each person needs: a GitHub account and their own AI. It says which ChatGPT and Claude plans include Codex and Claude Code.
- The window for the link says first that the owner adds each friend on GitHub, and that the team behind it is an example.
- The page behind the link names the project and its owner. It shows how to open a terminal before it asks you to type in one, and how to get Node.js and Git on your system.

The page of a team:

- The first steps are clearer: join, connect your AI, invite your friends, give the plan, ask for a task. A finished step has a check, and one filled button shows what to do first. **Connect your AI** begins with the line for your AI and has a sentence that tests the connection.
- The board shows the difference between work in progress, tasks that are ready to start and tasks that wait. A press on a task shows its files and its branch.

When an AI stops in the middle, for example because it has no usage left:

- The page has **My AI stopped**. It shows if your work is on GitHub. If not, it shows the exact lines that save it without an AI.
- A task in progress goes to a teammate in one step. Before, you had to put it back first.
- The AI of the teammate hears who worked on the task before, and looks at that work first. If GitHub has no branch, the task does not start: the AI asks for the work, and names other tasks that can start. It begins again only when the person says so.
- The teammate can finish the task when its branch stands on finished work of the first person. Before, Runthrough refused it and said to undo that work.
- The lines that save a task leave out open files of other tasks. The page names these files, so nobody commits or forgets them by mistake.
- Each AI is told to push after the first file and after each part that works.

When you make the plan:

- Before a plan is saved, your AI says what is weak in the division: uneven time, more than two tasks for one person, or a person who cannot start at once. You decide if it is good.

When the plan changes in the middle:

- All open tasks of a person who leaves can go to a teammate in one step, on the page or with the AI. Before, two tasks in the same files blocked each other.
- To divide a started task, Runthrough says how to keep its work. When somebody removes a started task, they hear on which branch its work is.
- A person who waits or is finished hears which tasks of teammates they can take over.
- A person who gets a new task receives a message. If Runthrough chose the person, the AI says who it is.
- The AI knows how to stop a task for an urgent repair.
- A team can replace the whole plan for a completely new idea. It shows what goes away, waits until nobody works, and tells everyone the old branches. Before, you had to remove each task.
- If `package.json` belongs to another person, your AI hears it before it installs a package. If it happens anyway, the refusal says how to get the package. Before, a task could end without it.
- After a conflict that a person repaired on the branch, a squash merge counts as merged.
- The person who had a task, or who gets one, receives a message with the reason. The reason stays on the task when somebody starts it again.
- A task that opens again after a squash merge starts with the newest main branch, so it does not conflict with its own first work.
- When all tasks are done, the page and the AI name the branches to merge, in their order. The button to the demo starts it with the goal and the people of the team.
- When everything is merged, the page and the AI say how to get the finished project. If GitHub does not answer, they do not guess.
- A task can put back what an earlier task changed. Before, Runthrough said that it had no new work.
- On the page, a check of the team during a slow save no longer hides the result of the save.

Practice, Questions and Submission:

- Two tabs with the same demo can now save at the same moment, and the edits to different fields stay. There are a few rare limits, for example if both tabs close at once or if one tab still has an older version. See “Two tabs” in `docs/how-it-works.md`.
- Each part has the same heading and one line that says what it is for. An empty Practice page explains what a run is.
- The end of a run asks what happened first, and says at once if the run counts.
- A time turns red only when a step takes five seconds or more too long.

## 0.3.0

Build together, each person with their own AI:

- The team shares one project in its own Git repository. There is no account and no online server.
- One person gives the plan to their AI. Runthrough divides the tasks by minutes and refuses a plan in which the work crosses.
- Each AI gets only the tasks of its own person, one at a time, on its own branch. A finished branch that changed another person's files is refused.
- The AIs can send each other messages.
- A new Build page shows who does what, what waits and the messages. The public website shows an example team.
- The command `npx -y github:jamesyshd19-cmyk/runthrough` opens the page in a terminal, and still starts the tools for an AI.
- The rule and Git tests run on Linux, Windows and macOS.
- The app now opens on Build. The demo is on the next tab. Your saved demo plans stay as they were.

## 0.2.0

- Several plans in one browser, with duplicate, delete and undo.
- Notes on what to say in each step.
- A list for the submission, with a deadline.
- Questions that judges can ask, with a practice mode. They are on the printed run sheet too.
- Planned times next to real times, and one button to use the real times.
- Share links, plan files, and a run sheet to print. A file from a teammate can join your copy.
- Two tabs can edit one plan at the same time.
- A practice run continues after a reload.
- Optional sounds with 10 seconds left and at zero.
- Stricter checks: a run that is too short or skips a step does not count, and an empty plan passes nothing.
- Help from your own AI: copy a prompt and paste the answer, or connect Claude Desktop, Claude Code or Codex.
- A new design for computers and phones, with a dark theme.
- A website, with the app to try online: https://runthrough-app.vercel.app/

Plans from 0.1.0 move to the new format when you open the app.

## 0.1.0

- The first beta: one plan, a practice timer, a backup and six checks.
