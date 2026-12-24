// A tiny local web server. Browsers block JavaScript modules on file:// pages, so we need one.
// It listens on this computer only (127.0.0.1) and serves only the files the page needs.
import { once } from "node:events";
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { TeamError } from "../src/team.js";
import { openSession } from "./team/session.mjs";

const FIRST_PORT = 4173;
const root = new URL("../", import.meta.url);
const allowed = /^\/(index\.html|styles\.css|src\/(?:ui\/)?[a-z][a-z0-9-]*\.js)$/;
const types = { html: "text/html", css: "text/css", js: "text/javascript" };

/** No other website may show this page inside its own, where a person could press a button without knowing it. */
const ALONE = { "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff" };

/** The page may ask for the team only here. The public website has no such address and no such permission. */
const forTeams = (html) => html
  .replace("default-src 'none';", "default-src 'none'; connect-src 'self';")
  .replace("</title>", '</title>\n  <meta name="runthrough-team" content="on">');

async function serveFile(request, response) {
  const path = request.url.split("?")[0];
  const file = path === "/" ? "/index.html" : path;
  if (!allowed.test(file)) {
    response.writeHead(404).end("Not found");
    return;
  }
  try {
    let body = await readFile(fileURLToPath(new URL(`.${file}`, root)));
    if (file === "/index.html") body = forTeams(String(body));
    const type = types[file.split(".").pop()];
    response.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store", ...ALONE }).end(body);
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

/** The team's project for the page. The page may do what a person decides; tasks start and finish in the assistant. */
function serveTeam(folder) {
  let session;
  const pageActions = ["join", "say", "hand", "release", "reopen", "remove"];
  return async function answer(request, response) {
    const send = (status, value) => response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(value));
    const [path, words] = request.url.split("?");
    const isWork = path === "/api/work", query = new URLSearchParams(words);
    try {
      session ??= openSession(folder);
      // Apart from the board, so that a slow look at the files of a person never holds it up.
      if (request.method === "GET" && isWork) return send(200, { ok: true, ...await session.work(query.get("task")) });
      if (request.method === "GET") return send(200, { ok: true, ...await session.view(undefined, { maxAge: 20_000 }) });
      if (request.method !== "POST" || isWork) return send(405, { ok: false, problem: "Use GET or POST." });
      // Another website can make a browser send a simple request to this address, but not with this header.
      if (request.headers["x-runthrough"] !== "1" || !/^application\/json\b/.test(request.headers["content-type"] ?? "")) return send(403, { ok: false, problem: "Only the Runthrough page can do this." });
      const { do: action, ...values } = await readBody(request) ?? {};
      if (!pageActions.includes(action)) throw new TeamError("The page cannot do this. Ask your assistant.");
      return send(200, { ok: true, ...await session.view(await session.act(action, values)) });
    } catch (error) {
      if (!(error instanceof TeamError)) console.error(error);
      if (!(error instanceof TeamError)) return send(200, { ok: false, problem: "Runthrough could not do this. Look at the terminal." });
      return send(200, { ok: false, problem: error.message, ...(error.code && { code: error.code }) });
    }
  };
}

// Tests ask the OS for a free port by passing 0.
export async function serve(port = 0, folder = process.cwd()) {
  const answerTeam = serveTeam(folder);
  const server = createServer((request, response) => {
    // Only this address. A foreign name that points to this computer must not read the team's plan.
    const own = request.socket.localPort; // The server itself has no address any more while it stops.
    if (![`127.0.0.1:${own}`, `localhost:${own}`].includes(request.headers.host)) return response.writeHead(403).end("Forbidden");
    return ["/api/team", "/api/work"].includes(request.url.split("?")[0]) ? answerTeam(request, response) : serveFile(request, response);
  });
  while (true) {
    try {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      return { server, url: `http://127.0.0.1:${server.address().port}/` };
    } catch (error) {
      // Windows keeps some ports for itself, and then the answer is EACCES.
      const isTaken = error.code === "EADDRINUSE" || (error.code === "EACCES" && port >= 1024);
      if (!isTaken || port >= 65535) throw error;
      console.warn(`Port ${port} is busy. Trying ${port + 1}.`);
      port++;
    }
  }
}

/** Starts the app in this folder. `show` also opens the browser. */
export async function open({ show = false } = {}) {
  const wanted = Number(process.env.PORT ?? FIRST_PORT);
  const { url } = await serve(wanted);
  console.log(`Open Runthrough at ${url}`);
  if (!url.includes(`:${wanted}/`)) {
    // A browser keeps separate storage for each address, so saved plans can seem to be gone.
    console.log(`Plans that you saved at port ${wanted} do not show here. To see them, close the program that uses that port and start again.`);
  }
  const env = process.env;
  if (!show || !process.stdout.isTTY || env.NO_OPEN || env.CI || env.NODE_TEST_CONTEXT || env.NODE_ENV === "test") return;
  const command = { darwin: "open", win32: "explorer.exe" }[process.platform] ?? "xdg-open";
  const browser = spawn(command, [url], { stdio: "ignore" });
  browser.on("error", () => console.warn("Open the address above in your browser."));
  browser.unref();
}

// Node gives the real path of this file, but the path in the command can go through a link.
if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) await open({ show: process.env.npm_lifecycle_event === "start" });
