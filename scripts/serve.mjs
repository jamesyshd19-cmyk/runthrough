// A tiny local web server. Browsers block JavaScript modules on file:// pages, so we need one.
// It listens on this computer only (127.0.0.1) and serves only the files the page needs.
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TeamError } from "../src/team.js";
import { versionNote } from "../src/invite.js";
import { RELEASE, teamVersion } from "./team/connect.mjs";
import { isPublic } from "./team/github.mjs";
import { pageActions } from "./team/page-actions.mjs";
import { openSession } from "./team/session.mjs";

/** The first address to try. `PORT` can choose a different one. */
export function firstPort() {
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TeamError(`PORT is "${process.env.PORT}". Use a number from 1024 to 65535.`);
  return port;
}

/** The folder of a project, as the person writes it in a command. So npx can start outside of it, where no file of a teammate has a say in what runs. */
export function folderOf(name = ".", ...more) {
  if (more.length) throw new TeamError(`Write only one folder. A name with a space needs quotation marks: "${[name, ...more].join(" ")}"`);
  const folder = resolve(name);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new TeamError(`There is no folder ${folder}. Write the name of your project's folder, or go to the place where it is.`);
  return realpathSync.native(folder);
}
const root = new URL("../", import.meta.url);
const allowed = /^\/(index\.html|styles\.css|src\/(?:ui\/)?[a-z][a-z0-9-]*\.js|assets\/[a-z][a-z0-9-]*\.(?:woff2|svg|png|webmanifest))$/;
const TEXT = "; charset=utf-8";
const types = {
  html: `text/html${TEXT}`, css: `text/css${TEXT}`, js: `text/javascript${TEXT}`, svg: `image/svg+xml${TEXT}`,
  webmanifest: `application/manifest+json${TEXT}`, png: "image/png", woff2: "font/woff2",
};

/** No other website may show this page inside its own, where a person could press a button without knowing it. */
const ALONE = { "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff" };

/** The page may ask for the team only here. The public website has no such address and no such permission. */
const forTeams = (html, project, head) => html
  .replace("default-src 'none';", "default-src 'none'; connect-src 'self';")
  .replace("</title>", '</title>\n  <meta name="runthrough-team" content="' + project + '">' + head);

async function serveFile(path, response, project, head) {
  const file = path === "/" ? "/index.html" : path;
  if (!allowed.test(file)) {
    response.writeHead(404).end("Not found");
    return;
  }
  try {
    let body = await readFile(fileURLToPath(new URL(`.${file}`, root)));
    if (file === "/index.html") body = forTeams(String(body), project, head);
    response.writeHead(200, { "Content-Type": types[file.split(".").pop()], "Cache-Control": "no-store", ...ALONE }).end(body);
  } catch {
    response.writeHead(404).end("Not found");
  }
}

async function readBody(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > 64 * 1024) throw new TeamError("This is too long.");
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts)); } catch { throw new TeamError("Runthrough cannot read this request."); }
}

/** Remembers for one minute if a repository is public. The board never waits for GitHub here, so the first answer is `null`. */
export function openLook(ask = isPublic, now = Date.now) {
  let last = { repository: "", at: 0, answer: null };
  return (repository) => {
    if (!repository) return null;
    if (repository !== last.repository || now() - last.at > 60_000) {
      const look = last = { repository, at: now(), answer: repository === last.repository ? last.answer : null };
      ask(repository).then((answer) => { look.answer = answer; });
    }
    return last.answer;
  };
}

/**
 * The team's project for the page. The page may do what a person decides; tasks start and finish in the assistant.
 * `prepare` looks at GitHub before the browser asks. The page still reads the newest project for each answer. It only finds the look at the branches ready.
 */
function serveTeam(folder, project, version) {
  // Keep the draft key stable across upgrades. Only requests from this window also identify its release and project pin.
  const versionKey = createHash("sha256").update(JSON.stringify([RELEASE, version])).digest("hex").slice(0, 32);
  let session;
  const prepare = () => { (session ??= openSession(folder, version)).view().catch(() => {}); }; // The page asks again, and then it hears the reason.
  const look = openLook(process.env.NODE_TEST_CONTEXT ? async () => null : isPublic); // A test asks nobody on the internet.
  const { serverId, run, check } = pageActions();
  const withLook = (view) => ({ ok: true, ...view, serverId, isPublic: look(view.repository) });
  const allowedActions = ["join", "say", "hand", "release", "reopen", "remove", "due"];
  async function answer(request, response) {
    const send = (status, value) => response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(value));
    const [path, words] = request.url.split("?");
    const isWork = path === "/api/work", query = new URLSearchParams(words);
    if (!["GET", isWork ? "GET" : "POST"].includes(request.method)) return send(405, { ok: false, problem: "Use GET or POST." });
    // This address can belong to another project now, and an old window can still be open. A change must always say its project.
    const asked = request.headers["x-runthrough-project"] ?? (request.method === "POST" ? "" : project);
    if (asked !== project && asked !== project + "." + versionKey) {
      if (asked.startsWith(project + ".")) return send(200, { ok: false, code: "VERSION_CHANGED", problem: "This window uses another version of Runthrough. Copy your drafts and reopen the board with the team's release." });
      return send(409, { ok: false, problem: "This window is from another project. Close it, and open Runthrough again." });
    }
    try {
      session ??= openSession(folder, version);
      if (request.method === "GET") session.checkVersion();
      // Apart from the board, so that a slow look at the files of a person never holds it up.
      if (request.method === "GET" && isWork) return send(200, { ok: true, ...await session.work(query.get("task")) });
      if (request.method === "GET") {
        // Look up the receipt first. The board must be at least as new as the change it confirms.
        const receipt = check(request.headers["x-runthrough-check"]);
        const board = withLook(await session.view(undefined, { maxAge: query.has("now") ? 0 : 20_000 }));
        session.checkVersion(); // Fetching from Git can take long enough for the settings to change.
        return send(200, { ...board, ...receipt });
      }
      // Another website can make a browser send a simple request to this address, but not with this header.
      if (request.headers["x-runthrough"] !== "1" || !/^application\/json\b/.test(request.headers["content-type"] ?? "")) return send(403, { ok: false, problem: "Only the Runthrough page can do this." });
      const { do: action, ...values } = await readBody(request) ?? {};
      if (!allowedActions.includes(action)) throw new TeamError("The page cannot do this. Ask your AI.");
      session.checkVersion();
      const id = request.headers["x-runthrough-action"], server = request.headers["x-runthrough-server"];
      const retry = request.headers["x-runthrough-retry"] === "1";
      // The page chooses exact names. Keep the original request for receipt checks, even after the team changes.
      const choice = ["hand", "say", "due"].includes(action) ? { ...values, fromPage: true } : values;
      const team = await run({ id, server, retry }, { do: action, ...values }, () => session.act(action, choice));
      // Git already has the change. If the next read fails, asking the person to try again can send a message twice.
      let board;
      try {
        // A message changes no branch, so a look of a moment ago is still good for the board after it.
        board = withLook(await session.view(team, { maxAge: team && action === "say" ? 20_000 : 0 }));
      } catch (error) {
        if (!(error instanceof TeamError)) console.error(error);
        // Older windows treat every ok answer as a full board. Show them the confirmation in their message area.
        return send(200, { ok: Boolean(id), saved: true, stale: true, problem: "Saved. Runthrough could not refresh the board. Do not send this change again." });
      }
      return send(200, board);
    } catch (error) {
      if (!(error instanceof TeamError)) console.error(error);
      if (!(error instanceof TeamError)) return send(200, { ok: false, problem: "Runthrough could not do this. Look at the terminal." });
      return send(200, { ok: false, problem: error.message, ...(error.code && { code: error.code }) });
    }
  }
  return { answer, prepare, versionKey };
}

/** Two servers of the same project give the same words. They do not say where the folder is. */
export const projectKey = (folder) => createHash("sha256").update(realpathSync.native(folder)).digest("hex").slice(0, 32);

/** The server for one project. `more` has answers for other addresses, and `head` adds lines to the page. */
export function createPage(folder, options) {
  return pageFor(folder, options).server;
}

function pageFor(folder, { more = {}, head = "", requested: request } = {}) {
  // A project tag can guide future commands. It does not identify the code that a bare command started.
  const version = teamVersion(folder, request), { requested, address, personal } = version;
  const project = projectKey(folder), { answer: team, prepare, versionKey } = serveTeam(folder, project, version);
  head += `\n  <meta name="runthrough-version" content="${versionKey}">`;
  head += `\n  <meta name="runthrough-address" content="${address}">`;
  if (personal) head += '\n  <meta name="runthrough-personal" content="true">';
  const answers = {
    "/api/team": team, "/api/work": team,
    "/api/app": (request, response) => response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ project, requested, address, release: RELEASE })),
    ...more,
  };
  const server = createServer((request, response) => {
    // Only this address. A foreign name that points to this computer must not read the team's plan.
    const own = request.socket.localPort; // The server itself has no address any more while it stops.
    if (![`127.0.0.1:${own}`, `localhost:${own}`].includes(request.headers.host)) return response.writeHead(403).end("Forbidden");
    const path = request.url.split("?")[0];
    if (!Object.hasOwn(answers, path)) return serveFile(path, response, project, head);
    // Each browser of today says where a request comes from. Another website could not read the answer, but it could keep Git busy, and this server running.
    if (["cross-site", "same-site"].includes(request.headers["sec-fetch-site"])) return response.writeHead(403).end("Forbidden");
    return answers[path](request, response);
  });
  server.once("listening", prepare); // Not sooner: a second server of the same project finds no port and goes away.
  return { server, address, requested };
}

/** False when a different program has this port. */
export async function listen(server, port) {
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    return true;
  } catch (error) {
    // Windows keeps some ports for itself, and then the answer is EACCES.
    const isTaken = error.code === "EADDRINUSE" || (error.code === "EACCES" && port >= 1024);
    if (error.code === "EACCES" && !isTaken) throw new TeamError(`This computer does not let you use the port ${port}. Use a number from 1024 to 65535.`);
    if (!isTaken || port >= 65535) throw error;
    return false;
  }
}

// Tests ask the OS for a free port by passing 0.
export async function serve(port = 0, folder = process.cwd(), requested) {
  const page = pageFor(folder, { requested }), { server } = page;
  while (!await listen(server, port)) {
    console.warn(`Port ${port} is busy. Trying ${port + 1}.`);
    port++;
  }
  return { ...page, url: `http://127.0.0.1:${server.address().port}/` };
}

/** Tests and other programs do not want a window. */
export const wantsNoWindow = (env = process.env) => Boolean(env.NO_OPEN || env.CI || env.NODE_TEST_CONTEXT || env.NODE_ENV === "test");

/** Starts the app for this folder. `show` also opens the browser. */
export async function open({ show = false, folder, requested } = {}) {
  for (const out of [process.stdout, process.stderr]) out.on("error", () => {}); // Nobody reads the words any more, for example another program that started this one. The page goes on.
  const wanted = firstPort();
  const { url, address, requested: started } = await serve(wanted, folder, requested);
  console.log(`Open Runthrough at ${url}\nKeep this window open, because the page stops with it. Your AI does not need the page.\n${versionNote(started)}`);
  if (address !== started) console.log(`The project specifies ${address}. Reopen with the team's tagged command before making changes.`);
  if (!url.includes(`:${wanted}/`)) {
    // A browser keeps separate storage for each address, so saved plans can seem to be gone.
    console.log(`Plans that you saved at port ${wanted} do not show here. To see them, close the program that uses that port and start again.`);
  }
  if (!show || !process.stdout.isTTY || wantsNoWindow()) return;
  // Windows looks for a program in the current folder first, and that can be the repository of a stranger.
  const command = { darwin: "open", win32: join(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe") }[process.platform] ?? "xdg-open";
  const browser = spawn(command, [url], { cwd: homedir(), stdio: "ignore" });
  const failed = () => console.warn("No browser started. Open the address above in your browser.");
  browser.on("error", failed);
  browser.on("exit", (code) => { if (code && process.platform !== "win32") failed(); }); // On Windows, the code is 1 also when the browser opens.
  browser.unref();
}

// Node gives the real path of this file, but the path in the command can go through a link.
if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) await open();
