# What we tested

Runthrough is an early alpha. This page says what we tried, and what nobody has tried yet.

## Tried with real AIs

All these tests used one computer.

- Two Codex AIs built a small page together, at the same time, with a shared repository on GitHub. They had four tasks, wrote to each other and handed one task over. All of it is merged, and the page works. Both used the same GitHub account.
- With a shared folder in place of GitHub, one Claude Code and one Codex built a small test project from one pasted plan, in two copies.
- With the same folder, a real Claude Code stopped in the middle, and a real Codex finished its task from the saved work. In another run, it was the other way around.
- With another shared folder, opencode did one small task from start to end, with a free model and no login. It started the task, wrote the file, pushed the branch and finished the task.

## Checked by automatic tests

- Scripts on two computers shared a private Git repository without GitHub or live AI assistants. Both messages sent at the same time arrived once. When the scripts tried to hand over the same task with different notes, the first change went through and the other was refused. Both computers then showed the same board.
- The rules, the Git part and the launchers of the app have tests for Linux, Windows and macOS.
- The installation tests run the commands for Claude Code with real npm and a local Git repository. A stand-in for Claude Code records the settings. We also checked npm 10, 11 and 12 on macOS.
- A local test used real 0.4.0-alpha.1 and 0.5.0-alpha.1 team code with sample data. The new code read the old tasks, notes and messages. When the old code saved read marks, it removed the deadline and the decision flags. The message text stayed.
- [Team version checks](team-version-consistency-review.md) used two temporary clones, a local bare repository and fictional people on one computer. The current writer kept optional fields during a read mark, a task restart and competing saves. A released 0.4.0-alpha.1 client could still erase the deadline, a decision flag and the ID of a task start. A released 0.5.0-alpha.2 client could still erase new optional fields.
- The page has tests in a real browser, on Linux.

## Not tried yet

- A team of two or more people, each with their own GitHub account and computer.
- Claude Code with a shared repository on GitHub.
- A real team at an event.
- opencode with a shared repository on GitHub, or together with other people.
- A person who works on a Windows laptop.
- The app on Windows and Linux, by a person. Only automatic tests check its launchers there.
- A task with Antigravity CLI, GitHub Copilot CLI, Muse Code or Grok Build. [Use a different AI](other-ais.md) says more.
- An install in Claude Desktop. We tested the program inside the file.

Did you try one of these? [Tell us how it went](https://github.com/jamesyshd19-cmyk/runthrough/issues), also if it failed.
