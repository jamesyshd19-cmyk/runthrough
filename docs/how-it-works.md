# How Runthrough works

This file describes what each part of the code must do. The tests check these rules. If you change a rule, change this file and its test in the same commit.

There is no server and no login. The plan stays in the browser until someone exports it.

## The plan (`src/plan.js`)

```js
{
  version: 1,
  id: "",              // stays the same while the project is edited
  name: "",            // project name
  moment: "",          // the one thing judges must see
  limitSeconds: 180,   // the event's time limit
  backup: { trigger: "", action: "" }, // when to switch, and what to do
  steps: [{ id, title, owner, seconds }],
  runs: [run]          // oldest first
}
```

A run is `{ id, at, presenter, outcome, seconds, steps: [{ title, owner, planned, actual }], note, fingerprint }`.

- `at` is an ISO date string. `seconds`, `planned` and `actual` are whole seconds.
- `outcome` is one of:
  - `"worked"`: the live demo worked.
  - `"broke"`: something failed and the team used the backup.
  - `"drill"`: the team practised the backup on purpose.

Exports:

- `LIMITS` = `{ steps: 12, runs: 50, shortText: 80, longText: 400, minStepSeconds: 5, maxStepSeconds: 900, minLimitSeconds: 30, maxLimitSeconds: 3600 }`
- `OUTCOMES` = `["worked", "broke", "drill"]`
- `class PlanError extends Error`
- `createPlan()` returns a new plan with the values above, a new unique `id`, and one empty step of 30 seconds.
- `createStep(fields = {})` returns a step with a new unique `id` and defaults of empty text and 30 seconds. `fields` override the defaults.
- `normalizePlan(value)` returns a clean plan built from untrusted data, such as an imported file. It never changes its input.
  - It throws `PlanError` if `value` is not a plain object, if `version` is not `1`, or if `steps` is not an array.
  - Text that is not a string becomes `""`. Text is trimmed at both ends, then cut to its limit. `name`, `owner` and `presenter` use `shortText`. All other text uses `longText`.
  - Numbers are rounded and held inside their limits. A value that is not a finite number becomes the default (180 for `limitSeconds`, 30 for step `seconds`, 0 for run times). Run times cannot be below 0.
  - Entries in `steps` that are not objects are dropped, in the plan and inside a run. Then only the first `LIMITS.steps` steps are kept. A plan with no steps gets one empty step.
  - A plan `id` that is missing, empty, not a string, or longer than `shortText` is replaced with a new unique id.
  - Missing, empty, too long or repeated step ids are replaced with new unique ids. A repeated id stays on the first step that used it. The same rule applies to run ids.
  - Only the newest `LIMITS.runs` runs are kept, in order. Entries that are not objects, have an unknown `outcome`, or have an `at` that `Date.parse` cannot read are dropped before the cut. "Newest" means last in the list. `at` is saved as an ISO string. A `runs` value that is not an array becomes `[]`.
  - Unknown fields are removed.
- `totalSeconds(plan)` returns the sum of the planned step times.
- `fingerprint(plan)` returns a short string. It changes if the moment, time limit, backup, or any step's title, owner, seconds or order changes. It does not change if the project name, step ids or runs change. Spaces at the ends of text do not count, so saving and reloading never makes a run look old.
- `addRun(plan, run, practised = plan)` returns a new plan with the run at the end. It gives the run a unique `id` and the `fingerprint` of the `practised` plan, and keeps the newest `LIMITS.runs` runs. `practised` is the version the team ran. It differs from `plan` only if another tab changed the plan during the run.
- `mergeRuns(plan, other)` returns `plan` with the runs that only `other` has. Runs are matched by `id`, sorted by time, and cut to the newest `LIMITS.runs`. It returns the same object if there is nothing to add.
- `formatTime(seconds)` returns `m:ss`. It rounds to the nearest second. Negative times start with `-`, for example `-0:05`. It never returns `-0:00`. A value that is not a finite number returns `0:00`.

## A practice run in progress (`src/session.js`)

All times are milliseconds and come in as arguments, so the tests do not need to wait. Each function returns a new session and leaves the old one unchanged.

A session is `{ index, spent: [ms per step], since: ms or null, broke: boolean }`. `since` is `null` while paused.

- `startSession(stepCount, now)` starts on step 0.
- `pause(session, now)` and `resume(session, now)`. Doing either twice has no extra effect.
- `goTo(session, index, now)` saves the time spent on the current step and moves to another step. The index is held inside the valid range. Going back to a step adds to the time already spent there. A paused session stays paused.
- `markBroken(session)` sets `broke` to `true`.
- `readTimes(session, now)` returns `{ steps: [ms per step], step: ms on the current step, total: ms }`, including time that is still running.
- If the clock moves backwards, elapsed time counts as 0, never negative.

## Is the demo ready? (`src/readiness.js`)

`checkReadiness(plan)` returns `{ ready, checks }`. Each check is `{ id, ok, stale }`. `ready` is true only when every check is `ok`. The checks, in order:

1. `moment`: the moment is written.
2. `steps`: every step has a title and an owner.
3. `time`: the planned total is not longer than the time limit.
4. `backup`: both the trigger and the action are written.
5. `drill`: the team has used the backup (`"broke"` or `"drill"`) in the current version of the demo.
6. `runs`: the last two live runs of the current version both worked and finished inside the time limit.

"Written" means there is something other than spaces. "Inside the time limit" includes a run exactly at the limit.

"Current version" means the run's `fingerprint` matches the plan's. For checks 5 and 6, drills are skipped when looking for the last two live runs. A `"broke"` run is a live run that did not work.

`stale` is true on `drill` or `runs` when the check fails now, but would pass if runs from every version counted. This means the team was ready and then changed the demo. It is always false on the other checks.

`goodRunStreak(plan)` returns how many of the most recent live runs of the current version, counting back from the newest, worked inside the time limit.

## Sharing (`src/share.js`)

- `toText(plan)` returns a Markdown run sheet to paste into a chat: name, moment, time limit, numbered steps with owner and time, and the backup plan. Empty fields read `not decided yet`. An empty name reads `Untitled demo`. It does not include practice runs. Times read `m:ss`. Line breaks inside a field become spaces, so each field stays on its own line.
- `toFile(plan)` returns formatted JSON. `fromFile(text)` parses it and returns `normalizePlan(...)`. Text that is not valid JSON throws `PlanError`.

## Undo

Undo appears after a change that replaces the plan, such as **New plan** or deleting a step. It stays until the next edit in that tab. Saving a run also ends it, unless Undo holds the only copy of a run from another project. Pressing Undo swaps the two plans, so pressing it again goes back. Undo never removes a practice run.

## Two tabs

When another tab saves the plan, this tab shows it. During a run, it waits until the run ends. The plan's `id` shows if it is still the same project.

- Same `id`: this tab shows the other tab's edits. A finished run is added to them.
- Different `id`: another project is open now. This tab shows that project, and Undo brings back the old one. A finished run is never added to a different project. Undo brings back the old project with the run.
- If two tabs have different runs of the same project, the runs are combined. No run is dropped, except the oldest ones above `LIMITS.runs`.
- If the other tab cleared the storage or saved something we cannot read, this tab keeps its own plan.

## Saving (`src/storage.js`)

- `readSaved(text)` returns the plan in saved text, or throws `PlanError`. A plan without a usable `id` comes from the first beta. It always gets the same fixed `id`, so every tab agrees on it.
- `loadPlan(storage)` returns `{ plan, problem }`. It never changes a plan it can read. With nothing saved, it returns a new plan and `problem: null`. Other problems return a new plan and:
  - `"unreadable"`: the saved text is not a plan. A copy is now in the key `runthrough:unreadable`, because the next save replaces the original.
  - `"stuck"`: the text is not a plan, and there was no space for a copy. The page does not save anything, so the original stays.
  - `"blocked"`: the storage itself throws.
- `savePlan(storage, plan)` returns `true`, or `false` if the storage throws. The key is `runthrough:plan`.
