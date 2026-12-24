// A tiny local web server. Browsers block JavaScript modules on file:// pages, so we need one.
// It listens on this computer only (127.0.0.1) and serves only the files the page needs.
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const FIRST_PORT = 4173;
const root = new URL("../", import.meta.url);
const allowed = /^\/(index\.html|styles\.css|src\/(?:ui\/)?[a-z][a-z0-9-]*\.js)$/;
const types = { html: "text/html", css: "text/css", js: "text/javascript" };

async function serveFile(request, response) {
  const path = request.url.split("?")[0];
  const file = path === "/" ? "/index.html" : path;
  if (!allowed.test(file)) {
    response.writeHead(404).end("Not found");
    return;
  }
  try {
    const body = await readFile(fileURLToPath(new URL(`.${file}`, root)));
    const type = types[file.split(".").pop()];
    response.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" }).end(body);
  } catch {
    response.writeHead(404).end("Not found");
  }
}

// Tests ask the OS for a free port by passing 0.
export async function serve(port = 0) {
  const server = createServer(serveFile);
  while (true) {
    try {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      return { server, url: `http://127.0.0.1:${server.address().port}/` };
    } catch (error) {
      if (error.code !== "EADDRINUSE" || port >= 65535) throw error;
      console.warn(`Port ${port} is busy. Trying ${port + 1}.`);
      port++;
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wanted = Number(process.env.PORT ?? FIRST_PORT);
  const { url } = await serve(wanted);
  console.log(`Open Runthrough at ${url}`);
  if (!url.includes(`:${wanted}/`)) {
    // A browser keeps separate storage for each address, so saved plans can seem to be gone.
    console.log(`Plans that you saved at port ${wanted} do not show here. To see them, close the program that uses that port and start again.`);
  }
  const env = process.env;
  if (process.stdout.isTTY && env.npm_lifecycle_event === "start" &&
      !env.NO_OPEN && !env.CI && !env.NODE_TEST_CONTEXT && env.NODE_ENV !== "test") {
    const command = { darwin: "open", win32: "explorer.exe" }[process.platform] ?? "xdg-open";
    const browser = spawn(command, [url], { stdio: "ignore" });
    browser.on("error", () => console.warn("Open the address above in your browser."));
    browser.unref();
  }
}
