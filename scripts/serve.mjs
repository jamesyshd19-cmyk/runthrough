// A tiny local web server. Browsers block JavaScript modules on file:// pages, so we need one.
// It listens on this computer only (127.0.0.1) and serves only the files the page needs.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const port = Number(process.env.PORT) || 4173;
const allowed = /^\/(index\.html|styles\.css|src\/[a-z]+\.js)$/;
const types = { html: "text/html", css: "text/css", js: "text/javascript" };

createServer(async (request, response) => {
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
}).listen(port, "127.0.0.1", () => console.log(`Runthrough is open at http://127.0.0.1:${port}`));
