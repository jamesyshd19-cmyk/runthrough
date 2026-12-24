// Keep the site's relative links intact, even under a GitHub Pages project path.
import { access, cp, rm } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
const app = ["index.html", "styles.css", "src"];
for (const file of ["site/index.html", ...app]) await access(new URL(file, root));

await rm(dist, { recursive: true, force: true });
await cp(new URL("site/", root), dist, { recursive: true });
for (const file of app) {
  await cp(new URL(file, root), new URL("app/" + file, dist), { recursive: true });
}
console.log("Built dist/index.html and dist/app/index.html");
