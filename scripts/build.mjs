// Puts the website and the app in one folder. All links are relative, so it works at any address.
import { access, cp, rm } from "node:fs/promises";
import { buildBundle } from "./bundle.mjs";

const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
const app = ["index.html", "styles.css", "src"];
for (const file of ["site/index.html", ...app]) await access(new URL(file, root));

await rm(dist, { recursive: true, force: true });
await cp(new URL("site/", root), dist, { recursive: true });
for (const file of app) {
  await cp(new URL(file, root), new URL("app/" + file, dist), { recursive: true });
}
await buildBundle();
console.log("Built dist/index.html, dist/app/index.html and dist/runthrough.mcpb");
