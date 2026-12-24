# Report a security problem

Do not write it in a public issue. Use **[Report a vulnerability](https://github.com/jamesyshd19-cmyk/runthrough/security/advisories/new)** on GitHub. The report is private.

Say what an attacker can do, and how to repeat it. Use sample data. Leave out real names, tokens and private repositories.

One person maintains Runthrough in their free time, so an answer can take some days. Only the newest version gets fixes.

These parts are the most important:

- `scripts/team/git.mjs` runs Git commands with names that come from other people.
- `scripts/serve.mjs` lets a page on your computer read and change the team's plan.
- `scripts/team/github.mjs` asks GitHub, without a login, if the repository is public.
- `src/team.js` reads a shared file that each teammate can write.
