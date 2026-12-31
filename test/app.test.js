// "runthrough app" writes a launcher for one of three systems. Each system can check all the texts,
// and the last tests make the real launcher of this system, in a home folder of their own.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, get, request } from "node:http";
import { createServer as createSilent } from "node:net";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { ALERT, desktopEntry, findServer, icns, ico, infoPlist, lastingNode, lastingPath, launchScript, placesFor, putBack, serveWindows, shellWord, shortcut, takeAway, windowCommand } from "../scripts/app.mjs";
import { listen, projectKey, serve } from "../scripts/serve.mjs";
import { RELEASE } from "../scripts/team/connect.mjs";
import { RUNTHROUGH } from "../src/invite.js";

const cli = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url));
const WINDOWS = process.platform === "win32";
const HARD = `/a b/it's "50%" $HOME \`x\` \\n; rm -rf é`;

const temporary = (t) => {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough app ")));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10 }));
  return folder;
};
const status = (url, path, options = {}) => new Promise((resolve, reject) => {
  request(new URL(url), { ...options, path }, (answer) => { answer.resume(); resolve({ status: answer.statusCode, type: answer.headers["content-type"] }); }).on("error", reject).end();
});
/** A port with free ones after it, most probably. */
async function freePort() {
  const { server, url } = await serve(0, tmpdir());
  await new Promise((done) => server.close(done));
  return Math.min(Number(new URL(url).port), 65_000);
}

test("the shell reads a path with quotes and spaces as one word", { skip: WINDOWS }, () => {
  assert.equal(shellWord("it's"), "'it'\\''s'");
  assert.equal(execFileSync("/bin/sh", ["-c", `printf %s ${shellWord(HARD)}`], { encoding: "utf8" }), HARD);
});

test("the launcher finds Node.js again if it moved, and starts the right file", { skip: WINDOWS }, (t) => {
  const folder = temporary(t), places = join(folder, "it's \"here\"");
  const node = join(places, "node");
  mkdirSync(places);
  writeFileSync(node, '#!/bin/sh\nprintf "%s|" "$@"\n');
  chmodSync(node, 0o755);
  for (const [platform, before] of [["linux", ""], ["darwin", "../Resources/"]]) for (const known of [node, "/gone/node"]) {
    const launch = join(places, "launch");
    writeFileSync(launch, launchScript({ node: known, path: `${places}:/usr/bin:/bin`, platform }), { mode: 0o755 });
    assert.equal(execFileSync(launch, { encoding: "utf8", env: {} }), `${places}/${before}app/scripts/cli.mjs|app|--start|`);
  }
});

test("a Linux desktop reads the launcher path as it is", () => {
  const entry = desktopEntry({ launch: HARD, icon: HARD });
  const value = (name) => new RegExp(`^${name}=(.*)$`, "m").exec(entry)[1].replace(/\\(.)/g, (_, sign) => (sign === "n" ? "\n" : sign));
  assert.equal(value("Icon"), HARD);
  // The specification: first the text of the file, then the quotes, then the "%" codes.
  const [, quoted] = /^\/bin\/sh "((?:[^"`$\\]|\\["`$\\])*)"$/.exec(value("Exec"));
  assert.equal(quoted.replace(/\\(.)/g, "$1").replaceAll("%%", "%"), HARD);
  assert.match(entry, /^\[Desktop Entry\]\n/);
});

test("the Windows shortcut quotes a path with spaces", () => {
  const { top, entry } = placesFor("win32", { LOCALAPPDATA: "C:\\Users\\Ana O'Neil\\AppData\\Local", APPDATA: "C:\\Users\\Ana O'Neil\\AppData\\Roaming" }, "C:\\Users\\Ana O'Neil");
  assert.equal(entry, "C:\\Users\\Ana O'Neil\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Runthrough.lnk");
  assert.deepEqual(shortcut({ node: "C:\\Program Files\\nodejs\\node.exe", top }), {
    target: "C:\\Program Files\\nodejs\\node.exe",
    words: "\"C:\\Users\\Ana O'Neil\\AppData\\Local\\Runthrough\\app\\scripts\\cli.mjs\" app --start",
    icon: "C:\\Users\\Ana O'Neil\\AppData\\Local\\Runthrough\\Runthrough.ico,0",
  });
});

test("each system has its own places", () => {
  assert.equal(placesFor("darwin", {}, "/Users/ana").launch, "/Users/ana/Applications/Runthrough.app/Contents/MacOS/Runthrough");
  assert.equal(placesFor("linux", {}, "/home/ana").entry, "/home/ana/.local/share/applications/runthrough.desktop");
  assert.equal(placesFor("linux", { XDG_DATA_HOME: "/data" }, "/home/ana").top, "/data/runthrough");
  assert.equal(placesFor("linux", { XDG_DATA_HOME: "not/absolute" }, "/home/ana").top, "/home/ana/.local/share/runthrough");
  assert.match(infoPlist("1.2.3"), /<key>CFBundleShortVersionString<\/key><string>1\.2\.3<\/string>/);
});

test("the page gets a window of its own with Chrome or Edge, and a normal tab without them", () => {
  const url = "http://127.0.0.1:4173/", words = [`--app=${url}`, "--window-size=1100,720"];
  const only = (path) => (file) => file === path;
  const edge = "/Applications/Microsoft Edge.app", chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  assert.deepEqual(windowCommand(url, { platform: "darwin", env: {}, home: "/Users/ana", exists: only(edge) }), ["open", ["-na", edge, "--args", ...words]]);
  assert.deepEqual(windowCommand(url, { platform: "win32", env: { ProgramFiles: "C:\\Program Files" }, home: "C:\\Users\\Ana", exists: only(chrome) }), [chrome, words]);
  assert.deepEqual(windowCommand(url, { platform: "linux", env: { PATH: "/usr/local/bin:/usr/bin" }, home: "/home/ana", exists: only("/usr/bin/chromium") }), ["/usr/bin/chromium", words]);
  for (const [platform, command] of [["darwin", "open"], ["win32", "explorer.exe"], ["linux", "xdg-open"]]) {
    assert.deepEqual(windowCommand(url, { platform, env: {}, home: "/home/ana", exists: () => false }), [command, [url]]);
  }
});

test("the launcher keeps only places that stay", (t) => {
  assert.equal(lastingPath("/a/node_modules/.bin:/npm/run-script/lib/node-gyp-bin:/run/fnm_multishells/1/bin:bin::/opt/homebrew/bin:/usr/bin"), "/opt/homebrew/bin:/usr/bin");
  const top = temporary(t), name = WINDOWS ? "node.exe" : "node";
  const [version, temp, stays] = ["Cellar", "fnm_multishells", "bin"].map((part) => join(top, part));
  for (const folder of [version, temp, stays]) { mkdirSync(folder); writeFileSync(join(folder, name), ""); }
  const real = (file) => (file.startsWith(top) ? "the same file" : file);
  assert.equal(lastingNode(join(version, name), [temp, stays].join(delimiter), real), join(stays, name));
  assert.equal(lastingNode(join(version, name), "/other", real), join(version, name));
});

test("the icon files hold the whole picture", () => {
  const png = readFileSync(new URL("../assets/icon-512.png", import.meta.url));
  const mac = icns(png), windows = ico(png, 192);
  assert.equal(mac.readUInt32BE(4), mac.length);
  assert.equal(mac.readUInt32BE(12), mac.length - 8);
  assert.deepEqual(mac.subarray(16), png);
  assert.equal(windows.readUInt32LE(14), png.length);
  assert.deepEqual(windows.subarray(windows.readUInt32LE(18)), png);
});

test("the server gives the files of the page and nothing else", async (t) => {
  const { server, url } = await serve(0, temporary(t));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const types = {
    "/": "text/html; charset=utf-8", "/styles.css": "text/css; charset=utf-8", "/src/app.js": "text/javascript; charset=utf-8",
    "/assets/icon.svg": "image/svg+xml; charset=utf-8", "/assets/icon-192.png": "image/png", "/assets/figtree.woff2": "font/woff2",
    "/assets/app.webmanifest": "application/manifest+json; charset=utf-8",
  };
  for (const [path, type] of Object.entries(types)) assert.deepEqual(await status(url, path), { status: 200, type }, path);
  for (const path of ["/package.json", "/scripts/cli.mjs", "/assets/", "/assets/figtree-LICENSE.txt", "/assets/../package.json", "/assets/%2e%2e/package.json", "/assets/..%2fpackage.json",
    "/src/../.git/config", "//etc/passwd", "/assets/icon.svg/", "/assets/.hidden.png", "/api/window", "/app-window.js", "/toString", "/__proto__"]) assert.equal((await status(url, path)).status, 404, path);

  // Each picture that the page and the manifest name is there.
  const manifest = await (await fetch(`${url}assets/app.webmanifest`)).json();
  assert.equal(new URL(manifest.start_url, `${url}assets/`).href, url);
  for (const { src } of manifest.icons) assert.equal((await status(url, `/assets/${src}`)).status, 200, src);
  assert.match(await (await fetch(url)).text(), /manifest-src 'self'/);
});

describe("the server of the app window", () => {
  test("a second start finds the first server, also when a different program has the port", async (t) => {
    const folder = temporary(t), other = createServer((request, response) => response.end("{}")), starts = [];
    // Also after a failure, and also a server that comes later, because the tests wait for each one that is open.
    t.after(async () => { for (const { value: server } of await Promise.allSettled([other, ...starts])) if (server) { server.close(); server.closeAllConnections(); } });
    // Linux, macOS and Windows usually give away higher ports by themselves, so other programs seldom come and go next to this one.
    let first = 20_000 + Math.floor(Math.random() * 10_000);
    while (!await listen(other, first)) first++; // Another program can have it. The test keeps the one that it gets.
    const start = () => {
      starts.push(serveWindows(folder, { first, end() {} }));
      return starts.at(-1);
    };
    // Two clicks at the same time.
    const started = (await Promise.all([start(), start()])).filter(Boolean);
    assert.equal(started.length, 1);
    const url = await findServer(folder, first);
    assert.equal(Number(new URL(url).port), started[0].address().port);
    assert.equal(await start(), null);
    assert.equal(await findServer(temporary(t), first), "", "another project is not the same");
  });

  test("it lives as long as a window is open", async (t) => {
    let ended = 0;
    const server = await serveWindows(temporary(t), { first: await freePort(), grace: 400, end: () => ended++ });
    t.after(() => { server.close(); server.closeAllConnections(); });
    const url = `http://127.0.0.1:${server.address().port}/`;
    assert.match(await (await fetch(url)).text(), /<script type="module" src="\/app-window\.js">/);
    assert.match(await (await fetch(`${url}app-window.js`)).text(), /new EventSource\("\/api\/window"\)/);
    const open = () => new Promise((resolve) => { const it = get(`${url}api/window`, (answer) => { answer.on("error", () => {}); answer.resume(); resolve(() => it.destroy()); }); });
    const [closeOne, closeTwo] = [await open(), await open()];
    closeOne();
    await delay(900);
    assert.equal(ended, 0);
    closeTwo();
    await delay(100);
    assert.equal(ended, 0, "a reload is not the end");
    await delay(900);
    assert.equal(ended, 1);
  });

  test("a window of another project gets no answer", async (t) => {
    const folder = temporary(t), server = await serveWindows(folder, { first: await freePort(), end: () => {} });
    t.after(() => { server.close(); server.closeAllConnections(); });
    const url = `http://127.0.0.1:${server.address().port}/`;
    const ask = (key, more) => fetch(`${url}api/team`, { ...more, headers: { "X-Runthrough-Project": key, "X-Runthrough": "1", "Content-Type": "application/json" } });
    for (const more of [{}, { method: "POST", body: '{"do":"say","text":"Hello"}' }]) {
      const answer = await ask("0".repeat(32), more);
      assert.equal(answer.status, 409);
      assert.match((await answer.json()).problem, /from another project/);
      assert.equal((await ask(projectKey(folder), more)).status, 200);
    }
  });

  test("another website cannot ask for the team", async (t) => {
    const folder = temporary(t), { server, url } = await serve(0, folder);
    t.after(() => { server.close(); server.closeAllConnections(); });
    for (const path of ["/api/team", "/api/team?now", "/api/work?task=T1"]) {
      const ask = async (site) => (await status(url, path, site && { headers: { "Sec-Fetch-Site": site } })).status;
      for (const site of ["cross-site", "same-site"]) assert.equal(await ask(site), 403, `${path} ${site}`);
      for (const site of ["same-origin", "none", ""]) assert.equal(await ask(site), 200, `${path} ${site}`);
    }
  });

  test("another website cannot keep it running", async (t) => {
    const server = await serveWindows(temporary(t), { first: await freePort(), end: () => {} });
    t.after(() => { server.close(); server.closeAllConnections(); });
    const url = `http://127.0.0.1:${server.address().port}/`;
    for (const path of ["/api/window", "/api/app"]) assert.equal((await status(url, path, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403, path);
  });

  test("another website cannot stop it", async (t) => {
    let ended = 0;
    const server = await serveWindows(temporary(t), { first: await freePort(), end: () => ended++ });
    t.after(() => { server.close(); server.closeAllConnections(); });
    const url = `http://127.0.0.1:${server.address().port}/`;
    for (const method of ["DELETE", "POST"]) assert.equal((await status(url, "/api/window", { method })).status, 405);
    assert.equal((await status(url, "/api/window", { method: "DELETE", headers: { "X-Runthrough": "1", Host: "evil.example" } })).status, 403);
    assert.equal(ended, 0);
    assert.equal((await status(url, "/api/window", { method: "DELETE", headers: { "X-Runthrough": "1" } })).status, 204);
    assert.equal(ended, 1);
  });
});

test("macOS can read the script of the window for a problem", { skip: process.platform !== "darwin" }, (t) => {
  const lines = ALERT.flatMap((word, index) => (ALERT[index - 1] === "-e" ? ["-e", word] : []));
  execFileSync("osacompile", ["-o", join(temporary(t), "alert.scpt"), ...lines]); // It throws when the script is wrong, and shows nothing.
});

describe("the real launcher of this system", { concurrency: 1 }, () => {
  let top, project, other, env, places, first;
  const run = (script, words, cwd = project) => new Promise((resolve) => {
    execFile(process.execPath, [script, "app", ...words], { cwd, env, encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
  });
  const installed = () => join(places.data, "app", "scripts", "cli.mjs");

  before(async () => {
    top = realpathSync.native(mkdtempSync(join(tmpdir(), "runthrough home ")));
    const hub = join(top, "hub.git"); // A shared folder is enough. Runthrough needs only a place that Git can reach.
    execFileSync("git", ["init", "-q", "--bare", hub]);
    [project, other] = [WINDOWS ? "Ana's project" : `Ana's "best" $HOME project`, "other"].map((name) => join(top, name));
    for (const folder of [project, other]) {
      execFileSync("git", ["init", "-q", folder]);
      execFileSync("git", ["remote", "add", "origin", hub], { cwd: folder });
    }
    first = await freePort();
    const { NODE_TEST_CONTEXT, ...rest } = process.env; // The tests set NO_OPEN, so no window opens.
    env = { ...rest, HOME: top, USERPROFILE: top, LOCALAPPDATA: join(top, "Local"), APPDATA: join(top, "Roaming"), XDG_DATA_HOME: join(top, "data"), NO_OPEN: "1", PORT: String(first) };
    places = placesFor(process.platform, env, top);
  });
  after(async () => {
    if (existsSync(places.data)) await run(cli, ["--remove"]);
    rmSync(top, { recursive: true, force: true, maxRetries: 10 });
  });

  test("it never replaces something that it did not make", async (t) => {
    for (const path of [places.top, places.entry].filter(Boolean)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "mine");
      for (const words of [[], ["--remove"]]) {
        const { status, stderr } = await run(cli, words);
        assert.equal(status, 1);
        assert.match(stderr, /Runthrough did not make it/);
        assert.equal(readFileSync(path, "utf8"), "mine");
      }
      rmSync(path);
    }
    if (WINDOWS) return t.diagnostic("A link needs more rights on Windows.");
    symlinkSync(project, places.top);
    assert.equal((await run(cli, [])).status, 1);
    assert.deepEqual(readdirSync(project), [".git"]);
    unlinkSync(places.top); // Node 24.1 can treat a link to a folder as a directory in rmSync.
    assert.deepEqual(readdirSync(project), [".git"]);
  });

  test("it never takes away a file of a person", async () => {
    assert.equal((await run(cli, [])).status, 0);
    for (const place of [places.data, join(places.data, "app"), dirname(places.launch ?? installed())]) { // Also deep inside.
      const notes = join(place, "notes.txt");
      writeFileSync(notes, "mine");
      for (const words of [[], ["--remove"]]) {
        const { status, stderr } = await run(cli, words);
        assert.equal(status, 1);
        assert.match(stderr, /did not make: .*notes\.txt\. The folder stays as it is/);
        assert.equal(readFileSync(notes, "utf8"), "mine");
        assert.ok(existsSync(installed()));
      }
      rmSync(notes);
    }
    if (places.entry) rmSync(places.top, { recursive: true }); // Only the entry in the menu is left, and it goes away too.
    assert.equal((await run(cli, ["--remove"])).status, 0);
    for (const path of [places.top, places.entry].filter(Boolean)) assert.ok(!existsSync(path), path);
  });

  test("when the entry in the menu fails, the new app is there, and a second try makes the entry", { skip: process.platform !== "linux" }, async () => {
    assert.equal((await run(cli, [])).status, 0);
    const menu = dirname(places.entry), folder = () => JSON.parse(readFileSync(join(places.data, "launcher.json"), "utf8")).folder;
    rmSync(menu, { recursive: true });
    writeFileSync(menu, "in the way");
    const { status, stderr } = await run(cli, [], other);
    assert.equal(status, 1);
    assert.match(stderr, /cannot change your menu.*use the same command again/s);
    assert.equal(folder(), other);
    assert.equal((await run(cli, ["--remove"])).status, 0); // Also without an entry.
    assert.equal((await run(cli, [], other)).status, 1);
    assert.deepEqual(readdirSync(dirname(places.top)).filter((name) => name.startsWith(".runthrough")), []);
    rmSync(menu);
    assert.equal((await run(cli, [])).status, 0);
    assert.ok(existsSync(places.entry) && folder() === project);
    assert.deepEqual(readdirSync(menu), [basename(places.entry)]);
    if (process.getuid()) { // Nothing can leave this menu. For the root user, no menu is closed.
      chmodSync(menu, 0o555);
      const refusal = await run(cli, ["--remove"]).finally(() => chmodSync(menu, 0o755));
      assert.equal(refusal.status, 1);
      assert.match(refusal.stderr, /cannot leave your menu.*still on this computer/s);
      chmodSync(menu, 0); // Nobody can look into this one.
      const closed = await run(cli, ["--remove"]).finally(() => chmodSync(menu, 0o755));
      assert.equal(closed.status, 1);
      assert.match(closed.stderr, /cannot look at/);
      assert.ok(existsSync(places.entry) && existsSync(installed()));
    }
    assert.equal((await run(cli, ["--remove"])).status, 0);
  });

  test("a file that comes into the folder at the last moment brings the folder back", async () => {
    const folder = join(top, "late"), away = join(top, "away"), names = ["launcher.json", join("app", "index.html")];
    mkdirSync(join(folder, "app"), { recursive: true });
    writeFileSync(join(folder, "launcher.json"), JSON.stringify({ files: names }));
    for (const name of [names[1], "notes.txt"]) writeFileSync(join(folder, name), "mine");
    await assert.rejects(takeAway({ top: folder, data: folder }, away), /did not make: notes\.txt\./);
    assert.ok(existsSync(join(folder, "notes.txt")) && !existsSync(away));
    rmSync(join(folder, "notes.txt"));
    await takeAway({ top: folder, data: folder }, away);
    assert.ok(existsSync(away) && !existsSync(folder));
    rmSync(join(away, "launcher.json")); // A folder of somebody else has no list.
    await assert.rejects(takeAway({ top: away, data: away }, folder), /did not make/);
    assert.ok(existsSync(away));
  });

  test("when the app from before cannot come back, it stays, and the person hears where", async () => {
    const before = join(top, "before");
    mkdirSync(before);
    await assert.rejects(putBack(before, join(top, "no folder", "app"), Error("No space.")), (error) => error.message.startsWith("No space.") && error.message.endsWith(before));
    assert.ok(existsSync(before));
    await putBack(before, join(top, "app"), Error("No space."));
    assert.ok(existsSync(join(top, "app")) && !existsSync(before));
  });

  test("a bare open in a pinned project cannot pose as the release for server reuse", async t => {
    const folder = temporary(t);
    execFileSync("git", ["init", "-q", folder]);
    writeFileSync(join(folder, ".mcp.json"), JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: ["--allow-git=root", "-y", RELEASE] } } }));
    const { server, url, address } = await serve(0, folder, RUNTHROUGH);
    t.after(() => { server.close(); server.closeAllConnections(); });
    assert.equal(address, RELEASE); // The board should still offer the team's release for future commands.
    await assert.rejects(findServer(folder, Number(new URL(url).port), RELEASE), /version.*close/is);
  });

  test("a bare launcher cannot install or start when a project specifies a commit", async t => {
    const file = join(other, ".mcp.json"), saved = join(places.data, "launcher.json");
    t.after(async () => {
      rmSync(file, { force: true });
      if (existsSync(places.data)) await run(cli, ["--remove"]);
    });
    const install = await run(cli, ["other"], top);
    assert.equal(install.status, 0, install.stderr);
    const before = readFileSync(saved, "utf8");
    const pin = RUNTHROUGH + "#" + "a".repeat(40);
    writeFileSync(file, JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: ["--allow-git=root", "-y", pin] } } }));
    const click = await run(installed(), ["--start"], top);
    const replace = await run(cli, ["other"], top);
    assert.deepEqual([click.status, replace.status], [1, 1]);
    for (const result of [click, replace]) {
      assert.match(result.stderr, /commit.*setup.*release/is);
      assert.doesNotMatch(result.stderr, /#\w{40}/);
    }
    assert.equal(readFileSync(saved, "utf8"), before);
    assert.equal(await findServer(other, first), "");
  });

  test("a pinned launcher keeps its tag and refuses an older or unpinned server for this same project", async t => {
    const file = join(other, ".mcp.json"), saved = join(places.data, "launcher.json");
    const config = tag => JSON.stringify({ mcpServers: { runthrough: { command: "npx", args: ["--allow-git=root", "-y", tag] } } });
    writeFileSync(file, config(RELEASE));
    t.after(async () => {
      rmSync(file, { force: true });
      if (existsSync(places.data)) await run(cli, ["--remove"]);
    });
    // Different code with the same package number. Only one copy came from a tagged request.
    const source = dirname(dirname(cli)), cache = join(top, "_npx", "0123456789abcdef");
    const modules = join(cache, "node_modules"), tagged = join(modules, "runthrough");
    mkdirSync(tagged, { recursive: true });
    for (const name of [...JSON.parse(readFileSync(join(source, "package.json"), "utf8")).files, "package.json", "LICENSE"]) {
      cpSync(join(source, name), join(tagged, name), { recursive: true });
    }
    const resolved = "git+https://github.com/jamesyshd19-cmyk/runthrough.git#" + "c".repeat(40);
    writeFileSync(join(cache, "package.json"), JSON.stringify({ dependencies: { runthrough: RELEASE } }));
    writeFileSync(join(modules, ".package-lock.json"), JSON.stringify({ packages: { "node_modules/runthrough": { resolved } } }));
    const releaseCli = join(tagged, "scripts", "cli.mjs");
    writeFileSync(releaseCli, readFileSync(releaseCli, "utf8") + "\n// Tagged code\n");
    const result = await run(releaseCli, ["other"], top);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes("npx --allow-git=root -y " + RELEASE + " app"), result.stdout);
    const launcher = readFileSync(saved, "utf8");
    assert.equal(JSON.parse(launcher).address, RELEASE);
    const withSettings = await run(cli, ["other"], top);
    assert.equal(withSettings.status, 1, withSettings.stdout);
    assert.ok(withSettings.stderr.includes(RELEASE), withSettings.stderr);
    assert.equal(readFileSync(saved, "utf8"), launcher);
    assert.match(readFileSync(installed(), "utf8"), /Tagged code/);
    rmSync(file);
    const replace = await run(cli, ["other"], top);
    assert.equal(replace.status, 1);
    assert.match(replace.stderr, /pinned.*release/i);
    assert.equal(readFileSync(saved, "utf8"), launcher);
    for (const metadata of [{}, { address: RUNTHROUGH, release: RELEASE }, { address: RELEASE, release: RELEASE }, { address: RELEASE, requested: RELEASE, release: RUNTHROUGH + "#v0.1.0" }]) {
      const server = createServer((request, response) => response.end(JSON.stringify({ project: projectKey(other), ...metadata })));
      try {
        assert.ok(await listen(server, first));
        const launch = await run(installed(), ["--start"], top);
        assert.equal(launch.status, 1, launch.stdout);
        assert.match(launch.stderr, /close.*version|version.*close/is);
        assert.equal(launch.stdout, "");
      } finally { server.closeAllConnections(); await new Promise(done => server.close(done)); }
    }
    writeFileSync(file, config(RUNTHROUGH + "#v99.0.0"));
    const conflict = await run(installed(), ["--start"], top);
    assert.equal(conflict.status, 1);
    assert.match(conflict.stderr, /different versions.*setup/is);
    assert.match(conflict.stderr, /reinstall.*app.*(?:release|tag)/is);
    assert.equal(readFileSync(saved, "utf8"), launcher);
    rmSync(file);
    const click = await run(installed(), ["--start"], top);
    assert.equal(click.status, 0, click.stderr);
    const url = click.stdout.trim();
    assert.deepEqual(await (await fetch(url + "api/app")).json(), { project: projectKey(other), requested: RELEASE, address: RELEASE, release: RELEASE });
    assert.ok((await (await fetch(url)).text()).includes(`<meta name="runthrough-address" content="${RELEASE}">`));
    assert.equal((await run(installed(), ["--start"], top)).stdout.trim(), url);
  });

  test("it is made, starts one server for the project, and goes away with it", async () => {
    const inside = join(project, "src");
    mkdirSync(inside);
    // From outside of the project, as in the guide, then from a folder in it, and then again.
    for (const [words, place] of [[[basename(project)], top], [["src"], project], [[], inside]]) {
      const { status, stdout, stderr } = await run(cli, words, place);
      assert.equal(status, 0, stderr);
      assert.ok(stdout.includes(`It opens this project:\n  ${project}\n`), stdout);
    }
    assert.equal(JSON.parse(readFileSync(join(places.data, "launcher.json"), "utf8")).folder, project);
    assert.deepEqual(readdirSync(dirname(places.top)).filter((name) => name.startsWith(".runthrough-")), []);
    if (places.entry) assert.ok(existsSync(places.entry));

    // From another folder, as when a person clicks. On Windows the shortcut starts this same file.
    const click = () => (places.launch
      ? new Promise((resolve, reject) => { execFile(places.launch, { cwd: "/", env, encoding: "utf8", timeout: 60_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim()))); })
      : run(installed(), ["--start"], top).then(({ stdout }) => stdout.trim()));
    const urls = [...await Promise.all([click(), click()]), await click()];
    assert.match(urls[0], /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.equal(new Set(urls).size, 1, urls.join());
    assert.equal((await (await fetch(`${urls[0]}api/team`)).json()).ok, true);

    assert.match((await run(cli, ["--remove"])).stdout, /not with your apps any more/);
    for (const path of [places.top, places.entry].filter(Boolean)) assert.ok(!existsSync(path), path);
    assert.equal(await findServer(project, first), "");
    assert.ok(existsSync(project));
    assert.match((await run(cli, ["--remove"])).stdout, /Nothing has changed/);
  });

  test("a page that is still open in a terminal does not hide behind the new app", async (t) => {
    // A different program can take a call and never answer. Each question to it waits 2 seconds, and the command does not ask again and again.
    const silent = createSilent(() => {});
    t.after(() => silent.close());
    for (let port = first + 9; port > first && !silent.listening; port--) await listen(silent, port);
    if (!silent.listening) return t.skip("This computer keeps all of these ports for itself"); // Windows can do that.
    const page = spawn(process.execPath, [cli, "open"], { cwd: project, env }), end = once(page, "close");
    t.after(() => page.kill());
    let text = "";
    for await (const part of page.stdout) if (/Open Runthrough at \S+\n/.test(text += part)) break;
    const hint = /\nA page of this project is still open in a terminal[^\n]+Ctrl\+C\. Then open the app\.\n$/;
    const start = performance.now();
    assert.match((await run(cli, [basename(project)], top)).stdout, hint);
    const seconds = (performance.now() - start) / 1000;
    assert.ok(seconds < 25, `${seconds} seconds`);
    silent.close(); // The rest needs no wait.
    page.kill();
    await end;
    assert.doesNotMatch((await run(cli, [basename(project)], top)).stdout, hint);
    assert.equal((await run(cli, ["--remove"])).status, 0);
  });

  test("the server of the app from before gets a moment to stop", async (t) => {
    // It still answers, and stops a moment later.
    const old = createServer((request, response) => { response.end(JSON.stringify({ project: projectKey(project) })); setTimeout(() => { old.close(); old.closeAllConnections(); }, 300); });
    t.after(() => { old.close(); old.closeAllConnections(); });
    assert.ok(await listen(old, first));
    const { status, stdout } = await run(cli, [basename(project)], top);
    assert.deepEqual([status, old.listening], [0, false]);
    assert.doesNotMatch(stdout, /still open in a terminal/);
    assert.equal((await run(cli, ["--remove"])).status, 0);
  });

  test("a folder without Git gets no app, and the person hears what to do first", async () => {
    const plain = join(top, "no project");
    mkdirSync(plain);
    const { status, stdout, stderr } = await run(cli, [], plain);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /not a Git project, so nothing has changed\. First start or join a team, [^\n]*:\n  npx --allow-git=root -y \S+ join ana\/plant-pal\nThen use this command, with the folder of the project:\n  npx --allow-git=root -y \S+ app plant-pal\n/);
    for (const path of [places.top, places.entry].filter(Boolean)) assert.ok(!existsSync(path), path);
    assert.match((await run(cli, ["--remove"], plain)).stdout, /Nothing has changed/); // To take an app away, no project is necessary.
  });

  test("it says what is wrong", async () => {
    for (const [words, answer] of [[["--delete"], /app --remove/], [["one", "two"], /Write only one folder\. .*: "one two"/], [["no-such-folder"], /There is no folder .*no-such-folder\./]]) {
      const { status, stderr } = await run(cli, words);
      assert.equal(status, 1);
      assert.match(stderr, answer);
    }
  });
});
