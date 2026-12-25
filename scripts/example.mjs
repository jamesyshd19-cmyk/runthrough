// The page with an example team, for a developer in a new clone. It has no team, no Git and no AI:
// without the address /api/team, the page shows the same example as the website.
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { listen } from "./serve.mjs";

const PORT = 4180; // Not the port of a real team: a browser keeps the saved plans of each port apart.
const root = new URL("../", import.meta.url);
const allowed = /^\/(index\.html|styles\.css|src\/(?:ui\/)?[a-z][a-z0-9-]*\.js|assets\/[a-z][a-z0-9-]*\.(?:woff2|svg|png|webmanifest))$/;
const types = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", svg: "image/svg+xml", png: "image/png", woff2: "font/woff2", webmanifest: "application/manifest+json" };

/** Starts the example on this computer only. If the port is busy, it takes the next free one. */
export async function serveExample(port = PORT) {
  const server = createServer(async (request, response) => {
    const path = request.url.split("?")[0], file = path === "/" ? "/index.html" : path;
    const body = allowed.test(file) ? await readFile(new URL(`.${file}`, root)).catch(() => null) : null;
    if (!body) return response.writeHead(404).end("Not found");
    response.writeHead(200, { "Content-Type": types[file.split(".").pop()], "Cache-Control": "no-store" }).end(body); // A reload shows each change.
  });
  while (!await listen(server, port)) port += 1;
  return { server, url: `http://127.0.0.1:${server.address().port}/#build` };
}

if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const { url } = await serveExample(process.env.PORT ? Number(process.env.PORT) : PORT);
  console.log(`Open the example team at ${url}\nChange a file, then load the page again. Press Ctrl+C to stop.`);
}
