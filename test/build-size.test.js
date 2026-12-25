// The build takes the comments out of the scripts and gives each file an address that the browser can keep.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Script } from "node:vm";
import { COMMENTS, build } from "../scripts/build.mjs";

const scripts = ["src/", "site/", "site/join/"].flatMap((folder) => {
  const from = new URL(`../${folder}`, import.meta.url);
  return readdirSync(from, { recursive: folder === "src/" }).filter((name) => name.endsWith(".js")).map((name) => new URL(name.replaceAll("\\", "/"), from));
});
/** Does the script have correct grammar? Imports and exports do not count here. */
const reads = (text) => {
  try {
    new Script(`async () => {${text.replace(/^import [^;]+;$/gm, "").replace(/^export \{.*$/gm, "").replace(/^export /gm, "")}\n}`);
    return true;
  } catch { return false; }
};

test("each line that the build takes out of a script is a real comment", () => {
  let count = 0;
  for (const file of scripts) {
    const text = readFileSync(file, "utf8");
    assert.ok(reads(text), file.pathname);
    // A "]" in the place of a comment breaks the script. In the place of a line of a text, it does not.
    for (const { 0: comment, index } of text.matchAll(COMMENTS)) {
      count++;
      assert.ok(!reads(`${text.slice(0, index)}]\n${text.slice(index + comment.length)}`), `${file.pathname}: this line is part of a text: ${comment}`);
    }
  }
  assert.ok(count > 100);
  const inText = "const a = `\n// not a comment\n`;\n";
  assert.ok(reads(inText.replace(COMMENTS, "]\n"))); // So the check above finds such a line.
});

describe("the website", () => {
  let dist;
  before(async () => {
    dist = mkdtempSync(join(tmpdir(), "runthrough-size-"));
    await build(pathToFileURL(`${dist}/`));
  });
  after(() => rmSync(dist, { recursive: true, force: true, maxRetries: 5 }));

  test("gives each script and drawing an address with the hash of its content, and Vercel lets the browser keep only those", () => {
    const seen = new Set();
    const check = (name) => {
      const text = readFileSync(join(dist, name), "utf8");
      for (const [, address, , version] of text.matchAll(/(?:href="|src="|from "|import\(")([^":?#]+\.(js|svg))(?:\?v=(\w+))?"/g)) {
        const part = new URL(address, `http://site/${name}`).pathname.slice(1);
        assert.equal(version, createHash("sha256").update(readFileSync(join(dist, part))).digest("hex").slice(0, 12), `${name}: ${address}`);
        if (!seen.has(part)) { seen.add(part); check(part); }
      }
    };
    for (const page of ["index.html", "404.html", "join/index.html", "app/index.html"]) check(page);
    for (const name of ["site.js", "run.js", "vendor/three.js", "join/join.js", "app/src/ais.js", "app/src/app.js"]) assert.ok(seen.has(name), name);
    const { headers } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
    // Without a version in the address, the browser must ask each time. Only the typeface never changes.
    const kept = headers.filter((rule) => rule.headers.some(({ key }) => key === "Cache-Control"));
    assert.deepEqual(kept.map(({ source, has }) => [source, has]), [["/app/assets/figtree.woff2", undefined], ["/(.*)\\.(js|svg)", [{ type: "query", key: "v" }]]]);
    for (const rule of kept) assert.doesNotMatch(rule.headers[0].value, /immutable/); // A wrong copy must not stay for long.
  });

  test("the page to join gets each script early, so no script waits for another one", () => {
    const page = readFileSync(join(dist, "join/index.html"), "utf8"), early = new Set([...page.matchAll(/modulepreload" href="([^"]+)"/g)].map(([, address]) => new URL(address, "http://site/join/").href));
    const check = (address) => {
      const { pathname } = new URL(address);
      for (const [, from] of readFileSync(join(dist, pathname), "utf8").matchAll(/^import .* from "([^"]+)";$/gm)) {
        const part = new URL(from, address).href;
        assert.ok(early.has(part), part);
        check(part);
      }
    };
    check("http://site/join/join.js");
  });
});
