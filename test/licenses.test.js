// The license of each part from another project must go with every copy. THIRD-PARTY.md has the list.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "../scripts/build.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (...path) => readFileSync(join(...path), "utf8");

// The official texts of the projects. A new version of a part can bring a new text: then change the number here too.
const official = {
  "assets/figtree-LICENSE.txt": "140d37233e7f3ce7313798befa9600893bcceaf41a55fa0fa5ad52f7f657a268",
  "licenses/three.txt": "8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc",
  "licenses/model-viewer.txt": "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
};

test("the license texts are the official ones", () => {
  for (const [file, sum] of Object.entries(official)) assert.equal(createHash("sha256").update(read(root, file)).digest("hex"), sum, file);
});

test("the license of Runthrough is the official text, under the line with the copyright", () => {
  const [notice, ...text] = read(root, "LICENSE").split("\n\n");
  assert.match(notice, /^Required Notice: Copyright 2026 James Yoshida \(https:.*\)$/); // Each copy must keep a line that starts like this.
  assert.equal(createHash("sha256").update(text.join("\n\n")).digest("hex"), "67530f8e9adfcc5d2e9d72b804500cebb7472ff84c34a6729a80a2a9be901ee6");
});

test("the list names each font and each file in site/vendor, and its links work", () => {
  const list = read(root, "THIRD-PARTY.md");
  const parts = [...readdirSync(join(root, "assets")).filter((name) => /\.(woff2?|ttf|otf)$/.test(name)).map((name) => `assets/${name}`),
    ...readdirSync(join(root, "site/vendor")).map((name) => `site/vendor/${name}`)];
  for (const part of parts) assert.ok(list.includes(`\`${part}\``), part);
  for (const [, link] of list.matchAll(/\]\((?!https:)([^)]+)\)/g)) assert.ok(existsSync(join(root, link)), link);
});

test("the package, and so the app too, has the font only with its license", () => {
  const { files } = JSON.parse(read(root, "package.json"));
  for (const file of ["assets/", "THIRD-PARTY.md", "licenses/"]) assert.ok(files.includes(file), file);
  assert.ok(!files.some((file) => file.startsWith("site")), "Three.js needs its licenses in the package too");
});

describe("the website", () => {
  let dist;
  before(async () => {
    dist = mkdtempSync(join(tmpdir(), "runthrough-licenses-"));
    await build(pathToFileURL(`${dist}/`));
  });
  after(() => rmSync(dist, { recursive: true, force: true, maxRetries: 5 }));

  test("has the license of each part", () => {
    for (const [, link] of read(dist, "THIRD-PARTY.md").matchAll(/\]\((?!https:)([^)]+)\)/g)) assert.ok(existsSync(join(dist, link)), link);
    for (const file of ["LICENSE", "licenses/three.txt", "licenses/model-viewer.txt"]) assert.equal(read(dist, file), read(root, file), file);
    assert.equal(read(dist, "app/assets/figtree-LICENSE.txt"), read(root, "assets/figtree-LICENSE.txt"));
  });

  test("has the notice inside the Three.js file", () => {
    const [notice] = read(dist, "vendor/three.js").split("*/");
    assert.ok(notice.startsWith("/*!") && notice.includes(read(root, "licenses/three.txt")));
    assert.match(notice, /Copyright 2021 Google LLC\. Apache License, Version 2\.0: see licenses\/model-viewer\.txt/);
  });
});
