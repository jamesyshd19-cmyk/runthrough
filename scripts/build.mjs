// Puts the website and the app in one folder. The links are relative, so it works at any address. Only 404.html counts from the root, because it answers at every address.
import { realpathSync } from "node:fs";
import { access, cp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildBundle } from "./bundle.mjs";

const root = new URL("../", import.meta.url);
const app = ["index.html", "styles.css", "src", "assets"];
const licenses = ["THIRD-PARTY.md", "LICENSE", "licenses"]; // The website gives away parts of other projects, so their licenses go with it.

/** Replaces the folder. Its address must end with "/". */
export async function build(dist = new URL("dist/", root)) {
  for (const file of ["site/index.html", "site/404.html", "site/join/index.html", ...app, ...licenses]) await access(new URL(file, root));
  await rm(dist, { recursive: true, force: true });
  await cp(new URL("site/", root), dist, { recursive: true });
  for (const file of app) {
    await cp(new URL(file, root), new URL("app/" + file, dist), { recursive: true });
  }
  for (const file of licenses) await cp(new URL(file, root), new URL(file, dist), { recursive: true });
  const list = new URL("THIRD-PARTY.md", dist); // The files of the app are one folder deeper here.
  await writeFile(list, (await readFile(list, "utf8")).replaceAll("assets/", "app/assets/").replaceAll("site/vendor/", "vendor/"));
  await preload(new URL("app/", dist));
  await buildBundle(new URL("runthrough.mcpb", dist));
}

/** One script asks for the next one, and each step is a trip over the internet. With this list, the browser gets them all at once. */
async function preload(folder) {
  const page = new URL("index.html", folder), html = await readFile(page, "utf8");
  const scripts = (await readdir(new URL("src/", folder), { recursive: true })).filter((name) => name.endsWith(".js")).map((name) => name.replaceAll("\\", "/")).sort();
  await writeFile(page, html.replace("</head>", `${scripts.map((name) => `  <link rel="modulepreload" href="src/${name}">\n`).join("")}</head>`));
}

if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await build();
  console.log("Built dist/index.html, dist/join/index.html, dist/app/index.html and dist/runthrough.mcpb");
}
