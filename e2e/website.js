// The website as "npm run build:site" makes it and as Vercel gives it.
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "../scripts/build.mjs";

let folder;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "runthrough-site-"));
  await build(pathToFileURL(join(folder, "dist") + "/"));
});
after(() => rm(folder, { recursive: true, force: true, maxRetries: 4 }));

const types = { html: "text/html", css: "text/css", js: "text/javascript", png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2", webmanifest: "application/manifest+json" };
const { headers: [{ headers }] } = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
/** The path of each request, in order. */
export const asked = [];

/** The files of the built website, with the same headers. Vercel sends "/join" to "/join/". */
export async function website() {
  const server = createServer(async (request, response) => {
    asked.push(request.url);
    const path = request.url.split("?")[0];
    if (path === "/join") return response.writeHead(308, { Location: "/join/" }).end();
    const file = path.endsWith("/") ? `${path}index.html` : path;
    const body = await readFile(join(folder, "dist", file)).catch(() => null);
    for (const { key, value } of headers) response.setHeader(key, value);
    response.writeHead(body ? 200 : 404, { "Content-Type": `${types[file.split(".").at(-1)]}; charset=utf-8` }).end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
