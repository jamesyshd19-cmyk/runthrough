// "runthrough app" puts Runthrough with the other apps of this computer, for one project.
// The launcher is made here, so nothing is downloaded that the system must trust. It starts the same
// local server as "runthrough", without a terminal, and shows the page in a window of its own.
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { RUNTHROUGH, isAddress, isRelease, joinCommand, startLine, versionNote } from "../src/invite.js";
import { TeamError } from "../src/team.js";
import { createPage, firstPort, folderOf, listen, projectKey, wantsNoWindow } from "./serve.mjs";
import { RELEASE, boardLines, requestedAddress, teamVersion } from "./team/connect.mjs";
import { openRepository } from "./team/git.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const MARK = "Made by: runthrough app"; // It is in each thing that we make. Without it, we change and remove nothing.
const NAME = "Runthrough";
const MAC = process.platform === "darwin", WINDOWS = process.platform === "win32";
const PORTS = 10; // How many addresses we try, from the first one.
const GRACE = 2 * 60_000; // After the last window. A reload and a quick second look need no new start.
const appLine = address => `${startLine(address)} app`;

/* Where the parts go, and the texts in them. Pure functions, so that each system can test all three. */

/** `top` is the folder that is only ours. `entry` is the small file that the system shows in its menu. */
export function placesFor(platform, env, home) {
  const { join, isAbsolute } = platform === "win32" ? win32 : posix;
  if (platform === "darwin") {
    const top = join(home, "Applications", `${NAME}.app`), inside = join(top, "Contents");
    return { top, data: join(inside, "Resources"), launch: join(inside, "MacOS", NAME) };
  }
  if (platform === "win32") {
    const top = join(env.LOCALAPPDATA || join(home, "AppData", "Local"), NAME);
    return { top, data: top, entry: join(env.APPDATA || join(home, "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", `${NAME}.lnk`) };
  }
  const share = isAbsolute(env.XDG_DATA_HOME ?? "") ? env.XDG_DATA_HOME : join(home, ".local", "share");
  const top = join(share, "runthrough");
  return { top, data: top, launch: join(top, "launch"), entry: join(share, "applications", "runthrough.desktop") };
}

/** One word for the shell. Nothing in single quotes has a meaning, except the quote itself. */
export const shellWord = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** An app that a person opens has no PATH of a shell. So the launcher has the one of today, for Node.js and Git. */
export function launchScript({ node, path, platform }) {
  const isMac = platform === "darwin";
  const missing = isMac
    ? `osascript -e 'display alert "Runthrough cannot find Node.js." message "Install it. Then make this app again."'`
    : `notify-send ${NAME} 'Runthrough cannot find Node.js. Install it. Then make this app again.'`;
  return `#!/bin/sh
# ${MARK}
export PATH=${shellWord(path)}
node=${shellWord(node)}
[ -x "$node" ] || node=$(command -v node) || { ${missing}; exit 1; }
exec "$node" "$(dirname "$0")/${isMac ? "../Resources/" : ""}app/scripts/cli.mjs" app --start
`;
}

/** The words after "Exec=" have two rules, one inside the other: first the quotes, then the text of the file. */
export function desktopEntry({ launch, icon }) {
  const text = (value) => value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");
  // GNOME looks for the first word before it reads "%%", so a path with "%" must not be the first word.
  const quoted = `/bin/sh "${launch.replace(/[\\"`$]/g, "\\$&").replaceAll("%", "%%")}"`;
  return `[Desktop Entry]
# ${MARK}
Type=Application
Name=${NAME}
Comment=Plan, build and practise a hackathon project with your team
Exec=${text(quoted)}
Icon=${text(icon)}
Terminal=false
Categories=Development;
`;
}

/** What the Windows shortcut starts. Windows allows no quotation mark in a path. The small window of Node.js is there for a moment only. */
export const shortcut = ({ node, top }) => ({ target: node, words: `"${win32.join(top, "app", "scripts", "cli.mjs")}" app --start`, icon: `${win32.join(top, `${NAME}.ico`)},0` });

const WHY = "Your project is in this folder. Runthrough reads its plan with Git.";
export const infoPlist = (version) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>${NAME}</string>
  <key>CFBundleIdentifier</key><string>io.github.jamesyshd19-cmyk.runthrough</string>
  <key>CFBundleExecutable</key><string>${NAME}</string>
  <key>CFBundleIconFile</key><string>${NAME}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <!-- The launcher ends when the window is open. The Dock shows the window. -->
  <key>LSUIElement</key><true/>
  <!-- A script has no processor type. Without this, a new Mac can ask for Rosetta. -->
  <key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>
  <key>NSDesktopFolderUsageDescription</key><string>${WHY}</string>
  <key>NSDocumentsFolderUsageDescription</key><string>${WHY}</string>
  <key>NSDownloadsFolderUsageDescription</key><string>${WHY}</string>
</dict></plist>
`;

/** The icon files of macOS and Windows are a PNG file with a few bytes before it. */
export function icns(png) {
  const head = Buffer.from("icns____ic09____"); // "ic09" is 512 x 512.
  head.writeUInt32BE(png.length + 16, 4);
  head.writeUInt32BE(png.length + 8, 12);
  return Buffer.concat([head, png]);
}
export function ico(png, size) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); // An icon,
  head.writeUInt16LE(1, 4); // with one picture.
  head.writeUInt8(size, 6);
  head.writeUInt8(size, 7);
  head.writeUInt16LE(1, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

/** Homebrew removes the folder of an old version, but its link in PATH stays. fnm does the opposite: its links are for one terminal only. */
export function lastingNode(execPath, path, real = realpathSync.native) {
  const { delimiter, join } = WINDOWS ? win32 : posix;
  const isSame = (file) => { try { return real(file) === real(execPath); } catch { return false; } };
  return path.split(delimiter).filter((place) => place && !place.includes("fnm_multishells"))
    .map((place) => join(place, WINDOWS ? "node.exe" : "node")).find(isSame) ?? execPath;
}

/** npx adds its own folders for this one command. They can be gone tomorrow. */
export const lastingPath = (path) => path.split(posix.delimiter)
  .filter((place) => posix.isAbsolute(place) && !/\/node_modules\/\.bin\/?$|\/node-gyp-bin\/?$|fnm_multishells/.test(place)).join(posix.delimiter);

/** The command for a window without tabs, if the computer has Chrome or Edge. Every other browser shows a normal tab. */
export function windowCommand(url, { platform, env, home, exists = existsSync }) {
  const { join, delimiter } = platform === "win32" ? win32 : posix;
  const words = [`--app=${url}`, "--window-size=1100,720"];
  if (platform === "darwin") {
    const app = ["Google Chrome", "Microsoft Edge", "Chromium"].flatMap((name) => ["/Applications", join(home, "Applications")].map((top) => join(top, `${name}.app`))).find(exists);
    return app ? ["open", ["-na", app, "--args", ...words]] : ["open", [url]];
  }
  if (platform === "win32") {
    const tops = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean);
    const app = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"].flatMap((file) => tops.map((top) => join(top, file))).find(exists);
    return app ? [app, words] : ["explorer.exe", [url]];
  }
  const app = ["google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable", "chromium", "chromium-browser"]
    .flatMap((name) => (env.PATH ?? "").split(delimiter).filter(Boolean).map((place) => join(place, name))).find(exists);
  return app ? [app, words] : ["xdg-open", [url]];
}

/* The server. Its rule: it lives as long as a window shows it. */

/** Each window keeps one connection open. The lock is for a browser with many windows: it allows only six connections to one address. */
const WINDOW_SCRIPT = `navigator.locks.request("runthrough-window", () => new Promise(() => {
  globalThis.runthroughWindow = new EventSource("/api/window");
}));
`;

/** Starts the server, or gives nothing if a server of this project runs already. `end` is called when nobody looks any more. */
export async function serveWindows(folder, { first = firstPort(), grace = GRACE, end = () => process.exit(), requested } = {}) {
  const windows = new Set();
  let timer;
  const wait = () => {
    clearTimeout(timer);
    if (!windows.size && server.listening) timer = setTimeout(end, grace);
  };
  const server = createPage(folder, {
    requested,
    head: '\n  <script type="module" src="/app-window.js"></script>',
    more: {
      "/app-window.js": (request, response) => response.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }).end(WINDOW_SCRIPT),
      "/api/window": (request, response) => {
        // Another website can make a browser send a simple request to this address, but not with this header.
        if (request.method === "DELETE" && request.headers["x-runthrough"] === "1") return response.writeHead(204).end(end);
        if (request.method !== "GET") return response.writeHead(405).end();
        response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" }).write("retry: 2000\n\n");
        windows.add(response);
        wait();
        response.on("close", () => { windows.delete(response); wait(); });
      },
    },
  });
  server.on("close", () => clearTimeout(timer));
  for (let port = first; port < first + PORTS; port++) {
    // Two fast clicks start two servers, and only one of them gets the port. The other one goes away.
    if (await listen(server, port)) {
      wait();
      return server;
    }
    if (await isAt(port, folder)) return null;
  }
  throw new TeamError(`The ports from ${first} to ${first + PORTS - 1} are all busy.`);
}

const address = (port) => `http://127.0.0.1:${port}/`;

async function isAt(port, folder, expected) {
  let info;
  try {
    const answer = await fetch(`${address(port)}api/app`, { redirect: "error", signal: AbortSignal.timeout(2000) });
    info = await answer.json();
    if (info?.project !== projectKey(folder)) return false;
  } catch { return false; }
  if (expected && (info.requested !== expected || info.address !== expected || info.release !== RELEASE)) {
    throw new TeamError("Another Runthrough version or command is serving this project. Save your drafts and close the other app or stop its terminal with Ctrl+C. Then open the team's version again.");
  }
  return true;
}

/** The address of the server that shows this project now. It can also be one from a terminal. */
export async function findServer(folder, first = firstPort(), expected) {
  const ports = Array.from({ length: PORTS }, (_, index) => first + index);
  const found = await Promise.all(ports.map((port) => isAt(port, folder, expected)));
  return found.includes(true) ? address(ports[found.indexOf(true)]) : "";
}

/* What the launcher does. */

/** The folder of the project is in a file next to this copy of Runthrough, so no script has to quote it. */
async function ownLauncher() {
  const { folder, address = RUNTHROUGH } = JSON.parse(await readFile(new URL("../../launcher.json", import.meta.url), "utf8"));
  if (!isAddress(address) || (isRelease(address) && address !== RELEASE)) throw new TeamError("This launcher does not match its release. Reinstall the app with the team's command.");
  return { folder, address };
}

function run(command, words, env = process.env, failed = () => {}) {
  const child = spawn(command, words, { cwd: homedir(), env, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", failed); // The program is not there.
  child.unref();
}

const POWERSHELL = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
// The values go through the environment, so no text of a person is ever part of a script.
const MESSAGE = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:RUNTHROUGH_TEXT, 'Runthrough')";
const SHORTCUT = `$ErrorActionPreference = 'Stop'; $it = (New-Object -ComObject WScript.Shell).CreateShortcut($env:RUNTHROUGH_ENTRY)
$it.TargetPath = $env:RUNTHROUGH_TARGET; $it.Arguments = $env:RUNTHROUGH_WORDS; $it.IconLocation = $env:RUNTHROUGH_ICON
$it.Description = $env:RUNTHROUGH_MARK; $it.WindowStyle = 7; $it.Save()`;

/** "words" is a word of AppleScript itself, so the text comes as "argv". */
export const ALERT = ["-e", "on run argv", "-e", 'display alert "Runthrough" message (item 1 of argv)', "-e", "end run"];

/** Nobody sees a terminal here, so a problem needs a window too. */
function tell(text) {
  process.exitCode = 1;
  console.error(text);
  if (wantsNoWindow()) return;
  if (MAC) run("osascript", [...ALERT, text]);
  else if (WINDOWS) run(POWERSHELL, ["-NoProfile", "-Command", MESSAGE], { ...process.env, RUNTHROUGH_TEXT: text });
  else run("notify-send", [NAME, text]);
}

/** An installation copies the running files. A matching package number cannot turn a bare start into a tagged one. */
function checkAppVersion(folder, requested) {
  const { address: chosen, personal } = teamVersion(folder, requested);
  // A copied app has no npm lock. A bare launcher cannot prove it still matches a project commit.
  if (personal && requested === RUNTHROUGH) throw new TeamError("The project specifies a commit. Ask your team to use setup with an agreed release, then install the app with that tag.");
  if (chosen !== requested) throw new TeamError(`This project is pinned. Run the app command with the team's release ${chosen} in the package name. Nothing changed.`);
  return requested;
}

async function start() {
  const { folder, address } = await ownLauncher();
  if (!existsSync(folder)) return tell(`Runthrough cannot find the folder ${folder}. Open a terminal and type this, with the folder of your project at the end:\n${appLine(address)} plant-pal`);
  const expected = checkAppVersion(folder, address);
  const find = () => findServer(folder, firstPort(), expected);
  let url = await find();
  if (!url) {
    run(process.execPath, [fileURLToPath(new URL("cli.mjs", import.meta.url)), "app", "--serve"]);
    for (const end = Date.now() + 15_000; !url && Date.now() < end; url = await find()) await delay(100);
  }
  if (!url) return tell(`Runthrough did not start. To see why, open its page from a terminal ${boardLines(folder, "open", expected)}`);
  console.log(url);
  if (!wantsNoWindow()) run(...windowCommand(url, { platform: process.platform, env: process.env, home: homedir() }), process.env, () => tell(`Runthrough found no browser. Open this address in your browser:\n${url}`));
}

/* Making it and taking it away. */

/** Nothing, "ours" or "other". A link is never ours, because it leads to a different place. */
function stateOf(path, markFile = path) {
  let what;
  try { what = lstatSync(path); } catch ({ code, message }) {
    if (["ENOENT", "ENOTDIR"].includes(code)) return "";
    throw new TeamError(`Runthrough cannot look at ${path}: ${message}`); // A closed folder is not an empty place.
  }
  if (what.isSymbolicLink()) return "other";
  try {
    if (markFile !== path) return JSON.parse(readFileSync(markFile, "utf8")).madeBy === MARK ? "ours" : "other";
    const bytes = readFileSync(markFile);
    return bytes.includes(MARK) || bytes.includes(Buffer.from(MARK, "utf16le")) ? "ours" : "other"; // A shortcut has UTF-16.
  } catch { return "other"; }
}

function check({ top, data, entry }) {
  const { join } = WINDOWS ? win32 : posix;
  const found = [[top, stateOf(top, join(data, "launcher.json"))], ...(entry ? [[entry, stateOf(entry)]] : [])];
  const other = found.find(([, state]) => state === "other");
  if (other) throw new TeamError(`${other[0]} is there already, and Runthrough did not make it. Nothing has changed. Move it or give it a different name first.`);
  return found.some(([, state]) => state === "ours");
}

/** The files in a folder, as the system writes their paths, without the ones that macOS and Windows add. */
const filesIn = async (folder) => (await readdir(folder, { recursive: true, withFileTypes: true }))
  .filter((file) => !file.isDirectory() && ![".DS_Store", "desktop.ini"].includes(file.name))
  .map((file) => (WINDOWS ? win32 : posix).relative(folder, (WINDOWS ? win32 : posix).join(file.parentPath, file.name)));

/** We take the whole folder away, so each file in it must be on our own list. `now` is where the folder is at this moment. */
async function checkInside({ top, data }, now = top) {
  if (!existsSync(now)) return;
  const { join, relative } = WINDOWS ? win32 : posix;
  const { files = [] } = await readFile(join(now, relative(top, data), "launcher.json"), "utf8").then(JSON.parse).catch(() => ({})), ours = new Set([files].flat());
  const other = (await filesIn(now)).find((file) => !ours.has(file));
  if (other) throw new TeamError(`${top} has a file that Runthrough did not make: ${other}. The folder stays as it is. Move that file to another place first.`);
}

/** Windows holds a folder for a moment after its program stops. */
async function move(from, to) {
  for (let left = 20; ; left--) {
    try { return await rename(from, to); } catch (error) {
      if (!left || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      await delay(100);
    }
  }
}

/** Gives the folder another name and looks into it once more, because somebody can save a file in it while we wait for the old server. */
export async function takeAway(places, to) {
  if (!existsSync(places.top)) return;
  await move(places.top, to);
  try { await checkInside(places, to); } catch (error) {
    await putBack(to, places.top, error);
    throw error;
  }
}

/** The folder gets its name back. If that fails, it stays where it is, and the person hears where. */
export async function putBack(from, top, { message }) {
  try { await move(from, top); } catch { throw new TeamError(`${message}\nThe app from before is still there, with another name: ${from}`); }
}

/** Stops the server of the present app, so that no old program shows new files. */
async function stopOld(data) {
  try {
    const { folder } = JSON.parse(await readFile(`${data}/launcher.json`, "utf8"));
    const url = await findServer(folder);
    if (url) await fetch(`${url}api/window`, { method: "DELETE", headers: { "X-Runthrough": "1" }, signal: AbortSignal.timeout(2000) });
  } catch { /* There is no old app, or its project is gone. */ }
}

/** The main folder of the project, also from a folder in it. Without Git there is no team, and the app could show nothing. A project without an address on GitHub is fine: the page says what to do. */
async function projectOf(folder, requested) {
  const top = await openRepository(folder)(["rev-parse", "--show-toplevel"]).catch((error) => {
    if (!/not a git repository/i.test(error.git)) throw error;
    throw new TeamError(`This folder is not a Git project, so nothing has changed. First start or join a team, with the name of your project on GitHub, for example:\n  ${joinCommand("ana/plant-pal", requested)}\nThen use this command, with the folder of the project:\n  ${appLine(requested)} plant-pal`);
  });
  return realpathSync.native(top); // Git on Windows writes "/" in a path.
}

async function make(places, folder, address) {
  const { join, dirname, relative } = WINDOWS ? win32 : posix;
  check(places);
  await checkInside(places);
  const saved = join(places.data, "launcher.json");
  if (address === RUNTHROUGH && existsSync(saved)) {
    const old = JSON.parse(await readFile(saved, "utf8"));
    if (old.folder === folder && old.address && old.address !== RUNTHROUGH) {
      throw new TeamError("This app is pinned. Use the team's release in the app command to replace it. Nothing changed.");
    }
  }
  await mkdir(dirname(places.top), { recursive: true });
  // First all of it in a new folder. If something fails, the present app still works.
  const work = await mkdtemp(join(dirname(places.top), ".runthrough-")), before = `${work}-before`;
  const node = lastingNode(process.execPath, process.env.PATH ?? "");
  try {
    const inWork = (path) => join(work, relative(places.top, path));
    const data = inWork(places.data), { files, version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    // The files of npx are in a cache that npm can empty, so the app has its own.
    for (const file of [...files, "package.json", "LICENSE"]) await cp(join(root, file), join(data, "app", file), { recursive: true });
    const about = join(data, "launcher.json");
    await writeFile(about, "");
    const picture = (size) => readFile(join(root, "assets", `icon-${size}.png`));
    if (places.launch) {
      await mkdir(dirname(inWork(places.launch)), { recursive: true });
      await writeFile(inWork(places.launch), launchScript({ node, path: lastingPath(process.env.PATH ?? ""), platform: process.platform }), { mode: 0o755 });
    }
    if (MAC) {
      await writeFile(join(data, "..", "Info.plist"), infoPlist(version));
      await writeFile(join(data, `${NAME}.icns`), icns(await picture(512)));
    }
    if (WINDOWS) await writeFile(join(data, `${NAME}.ico`), ico(await picture(192), 192));

    await writeFile(about, `${JSON.stringify({ madeBy: MARK, folder, address, files: await filesIn(work) }, null, 2)}\n`);

    await stopOld(places.data);
    check(places);
    await takeAway(places, before);
    try { await move(work, places.top); } catch (error) {
      if (existsSync(before)) await putBack(before, places.top, error);
      throw error;
    }
  } catch (error) {
    await rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    throw error;
  }
  await clear(before);
  // The files are in their place now. If this last part fails, a second try makes it.
  if (places.entry) await makeEntry(places, node).catch((error) => { throw new TeamError(`The app is on this computer, but Runthrough cannot change your menu: ${reasonOf(error)}\nWhen this problem is gone, use the same command again.`); });
}

/** Where a person finds the app on Windows and Linux. On macOS it is the app itself. */
async function makeEntry({ top, data, launch, entry }, node) {
  const { join, dirname } = WINDOWS ? win32 : posix;
  await mkdir(dirname(entry), { recursive: true });
  // With another name first, because half a file would not be ours at the next try.
  const half = `${entry}.${randomUUID()}${WINDOWS ? ".lnk" : ""}`;
  try {
    if (WINDOWS) {
      const { target, words, icon } = shortcut({ node, top });
      await promisify(execFile)(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", SHORTCUT], { windowsHide: true, timeout: 60_000, env: {
        ...process.env, RUNTHROUGH_ENTRY: half, RUNTHROUGH_TARGET: target, RUNTHROUGH_WORDS: words, RUNTHROUGH_ICON: icon, RUNTHROUGH_MARK: MARK } });
    } else await writeFile(half, desktopEntry({ launch, icon: join(data, "app", "assets", "icon-512.png") }));
    await rename(half, entry);
  } catch (error) {
    await rm(half, { force: true }).catch(() => {});
    throw error;
  }
}

/** A problem of the computer in one line. The message of a failed PowerShell has the whole script in it. */
const reasonOf = (error) => {
  if (error instanceof TeamError) return error.message;
  const { cmd, code, stderr = "", message } = error;
  return (cmd ? stderr.trim() || `Windows gave no reason (${code ?? "it took too long"}).` : message).split("\n")[0];
};

/** A person sees a sentence, also when the disk is full or a folder is closed. */
const clearly = (work) => work.catch((error) => { throw error instanceof TeamError ? error : new TeamError(`Runthrough could not do this: ${reasonOf(error)}\nWhen this problem is gone, use the same command again.`); });

/** Only for a folder that has a name of its own and that `takeAway` looked into. Windows can still use a file in it. */
const clear = (folder) => rm(folder, { recursive: true, force: true, maxRetries: 10 })
  .catch(() => console.error(`The computer still uses old files of Runthrough. You can delete this folder later: ${folder}`));

async function remove(places) {
  if (!check(places)) return false;
  await checkInside(places);
  await stopOld(places.data);
  check(places);
  // The entry goes first. If it cannot, the app still works.
  if (places.entry && stateOf(places.entry)) await rm(places.entry).catch((error) => { throw new TeamError(`Runthrough cannot leave your menu: ${reasonOf(error)}\nThe app is still on this computer.`); });
  // Then the folder gets another name. If a file cannot go away yet, the app is still gone, and a new one can come.
  const old = `${places.top}-old-${randomUUID()}`;
  await takeAway(places, old).catch((error) => {
    throw places.entry ? new TeamError(`${reasonOf(error)}\nRunthrough is not in your menu any more. Use the same command again to finish this, or use it without --remove to get the app back.`) : error;
  });
  await clear(old);
  return true;
}

export async function appCommand([word, ...more] = []) {
  if (word === "--start") return start().catch(error => {
    if (error instanceof TeamError) return tell(error.message);
    throw error;
  });
  if (word === "--serve") {
    const { folder, address } = await ownLauncher();
    if (!await serveWindows(folder, { requested: checkAppVersion(folder, address) })) process.exit();
    return;
  }
  if (!(WINDOWS ? win32 : posix).isAbsolute(homedir())) throw new TeamError("Runthrough cannot find your home folder, because HOME is empty or not a full path. Nothing has changed.");
  const places = placesFor(process.platform, process.env, homedir());
  if (word === "--remove" && !more.length) {
    console.log(await clearly(remove(places)) ? "Runthrough is not with your apps any more. Your project is as it was." : "Runthrough is not with your apps. Nothing has changed.");
    return;
  }
  const requested = requestedAddress();
  if (word?.startsWith("-")) throw new TeamError(`Use it like this, with the folder of your project:\n  ${appLine(requested)} plant-pal\n  ${appLine(requested)} --remove`);
  const folder = await projectOf(folderOf(word, ...more), requested);
  const chosen = checkAppVersion(folder, requested);
  await clearly(make(places, folder, chosen));
  let page = await findServer(folder);
  for (const end = Date.now() + 2000; page && Date.now() < end; page = await findServer(folder)) await delay(100); // The server of the app from before needs a moment to stop.
  const where = MAC ? `in ${posix.dirname(places.top)}` : WINDOWS ? "in your Start menu" : "in your list of apps";
  console.log(`Runthrough is now ${where}. It opens this project:\n  ${folder}\n${versionNote(chosen)}\n\nWhen you close its window, it stops 2 minutes later. Your AI does not need the window.\nAgree on a release with your team before updating. For another project, change the last word in this command: ${appLine(chosen)} plant-pal\nTo take it away: ${appLine(chosen)} --remove`);
  if (page) return console.log("\nA page of this project is still open in a terminal. Close it there with Ctrl+C. Then open the app.");
  if (!process.stdout.isTTY || wantsNoWindow()) return;
  if (MAC) run("open", [places.top]);
  else if (WINDOWS) run("explorer.exe", [places.entry]);
  else run(places.launch, []);
}
