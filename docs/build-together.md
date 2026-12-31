# Build together, each with your own AI

Your team works on one plan in one GitHub repository. Each person uses their own AI on their own laptop, for example Claude Code or Codex.
One AI divides the plan into tasks. Runthrough checks the division, gives each AI only its own tasks, and checks each branch when its task is done.
Runthrough has no AI of its own, no account and no online server.

This is an early alpha, and no hackathon team has used it yet. See [what we tested](tested.md). [Tell us what got in your way](https://github.com/jamesyshd19-cmyk/runthrough/issues).

## Before you start

The team needs one GitHub repository with a first commit in its main branch. A README file is enough.

Each person needs:

- a computer with [Node.js](https://nodejs.org/) 22 or newer and [Git](https://git-scm.com/)
- [Claude Code](https://code.claude.com/docs/en/overview) or [Codex](https://developers.openai.com/codex/cli/), each with their own plan. [Codex is included in the ChatGPT plans](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan), also in the free one. [You can use Claude Code with a paid Claude plan or a Console account](https://code.claude.com/docs/en/setup#authenticate). The join command also connects opencode, Antigravity CLI, GitHub Copilot CLI, Muse Code and Grok Build. Of these, we tried a real task only with opencode. See [Use a different AI](other-ais.md)
- the right to push to the repository. The owner adds people on GitHub under **Settings → Collaborators**, and each person accepts

The Claude Desktop extension does not have the team tools, because it does not know your project folder. It only makes demo plans.

## Join, once for each person

**Agree on a release before you join.** The examples in this guide are unpinned. They follow the default branch. To use one release, put the same tag after the package name for `join`, `open`, `app` and `setup`. For example, use `github:jamesyshd19-cmyk/runthrough#v0.5.0-alpha.2`. Check the tag against [the releases](https://github.com/jamesyshd19-cmyk/runthrough/releases) and with your team.

In the updated website setup, enter the tag in **Runthrough release** or leave it blank to follow the default branch. On a phone, **Send me the link** for setup or installation keeps the tag. Enter the repository on the computer. The link leaves out your project name and draft.

An invitation to a teammate can end in `#ana/plant-pal?version=v0.5.0-alpha.2`. The project and release are both after the `#`. An old link with only the project name still works and shows **Unpinned**. If a link has a bad release, ask for a corrected link. Do not remove the tag to get past an error.

Releases through v0.5.0-alpha.2 can omit the tag from commands and links. Check it each time you copy from an older client. Everyone, including the owner, runs the join command in a terminal outside the project folder. Replace `ana/plant-pal` with your own repository.

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal
```

On Windows, use Command Prompt for this command. PowerShell can block `npx`, because Windows does not let it run scripts at first.

To invite your friends, join first. The command shows the first person a link to send, for example `https://runthrough-app.vercel.app/join/#ana/plant-pal`. The page behind it shows each step: accept on GitHub, get the programs, run this command, and ask for a task. On the page of your team, **Copy the invitation** gives you a short message with the same link. When there is a plan, press **Invite** at the top first.

The link gives no access. Only GitHub does that. The browser does not send the part after `#`, so the website does not learn the name of your repository.

The command shows what it will do and asks you first. It asks again before it changes your AI:

1. It checks that GitHub lets you push. This check changes nothing on GitHub.
2. It copies the project into a new folder, or uses your copy if you have one.
3. It adds your first name to the team. A team has at most 8 people.
4. It connects Runthrough to your AI: Claude Code, Codex, opencode, Antigravity CLI, GitHub Copilot CLI, Muse Code or Grok Build. For a different AI, it shows you [the guide](other-ais.md).
5. Before there is a plan, it offers to open the page of your team. When the team has a plan, it offers to start your AI in the project. If the project has its own settings for your AI, or the AI is not in the list, you start it yourself.

If Git does not know your name and your email address yet, the command shows the two lines that set them. Everyone who can see the project sees both. GitHub gives you [a private address](https://github.com/settings/emails) for this.

You can run it again at any time, for example after a mistake or to change your AI.

**If you are not signed in to GitHub,** the command helps you before it copies anything. The password of your GitHub account does not work in a terminal.

- If a login helper of Git or an SSH key works already, the command uses it.
- If Git Credential Manager is there, as in Git for Windows, Git opens the sign-in after you agree.
- If [GitHub CLI](https://cli.github.com) is there, the command asks you and then starts `gh auth login`. You type a code on github.com in your browser.
- If neither is there, install GitHub CLI, open a new terminal window, and run the same command again.

Runthrough does not see your password or your token, and it does not install anything. If GitHub refuses the access, the command names your account when it knows it. Then you can see if it is the wrong one. If the terminal has the variable `GH_TOKEN` or `GITHUB_TOKEN`, GitHub CLI uses it in place of your sign-in. If you must sign in, the command tells you to remove it.

This guide uses `join`, `open`, `app` and `setup` outside the project folder. So no file of the team's repository can change what they start. Inside the folder, npm and your AI can read settings and start programs from it. So join only a team whose people you know.

If somebody has your name already, use another one, for example Ana B. On a second laptop, use the same name, and say yes when the command asks if you are the same person.

The command downloads and runs code from the Runthrough repository. [Connect your AI](connect-your-ai.md) shows how to use one fixed version, how to connect an AI by hand, and how to remove it.

**Open the page of your team.** Run this where you joined. `plant-pal` is the folder with your project:

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough open plant-pal
```

The page opens in your browser. It runs only on your computer. Leave the terminal window open, because the page stops when you close it. Your AI does not need the page. It has three places:

- **Plan** shows the first steps. When there is a plan, it shows all tasks to read.
- **Build** has one lane for each person, with your lane first. A marble moves into **Final** when a task’s code reaches the main branch. A task without code gets its marble as soon as it’s done. The messages are below the lanes.
- **Demo** is for the [demo](practise-the-demo.md).

The top of the page has one sentence that says what you do now. Most of the time, it has one button for it. Press a task in a lane to open it.

**No task blockers** means the other tasks it needs are done. In v0.5.0-alpha.1, this label is **Ready to start**. Runthrough checks Git when you start a task. If a branch is missing or your local edits would be lost, follow the instructions before you try again.

![The Build page of an invented team. Ana, Ben and Chloe each have a lane in their own colour. Ana’s AI works on T2. Ben’s next task waits for it. One finished task is in the main branch.](images/build.webp)

The public website shows an example team. It cannot show your own team.

### Get the app

This is optional. Runthrough can have its own icon and its own window. Start or join a team first. Then run this where the folder of your project is:

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough app plant-pal
```

On a Mac, the app is in the folder Applications of your user. On Windows, it is in the Start menu. On Linux, it is in the list of apps.

- The app opens this one project. For another project, run the command with its folder name. To update, [choose the new release together](#get-a-new-version).
- Restarting the app keeps its previous release. To change it, save your drafts, close the app and run the `app` command again with the agreed tag. You can reinstall in place. If both project files already name that release, you can skip `setup`.
- If the project names a release, include that tag in the `app` command even on the first install. Close any board that you opened without the tag before you start the pinned app.
- It opens a window of its own with Chrome or Edge. Without them, it opens a browser tab.
- When you close the window, it stops 2 minutes later. Your AI does not need the window.
- To remove it, write `--remove` in place of the folder. Your project does not change.

On Windows and Linux, only automatic tests check the app. [Tell us](https://github.com/jamesyshd19-cmyk/runthrough/issues) if it does not start.

### Connect the AI of everyone at once

This step is optional. One person can give the team the same Runthrough command for Claude Code and Codex. Start with an up-to-date copy of the default branch. Keep personal settings out of the two shared files.

Run this from the folder that contains your project. Replace `plant-pal` with the folder name.

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough setup plant-pal
```

Read the prompt. If you agree, type `y`. Runthrough checks that your branch matches the default branch on GitHub. It stops if Git ignores either file or if you have local changes in them. It does not switch branches for you.

Check the changes in `.mcp.json` for Claude Code and `.codex/config.toml` for Codex. Anyone who gets the files also gets the settings in them. When you are ready, use the line that Runthrough prints to share the files. It stops at the first error. If Git rejects the push, keep the commit and ask your team how to submit it.

If you already have a personal entry, run `join` from the new invitation. Check the personal entry before you agree to remove or replace it. It can take priority over the project settings.

After that, each teammate starts their AI in the project. The AI asks if you trust the folder and the server. Look at what it shows, and say yes. Then ask it for the Runthrough team status to see that it is connected. In Claude Code and Codex, `/mcp` shows it too.

For a new setup, both files name one release. If you omit the tag, setup uses the release number in the running package and checks that the tag exists. Two unpinned entries stay unpinned unless you specify a release. If the files disagree or you request a change, setup shows the versions. Press Enter to keep the files. Type `y` only after the team agrees. Older entries also get `--allow-git=root` for npm 12.

The current client checks the project settings before joining, opening the board or using a team tool. If they conflict with your release, stop and [update together](#get-a-new-version). The settings in a different clone can still be old. Without shared settings, keep the invitation and use its tagged commands each time.

If either project file names a commit ID, an unpinned app cannot verify that it matches. A board started without a tag hides commands that could select a different commit. Have one teammate run `setup` with the agreed release tag and share both files. Everyone gets the new settings and uses that tag for `join`, `open` and `app`.

A file like this can start a program on the computer of each teammate. So accept changes to it only from people you trust. On Windows, the join command uses `cmd /c npx`. Try that if `npx` does not start.

### Get a new version

Update together. Finish and save your current task first. Copy any unsent text. If a message has no confirmation, check the board before you send it again.

Close the old app and stop the old page with Ctrl+C in its terminal. After the update, restart Runthrough and reload every open Runthrough page. An older server cannot check that your name and the recipient still match the names you saw on the page.

A page left open can keep the new one from using the same address. If you do not see your demo, check the address and port before you start a new one.

In these examples, replace `main` with your default branch, `origin` with your team's remote, `plant-pal` with your project folder and `ana/plant-pal` with your GitHub repository. Old commands from your terminal history can still start an old version.

1. In the project, check `git status` and save any work on its own branch. Run `git status --short --ignored --untracked-files=all -- .mcp.json .codex/config.toml`. If you see changes or ignored files, read [Problems](#problems) first. Teams with only personal entries can skip to step 4.
2. One person updates the shared files. In the project, run the three commands below in order. **Stop on any error.** These commands protect ignored files from replacement.

   ```sh
   git fetch origin
   git switch --no-overwrite-ignore main
   git merge --ff-only --no-overwrite-ignore origin/main
   ```

   Go to the parent folder with `cd ..` and run [setup](#connect-the-ai-of-everyone-at-once) with the agreed tag. Check both versions and type `y` to update. Pressing Enter leaves the old version in place. Check both files for personal settings before you use the line that setup prints to share them.
3. Once the files are on GitHub, everyone else runs the same three Git commands in the project. Stop on any error.
   An older task branch can still have the previous settings. Before you resume that task, save your work and bring the updated default branch into the task branch. Check both settings files. If they conflict, stop and resolve the conflict with the team.
4. Everyone runs the join command from the parent folder. Add the agreed tag to the package name in this example or use the new invitation.

```sh
npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough join ana/plant-pal
```

If asked, check the new entry before you agree to replace the old one. Restart your AI and check the command it shows. Ask it to show the Runthrough team status. If you use the desktop app, run [its command](#get-the-app) again with the agreed tag.

Wait until everyone has updated before you set the deadline or mark decisions. Version 0.4.0-alpha.1 can remove the deadline, the decision flags and the ID of a task start just by marking messages as read. The text stays. Set the deadline and mark the decisions again after everyone updates. Check ownership before resuming work. A current client cannot block an older program or a direct Git write.

## Plan the work

Wait until everyone has joined. You can plan alone, but the work needs a new division when the others join. Then one person pastes the plan on the page **Plan**, presses **Copy it for your AI**, and pastes it into their AI. You can also write it to your AI yourself:

> Divide this plan with Runthrough. We build Plant Pal. A sensor reads the soil, a server sends a message when it is dry, and a page shows the last value.

The AI makes a task for each part. A task has:

- the files or folders that it may change
- a check that shows when it is done
- the minutes that it takes
- the tasks that must be done before it

You can also say when the project must be ready, for example "It is due tomorrow at 14:00". Then the AI of everyone knows the deadline.

You can say who does a task. Runthrough gives the other tasks to people, so that everyone gets about the same number of minutes.
One or two tasks for each person work well at the start.

Your AI shows you the division first. Read it, and ask for changes. It also says what is weak: uneven time, more than two tasks for one person, a person who cannot start at once, or people who start at the same time without a word about the names that their parts share. You decide if that is good. Runthrough saves the plan only when your AI sends it again after you agree.

## Build

Each person says:

> Do my next Runthrough task.

![The pages of two people, side by side. Ana’s AI works on T2. Ben’s page says that he waits for Ana, and it has a button to write to her.](images/two-laptops.webp)

Your AI gets your next task that is ready, with its files, its check and its branch. The branch starts with the finished work that the task needs.
Your AI can ask for your permission to use a tool or to run Git. Read the request before you agree.

When the task is done, your AI does the check, commits the work, pushes the branch and tells Runthrough. It also writes what it checked and what came out. The team sees this in the note of the task. It is the word of the AI, so try the work yourself once.
Runthrough looks at the files on that branch. If all is well, the next task that waited is ready.
The team then uses exactly this commit. A later commit on the same branch does not reach the next tasks. For a repair, open the task again, or add a task.
Your AI also gets a link to open a pull request.

**Your team merges the branches on GitHub.** Runthrough does not do that. Merge early: **Build** shows the list as soon as finished work is not in the main branch. Then try the project with the parts that are there. Look at each branch and test it before you merge it.
Use **Create a merge commit**. After **Squash and merge**, Git does not know that the work went in, and a branch that builds on it can conflict.

If the last branch already has the work of the others, the list shows only that branch. If somebody pushes to a branch after its merge, the page does not say that everything is in the main branch. It asks you to merge that branch again.

When a merge conflicts, repair the files, commit, and go on. Often two people added the same new file, for example `.gitignore`. Give such a file to one task.

**When everything is in the main branch,** save your work. Each person gets the finished project with the [three Git commands in step 2](#get-a-new-version). Try the whole project before the demo.

### When an AI stops in the middle

An AI can stop at once, for example when a subscription has no usage left. Then it cannot save its work or tell anyone. Runthrough tells each AI to push after each part that works, so that little is lost.

**1. Save what is only in your folder.** You need no AI for this. Open the page of your team and press **My AI stopped** at the top. If work is not on GitHub yet, the window says **Save your work first**. Press **Show how** for the lines for your terminal, with the right branch:

```sh
cd "/home/ben/plant-pal"
git add -A
git commit -m "Unfinished work on T2"
git push -u origin t2-build-the-page
```

Take passwords and keys out of the files first. Then open a new terminal window for the lines, because the first one runs the page. If your work is on the wrong branch, the lines first put it on a branch of its own, for example `t2-build-the-page-saved`. Press Enter after the last line. If two versions of a file do not fit together, the page names the file, and you repair it first. When the page says **Your work is on GitHub**, it is safe. Open files that belong to another task stay out of the lines, and the page names them.

**2. Choose how to go on:**

- **Wait.** When your AI works again, say "Do my next Runthrough task." It goes on with the same task.
- **Go on by hand.** Change the files of the task yourself, and save them with the same lines. An AI must mark the task as done later.
- **Use the other AI.** If you also have Codex or Claude Code, run the same join command from the invitation where you joined. Keep the release tag and choose the other AI. It gets the same task and the same files.
- **Give it to a teammate** who has usage left. Choose the person in the same window, next to **Give it to**, and press **Give it**. The AI of the teammate gets the branch, and hears that it must look at your work before it goes on.

If the person is asleep and the work is not on GitHub, nobody else can get it. A teammate can still press the task on **Build**, and give it to themselves. Their AI does not start it by itself. It asks for the work first, and offers another ready task. It begins again only when the teammate says so. Runthrough never moves a task by itself.

### When you wait for a friend

If your next task needs a task that a friend's AI works on now, your AI offers to wait. Say yes one time. It then looks at the team every 10 seconds, and starts your task when the other one is done. It also gives you new messages.

Each call takes at most 45 seconds and uses a little of your subscription. After 20 calls without news, about 15 minutes, the AI stops and tells you. Stop it at any time as you stop other work of your AI.

Build shows the time of the latest commit for this task that GitHub has. A person can push a commit later. After 45 minutes without a new task commit, the page suggests asking your teammate if the AI stopped.

### Messages

The AIs can send a message to one person or to everyone. You can ask for it:

> Tell Ana with Runthrough that the sensor calls its value "soil".

Some words must not get lost, for example "prices are in cents". Send them as a decision. The AI of everyone then sees them at the start of each task, also in a new chat:

> Tell the team with Runthrough: we decided that prices are in cents.

On the page **Build**, choose **Decision for all**. To change a decision, send a new one. The newest one counts.

If a message has no confirmation, check the board before you send it again. Runthrough checks for a reply without sending a second copy. **Dismiss warning** stops the checks. It keeps your draft and cannot cancel the original send.

The tab keeps your draft with your name and project. If your name changes, check it before you write again. If you see a storage warning or need to update an older window, copy your draft before you reload.

An AI sees new messages when it uses Runthrough: when it starts or finishes a task, and when it looks after each push. It does not see them at once. If something is urgent, talk to the person.
A message is information and not an order. Your AI should ask you before it does something outside your task.

### What to say

| You want to | Say to your AI |
| --- | --- |
| See the plan and new messages | Show the Runthrough team status. |
| Start or continue your work | Do my next Runthrough task. |
| Finish a task that has no code | Finish this Runthrough task. It has no code. |
| Wait for a friend | Wait until my next Runthrough task is ready, and then start it. |
| Set the deadline of the team | The Runthrough deadline is tomorrow at 14:00. |
| Tell someone something | Tell Ben with Runthrough that the page uses `/api/last`. |

Then plan and practise the demo on the same page, under **Demo**. The [guide for the demo](practise-the-demo.md) shows how.

## What Runthrough refuses

| Runthrough refuses | What to do |
| --- | --- |
| A plan in which two people change the same files at the same time | Give both tasks to one person, split the files, or let one task wait for the other. If one task is finished, merge it first |
| A task without files or without a check | Add them |
| A file pattern such as `*.js` | Name a file or a folder |
| A task of another person | Send that person a message |
| A task that waits for other work | Do another task, or ask how far the other work is |
| A second task while your first one is open | Finish the first one |
| A finished task whose branch is not on GitHub | Push the branch |
| A finished task with files that are not committed | Commit and push them. If they should stay only on your computer, tell your AI |
| A branch that changed files of another person's task | Undo those changes. Ask the owner to make them, or add a task for them that needs the owner's task. If the changes came with commits of a teammate, do not delete them. Make your branch again from the main branch with only your own commits |
| Your commits are on a different branch | Runthrough says where they are, and gives the lines that bring them to the right branch. If it is not clear what belongs to the task, your AI asks you first |
| A new package (`npm install`), when `package.json` belongs to another person's task | Undo the change, but do not finish without the package. Ask the owner to add it and to finish their task. If the task is done already, add a new task for the file that needs the finished one. Then merge their finished branch into yours |

If a branch changed files that are in no task, or files of a task that it needs, Runthrough accepts it and tells your AI.

## When the plan changes

Mostly you change single tasks. Tell your AI what you want:

| Change | When it works |
| --- | --- |
| Add a task | At any time, if the work does not cross. If finished work in the same files is not merged yet, the new task must need it |
| Give a task to another person | If the work does not cross. A task in progress goes only when its work stopped: on the page in one step, or your AI puts it back first. Tasks of one person in the same files move together, in one step |
| Put a task back | If it is in progress, for example when a laptop is gone. The code on its branch stays, and the next person continues on it. Your AI names work that is only on your computer |
| Open a task again | If it is done and no started task needs it, also after the merge |
| Remove a task | If nobody started it and no other task needs it |
| Take out a person | If the person has no tasks, for example after a typing mistake in the name |

**For a completely new idea,** give the new plan to your AI as before. It shows the division first, and says that the old tasks go from the board. Nobody may work at that moment: each person pushes their work, and then finishes the task or puts it back. Then everyone gets a message with the old branches. Pushed branches stay on GitHub, and code in the main branch stays there. The new tasks get new numbers and new branches.

You can also change tasks on the page, except to add one. Press a task on **Build** to open it. There you can give it to another person, put it back, open it again or remove it. The AI of the person who had the task, or who gets it, receives a message about it with your reason. The owner of a new task gets a message, too, if somebody else added it.

**A person who leaves** can have more than one open task. Press one of them on **Build**, choose a teammate, tick **Also give the other open tasks**, and press **Give them**. You can also ask your AI to do it. It puts a started task back first, and then gives all of them in one step.

**A task takes much longer than planned.** The board then shows the planned time next to the time until now. Sleep and pauses count too, so it is only a question. Push what works. Then go on, ask a teammate for help, or move a part in other files to a new task.

**A task is too big.** Do not remove a started task, because a new task starts without its work. If its check passes already, the owner pushes and finishes it. Then add a task for each other part, and let it need the finished one. If the check does not pass yet, the task stays with its owner, because the tasks that wait for it need all of it. A part in other files can be a new task at once.

**You wait, or your tasks are done.** Your AI and the page name a task of a teammate that nobody works on now and that you can take over. You and the teammate decide. A task that became ready less than 15 minutes ago is not in this offer if its owner has time for it.

**An urgent repair** cannot wait until your present task is done. Push your work, ask your AI to put your task back, and start the repair. After that, your AI goes on with the first task.

**A friend who joins after the plan** has no task yet. Runthrough does not take one from somebody else. There are three ways:

- On **Build**, press a task that nobody started, and give it to your friend. You can also ask your AI to do it.
- Ask an AI to add a new task for your friend.
- If nobody has started any task, give the plan again. Then Runthrough divides it for everyone.

To change the files, the check or the time of a task that nobody started, remove it and add a new one.

## At a hackathon, on the same Wi-Fi

Many teams use one Wi-Fi there. This is safe with Runthrough, because the laptops never connect to each other:

- **Each team has its own repository on GitHub.** Your laptop and the laptops of your friends talk only to it, through the encrypted connection of Git. Another team in the same room sees nothing of it, unless your repository is public.
- **Access comes from GitHub, not from the Wi-Fi.** To change the plan, a person needs their own GitHub login and an invitation from the owner of the repository.
- **The page works only on your own laptop.** It listens at 127.0.0.1, an address that no other computer can reach. It also refuses when another website in your browser asks for your team or tries to change something. A different account on the same computer can open it, so do not use it on a computer that you share.

You need no VPN and no Tailscale. Three things are your part:

1. Make the repository **private** if the event allows it. The page says at the bottom if GitHub shows it to everyone.
2. Invite only people of your team. Look at the user name before you add it.
3. Lock your screen when you walk away.

## Who can read what

- **The plan and the messages** are in the team's GitHub repository, apart from the code. Anyone who can read the repository can read them. If it is public, that is everyone. The page looks at this at most once a minute: it asks GitHub for the repository without a login. If GitHub shows it, the page says that it is public. Do not put secrets or private data in a task, a note or a message.
- **A name in a message** is no proof of who wrote it, because everyone who can push can write the shared plan.
- **Names** are the ones that you type. Runthrough does not add an email address to the shared plan. Your own code commits are normal Git commits, with the name and email address from your Git settings.
- **Your login** stays with your AI and with Git. Runthrough never sees your Claude or ChatGPT login. It uses the access to GitHub that Git already has on your laptop.
- **Your AI service** gets the tasks and messages that your AI reads, like all other text in your chat.
- **Your demo plan** stays in your browser until you share it.

Git keeps the shared plan under the name `refs/runthrough/state`. It is not a branch.
It also keeps the code commit of each finished task, so the next person can get the work after somebody deletes the branch. So a deleted branch does not remove a secret from GitHub. Old messages and removed tasks stay in Git too. If you push or send a secret by mistake, make that secret invalid at once.
To remove the plan for the whole team, run `git push origin --delete refs/runthrough/state`. You cannot undo this in Runthrough.

## Limits

- This is new. No real team has used it yet, and nobody has tried it by hand on a Windows laptop. See [what we tested](tested.md).
- An AI that does not use Runthrough can still edit any file on its own laptop. Runthrough sees a wrong file when the task is finished, not while the AI writes it.
- Runthrough looks at which files changed. It does not read the code or run your tests, and it does not know if the check that an AI writes down is true. Two branches with different files can still not work together.
- The minutes are an estimate. An even division on paper can feel uneven later. Give a task to someone else when that happens.
- If you change the work by hand during a squash merge, the board can keep saying that it is not merged. To repair a conflict before a squash, do it on the branch, for example with **Resolve conflicts** on GitHub. Then the board sees it, as long as the branch is still there.
- Each person does one task at a time.
- A plan has at most 60 tasks. The board keeps the last 300 messages. An older one goes away, also if somebody did not read it. The last 12 decisions stay, if everyone has [the newest version](#get-a-new-version). An AI sees them at the start of each task.
- If a teammate has version 0.4.0-alpha.1 or older, also only in an open page or in the app, the deadline disappears when it saves something, and a decision becomes an ordinary message. The words stay. Set the deadline and send the decision again when everyone has [the new version](#get-a-new-version).
- You need the internet to build together.

## Problems

| You see | Do this |
| --- | --- |
| Your AI does not know Runthrough | Start a new chat. Then run `claude mcp list` or `codex mcp list`. For a different AI, see [its guide](other-ais.md) |
| The first start takes too long | The first download can be slow. Start your AI again |
| The command ends after a few seconds and shows nothing | Check your internet connection and confirm the release tag with your team. Check that the release exists before trying again |
| The commands name different versions or the launcher cannot reuse a server | Copy drafts and close old windows. Stop the old terminal with Ctrl+C. Check the tag in the invitation, both project files and your own AI settings. [Update together](#get-a-new-version), restart the AI and reopen the app |
| `GitFetcher requires an Arborist constructor`, or your AI does not start the tools with Node.js 22 | npm 10, which comes with Node.js 22, cannot start a full commit ID. Choose a release with your team. If the ID is in the project files, use [`setup`](#connect-the-ai-of-everyone-at-once) with that tag first. Then run `join` with the same tag |
| Changes to `.codex/config.toml` stop setup, a branch switch or a pull | Check `git status` and `git diff -- .codex/config.toml`. A personal “always allow” choice can be in this file. If the file is tracked and only your own changes are present, run `git stash push -- .codex/config.toml`. Continue only if Git confirms it saved a new stash. After the update and any push, use `git stash list` to check that the newest stash is yours before you run `git stash pop`. If there is a conflict, keep the stash and ask your team for help. Do not commit your personal choices |
| Git reports an untracked or ignored settings file | Keep the file private. Use a clean copy for the shared setup, or ask your team which settings to share. Do not force Git to add the file |
| `spawn git` and `ENOENT`, or "Git is not installed" | Install [Git](https://git-scm.com), open a new terminal window, and run the command again |
| `EBADDEVENGINES`, or "npm starts no tools in this project" | The part `devEngines` in the file `package.json` of your project wants a different program than npm, for example because pnpm 12 wrote it. In that part, change the word after `"onFail"` to `"warn"`. If it has no `"onFail"`, add `"onFail": "warn"` after `"name"`. If it has no `"name"`, or if this does not help, npm cannot read this form, so take the part out. Push the file to your main branch. Each teammate then runs the three Git commands of [Get a new version](#get-a-new-version) and the join command again. pnpm still works. But after a change in the part `runtime`, pnpm does not get that Node.js any more, so each person installs it |
| `EALLOWGIT`, or "Fetching packages of type git have been disabled" | npm 12 does not start the old command. Write `--allow-git=root` after `npx` and run it again. Use [`setup`](#connect-the-ai-of-everyone-at-once) to update project files or `join` to update a personal entry. Keep the agreed tag in each command |
| The first start fails in Claude Code on Windows | Use `cmd /c npx` in place of `npx` in the command |
| PowerShell on Windows refuses a command, or says "unknown option" | Run the same command in Command Prompt (`cmd`) |
| Git Bash on Windows shows nothing after the command that opens the page | Stop it with Ctrl+C. The command needs the word `open` there, as in [Open the page of your team](#join-once-for-each-person) |
| The app starts, but no window opens | Within 2 minutes, open `http://127.0.0.1:4173` in your browser. If another program uses that address, try 4174 and the next numbers |
| "This folder is not a Git repository" | Start your AI in your copy of the team's repository |
| Runthrough cannot read a settings file | Check that the file and its folder are accessible. Check any links to them. Keep the settings in place while you fix access. Then restart the AI and reopen the board |
| "This repository is not on GitHub yet" | Push the repository to GitHub first |
| "The repository on GitHub has no files yet" or "is empty" | One person adds a README on GitHub, or pushes a first commit |
| A name "is in the team already" | Use another name. If it is you on another computer, say so to your AI, or press **I am …, on another computer** on the page |
| "GitHub refused the access" | Run the same join command from the invitation in a terminal. Keep the release tag. The command checks access and helps you sign in |
| "Join the team first" | Say "Join the Runthrough team as" and your name. Each copy of the repository needs this once |
| Your AI has no usage left | See [When an AI stops in the middle](#when-an-ai-stops-in-the-middle) |
| A task "has already been started" | Another chat of yours can be on it. If not, ask your AI to put the task back |
| "The team's shared project … cannot be read", or each tool gives the same error about one task | Ask everyone to pause changes to the plan and copy any drafts before they [update Runthrough](#get-a-new-version). If the error stays, run `git ls-remote origin refs/runthrough/state` in the project folder. The first column shows the current plan commit. Give that ID and the error to the repository owner in private. If Git shows nothing or fails, ask the owner to check the repository and your access. Keep the full plan history until the team knows what went wrong |
| "The branch … has work that is not in the main branch" | Your AI wanted to finish a task without its code. Tell it to finish the task with the branch. If nobody needs that work, delete the branch on GitHub first |
| "Merged, but newer work is not", or your AI says that a merged branch "has newer commits" | Merge the branch again. If nobody needs the commits, delete the branch on GitHub. |
| A merge conflict | Runthrough cannot repair it. Fix it with Git or on GitHub, and talk to the owner of the other task |

## Stop using Runthrough

Each line works alone. If you want all of them, begin at the top.

| What stays | How to take it away |
| --- | --- |
| Your name in the team | Tell your AI: "Take me out of the Runthrough team." First give your tasks to other people. A person with finished work stays |
| The app | `npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough app --remove` |
| The connection of Claude Code | In the folder of the project: `claude mcp remove --scope local runthrough` |
| The connection of Codex | `codex mcp remove runthrough` |
| A connection that you made by hand, or for a different AI | See [Connect your AI](connect-your-ai.md#terminal-setup-for-claude-code-or-codex) or [Use a different AI](other-ais.md) |
| Your name in this copy of the project | In its folder: `git config --local --unset runthrough.me` |
| The number of the last plan in this copy | In its folder: `git update-ref -d RUNTHROUGH_HEAD` |
| The folder of the project | It is a normal copy of your code. Push your work first. Then you can delete the folder |
| The copy that `npx` keeps, about 1 MB | `npm cache npx ls` shows its key. Then use `npm cache npx rm` and the key. If your npm does not know this, `npm config get cache` names a folder. Delete the folder of Runthrough inside its folder `_npx`. `npm cache clean` leaves this copy there |
| Your demo plans in the browser | Under **Demo**, open **Your plans** and press **Delete** |
| The shared plan of the whole team | See the end of [Who can read what](#who-can-read-what) |

## The tools

Your AI chooses the tool. You do not have to know the names.

| Tool | What it does |
| --- | --- |
| `join_team` | Adds you to the team |
| `plan_work` | Shows the division of a plan, then saves it when you agree |
| `team_status` | Shows the board and new messages |
| `start_task` | Checks Git and starts a task after the work it needs is done |
| `finish_task` | Checks the branch and marks the task as done |
| `wait_for_team` | Waits up to 45 seconds for the next task in the plan or a message |
| `send_message` | Sends a message to one person or to everyone |
| `change_task` | Adds, gives, puts back, opens again or removes a task. Takes out a person who has no tasks. Sets the deadline of the team |

The rules are in [`src/team.js`](../src/team.js). The part that uses Git is in [`scripts/team/`](../scripts/team/).
