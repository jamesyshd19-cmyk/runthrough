// Puts the website and the app in one folder. All links are relative, so it works at any address.
import { realpathSync } from "node:fs";
import { access, cp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildBundle } from "./bundle.mjs";

const root = new URL("../", import.meta.url);
const app = ["index.html", "styles.css", "src", "assets"];

/** Replaces the folder. Its address must end with "/". */
export async function build(dist = new URL("dist/", root)) {
  for (const file of ["site/index.html", "site/join/index.html", ...app]) await access(new URL(file, root));
  await rm(dist, { recursive: true, force: true });
  await cp(new URL("site/", root), dist, { recursive: true });
  for (const file of app) {
    await cp(new URL(file, root), new URL("app/" + file, dist), { recursive: true });
  }
  await buildBundle(new URL("runthrough.mcpb", dist));
}

if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await build();
  console.log("Built dist/index.html, dist/join/index.html, dist/app/index.html and dist/runthrough.mcpb");
}
