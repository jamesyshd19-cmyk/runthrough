// The sign-in to GitHub that the command in an invitation needs.
import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { findProgram } from "../scripts/team/connect.mjs";
import { readAnswer } from "../scripts/team/sign-in.mjs";
import { projectKey } from "../scripts/serve.mjs";
import { root, bin, calls, git, gitFolder, system, isWindows, project, run, env } from "./join-command.js";

// Here GitHub is a small server on this computer, so the words come from the real Git. Each person has an own home.
describe("signing in to GitHub", { concurrency: 1 }, () => {
  const access = { ana: "write", ben: "write", chloe: "read" };
  const tools = join(root, "tools"); // Git and Node.js alone. The folder of the system can have a real "gh".
  let server, hub;

  /** Like GitHub: 401 without a sign-in, "not found" without access, and 403 with only the right to read. */
  function answer(request, response) {
    const { pathname, search } = new URL(request.url, "http://127.0.0.1");
    const [user, password] = Buffer.from(request.headers.authorization?.split(" ")[1] ?? "", "base64").toString().split(":");
    const account = password === "pretended" ? user : "";
    const isPush = /git-receive-pack/.test(request.url), isPublic = pathname.startsWith("/ana/public"), repository = pathname.split("/").slice(1, 3).join("/");
    const end = (status, text, headers = {}) => { request.resume(); response.writeHead(status, { "Content-Type": "text/plain", ...headers }).end(text); };
    if (!account && (isPush || !isPublic)) return end(401, "", { "WWW-Authenticate": 'Basic realm="GitHub"' });
    if ((!access[account] && !isPublic) || !existsSync(join(root, "hub", repository))) return end(404, "Repository not found.");
    if (isPush && pathname.includes("archived")) return end(403, "This repository was archived so it is read-only.");
    if (isPush && access[account] !== "write") return end(403, `Permission to ${repository} denied to ${account}.`);
    const child = spawn("git", ["http-backend"], { env: { ...env, GIT_PROJECT_ROOT: join(root, "hub"), GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: account, PATH_INFO: pathname, QUERY_STRING: search.slice(1),
      REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers["content-type"] ?? "", HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "", GIT_PROTOCOL: request.headers["git-protocol"] ?? "" } });
    const parts = [];
    child.stdin.on("error", () => {});
    request.pipe(child.stdin);
    child.stdout.on("data", (part) => parts.push(part));
    child.on("close", () => {
      const all = Buffer.concat(parts), split = all.indexOf("\r\n\r\n");
      const headers = Object.fromEntries(all.subarray(0, split).toString().split("\r\n").map((row) => row.split(": ")));
      response.writeHead(Number.parseInt(headers.Status ?? "200", 10), headers).end(all.subarray(split + 4));
    });
  }

  const script = (file, lines) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, lines.join("\n")); return file.replaceAll("\\", "/"); };
  const saved = (file) => ["", `const file = ${JSON.stringify(file)};`, 'const account = () => { try { return readFileSync(file, "utf8"); } catch { return ""; } };',
    'const give = () => { if (process.argv.at(-1) === "get" && account()) console.log("username=" + account() + "\\npassword=pretended"); };'];

  /**
   * An own home, and the options of this person. `gh`: the account that GitHub's program knows, or "" if it is there without one.
   * `chooses`: the account in the browser. `helper`: lines for the settings of Git.
   */
  function person(name, { gh, chooses = "ben", isConnected = false, old = false, settings = "" } = {}) {
    const home = join(root, "homes", name), folder = join(home, "bin"), account = join(home, "account");
    mkdirSync(folder, { recursive: true });
    const config = join(home, "gitconfig");
    const code = script(join(home, "gh.mjs"), ['import { appendFileSync, readFileSync, writeFileSync } from "node:fs";', ...saved(account),
      "const words = process.argv.slice(2).join(' ');",
      'if (words.startsWith("auth git-credential")) { give(); process.exit(); }',
      `appendFileSync(${JSON.stringify(calls)}, JSON.stringify(["gh", ...process.argv.slice(2)]) + "\\n");`,
      `const [config, helper] = ${JSON.stringify([config, join(home, "helper")])};`,
      "const connect = () => appendFileSync(config, readFileSync(helper));",
      `if (words === "auth login --help") console.log(${old ? '"--web"' : '"--git-protocol --web"'});`,
      'else if (words.startsWith("api ")) { if (account()) console.log(account()); else process.exitCode = 1; }',
      `else if (words.startsWith("auth login")) { console.log("! First copy your one-time code: TEST-0000"); if (${JSON.stringify(chooses)}) { writeFileSync(file, ${JSON.stringify(chooses)}); connect(); } else process.exitCode = 1; }`,
      'else if (words.startsWith("auth setup-git")) connect();']);
    if (gh) writeFileSync(account, gh);
    // The same words as the real program writes, with a script in place of the program.
    const helper = `[credential]\n helper = \n helper = "!gh auth git-credential"\n`;
    writeFileSync(join(home, "helper"), helper);
    writeFileSync(config, `[user]\n name = Test\n email = test@example.com\n[url "${hub}/"]\n insteadOf = https://github.com/\n${isConnected ? helper : ""}${settings}`);
    if (gh !== undefined) {
      if (isWindows) writeFileSync(join(folder, "gh.cmd"), `@node "${code}" %*\r\n`);
      writeFileSync(join(folder, "gh"), `#!/bin/sh\nexec node "${code}" "$@"\n`); // Git starts its helper with a shell, also on Windows.
      chmodSync(join(folder, "gh"), 0o755);
    }
    const path = [folder, bin, ...(isWindows ? [gitFolder, dirname(process.execPath), ...system] : [tools])].join(delimiter);
    if (gh === undefined) assert.equal(findProgram("gh", { ...env, PATH: path }), "", "This computer has a real gh where the test does not expect it.");
    const change = { HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: config, GH_CONFIG_DIR: join(home, "gh"), PATH: path };
    const place = join("homes", name, "work");
    return {
      home, copy: (project) => join(root, place, project),
      join: (project, answers = [], { isTerminal = true, more = {}, whenOpen } = {}) => run(place, ["join", `ana/${project}`], ["Ben", "1", "y", ...answers], { ...change, ...more },
        isTerminal ? ["--import", "data:text/javascript,process.stdin.isTTY=process.stdout.isTTY=true"] : [], whenOpen),
    };
  }
  const used = (result) => result.calls.filter(([name]) => name === "gh").map(([, ...words]) => words.join(" ")).filter((words) => !/^api |--help$/.test(words));
  const LOGIN = "auth login --hostname github.com --git-protocol https --web", SETUP = "auth setup-git --hostname github.com";

  before(async () => {
    if (!isWindows) {
      mkdirSync(tools);
      symlinkSync(join(gitFolder, "git"), join(tools, "git"));
      symlinkSync(process.execPath, join(tools, "node"));
    }
    for (const name of ["private", "public", "public-archived"]) { project(name); git(`hub/ana/${name}.git`, "config", "http.receivepack", "true"); }
    server = createServer(answer).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    hub = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());
  // Each test starts with a project that has no team, so everyone can be Ben.
  beforeEach(() => { for (const name of ["private", "public"]) git(`hub/ana/${name}.git`, "update-ref", "-d", "refs/runthrough/state"); });

  test("GitHub's own program signs the person in, and the same command goes on", async () => {
    const ben = person("new", { gh: "" });
    const result = await ben.join("private", ["", "y", "n"]); // Enter alone starts nothing.
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /no GitHub sign-in that works[\s\S]*\n {2}gh auth login --hostname github\.com --git-protocol https --web\n[\s\S]*Run it now\? \[y\/n\] Run it now\? \[y\/n\][\s\S]*one-time code: TEST-0000[\s\S]*lets you push to ana\/private, as ben\n✓ Project copied[\s\S]*You are in the team: Ben/);
    assert.deepEqual(used(result), [LOGIN]);
    assert.doesNotMatch(result.text, /pretended/);
    // Without a plan, an AI has nothing to do yet. The page has the next step.
    assert.match(result.text, /Open the board of your team in the browser now\?/);
    assert.doesNotMatch(result.text, /here now, and ask it/);
    // The next time, nothing asks again.
    const again = await ben.join("private", ["n"], { isTerminal: false });
    assert.equal(again.code, 0, again.text);
    assert.deepEqual(used(again), []);
  });

  test("yes opens the board of the project that the person joined", { timeout: 60_000 }, async () => {
    const whenOpen = async (url) => Object.assign(...await Promise.all(["app", "team"].map(async (path) => (await fetch(`${url}api/${path}`)).json())));
    const ben = person("board", { gh: "ben", isConnected: true });
    const { page, text } = await ben.join("private", ["y", "y"], { more: { PORT: "0", NO_OPEN: "1" }, whenOpen });
    // The page keeps this terminal busy, so the AI needs a new one.
    assert.match(text, /It stays open until you press Ctrl\+C here\. Start your AI in a new terminal window with these lines[^]*\n  claude\n/);
    assert.ok(page?.ok, `${page}\n${text}`);
    assert.deepEqual([page.project, page.me], [projectKey(ben.copy("private")), "Ben"]);
  });

  test("a public project is not copied before the person can push, and no is no", async () => {
    const ben = person("public", { gh: "" });
    const result = await ben.join("public", ["n"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /no GitHub sign-in that works[\s\S]*Stopped\.\nRunthrough changed nothing/);
    assert.deepEqual([existsSync(ben.copy("public")), used(result)], [false, []]);
  });

  test("a sign-in that did not finish is offered one time", async () => {
    const result = await person("closed", { gh: "", chooses: "" }).join("private", ["y", "y", "y"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /Run this yourself in (a terminal|Command Prompt, not in Git Bash): gh auth login/);
    assert.deepEqual(used(result), [LOGIN]);
  });

  test("an older gh gets only the words that it knows", async () => {
    const result = await person("old", { gh: "", old: true }).join("private", ["y", "n"]);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(used(result), ["auth login --hostname github.com --web"]);
  });

  test("if gh is signed in already, only Git needs to know it", async () => {
    const result = await person("half", { gh: "ben" }).join("private", ["y", "n"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /GitHub CLI is signed in as ben, but Git does not use that sign-in yet/);
    assert.deepEqual(used(result), [SETUP]);
  });

  test("without gh, the person learns what to install, and Git asks for no password", async () => {
    const result = await person("bare").join("private");
    assert.equal(result.code, 1);
    assert.match(result.text, /password of your GitHub account does not work in a terminal[\s\S]*https:\/\/cli\.github\.com[\s\S]*run the same command again/);
    assert.equal(result.text.includes("brew install gh"), process.platform === "darwin");
    assert.equal(result.text.includes("winget install --id GitHub.cli"), isWindows);
    assert.doesNotMatch(result.text, /Username|Password for/);
  });

  const TERMINAL = isWindows ? "Command Prompt, not in Git Bash" : "a terminal";

  test("the sign-in of an editor or a wallet still counts", async () => {
    const ben = person("editor");
    const answersOf = (account) => {
      const file = script(join(ben.home, account), ["#!/bin/sh", `case "$1" in User*) echo ${account};; *) echo pretended;; esac`, ""]);
      chmodSync(file, 0o755);
      return file;
    };
    const answers = answersOf("ben");
    const result = await ben.join("private", ["n"], { more: { GIT_ASKPASS: answers } });
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /lets you push to ana\/private\n {2}This sign-in can belong to this terminal alone[\s\S]*You are in the team: Ben/);
    assert.doesNotMatch(result.text, /pretended/);
    const wallet = await person("wallet", { settings: `[core]\n askPass = "${answers}"\n` }).join("private", ["y", "n"], { more: { GIT_ASKPASS: undefined } }); // The answer yes: Ben is there already.
    assert.equal(wallet.code, 0, wallet.text);
    assert.doesNotMatch(wallet.text, /belong to this terminal/);
    const reader = await person("editor-reader").join("private", [], { more: { GIT_ASKPASS: answersOf("chloe") } });
    assert.equal(reader.code, 1);
    assert.match(reader.text, /The account chloe can read ana\/private, but cannot push to it/);
    assert.doesNotMatch(reader.text, /no GitHub sign-in/);
  });

  test("the settings of Git for the folder of the copy count, and nothing stays there", async () => {
    const work = join(root, "homes", "two-accounts", "work").replaceAll("\\", "/");
    const helper = (account) => `[credential]\n helper = \n helper = "!echo username=${account}; echo password=pretended; true"\n`;
    const own = script(join(root, "homes", "work-settings"), [helper("ben")]);
    const ben = person("two-accounts", { settings: `${helper("dan")}[includeIf "gitdir:${work}/"]\n path = "${own}"\n` });
    const result = await ben.join("private", ["n"]);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(readdirSync(work), ["private"]);
  });

  test("without a terminal, there is no question", async () => {
    for (const [name, gh, words] of [["quiet", "", LOGIN], ["quiet-half", "ben", SETUP]]) {
      const result = await person(name, { gh }).join("private", [], { isTerminal: false });
      assert.equal(result.code, 1);
      assert.ok(result.text.includes(`Run this yourself in ${TERMINAL}: gh ${words}\n`), result.text);
      assert.doesNotMatch(result.text, /Run it now/);
      assert.deepEqual(used(result), []);
    }
  });

  test("an account without access sees its name, the invitation and the part of the owner", async () => {
    const result = await person("stranger", { gh: "dan", isConnected: true }).join("private", ["n"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /does not show ana\/private to the account dan\. The access is missing, or the name is wrong[\s\S]*github\.com\/ana\/private\/invitations[\s\S]*gives dan the right to write: https:\/\/github\.com\/ana\/private\/settings\/access[\s\S]*typing mistakes[\s\S]*wrong account[\s\S]*\[y\/N\]/);
    assert.deepEqual(used(result), []);
  });

  test("the wrong account can be changed at once", async () => {
    const result = await person("wrong", { gh: "dan", isConnected: true, chooses: "ben" }).join("private", ["y", "n"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /to the account dan[\s\S]*lets you push to ana\/private, as ben/);
    // The same account a second time: the points again, and no endless questions.
    const same = await person("same", { gh: "dan", isConnected: true, chooses: "dan" }).join("private", ["y", "y", "y"]);
    assert.equal(same.code, 1);
    assert.deepEqual(used(same), [LOGIN]);
  });

  test("an account that can only read is not called signed out", async () => {
    for (const [name, project, account] of [["reader", "private", "chloe"], ["visitor", "public", "dan"]]) {
      const reader = person(name, { gh: account, isConnected: true });
      const result = await reader.join(project, [""]);
      assert.equal(result.code, 1);
      assert.match(result.text, new RegExp(`The account ${account} can read ana/${project}, but cannot push to it`));
      assert.doesNotMatch(result.text, /no GitHub sign-in|typing mistakes/);
      assert.equal(existsSync(reader.copy(project)), false);
    }
    const archived = await person("archive", { gh: "ben", isConnected: true }).join("public-archived", [""]);
    assert.match(archived.text, /GitHub says: This repository was archived so it is read-only\./);
  });

  test("a login helper of Git that works needs no gh, and one that can open a window gets the chance", async () => {
    const file = join(root, "homes", "helper-account");
    const manager = script(join(root, "homes", "git-credential-manager.mjs"), ['import { appendFileSync, readFileSync, writeFileSync } from "node:fs";', ...saved(file),
      'if (process.argv.at(-1) === "get" && !account() && process.env.GCM_INTERACTIVE !== "never") writeFileSync(file, "ben");', "give();"]);
    const settings = `[credential]\n helper = "!node '${manager}'"\n`;
    const closed = await person("manager-quiet", { settings }).join("private", [], { isTerminal: false });
    assert.ok(closed.text.includes(`Run the same command yourself in ${TERMINAL}. Then Git opens the sign-in`), closed.text);
    assert.equal(existsSync(file), false); // No window without a person.
    const ben = person("manager", { gh: "", settings });
    const first = await ben.join("private", ["y", "n"], { more: { GCM_INTERACTIVE: "" } });
    assert.equal(first.code, 0, first.text);
    assert.match(first.text, /Sign in now\?[\s\S]*Project copied/);
    const second = await ben.join("private", ["n"], { isTerminal: false });
    assert.equal(second.code, 0, second.text);
    assert.doesNotMatch(second.text, /Sign in now/);
    assert.deepEqual([used(first), used(second)], [[], []]);
  });

  test("a token of the terminal is named, never shown, and nothing starts", async () => {
    const result = await person("token", { gh: "" }).join("private", ["y"], { more: { GH_TOKEN: "ghp_pretended" } });
    assert.equal(result.code, 1);
    assert.match(result.text, new RegExp(`has the variable GH_TOKEN[\\s\\S]*${isWindows ? "set GH_TOKEN=" : "unset GH_TOKEN"}`));
    assert.doesNotMatch(result.text, /ghp_pretended/);
    assert.deepEqual(used(result), []);
  });

  test("an SSH key that works is used, and only then", async () => {
    const settings = `[url "${pathToFileURL(join(root, "hub")).href}/"]\n insteadOf = git@github.com:\n`;
    const key = person("key", { gh: "", settings });
    mkdirSync(join(key.home, ".ssh"));
    const result = await key.join("private", ["n"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /with your SSH key\n✓ Project copied/);
    assert.match(readFileSync(join(key.copy("private"), ".git", "config"), "utf8"), /url = git@github\.com:ana\/private\.git/);
    if (isWindows) return; // Git for Windows takes its own SSH before the one of this test.
    const locked = person("locked");
    mkdirSync(join(locked.home, ".ssh"));
    const words = join(locked.home, "ssh.txt");
    writeFileSync(join(locked.home, "bin", "ssh"), `#!/bin/sh\necho "$@" >> '${words}'\necho 'git@github.com: Permission denied (publickey).' >&2\nexit 255\n`);
    chmodSync(join(locked.home, "bin", "ssh"), 0o755);
    assert.match((await locked.join("private")).text, /https:\/\/cli\.github\.com/);
    assert.match(readFileSync(words, "utf8"), /BatchMode=yes.*StrictHostKeyChecking=yes/); // No question, and no new host key.
  });

  test("a copy from before gets the same check", async () => {
    const ben = person("later", { gh: "ben", isConnected: true });
    assert.equal((await ben.join("private", ["n"])).code, 0);
    rmSync(join(ben.home, "account")); // The sign-in ended.
    const result = await ben.join("private", ["n"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /use your copy[\s\S]*no GitHub sign-in that works/);
  });

  test("no connection is not a problem with the access", async () => {
    const real = hub;
    hub = "http://127.0.0.1:1";
    const away = person("away", { gh: "" });
    hub = real;
    const result = await away.join("private", ["y"]);
    assert.equal(result.code, 1);
    assert.match(result.text, /GitHub cannot be reached\. Check the connection/);
    assert.doesNotMatch(result.text, /sign-in that works|invitation/);
    assert.deepEqual(used(result), []);
  });

  test("the words of GitHub over SSH mean the same", () => {
    assert.deepEqual(["git@github.com: Permission denied (publickey).", "ERROR: Repository not found.", "ERROR: Permission to ana/x.git denied to chloe.", "ERROR: Permission to ana/x.git denied to deploy key", "Host key verification failed."].map((said) => readAnswer(said)),
      [{ kind: "signed out" }, { kind: "hidden" }, { kind: "read only", account: "chloe" }, { kind: "read only", account: "" }, { kind: "unknown" }]);
    assert.equal(readAnswer("", "GitHub did not answer in 30 seconds. Check the connection, then try again.").kind, "waiting"); // A window can wait for the person.
  });
});
