# Team version consistency

A team can lose data when one person asks for the team status. In a local trial, v0.4.0-alpha.1 saved a read mark and removed the deadline, the decision flag and the ID of a task start. The message text stayed. The previous Git commit still held the data.

## Why this happened

Two separate choices were lost.

- A tag and the default branch can point to the same commit. The package version says which version the code declares. The npm lock records the resolved commit. Neither says what the person typed. Commands and invitation links often started again with the bare package name.
- A save writes the whole `team.json` at `refs/runthrough/state`. The reader builds a clean view of the fields it understands. Saving only that view removed fields that a later writer added. Saving a read mark uses the same path as a plan edit.

## What changed

| Files | What to check |
| --- | --- |
| `src/invite.js`, `src/ais.js`, `scripts/team/connect.mjs` | Read the request from the npx cache package's `dependencies.runthrough`. Check the package source in the npm lock and compare the requested release with the running package version. Validate repository, release, command and folder before building a line of shell text. |
| `scripts/cli.mjs`, `scripts/join.mjs`, `scripts/mcp/team-tools.mjs`, `scripts/team/session.mjs` | Keep the tag in help, setup, join and AI commands. Check the project settings before joining or using team tools. Require confirmation for a pin change. |
| `scripts/serve.mjs`, `scripts/app.mjs` | Keep the original request separate from the address for future commands. Require an explicit tag to install a pinned app. Refuse to reuse a bare server for that app, even with the same package number. |
| `index.html`, `styles.css`, `src/ui/{dom,connect,team,sharing,views}.js`, `site/join/{index.html,join.js,join.css}` | Offer a release field on the website. Keep the release after the hash, as in `#ana/plant-pal?version=v0.5.0-alpha.2`. Carry just the tag in setup and installation links from a phone. Label a link without a tag **Unpinned**. Reject broken tags and conflicting links. |
| `scripts/team/{git,state}.mjs` | Retain optional fields on the team and each surviving person, task and message. Restore them only for Git. Keep them out of the page, tool replies and approval codes. Retry with the latest state if another writer wins. Stop before replacing an unsupported format or tree. |
| `test/{team-version,version-commands,setup-version,real-npm,join,app}.test.js`, `test/join-command.js`, `e2e/{join,team}.browser.js` | Test ordinary saves, concurrent edits, launcher reuse, command safety and both kinds of invitation. |
| `README.md`, `CHANGELOG.md`, `.github/download.md`, `docs/{build-together,connect-your-ai,other-ais,how-it-works,tested}.md` | Explain the choice, the checks and how to recover. |
| `README.md`, `CONTRIBUTING.md`, `index.html`, `site/index.html`, `styles.css`, `e2e/demo.browser.js` | Welcome fixes and improvements. Link to the contribution guide. Check that the app button and welcome stay clear of each other and the status message on a phone. |

## Reproduce locally

Run these commands in the checkout with Node.js 22 or newer, npm and Git. The tests create temporary repositories and use fictional people. The npm tests use a local copy of the package and a stand-in for the AI.

```sh
node --test test/version-commands.test.js test/real-npm.test.js test/setup-version.test.js
node --test test/team-version.test.js test/app.test.js
node --test --test-concurrency=2 e2e/join.browser.js e2e/team.browser.js
```

The npm test puts the tag and default branch on the same commit. With no project pin, only the tagged request should produce a tagged invitation. It then moves the branch past the tag without changing the package version. The personal AI entry must start the code from the join. It uses the resolved commit on npm 11 and stays unpinned on npm 10.

With only a Claude Code project entry, try Claude Code, a personal Codex command and the AI tool `join_team`. If npm reports a different commit or a personal command cannot match the project's commit, each join must stop before the first team write or AI installation. Tagged `setup` can still update both files. If settings change after membership is saved, the connection stops and the person stays in the team.

In `test/join.test.js`, the simulated AI refuses to remove the original entry or the trial entry. Check that the join reports the failure and does not start the AI. The test also changes project settings during each step of replacement.

To check an open board, change the project release in a temporary clone. Select **Check now**. The board must stop offering invitations, AI commands and app commands. A new server with a different release in the same folder must also reject requests from that window. Drafts keep the same local storage key. Copy drafts and reopen with the agreed release. A check cannot recall commands already copied.

The Git tests check task ownership and inspect the saved file in the bare remote after a read mark, a lost race, a retry and repeated starts and stops. They also change the project release during `wait_for_team` and during a retry. Other tests make settings unreadable and switch between two project commit IDs while the board is open. A rejected save must leave the remote commit unchanged.

### See the old read mark remove fields

This optional example needs a full checkout with the v0.4.0-alpha.1 commit and `tar`. Run it at the project root in a POSIX shell. It runs that historical code only against the test fixture. The fixture creates a local bare remote and two clones. It restricts Git to local files and removes its temporary directory at the end.

```sh
node --input-type=module <<'NODE'
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { home, ref, twoTasks } from "./test/git-team.js";

const old = "393b4f7a04a8de13edfaa20b120b5c84f3de0f51";
const input = execFileSync("git", ["archive", old, "package.json", "scripts", "src"]);
execFileSync("tar", ["-x", "-C", home], { input });
const { a, b, bare } = await twoTasks();
await a.act("due", { at: Date.now() + 3600000 });
await a.act("say", { text: "Use cents", decision: true });
const before = await bare("rev-parse", ref);
process.env.RUNTHROUGH_REPOSITORY = b.folder;
const tools = await import(pathToFileURL(join(home, "scripts/mcp/team-tools.mjs")));
const reply = await tools.callTeamTool("team_status");
if (reply.isError) throw new Error(reply.content[0].text);
const after = await bare("rev-parse", ref);
if (after === before) throw new Error("The historical client did not save a read mark.");
console.log(await bare("diff", before, after, "--", "team.json"));
NODE
```

Look for Ben in `seen` and the loss of `dueAt`, `decision` and `workId`. The fixture can print `tests 0` because the example prints a diff without registering a test. A plain read alone leaves the ref unchanged. For the current client's behaviour, see the read-mark test in `test/team-version.test.js`.

## Check results

Automated tests ran on one macOS arm64 host. The full suites used Node.js 26.13.1 and npm 11.20.0 at `d34534a`, before the last two review fixes. The focused runs used the five test files in the first two commands above. The browser suite used headless Chrome. The build used tracked inputs in a temporary folder.

| Check | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| `npm test` | 815 | 0 | 1 |
| `npm run test:browser` | 317 | 0 | 0 |
| `npm run build:site` (build command) | 1 | 0 | 0 |
| Focused tests on Node.js 22.23.5 with npm 10.9.9 | 86 | 0 | 1 |
| Focused tests on Node.js 24.1.0 with npm 11.3.0 at `e6b488c` | 86 | 0 | 1 |
| Separate historical comparison with local clones | 40 | 0 | 0 |

The skipped test exercises a failed Linux menu entry and a second install. The site, app, join page and desktop extension built. The extension passed a ZIP integrity check. The historical comparison read a plan written by v0.4.0-alpha.1. The current client kept optional fields at four levels and a long integer through six saves. On a message save, v0.5.0-alpha.2 removed the four fields and did not preserve the exact integer. The historical checks include these expected losses.

In a separate offline test, real npx installed a tagged app in a temporary home. The local default branch then had different code with the same version number. A bare reinstall left every file of the pinned app unchanged. A second tagged install succeeded.

Local shell checks compared the arguments of 75 generated commands in each of `sh`, Bash and Zsh. All 225 matched. The checks only parsed the commands. Another 374 invalid release inputs were rejected before any shell ran. A separate check found that 401 incompatible state examples stopped with recovery instructions.

After review, two server tests and six browser checks passed for changed project settings, server replacement and the existing command flows. Six focused join checks passed, including four new AI replacement cases that failed before the fix. Some of these checks overlap with the full suites above. Use the pull request checks for the final combined runs.

The Node.js 24 run preceded the new phone links and the desktop reinstall message. A local repeat under heavy load stopped with 29 passes, 8 failures at the 90-second npm limit, 1 skip and 3 cancellations. A direct link to Apple Git also made the sign-in fixture look in the wrong directory for its HTTP helper. The full suite passed with the standard macOS Git launcher and the original test limits.

GitHub Actions reports the Windows, macOS and Ubuntu jobs on the pull request. These checks do not cover a team with separate accounts, a physical device trial or a live AI session.

## Limits and recovery

- The invitation accepts exact `vX.Y.Z` tags, optionally followed by `-alpha.N`, `-beta.N` or `-rc.N`. It checks syntax. Confirm that the release exists and that the team chose it. A personal commit ID does not belong in a shared invitation.
- The tested npm cache layout is an implementation detail. A direct source or ZIP start has no npx request and may lack a resolved commit. A recognized cache with inconsistent metadata stops. A bare command can pick up a matching project release for later commands. It cannot prove that the code already running is identical to the tag. A bare app cannot verify a project commit after installation. Use `setup` with a release, get the new files and reinstall with that tag. A personal AI entry can override project settings. Settings in another clone can be stale.
- Format 1 can keep optional fields on a surviving record. Replacing a plan, deleting a person or expiring a message also removes that record's fields. Existing rules still apply to known values. New required behaviour or changed meanings need a new format. This client stops on an unknown format, incompatible field types, unknown task states, discarded records or an unexpected Git tree.
- No local check can block an older client or a direct Git push. Releases through v0.5.0-alpha.2 can omit pins. Stop team changes, copy drafts, and [update together](build-together.md#get-a-new-version). Restart the AI and the app. A current client can read a damaged plan without knowing which fields are missing. Have the owner compare the plan history and reapply missing decisions and deadlines after checking task ownership. Do not overwrite later work.

## Manual team trial still needed

Use a disposable project with two people on separate accounts after they agree to the trial.

- [ ] Pick one release that contains the fix. Check both project settings and each AI's effective command.
- [ ] Send the invitation. Compare the release in the link, join command, board and installed app on both computers.
- [ ] Assign and start a task. Record its `workId` in `team.json`. Set a deadline and send a decision. Stop and restart the task. Check that the new `workId` differs and that it survives the other person's read mark.
- [ ] Close and reopen both apps. Verify ownership, deadline, decision, message text and read marks on both sides.
- [ ] Pause other writes. Try conflicting settings in the disposable project. Confirm the warning, check that the plan commit did not change and restore the agreed settings. If the installed app has a different release, reinstall it with the agreed tag.

Related to [issue #7](https://github.com/jamesyshd19-cmyk/runthrough/issues/7). The real team trial is still open.
