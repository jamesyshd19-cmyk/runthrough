// Puts the website and the app in one folder. The links are relative, so it works at any address. Only 404.html counts from the root, because it answers at every address.
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { access, cp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildBundle } from "./bundle.mjs";

const root = new URL("../", import.meta.url);
const app = ["index.html", "styles.css", "src", "assets"];
const pages = ["index.html", "404.html", "join/index.html"];
const licenses = ["THIRD-PARTY.md", "LICENSE", "NOTICE", "licenses"]; // The website gives away Runthrough and parts of other projects, so their licenses go with it.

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
  await removeComments(dist);
  await fillPages(dist);
  await prepareApp(new URL("app/", dist));
  await addVersions(dist);
  await buildBundle(new URL("runthrough.mcpb", dist));
}

/** Lines of a script that have only a comment. A line inside a text that looks the same would go too, so test/build-size.test.js checks that no script has one. */
export const COMMENTS = /^[ \t]*(?:\/\/.*|\/\*\*(?:[^*]|\*(?!\/))*\*\/[ \t]*)\r?\n/gm;

/** A visitor does not download the lines of our scripts that are only a comment. The files in vendor/ keep their license notices. */
async function removeComments(dist) {
  for (const name of await readdir(dist, { recursive: true })) {
    if (!name.endsWith(".js") || name.startsWith("vendor")) continue;
    const file = new URL(name.replaceAll("\\", "/"), dist);
    await writeFile(file, (await readFile(file, "utf8")).replace(COMMENTS, ""));
  }
}

/**
 * The address of each script and drawing gets a part of the hash of its content. So the browser can keep the file and still gets a new one with a new page.
 * It keeps a file for one day, and after that it asks again in the background (see vercel.json). So a file that came at the moment of a new version cannot stay wrong.
 */
async function addVersions(dist) {
  const versions = new Map();
  const fill = async (file) => {
    let text = await readFile(file, "utf8");
    for (const [, address] of text.matchAll(/(?:href="|src="|from "|import\(")([^":?#]+\.(?:js|svg))"/g)) {
      const part = new URL(address.startsWith("/") ? `.${address}` : address, address.startsWith("/") ? dist : file);
      if (!versions.has(part.href)) versions.set(part.href, await fill(part)); // First the files that it needs, because their versions change its content.
      text = text.replaceAll(`"${address}"`, `"${address}?v=${versions.get(part.href)}"`);
    }
    await writeFile(file, text);
    return createHash("sha256").update(text).digest("hex").slice(0, 12);
  };
  for (const page of [...pages, "app/index.html"]) await fill(new URL(page, dist));
}

/** Each page of the website has the drawings of the marbles and its styles in it, so that it shows with its first file. The drawings come from one file. */
async function fillPages(dist) {
  const file = new URL("marbles.svg", dist), marbles = await readFile(file, "utf8");
  for (const page of pages) {
    const address = new URL(page, dist), html = await readFile(address, "utf8");
    await writeFile(address, await withStyles(html.replace("<!-- The marbles of marbles.svg come here. -->", marbles), address, dist));
  }
  await rm(file);
}

/** The page with its styles inside. Its policy allows exactly these styles, and no others. An address that starts with "/" counts from the root. */
async function withStyles(html, page, root = page) {
  const hashes = [];
  for (const [link, folder, name] of html.matchAll(/<link rel="stylesheet" href="((?:.*\/)?)([^"/]+)">/g)) {
    const file = folder.startsWith("/") ? new URL(`.${folder}${name}`, root) : new URL(folder + name, page);
    const styles = (await readFile(file, "utf8")).replace(/^[ \t]*\/\*(?:[^*]|\*(?!\/))*\*\/[ \t]*\r?\n/gm, "").replaceAll('url("', `url("${folder}`); // The addresses in the styles now count from the page.
    hashes.push(`'sha256-${createHash("sha256").update(styles).digest("base64")}'`);
    html = html.replace(link, () => `<style>${styles}</style>`);
  }
  return html.replace("style-src 'self'", `style-src ${hashes.join(" ")}`);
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

/** The browser can open the app before the person does. Then the app waits, so that it starts with the newest plan of this browser. */
const WAIT = 'if (document.prerendering) await new Promise((start) => { document.addEventListener("prerenderingchange", start, { once: true }); });\n';

/** The first visit needs few files: the styles go inside the page, and all scripts into one file. A computer of a team gets the files as they are. */
async function prepareApp(folder) {
  const page = new URL("index.html", folder), start = new URL("src/app.js", folder);
  await writeFile(page, (await withStyles(await readFile(page, "utf8"), page)).replace("</head>", `${share}</head>`));

  // Each script becomes a function that gives back its exports, after the scripts that it needs. So two scripts can use the same name.
  const names = new Map(), parts = [WAIT];
  const add = async (file) => {
    if (names.has(file.href)) {
      if (!names.get(file.href)) throw new Error(`${file} needs itself, through its imports.`);
      return;
    }
    names.set(file.href, "");
    const text = await readFile(file, "utf8"), imports = /^import \{ (.+) \} from "(\..+)";$/gm;
    for (const [, , from] of text.matchAll(imports)) await add(new URL(from, file));
    const exported = [];
    const body = text.replace(imports, (_, list, from) => `const { ${list.replaceAll(" as ", ": ")} } = ${names.get(new URL(from, file).href)};`)
      .replace(/^export (?:\{ ([\w$]+) \};|(?=(?:async function|function|const|class) ([\w$]+)))/gm, (_, one, other) => { exported.push(one ?? other); return ""; });
    if (/^\s*(?:import|export)\b/m.test(body)) throw new Error(`${file} has an import or export that prepareApp does not know.`);
    const name = `part${parts.length}`;
    names.set(file.href, name);
    parts.push(`const ${name} = await (async () => {\n${body}\nreturn { ${exported.join(", ")} };\n})();\n`);
  };
  await add(start);
  await writeFile(start, parts.join(""));
}

if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await build();
  console.log("Built dist/index.html, dist/join/index.html, dist/app/index.html and dist/runthrough.mcpb");
}
