// Puts the website and the app in one folder. The links are relative, so it works at any address. Only 404.html counts from the root, because it answers at every address.
import { realpathSync } from "node:fs";
import { access, cp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildBundle } from "./bundle.mjs";

const root = new URL("../", import.meta.url);
const app = ["index.html", "styles.css", "src", "assets"];
const pages = ["index.html", "404.html", "join/index.html"];
const licenses = ["THIRD-PARTY.md", "LICENSE", "licenses"]; // The website gives away parts of other projects, so their licenses go with it.

/** Replaces the folder. Its address must end with "/". */
export async function build(dist = new URL("dist/", root)) {
  for (const file of ["site/marbles.svg", ...pages.map((page) => "site/" + page), ...app, ...licenses]) await access(new URL(file, root));
  await rm(dist, { recursive: true, force: true });
  await cp(new URL("site/", root), dist, { recursive: true });
  for (const file of app) {
    await cp(new URL(file, root), new URL("app/" + file, dist), { recursive: true });
  }
  for (const file of licenses) await cp(new URL(file, root), new URL(file, dist), { recursive: true });
  const list = new URL("THIRD-PARTY.md", dist); // The files of the app are one folder deeper here.
  await writeFile(list, (await readFile(list, "utf8")).replaceAll("assets/", "app/assets/").replaceAll("site/vendor/", "vendor/"));
  await addMarbles(dist);
  await prepareApp(new URL("app/", dist));
  await buildBundle(new URL("runthrough.mcpb", dist));
}

/** Each page of the website has the drawings of the marbles in it, so that they show at once. Their source is one file. */
async function addMarbles(dist) {
  const file = new URL("marbles.svg", dist), marbles = await readFile(file, "utf8");
  for (const page of pages) {
    const address = new URL(page, dist), html = await readFile(address, "utf8");
    await writeFile(address, html.replace("<!-- The marbles of marbles.svg come here. -->", marbles));
  }
  await rm(file);
}

/** What a chat shows next to a link to the app. Only the website needs it. These two need a full address. Change them if the site moves. */
const share = `  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Runthrough">
  <meta property="og:title" content="Runthrough: plan, build and practise with your team">
  <meta property="og:description" content="Plan, build and practise a hackathon project with your team.">
  <meta property="og:url" content="https://runthrough-app.vercel.app/app/">
  <meta property="og:image" content="https://runthrough-app.vercel.app/images/share.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Hack together. Don’t collide. Marbles with faces roll down a track, each in its own lane.">
  <meta name="twitter:card" content="summary_large_image">
`;

/** One script asks for the next one, and each step is a trip over the internet. With this list, the browser gets them all at once. */
async function prepareApp(folder) {
  const page = new URL("index.html", folder), html = await readFile(page, "utf8");
  const scripts = (await readdir(new URL("src/", folder), { recursive: true })).filter((name) => name.endsWith(".js")).map((name) => name.replaceAll("\\", "/")).sort();
  await writeFile(page, html.replace("</head>", `${share}${scripts.map((name) => `  <link rel="modulepreload" href="src/${name}">\n`).join("")}</head>`));
}

if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await build();
  console.log("Built dist/index.html, dist/join/index.html, dist/app/index.html and dist/runthrough.mcpb");
}
