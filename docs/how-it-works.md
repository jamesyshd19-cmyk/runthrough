# How Runthrough works

This file describes what each part of the code must do. The tests check these rules. If you change a rule, change this file and its test in the same commit.

There is no login, and Runthrough has no online server that stores anything. Demo plans stay in the browser until someone exports or shares them. The team's shared project is in the team's own Git repository.

"Written" means there is something other than spaces. "Text is clean" means trimmed at both ends and cut to its limit. A cut never leaves half of an emoji.

## The team's project (`src/team.js`, `scripts/team/`)

`src/team.js` has the rules as pure functions. `scripts/team/git.mjs` keeps the project in the team's repository, and `scripts/team/session.mjs` joins both for one person. The assistant's tools (`scripts/mcp/team-tools.mjs`) and the page on this computer (`scripts/serve.mjs`) use the same session.

- **One owner.** Each task has one owner, its files or folders, a check, minutes and the tasks that it needs. A plan without files or a check is refused. Patterns such as `*.js` are refused, because two patterns can overlap unseen.
- **Even work.** Tasks with an owner stay with that person. The others go from the longest to the shortest, each to the person with the fewest minutes.
- **No crossing.** Two tasks of different people that can run at the same time may not share a file or folder. A task that needs the other one may. A finished task counts until its work is in the main branch, so a new task in the same place must need it.
- **The plan that you saw.** A plan is saved only with the code of the division that the person saw. If somebody else saved a plan or joined in the meantime, the code is wrong and the new division shows first.
- **A new plan in the middle.** It takes the place of the old one only when no task is in progress, and only with the code of the preview. If somebody ever started a task of the old plan, the new tasks get new numbers, so an old session cannot finish a new task. Everyone gets messages with the old branches: the ones on GitHub, and the ones that are not there.
- **Package files.** An install changes files such as `package.json`, also when nobody thinks of it. If such a file belongs to an unfinished or unmerged task of another person, `start_task` says so before the work starts. The refusal at the end stays, and names the way to get the package.
- **One name, one person.** A name in use is refused with the code `name-taken`. It passes if this copy of the repository had the name before (Git setting `runthrough.me`), or with `again: true`, when the person says that they are the same one on another computer.
- **Several tasks in one step.** `hand` takes one task or a list, and looks for crossings after all of them moved. If a task cannot move because the same person has another open task in the same files, the refusal names all tasks that must move together. In a list, `stopped` names the tasks whose work stopped.
- **A started task that is too big.** The refusal of a new task in the same files says how to divide it: if its check passes already, finish it, and let the new tasks need it. If not, it stays with its owner, because other tasks can wait for all of it. When somebody removes a started task, the assistant and the page name its branch.
- **A person who waits or is finished** hears which tasks of others are ready, not started and free to move (`helpTasks`), but only after the first task started. The assistant offers them and never takes one. A task that became ready less than 15 minutes ago is left out if its owner has no other task in work.
- **A wait for a teammate.** `wait_for_team` looks at the shared project every 10 seconds, for at most 45 seconds, because Codex stops a tool after 60. The limit also stops a Git command that gets no answer. The tool server reads its input while a tool runs, so a cancel or the end of the input stops the wait at once. A cancelled request gets no answer. After 20 waits without news, the tool tells the assistant to stop. The offer comes only when somebody works on each missing task (`worthWaiting`).
- **The latest task commit on GitHub** (`pushed`) is the time of the newest commit on the branch of a task in work, without merges, the main branch, finished work, and commits from before the start. It comes from the same look at the branches on GitHub that the merges need. This look starts with the first task that somebody starts. After 45 minutes without a new task commit (`quietFor`), a person who waits gets other words.
- **The deadline** (`dueAt`) is one time for the whole team, in milliseconds, and 0 for none. The page sends `{ do: "due", reviewedBy, at, seenDue }`. Each Git update checks the exact time that filled the editor. If another person changed it, the page keeps the draft and shows the team time. Setting the same time twice has no effect. An assistant can omit `seenDue`. In that case the time check does not apply. A new deadline also goes to everyone as a message, because an older Runthrough removes the field when it saves.
- **A late friend** has no task. The tools and the page name tasks that nobody started and that can move without a crossing. A person decides.
- **No files yet.** The board says when the main branch on GitHub has no commit. It uses what this copy knows, and asks GitHub only when the copy does not know.
- **One at a time.** A person starts only their own tasks, one at a time, and only when all needed tasks are done.
- **Reviewing a task.** Build checks the board name of the person who reviewed it and the selected tasks again on each save attempt. For a group, the list of open tasks must still match. The team server gives each new start a work ID (`workId`). It stays with the task after a stop, so an earlier decision cannot remove or move a later attempt with the same note and branch. A changed task needs another review. The page keeps the note and the server checks the exact name selected. If someone else joins under the very same name, the board cannot tell the two people apart. After an update, each teammate should restart Runthrough and reload any open pages. Copy a note before you reload. An older version can drop every work ID when it saves the board, even to mark messages as read. When both copies lack an ID, the other task fields still have to match, but the check can miss a repeated start and stop.
- **Done** means: the branch is on GitHub, it has the finished work that it needs, it changed no file of another person's task, no file of this task is open in the folder, and no commit with its files is on a different branch only. Such work stays out only when the user says so (`unsaved_ok`). The exact commit is recorded. "Merged" is shown separately. After a conflict, a squash counts as merged only with clear signs: the branch of the task has a merge with the main branch, each file with a conflict still has something of the work at the end of the branch, and the main branch has all of that version. One limit: if a person copies a file from a newer main branch without a merge, Git shows the same as after a real squash. A file that was changed and put back does not count. A task without code, such as slides, is done without a branch. If the branch of such a task is on GitHub and has work that is not in the main branch, `withoutCode` is refused, because nobody would merge that work. A branch that is merged, empty or deleted is fine.
- **Newer work after a merge.** If the branch of a merged task has newer commits that are not in the main branch, the task is in `newer` and not in `merged`, so nothing says that the main branch has everything. The rules about crossings still count the recorded commit as merged. This uses the list of branches from the last look at GitHub, so a branch that somebody deleted counts no more.
- **The check of a finished task.** `finish_task` asks for `checked` and refuses without it. The rule keeps it in the last lines of `note`, after `Checked:`, and not in a field of its own, because an older Runthrough removes a field that it does not know when it saves. So each version keeps it and shows it.
- **A late task** (`isLate`) is in progress for more than twice its planned time, and for at least 20 minutes more than planned. Only the words change.
- **The list to merge** shows as soon as finished work is not in the main branch. The page and the assistant say it to a person who waits or whose tasks are done. It leaves out a task if its whole branch is in the branch of another open task (`inside`). When a finished commit is in the main branch, also after a squash merge, the finished commits inside it count as merged.
- **Next work** starts from the main branch plus the recorded commits that it needs and that are not merged yet, and the person's own earlier work. If the task has a branch already, it also gets the newest main branch.
- **Changes by another person.** When somebody puts a task back, opens it again or gives it to another person, the old and the new owner get a message. The owner of an added task gets one too. The reason stays on the task until it is done. A person who started the task also hears how to save work that is not on GitHub.
- **Work that stopped.** A task remembers who started it (`starters`, the present person last). When another person starts it, their assistant hears whose work is on the branch and looks at it first. If GitHub has no branch, the task does not start. The assistant asks for the work and names other ready tasks. Only when the person decides to begin again (`begin_again`) does the task start without that work. When the task is done, only the person who finished it stays in the list. An older Runthrough removes the list when it saves, and then the assistant gets the task without these words. A name that is not in the team shows as "another person". The page gives a task in progress to another person in one step (`stopped: true`), and only when a person presses the button.
- **Saving without an AI.** The page asks `/api/work` for a task only while a person has it open. The answer says if GitHub has the branch, and which Git commands save the work in this folder. It can get newer commits from GitHub, as the board does. It changes no file, index, own branch or current branch, and it does not lock the index. Work is safe only if it is in the branch of the task on GitHub at that moment, in the main branch there, or in the recorded commit of a finished task. A person who gave the task away still sees their own work. When they work on another task, the page names the open files that belong to the first one. Open files of other tasks stay out of the commit (`exclude`). If there are more than ten, or if a terminal could read a name as a command, the page asks to move them first. If these files stop Git, the page has a line that sets them aside in a stash with its own name. It names the way back until the files are back. If files have two versions that do not fit together, the page names the files and shows no lines. If the work is on another branch, the commands give it a branch of its own first (`-saved`), so the main branch gets no commit. One exception: Git does not change the branch in the middle of a merge, so the commit that ends a merge stays on the branch where the merge started. If the name of the folder has a character that a terminal reads as a command, the page shows the folder apart and the lines have no `cd`.
- **Finished work under a branch.** The branch of a task can have finished work of any person in it, for example after a hand-over. The recorded commits of finished tasks do not count as changes of this task.
- **A conflict that a person repairs.** The file counts as a change of the task if it differs from both sides of the conflict. The version from before both sides is no side, because it takes away the work of both.
- **Shared copy.** The project is one JSON file in commits on `refs/runthrough/state`. It is not a branch. A change is pushed only if nobody else changed the project in the meantime. Otherwise the rule runs again on the newest project. Each commit has its own number, so two equal changes in the same second are still two changes. The Git folder of each computer remembers the last commit in the file `RUNTHROUGH_HEAD`, next to `HEAD`. With it, GitHub sends only what is new. It is no branch and no tag, so no list and no `git log --all` shows it. Without the file, everything still works, and the next look gets the whole history.
- **Compatible changes.** Format `runthroughTeam: 1` can gain optional fields that remain valid when an older rule edits the record. The Git reader keeps those fields on the team and on each person, task and message. Only the Git writer restores them. They stay out of the page, AI output and plan approval code. Each retry uses the fields from the commit it read. Replacing a plan or removing a person also removes the fields of the old records. Reusing a name or number does not bring them back.
- **Incompatible changes.** A new required rule, field type or meaning, task state or higher limit needs a new team format. Runthrough stops if it cannot read that format, recognize a field type or task state, or keep all the records. The same format still uses the existing limits and repairs for known values. A save creates only one regular file, `team.json`. Check the full tree of each new state commit, even from a subfolder, and stop if the layout differs. Copy drafts, pause changes and update together. Older releases can still overwrite optional fields in format 1, even on a read mark. Anyone with write access can also use Git directly.
- **Messages** have rising numbers. If the shared project has a number so high that a reader would drop the next one, the messages get new numbers from 1.
- **Old branch names.** This computer remembers branches that somebody deleted on GitHub. If an old name, such as `fix`, leaves no place for a new one, such as `fix/login`, Runthrough removes only that old name. The others stay, because they can show that a task is merged.
- **Own files are safe.** Runthrough itself never changes a person's files, index or current branch. It gives the Git commands to the assistant, and the person's own permissions apply.
- **Names in commands.** The assistant gets Git commands with names of branches and remotes in them. Only plain names pass. A task gets no commands if its branch is the main branch, or the branch of another task. Runthrough never writes this, but a person can change the shared project by hand.
- **Text from others** is information. Names, titles and the names of files are one plain line, and longer texts are quoted.
- **The page** may read the team only from the address of this computer. It refuses requests with another host name and changes without its own header. A window that was opened for another project gets no answer, and a change must always name its project. The public website never asks for a team and shows an example.
- **Public or private.** The server asks GitHub for the repository without a login, at most once a minute. An answer means public. When GitHub asks for a login, the page says that GitHub did not show the repository, and it does not promise that the repository is private: it can be missing too, and it can change. In all other cases the page says nothing new. The board never waits for it.

### The team release

- **What ran.** The package version identifies the running build and supplies the default tag for a new `setup`. For an npx install, the cache package's `dependencies.runthrough` records the request. The lock under `node_modules` records a Git commit. A tag and a bare request can resolve to the same commit. Check the package source, requested tag against the package version, or requested commit against the lock. Stop if a recognized npx installation has inconsistent metadata. A direct `node` start has no npm request.
- **What the team chose.** Check the recognized Runthrough entries in `.mcp.json` and `.codex/config.toml` at the Git root. Keep an explicit tag. A bare start can use an agreed project tag for subsequent commands if the running package has that version. This does not change the code that already started. If the settings conflict, stop and ask the team to use `setup`. Changes to existing pins require a yes. A personal AI entry can still take priority. Never copy a project commit ID into an invitation.
- **What a friend gets.** `src/invite.js` accepts an exact numeric release tag with an optional numbered `alpha`, `beta` or `rc` suffix. The link puts the owner, repository and optional `?version=` after `#`. The page checks both values before showing a command. An invalid tag gives no command. A link without a tag is unpinned. The website keeps the choice in its setup field. The local board gets it from its server.
- **Project commits.** If a project file names a commit, a bare npx start checks the commit from the npm lock before joining, opening the board or using a team tool. A known mismatch stops the operation. An installed app has no npm lock, so a bare launcher stops on a project commit. The board and terminal do not offer a bare command in its place. A direct source start may lack the commit needed for this comparison. Use `setup` with an agreed tag to replace old commit entries.
- **Personal AI settings.** For a bare join without project settings, npm 11 and newer can start the same commit again. If the command cannot use that commit, it stays unpinned. The release that has the same version number can be older. If the project specifies a commit, a personal command must match it before the person joins. Runthrough never uses an unknown project commit to build that command. It checks the settings again before it installs or replaces the entry. If it cannot remove the old entry, it tries to undo the trial and stops automatic startup. Check both entries before starting your AI.
- **An open board.** Each refresh checks the project settings. A window also identifies its original Runthrough version to the server. If the settings change or a different version takes the same port, the window stops offering invitations and commands when it detects the change. Copy your drafts and reopen with the agreed release. Text you already copied can still name the old version.
- **When settings change.** A missing settings file is allowed. An unreadable one stops the operation. The session remembers the project pin separately from the requested version. This lets it detect a change of commit ID without running that commit. The AI checks before team calls and after a wait. The board checks before a change. Each session checks again just before every push of team data, including a read mark or a retry. No setting can stop older clients or other writers from pushing to Git.

### Drafts on the Plan page

The local app keeps a draft in this browser tab for the project and the name on the board. Copying the draft does not send it to the team. Review the text before you paste it into your AI. A new team plan does not erase the draft. While a task is in progress, you can still read and edit your draft. Once everyone has finished or put back their active tasks, you can copy it again.

Use **Discard draft** to remove your copy. This leaves the team plan alone. If the browser cannot read a draft, the app keeps new text in memory and leaves any saved copy alone. Discard then removes only the new text. If you see a storage warning, copy your text before you reload or close the tab.

A name on the board is not a login. People who share the browser can still read its storage. Older drafts without a name stay in that tab's storage. The app does not assign them to the next person who joins.

### Message drafts on Build

The local page uses one record in `sessionStorage` per project and joined name. Its key is `runthrough:draft:<project>:message:<name>`. It keeps the current text and recipient together. A missing recipient asks for a choice. Only an explicit empty string means **Everyone**. **Decision for all** sends a decision with no recipient.

The page sends the name it showed in `reviewedBy` for a message or a deadline. The local server checks the name in this folder and the team roster. A named recipient must still match exactly. If an older page omits the writer, copy your draft before reloading. A name identifies a choice on the board. Anyone with access to this browser profile can still read its saved data.

### When a reply does not arrive

The local page gives each click a number. If the browser repeats the request, the same server recognizes that number and the contents of the request. It saves the change once. A second click after a confirmed send can send the same words again.

The server keeps up to 128 records in memory. It keeps a finished record for up to 10 minutes. It never drops a change that is still in progress to make room. A restart clears the records. Older pages that send no number do not have this protection.

If Git accepted a change but the next read failed, the page says the change is saved and keeps the last board. If the page lost the answer, it checks again without sending the change. For a message, a matching receipt can clear the unchanged draft in that tab. Matching words alone cannot. If Runthrough cannot confirm the save, check the board before you decide to send again. A new send can make a second copy.

The tab remembers up to two unconfirmed message numbers, including after a reload. It checks one at a time. When there are more, it keeps a warning instead of a message history. Editing the draft protects it from an earlier confirmation, even if you type the same words again. **Dismiss warning** stops these checks and keeps the draft. It cannot cancel a send.

## The app for a computer (`scripts/app.mjs`)

`runthrough app` makes a launcher on the computer itself, for one project. It has its own copy of the files, because npm can empty its cache.

- **Only its own things.** The launcher has a mark. If something without the mark is in its place, the command stops and changes nothing. It also has a list of its own files. If another file is in its folder, the command stops too.
- **One server for one project.** The launcher remembers the selected address in `launcher.json`. An install copies the running code, so a project with a release pin requires that tag in the `app` command. A second start reuses a server only if `/api/app` reports the same project, package version, original request and address for future commands. Close any older or different server first. A bare reinstall cannot remove the pin of the same project.
- **It ends by itself,** 2 minutes after the last window closes.
- **Its own window** needs Chrome, Edge or Chromium. Without them, the normal browser opens a tab.

## The plan (`src/plan.js`)

```js
{
  version: 1,
  id: "",              // stays the same while the project is edited
  name: "",            // project name
  moment: "",          // the one thing judges must see
  limitSeconds: 180,   // the event's time limit
  backup: { trigger: "", action: "" }, // when to switch, and what to do
  steps: [{ id, title, owner, seconds, notes }], // notes: what to say
  runs: [run],         // practice runs, oldest first
  deletedRuns: [id],   // IDs of deleted runs and discarded identical copies
  deletedCopies: { [id]: rehearsalId },  // optional, for deleted local copies only
  keptRuns: [{ from, to, at, kept }], // decisions: the runs of version `from` also count for version `to`
  submission: { dueAt: "", items: [{ id, text, owner, done }] },
  questions: [{ id, text, answer, owner }], // questions judges may ask
  edited: { name: 1766541600000 } // when each part was edited last, so two tabs can join their copies
}
```

A run is `{ id, at, presenter, outcome, seconds, steps: [{ title, owner, planned, actual }], note, fingerprint, practised }`. A result kept after a failed save can also have `keptFrom`, the ID of the rehearsal it came from. `practised` is `{ moment, limitSeconds, backup, stepIds }`: with `steps`, it says what the team practised.

- `at` and `dueAt` are ISO date strings. An empty `dueAt` means no deadline. All times inside a run are whole seconds.
- `outcome` is `"worked"` (the live demo worked), `"broke"` (something failed and the team used the backup) or `"drill"` (the team practised the backup on purpose).

Files from older versions do not have `notes`, `deletedRuns`, `keptRuns`, `submission`, `questions` or `edited`. They open with empty values. Their runs have no `practised`, and stay without it. An older version of the app opens a newer file, and leaves out the fields that it does not know.

Exports:

- `LIMITS` = `{ steps: 12, runs: 50, items: 20, questions: 20, deletedRuns: 200, shortText: 80, longText: 400, minStepSeconds: 5, maxStepSeconds: 900, minLimitSeconds: 30, maxLimitSeconds: 3600 }`
- `OUTCOMES` = `["worked", "broke", "drill"]`
- `class PlanError extends Error`
- `createPlan()` returns a new plan with the values above, a new unique `id`, one empty step of 30 seconds, and no items or questions.
- `createStep(fields = {})`, `createItem(fields = {})` and `createQuestion(fields = {})` return an entry with a new unique `id`. Text defaults to `""`, `done` to `false` and `seconds` to 30. `fields` override the defaults.
- `normalizePlan(value)` returns a clean plan built from untrusted data, such as an imported file. It never changes its input.
  - It throws `PlanError` if `value` is not a plain object, if `version` is not `1`, or if `steps` is not an array.
  - Text that is not a string becomes `""`. Then text is clean. `name`, `owner` and `presenter` use `shortText`. All other text uses `longText`.
  - Numbers are rounded and held inside their limits. A value that is not a finite number becomes the default (180 for `limitSeconds`, 30 for step `seconds`, 0 for run times). Run times cannot be below 0.
  - `done` is `true` only if the value is exactly `true`.
  - A `dueAt` that `Date.parse` cannot read becomes `""`. A valid one is saved as an ISO string.
  - Entries that are not objects are dropped from every list. People can add entries up to `LIMITS`, but two tabs with a full list can join to a longer one. So reading keeps twice as many `steps`, `items` and `questions`, and cuts only what comes after. A plan with no steps gets one empty step.
  - An `id` that is missing, empty, not a string or longer than `shortText` is replaced with a new unique id. A repeated id stays on the first entry of that list that used it. Runs have a different rule for repeated ids.
  - Runs with an unknown `outcome`, or an `at` that `Date.parse` cannot read, are dropped. Runs listed in `deletedRuns` are dropped. A run that repeats the `id` of an earlier run is a copy, so it is dropped too. Then only the last `LIMITS.runs` runs are kept, in order. `at` is saved as an ISO string.
  - `deletedRuns` keeps the last `LIMITS.deletedRuns` usable ids, without repeats.
  - `keptRuns` keeps the newest decision for each pair of versions, and the newest 50 of all. `from` and `to` must be two different codes from `fingerprint`, and `at` must be a time as in `edited`. `kept` is `true` only if the value is exactly `true`.
  - `practised` in a run stays only if it is an object. Its text is clean, and it has at most twice as many `stepIds` as a plan can have steps.
  - `edited` keeps only the parts below, with a positive whole number.
  - A list that is not an array (except `steps`) becomes `[]`. Unknown fields are removed.
- `totalSeconds(plan)` returns the sum of the planned step times.
- `fingerprint(plan)` returns a short string. It changes if the moment, time limit, backup, or any step's title, owner, seconds or order changes. It does not change if the project name, ids, notes, submission, questions or runs change. Spaces at the ends of text do not count.
- `addRun(plan, run, practised = plan)` returns a new plan with the run at the end. It gives the run the `fingerprint` and the `practised` details of the `practised` plan, and a new `id` if it has none. If the plan already has a run with that `id`, it returns the same plan object: a copied browser tab saved the same run twice. If `at` is not later than the run before it, the clock of the computer went back, so `at` becomes one millisecond after that run. It keeps the newest `LIMITS.runs` runs. `practised` is the version the team ran. It differs from `plan` only if another tab changed the plan during the run.
- `deleteRun(plan, runId)` returns a new plan without that run, and adds its id to `deletedRuns`. An unknown id returns the same plan object.
- When two tabs save identical results for the same rehearsal, `mergeRuns` keeps one result and adds the other copy’s ID to `deletedRuns`. If someone then deletes the remaining result, a tab that still shows the old copy cannot bring it back. Different notes or times still count as separate results.
- `mergeRuns(plan, other)` is for two copies of the same project. It returns `plan` with the runs that only `other` has, and with the `deletedRuns` of both. A run deleted in either copy is gone. Runs are matched by `id`, sorted by `at` and then `id`, and cut to the newest `LIMITS.runs`. Merging in the other direction gives the same runs. `deletedRuns` is cut to `LIMITS.deletedRuns`, but an id that has just removed a run is kept. For `keptRuns`, the newest decision about each pair of versions wins. At the same time, `kept: false` wins. It returns the same `plan` object if nothing changes.
- `keepRuns(plan, { from, to }, kept = true, now)` returns a new plan with the decision that the runs of version `from` count for version `to`. Undo is the same decision with `kept` as `false`. The new time is always later than the time of the decision before. The runs and their `fingerprint` never change.
- `versionsFor(plan, version)` returns a set with the versions whose runs count for `version`: itself, the ones that the team kept for it, and the ones that the team kept for these. Without `version`, it is the demo as it is now.
- `changedWords(plan, run)` returns `[{ step, before, now }]` for each text that is different in the plan now. `step` is the number of the step, or 0 for the main moment. It returns `null` if anything else in the `fingerprint` changed, if the steps have other ids or another order, or if the run has no `practised` that fits its `fingerprint`.
- The parts of a plan are `name`, `moment`, `limitSeconds`, `backup`, `steps`, `submission` and `questions`.
- `changedParts(plan, other)` returns the names of the parts that differ. Spaces at the ends of text do not count.
- `takeParts(plan, other, parts)` returns `plan` with those parts from `other`.
- `stampEdits(plan, before, now, newest)` returns `plan` with a new time in `edited` for each part that differs from `before`, the copy from before the edit. The other times come from `before`. A new time is always later than the old one, even if the clock went back. It also returns `marks` (see below), with a new time for each field that differs. `newest` is a later copy that the user did not see yet. The new times are later than the times in it.
- `marks` has the time of the last edit of each field, for example `steps/<id>/title`, and of the order of each list. For a deleted entry, it has the times of the fields that the user saw then. It keeps the newest 100 deletions. `base` in it is the time for all fields without their own time. A copy without `marks` is from a file or an older version of the app. There, each field gets the time of its part in `edited`.
- `markEdits(plan, before)` returns `plan` with `marks` for the fields that differ from `before`. It takes the times from `plan.edited`. So a text from a file never looks newer than it is.
- `cleanMarks(value, plan)` cleans `marks` from the storage. A time that is more than 100 years in the future counts as no time, here and in `edited`.
- `mergePlans(plan, other)` joins two copies of the same project. For each field, the newest edit wins. If the times are equal, it compares the text, so both directions give the same result. With three or more copies, the order of new steps, or a field of a step that came back, can depend on which copies came first. That difference goes away when the tabs exchange their copies again. Entries match by `id`. A deleted entry stays deleted, unless the other copy has an edit of it that the user did not see. It then keeps its place. A new order also counts as an edit. New entries go to the end. If the two sides deleted all the steps together, the step that was deleted first stays, because a plan always has a step. It goes away again in a join with a copy that has another step, unless a user edited the steps after that. A part with no time in both copies stays as it is in `plan`. If both copies have no `marks`, the newest edit wins for a whole part. Runs follow `mergeRuns`. It returns the same `plan` object if `other` has nothing new.
- `duplicatePlan(plan)` returns a copy with a new plan `id`, new ids for all entries, the name plus ` copy` (cut to fit, with ` copy` kept), and no runs, `deletedRuns`, `keptRuns` or `edited` times. An empty name stays empty.
- `stepTimes(plan)` returns one entry per step: `{ planned, actual, runs }`. It uses the last two runs that count for the current version, worked and are full runs (see `isFullRun` below). `runs` is how many there are. `actual` is the average whole seconds, or `null` with no runs.
- `useActualTimes(plan)` returns a new plan where each step's `seconds` is its `actual`, rounded up to the next 5 seconds and held inside the limits. Steps with `null` stay the same. With no runs, it returns the same plan object.
- `formatTime(seconds)` returns `m:ss`. It rounds to the nearest second. Negative times start with `-`, for example `-0:05`. It never returns `-0:00`. A value that is not a finite number returns `0:00`.
- `parseTime(value, unit = 1)` returns whole seconds, or `NaN`. It reads `90`, `"90 s"`, `"2 min"`, `"2.5"` and `"1:30"`. `unit` is the number of seconds in a number without a unit.

## A practice run in progress (`src/session.js`)

All times are milliseconds and come in as arguments, so the tests do not need to wait. Each function returns a new session and leaves the old one unchanged.

A session is `{ index, spent: [ms per step], since: ms or null, broke: boolean }`. `since` is `null` while paused.

- `startSession(stepCount, now)` starts on step 0.
- `pause(session, now)` and `resume(session, now)`. Doing either twice has no extra effect.
- `goTo(session, index, now)` saves the time spent on the current step and moves to another step. The index is held inside the valid range. Going back to a step adds to the time already spent there. A paused session stays paused.
- `markBroken(session)` sets `broke` to `true`.
- `readTimes(session, now)` returns `{ steps: [ms per step], step: ms on the current step, total: ms }`, including time that is still running.
- If the clock moves backwards, elapsed time counts as 0, never negative.
- `cueFor(before, after)` decides if a sound should play. Both values are the seconds left in the step, at the last check and now. It returns `"end"` if the time crossed from above 0 to 0 or below, else `"soon"` if it crossed from above 10 to 10 or below, else `null`.

## Is the demo ready? (`src/readiness.js`)

`checkReadiness(plan)` returns `{ ready, checks }`. Each check is `{ id, ok, stale }`. `ready` is true only when every check is `ok`. The checks, in order:

1. `moment`: the moment is written.
2. `steps`: every step has a title and an owner.
3. `time`: every step has a title, and the planned total is not longer than the time limit. An empty plan does not pass.
4. `backup`: both the trigger and the action are written.
5. `drill`: the team has used the backup (`"broke"` or `"drill"`) in the current version of the demo, in a run of at least `MIN_BACKUP_SECONDS` (10).
6. `runs`: the last two live runs of the current version are both good.

A good run worked, finished inside the time limit and is a full run. "Inside the time limit" includes a run exactly at the limit. `isFullRun(plan, run)` returns `true` if the run took at least half of the planned total (for a run of an older version, the total of that version), and at least `MIN_STEP_PRACTICE` (3) seconds in each step. A run of the current version with fewer step times than the plan has steps is never full. So nobody can get "ready" by clicking through the steps. "Current version" means that `versionsFor(plan)` has the run's `fingerprint`: it matches the plan's, or the team kept the runs of that version. Check 6 skips drills when it looks for the last two live runs. It also skips a run that worked but is not a full run: that run does not count, and it does not break the streak. A `"broke"` run is a live run that did not work, even if it was short.

`stale` is true on `drill` or `runs` when the check fails now, but passed with the runs of one version and those that the team kept for it. This means the team was ready and then changed the demo. One good run of each of two versions is not two good runs. If the last live run of the current version failed, that is the reason, so the check is not stale. It is always false on the other checks.

The form at the end of a run says at once if the run counts, with the same rules. An actual step time is red only if it is 5 seconds or more over its planned time.

`runsToKeep(plan)` returns `{ from, to, words }` for `keepRuns`, or `null` if the page must not offer to keep the runs. It looks at the newest run that counts for a check, or that failed, and that does not count for the version now. So runs with the new words do not hide the offer. There is an offer only if all of this is true:

- That run is of another version, and `changedWords` says that only words changed since then.
- The first four checks pass, and one of the last two does not.
- With these runs, the backup counts as practised, or there are more good runs in a row and the demo needs them.

`goodRunStreak(plan)` returns how many of the most recent live runs of the current version, counting back from the newest, are good. It skips the same runs as check 6.

## The submission list (`src/submission.js`)

`submissionStatus(plan, now)` returns `{ done, total, due }`. `now` is in milliseconds. Items without written text do not count. `due` is `null` without a deadline, or `{ minutes, late }`. `minutes` is the whole minutes until the deadline, rounded down, or since the deadline if `late` is true. Exactly at the deadline is not late.

## Ready-made text (`src/starters.js`)

- `COMMON_ITEMS` is a list of short item texts that most hackathons ask for, such as a demo video and a public code link.
- `COMMON_QUESTIONS` is a list of questions that judges often ask.
- `addMissing(list, texts, create, limit)` returns a new list with an entry for each text that is not there yet. It ignores upper and lower case and spaces at the ends. It stops at `limit`.
- `examplePlan()` returns a filled-in example plan with a new `id`.

## Sharing (`src/share.js`)

- `toText(plan)` returns a Markdown run sheet to paste into a chat: name, moment, time limit, numbered steps with owner, time and speaker notes, the backup plan and the submission deadline with its time zone. If there are written submission items, it adds them as `- [ ]` or `- [x]` lines with their owners, or `no owner yet`. Other empty fields read `not decided yet`. An empty name reads `Untitled demo`. It does not include practice runs or questions. Times read `m:ss`. Line breaks inside a field become spaces, so each field stays on its own line.
- `toFile(plan)` returns formatted JSON, without `marks`. `fromFile(text)` parses it and returns `normalizePlan(...)`, without edit times that are more than a day in the future. Text that is not valid JSON throws `PlanError`. `fromText(text)` is the same for text from this browser, and keeps those times.
- `toLink(plan, base)` returns `base` with any old `#` part replaced by `#plan=` and the plan as base64url of its UTF-8 JSON. The link has no practice runs, no `deletedRuns`, no `deletedCopies`, no `keptRuns`, no `edited` times and no question answers. Browsers do not send the part after `#` to a server. If the data is longer than `fromLink` accepts, it throws `PlanError` with a message that says to use a file.
- `forTeam(plan)` is the plan without speaker notes, questions and submission. The page puts this in a link, unless the person ticks "Add speaker notes, questions and submission". A page on this computer makes links to `PUBLIC_APP`, the app on the website.
- `fromLink(hash)` returns the plan in a `#plan=` hash, or `null` if the hash is something else. It removes runs, `deletedRuns`, `keptRuns` and answers that someone added to the link by hand. Data that is too long (over 100,000 characters) or broken throws `PlanError`.

## Help from an AI (`src/assist.js`)

The user has their own assistant, such as Claude or ChatGPT. The app writes a prompt and reads the answer. It sends nothing itself, and no login is involved. An answer is untrusted data.

- `makePrompt(job, plan, { about, includeNotes })` returns the text to send. `job` is `"draft"`, `"questions"` or `"review"`. The prompt can contain the plan's name, goal, steps, owners, times, backup and questions. Speaker notes are in it only if `includeNotes` is true. Practice runs, answers to questions and the submission list are never in it.
- `readAnswer(text, list = "steps")` finds the JSON object in a whole answer. Text around it, code fences, comments, curly quotes and extra commas are fine. The last object with `"steps"` wins. Several objects with `"questions"` join. If the last one is cut off or broken, it throws, so an older draft never opens in its place. A `PlanError` with `canFix: false` is a problem for the user, not for the AI: no text, the prompt itself, or an answer that only asks something.
- `planFromDraft(value)` returns a new plan. It reads only the fields in `DRAFT_SHAPE` and ignores all others, so a draft can never bring practice runs, finished tasks, answers or ids. Times can be numbers or text such as `"90 s"` or `"1:30"`. Text that is too long and times outside the limits throw `PlanError` with the name of the wrong part. Nothing is cut.
- `questionsFromDraft(value)` and `addQuestions(plan, questions)` do the same for questions. Questions that are in the plan already do not come in twice.
- `makeFix(job, reason, plan)` returns a message that asks the assistant to repair its answer.

A draft always opens as a new plan, after a preview. New questions go into the open plan, with Undo.

`scripts/mcp.mjs` is the other way: a small [MCP](https://modelcontextprotocol.io/) server that Claude Code, Claude Desktop or Codex starts on the user's computer. It uses the same `planFromDraft` and the same share link. See [Connect your AI](connect-your-ai.md).

## Saving (`src/storage.js`)

Each plan has its own key, `runthrough:plan:<id>`, so two projects can never overwrite each other. Saved text is the plan plus `savedAt`, an ISO date string, and `marks`, the times of the edits. A plan that an older version saved has no `marks` and still opens.

- `planKey(id)` returns the key for a plan.
- `savePlan(storage, plan, now = Date.now())` returns `true` if it saved the plan. It also tries to remember the plan in `runthrough:last`. If only that last step fails, the plan is still in **Your plans**.
  - It first reads the copy that is saved now, and writes `mergePlans(plan, copy)`. So two tabs that save one after the other keep the newest text and the runs of both, and a deleted run stays deleted. The `plan` of the caller does not change.
  - It returns `false` if it cannot read or write the plan. It never replaces text it cannot read.
- `readSaved(text)` returns the plan in saved text, or throws `PlanError`.
- `openPlan(storage, id)` returns `{ plan, problem }`. `problem` is `null`, or `plan` is `null` and `problem` is `"missing"`, `"unreadable"` or `"blocked"` (the storage throws). The plan always gets the `id` from its key, even if the saved text says something else. The plan has no `marks`, so a file or a link never carries them.
- `readCopy(text)` and `openCopy(storage, id)` are the same as `readSaved` and `openPlan`, but with `marks`, if the saved text has them. The page uses them to join the copies of two tabs.
- `listPlans(storage)` returns `[{ id, name, moment, savedAt, readable }]`, newest first. Text we cannot read has `readable: false`, an empty name and moment, and `savedAt: null`, and comes last. It never throws. Blocked storage returns `[]`.
- `removePlan(storage, id)` returns `true`, or `false` if the storage throws.
- `startPlan(storage, wantedId = null, { project, oldTab } = {})` returns `{ plan, savedBefore, problem }` for a page that opens. It never returns a `null` plan. `savedBefore` is true when it opened a saved copy. This still counts if a later read fails.
  1. The website opens the tab’s plan, the last saved plan, the newest readable plan or a new plan, in that order. The local app uses the project key from the folder before the first board update. It checks `runthrough:tab:<project>` for this tab, then `runthrough:last:<project>` for the last save. Older choices and the newest readable plan must be linked to this project in `runthrough:demos:<project>`. If only other plans exist, the app starts fresh and returns `otherPlans: true`. **Your plans** still lists all plans at this address. Opening one deliberately remembers the choice in this tab. It does not link the plan to the team. A project key helps select a plan. It does not control access to this browser.
  2. `problem` is `"choice"` if the app cannot read the project’s last choice or list of linked plans. It is `"blocked"` if storage is unavailable or a plan lookup throws, `"unreadable"` if the saved text is broken, or `null` if no problem was found. The app leaves unreadable plans alone.
- `loadSettings(storage)` returns `{ sound: boolean }`. The default is `false`. `saveSettings(storage, settings)` returns `true` or `false`. The key is `runthrough:settings`.

A run in progress survives a reload. It uses `sessionStorage` (`tabStorage` below), which belongs to one tab. The website uses `runthrough:run`. The local app uses `runthrough:run:<project>` so another folder at the same address cannot replace that run. The app offers an older run on start only if its plan was linked to this project. Otherwise, use **Your plans** to review the older run. After **Escape**, **Start a run** asks about the interrupted run again before it can replace it.

The value is `{ planId, plan, hadCopy, unsaved, runId, presenter, outcome, note, session, savedAt }`. If `hadCopy` is true and another tab deletes the plan, continuing or stopping the run leaves it off the list. An edit or saving the run brings it back. If an older run has no `hadCopy` flag and the plan is missing, the same rule applies.

If the first save failed, the page tries again when you continue. An open page can see a save or deletion in this tab or another tab, even after you dismiss the question. It sets `hadCopy` on the matching paused run so a retry respects the deletion. Deleting an imported plan also marks matching runs in other projects in this tab. This flag can change while you practise a different demo without recovery. The new run cannot replace the paused rehearsal. The page cannot see changes made while it was closed or remember them through a reload if the browser blocks every write.

`unsaved` is true if the last save failed and the saved plan lacks an edit or result. It can be true even when the browser has an earlier copy. Older runs lack this flag. The app then checks the saved copy before it asks whether to continue. If newer text would replace an unsaved edit, stopping or saving the run keeps the practised version in a separate plan. The newer plan keeps its own text. The recovery copy and the separate plan use the words that were on stage and the latest known practice history, including deletions.

**Throw it away** keeps the edits if the app can save them in the open plan without replacing newer text. If the run might hold the only copy of an edit, the app asks before discarding both. **Cancel** returns to the first question.

If the tab cannot read a paused run, **Go back** leaves it alone. **Practise without recovery** lets you run the demo without replacing or removing the previous run. The new run cannot resume after a reload. You can still save the result when you finish.

Duplicating a tab can give two tabs the same paused rehearsal. Saving the same result twice counts once. If the times, notes or result differ, the app offers **Back to notes** or **Save as another run**. It also asks if someone deleted that run or the browser cannot check the saved runs, even in the original tab. The second choice gives the run a new ID. In browsers with Web Locks, the tabs take turns checking and saving a result. Without a lock, two tabs that save at exactly the same time can miss each other’s change.

If a write fails, the finish form stays open with the notes. You can try again or choose **Keep in this tab**. The app checks again before keeping a result. If another tab deleted it or saved different notes, choose **Back to notes** or **Keep as another run**. If you choose **Save as another run** and the browser still cannot read the plan, the result stays in the tab. A result kept in the tab gets a new ID unless the app can see that the same rehearsal already has an identical result. If another tab saves it later, `keptFrom` lets the app match identical copies. Two different rehearsals with the same times and notes still count twice. Use **Share or save** to keep a file before you leave. A later update can save the result when storage works again.

`plan` is the version the team is practising, with its `marks`, so the page still knows after a reload which edits it has seen. `runId` becomes the `id` of the saved run. `outcome` and `note` are the answers in the finish form. `outcome` is `null` until the user picks one. `savedAt` is an ISO date string; milliseconds also work.

- `saveRunInProgress(tabStorage, value, project = "")` returns `true` or `false`. It always saves the session as paused (`since: null`). The caller must first use `pause`, or the time since the last start is lost.
- `loadRunInProgress(tabStorage, now, project = "", unavailable = null)` returns the cleaned value, or `null`. If the browser blocks the read, it returns `unavailable`. It returns `null` if the data is broken, if the session does not have one time for each step, if the index is not a step, if a time is negative or not a finite number, or if the data is more than 12 hours old. It never throws.
- `clearRunInProgress(tabStorage, project = "")` returns `true` or `false`.

## The screen (`src/app.js` and `src/ui/`)

- **Undo** appears after a change that removes something from this plan, such as deleting a step. It stays until the next edit in that tab. It puts back only the parts that the change touched. Pressing it again goes back. If another tab then changes the same part, Undo goes away. Undo never removes a practice run and never brings back a deleted one. Deleting a run asks first, because it cannot be undone. If the saved plan is gone or cannot be read, the app keeps the run and says so. Deleting a whole plan can be undone.
- **Runs after a change of the words.** If `runsToKeep` has an offer, the top has a button for it. A window shows the old and the new words and asks. The strong button is “No, practise again”. The window closes if another tab changes the demo. Undo adds a newer decision, so it also wins in other tabs. It goes away if another tab changes the demo or the decision.
- **New plan, open, duplicate and example** switch to another plan. They never change the plan that was open. A new plan is not saved until the first edit. If the browser could not save the open plan, the app asks before it opens another one.
- **Two tabs** can show the same plan. The storage can be late: a tab can save before it gets a save from the other tab, and so write over it. That is why each saved copy has the time of the last edit of each field (`marks`). When another tab saves, this tab joins all copies that it knows with `mergePlans`, and saves again if the saved copy misses something. So edits to different fields at the same moment all stay, and so does text that this tab could not save yet. If both tabs edit the same field, the last edit wins. After the tabs exchanged their copies, all of them have the same plan, and they stop saving. Until then, the order of new steps or a field of a step that came back can differ. An older version of the app cannot see these times. So after a tab with an older version saved the plan, each tab saves again by itself at most 50 times until the next edit of its user. If the saved copy still misses something then, the page says so. **Known limits:** if both tabs close within milliseconds after a save at the same moment, one edit can be lost. A joined list is cut at twice its limit (24 steps). The app always saves an `id` for each step. Steps without ids, for example written into the storage by hand, double at the first edit. A saved edit time that is one millisecond below the limit of 100 years can win against an edit in the same millisecond, and the page does not say so. Only a time written by hand, or a file with such a time that an older version of the app opened, can cause this. A tab with an older version can still replace a whole part. While the user types, the screen does not change. It shows the new text when the user leaves the field. During a run, the screen waits until the run ends. If another tab deletes the plan that is open here, this tab keeps it on screen and saves it again only after the next edit.
- **If a tab cannot check the saved plan** when another tab sends an edit, it keeps the edit in memory. It checks again before writing. It can then combine both tabs’ edits if the plan still exists. A deletion clears the waiting edits. The page warns before you leave with changes it cannot check.
- **Opening a file** with the `id` of a plan that is already saved asks first if the text is different. The user can join both copies with `mergePlans`, or use the text of the file. The runs of both copies stay either way, and the app offers Undo. Joining keeps the edit times, so a text never looks newer than it is when a file goes back and forth. A time in the file that is more than a day in the future does not count, because the clock of that computer was wrong. A part that nobody edited since the plan was made has no time, so it counts as the oldest. Any other file becomes another plan.
- **The run sheet on paper** (`src/ui/print.js`). At `beforeprint`, the page makes the same sheet for **Print a run sheet** and the browser's print command. **Print speaker notes** is on by default. Clear it to omit only the step notes. The goal and backup still print. Answers to written questions always print. The choice applies to all plans in this tab until you reload the page. Line breaks stay. A field with only spaces counts as empty.
- **Opening a shared link** shows what is inside and asks first. It always becomes another plan with a new `id`. The page then removes the link from the address bar.
- **Three places.** Plan, Build and Demo. The part after `#` in the address says which one shows. Demo has the parts `#demo` (Steps), `#practice`, `#questions` and `#submission`. If there are no tasks, the page opens on Plan by default. An explicit `#build` still opens Build.
- **The top** has one sentence and at most one main button for the next step. It turns green when all work is merged, or when the demo is ready.
- **The lanes.** Each person has one lane, and their own lane comes first. A press on a task opens it. The marble has open eyes when a task of that person is started, closed eyes when no task is started, and a smile when all their tasks are done. It does not say that an AI runs.
- **Links from a phone** can add `?version=` and an exact release tag to `#install` or `#start`. The project name and draft stay on the phone. The tag can fill an empty release field on the website. Changing the tag in `#start` updates the address for a reload. A broken tag or a conflict with an existing choice stops the link and clears it from the address bar.
- **The address `#install`** opens the window that shows how to get the app.
- **The address `#start`** opens the example team with the setup for your own team. On the page of a team it opens the Build page.
- **The address `#example`** opens the example plan for a new visitor. Someone who has a plan sees a preview first.
- Text from a plan is always added as text, never as HTML.

## Parts from other projects

The typeface and the 3D code of the website come from other projects. [Parts from other projects](../THIRD-PARTY.md) has their licenses and says where each part goes.
