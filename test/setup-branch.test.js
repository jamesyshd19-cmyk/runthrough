// Use a local bare repository for the team's remote. No personal Git settings or working files are involved.
import test from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, git, project, root, run } from "./join-command.js";

const paths = [".mcp.json", ".codex/config.toml"];
function team(name, files) {
  project(name, files);
  const folder = `made/${name}`, hub = `hub/ana/${name}.git`;
  git(folder, "remote", "set-url", "origin", `https://github.com/ana/${name}.git`);
  const path = (file) => join(root, folder, file);
  const setup = () => run(folder, ["setup"], ["y"]);
  return { folder, hub, path, setup };
}

test("setup leaves the task branch untouched when the team already has different settings on main", async () => {
  const { folder, path, setup } = team("task");
  git(folder, "branch", "t4-server");
  writeFileSync(path(paths[0]), '{"mcpServers":{"other":{"command":"other"}}}');
  git(folder, "add", paths[0]);
  git(folder, "commit", "-qm", "Team settings");
  git(folder, "push", "-q", "origin", "main");
  git(folder, "switch", "-q", "t4-server");
  writeFileSync(path("half.js"), "in progress");
  git(folder, "add", "half.js");
  const before = git(folder, "write-tree");
  const { code, text } = await setup();
  assert.equal(code, 1, text);
  assert.match(text, /switch --no-overwrite-ignore main/);
  assert.doesNotMatch(text, /git (add|commit|push) |Written:/);
  assert.equal(git(folder, "branch", "--show-current"), "t4-server");
  assert.equal(git(folder, "write-tree"), before);
  assert.ok(paths.every((file) => !existsSync(path(file))));
});

test("setup refuses stale, ahead and unknown default branches before writing either file", async () => {
  const { folder, hub, path, setup } = team("stale");
  const first = git(folder, "rev-parse", "HEAD");
  git(folder, "commit", "--allow-empty", "-qm", "Pending local work");
  const ahead = await setup();
  assert.equal(ahead.code, 1, ahead.text);
  assert.doesNotMatch(ahead.text, /git (commit|push) |Written:/);
  git(folder, "push", "-q", "origin", "main");
  git(folder, "reset", "--soft", first);
  const stale = await setup();
  assert.equal(stale.code, 1, stale.text);
  assert.match(stale.text, /--ff-only/);
  git(hub, "symbolic-ref", "HEAD", "refs/heads/unknown");
  const unknown = await setup();
  assert.equal(unknown.code, 1, unknown.text);
  assert.doesNotMatch(unknown.text, /git (add|commit|push) |Written:/);
  assert.ok(paths.every((file) => !existsSync(path(file))));
});

test("setup keeps local Codex choices out of a shared commit", async () => {
  const { folder, path, setup } = team("choices", { ".codex/config.toml": 'model = "m"\n' });
  const own = 'model = "m"\n[mcp_servers.runthrough.tools.plan_work]\napproval_mode = "approve"\n';
  writeFileSync(path(paths[1]), own);
  const { code, text } = await setup();
  assert.equal(code, 1, text);
  assert.match(text, /\.codex\/config\.toml/);
  assert.doesNotMatch(text, /git (add|commit|push) |Written:/);
  assert.equal(readFileSync(path(paths[1]), "utf8"), own);
  assert.equal(existsSync(path(paths[0])), false);
  assert.equal(git(folder, "diff", "--cached", "--name-only"), "");
});

test("setup checks ignore rules before creating files, but can update tracked files", async () => {
  const { folder, path, setup } = team("ignored", { ".gitignore": ".codex/\n" });
  const ignored = await setup();
  assert.equal(ignored.code, 1, ignored.text);
  assert.match(ignored.text, /Git ignores/);
  assert.ok(paths.every((file) => !existsSync(path(file))));
  mkdirSync(path(".codex"));
  writeFileSync(path(paths[1]), 'model = "m"\n');
  git(folder, "add", "-f", "--", paths[1]);
  git(folder, "commit", "-qm", "Shared config");
  git(folder, "push", "-q", "origin", "main");
  const tracked = await setup();
  assert.equal(tracked.code, 0, tracked.text);
  assert.match(readFileSync(path(paths[1]), "utf8"), /model = "m"[^]*mcp_servers\.runthrough/);
});

test("setup will not share a private edit hidden from git status", async () => {
  const { folder, path, setup } = team("hidden", { ".mcp.json": "{}\n" });
  git(folder, "update-index", "--assume-unchanged", paths[0]);
  const local = '{"mcpServers":{"personal":{"command":"local"}}}';
  writeFileSync(path(paths[0]), local);
  assert.equal(git(folder, "status", "--short"), "");
  const hidden = await setup();
  assert.equal(hidden.code, 1, hidden.text);
  assert.match(hidden.text, /Git does not check/);
  assert.equal(readFileSync(path(paths[0]), "utf8"), local);
  assert.equal(existsSync(path(paths[1])), false);
});

test("the setup instructions use the team's remote when two remotes have the same branch", async () => {
  const { folder, hub, setup } = team("remotes");
  git(folder, "remote", "add", "other", join(root, hub));
  git(folder, "fetch", "-q", "other");
  git(folder, "branch", "-m", "task");
  const { code, text } = await setup();
  assert.equal(code, 1, text);
  const update = text.split("\n").find((line) => line.trim().startsWith("git fetch"));
  assert.match(update, /git fetch origin && git .*switch .*main && git merge /);
  execSync(update, { env, cwd: join(root, folder), stdio: "pipe", timeout: 30_000 });
  assert.equal(git(folder, "branch", "--show-current"), "main");
  assert.equal(git(folder, "config", "branch.main.remote"), "origin");
});

test("the setup command sends just the two files, even with unrelated staged work", async () => {
  const { folder, hub, path, setup } = team("good");
  writeFileSync(path("half.js"), "unfinished");
  git(folder, "add", "half.js");
  const { code, text } = await setup();
  assert.equal(code, 0, text);
  const line = text.split("\n").find((s) => s.includes("git commit -m"))?.trim();
  assert.ok(line?.includes(" && git add -- .mcp.json .codex/config.toml && git commit"), text);
  assert.match(line, / && git push origin main$/);
  // Exercise the entire line with the failure of the initial switch, then with the intended branch.
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere);
  const send = () => execSync(line, { env, cwd: elsewhere, stdio: "pipe", timeout: 30_000 });
  git(folder, "branch", "-m", "different");
  git(folder, "update-ref", "-d", "refs/remotes/origin/main");
  const before = git(folder, "rev-parse", "HEAD");
  assert.throws(send);
  assert.equal(git(folder, "rev-parse", "HEAD"), before);
  assert.equal(git(hub, "rev-parse", "main"), before);
  git(folder, "branch", "-m", "main");
  send();
  assert.equal(git(hub, "diff", "--name-only", before, "main"), ".codex/config.toml\n.mcp.json");
  assert.equal(git(folder, "diff", "--cached", "--name-only"), "half.js");
  assert.equal(readFileSync(path("half.js"), "utf8"), "unfinished");
});
