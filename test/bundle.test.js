import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { fromLink } from "../src/share.js";
import { buildBundle } from "../scripts/bundle.mjs";

const root = new URL("../", import.meta.url);
const sources = ["LICENSE", "scripts/mcp.mjs", "scripts/mcp/links.mjs", "scripts/mcp/server.mjs", "scripts/mcp/tools.mjs",
  "src/assist.js", "src/plan.js", "src/readiness.js", "src/share.js"];

// Read local ZIP headers independently of the central directory used by unzip.
function unpack(zip) {
  const files = new Map();
  let i = 0;
  while (zip.readUInt32LE(i) === 0x04034b50) {
    assert.equal(zip.readUInt16LE(i + 8), 0); // stored
    assert.equal(zip.readUInt16LE(i + 10), 0);
    assert.equal(zip.readUInt16LE(i + 12), 33); // 1980-01-01
    const end = i + 30 + zip.readUInt16LE(i + 26);
    const name = zip.toString("utf8", i + 30, end);
    const start = end + zip.readUInt16LE(i + 28);
    const data = zip.subarray(start, start + zip.readUInt32LE(i + 18));
    if (zlib.crc32) assert.equal(zlib.crc32(data), zip.readUInt32LE(i + 14));
    assert.ok(!files.has(name));
    files.set(name, data);
    i = start + data.length;
  }
  assert.equal(zip.readUInt32LE(i), 0x02014b50);
  assert.deepEqual([...files.keys()], [...sources, "manifest.json", "package.json", "icon.png"].sort());
  return files;
}

test("the Desktop bundle is reproducible and runs from a different folder", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "runthrough test "));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 10 }));
  const path = join(temp, "runthrough.mcpb");
  await buildBundle(path);
  const zip = await readFile(path);
  await buildBundle(path);
  assert.deepEqual(await readFile(path), zip);
  const files = unpack(zip);
  const directory = join(temp, "installed extension");
  for (const [name, data] of files) {
    for (const local of [homedir(), fileURLToPath(root), temp]) assert.ok(!data.includes(local), name);
    if (sources.includes(name)) assert.deepEqual(data, await readFile(new URL(name, root)));
    const target = join(directory, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  await t.test("system unzip checks every entry", (sub) => {
    try {
      execFileSync("unzip", ["-t", "runthrough.mcpb"], { cwd: temp });
    } catch (error) {
      if (error.code === "ENOENT" && process.platform === "win32") return sub.skip("unzip unavailable");
      throw error;
    }
  });

  const pkg = JSON.parse(await readFile(new URL("package.json", root)));
  const manifest = JSON.parse(files.get("manifest.json"));
  assert.deepEqual(JSON.parse(files.get("package.json")), { name: pkg.name, version: pkg.version, type: "module" });
  assert.equal(manifest.manifest_version, "0.4");
  assert.equal(manifest.name, "runthrough");
  assert.equal(manifest.version, pkg.version);
  assert.match(manifest.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  assert.ok(manifest.description.trim());
  assert.equal(manifest.author.name, "James Yoshida");
  assert.deepEqual(manifest.repository, { type: "git", url: "https://github.com/jamesyshd19-cmyk/runthrough" });
  assert.equal(manifest.license, "SEE LICENSE IN LICENSE");
  assert.deepEqual(manifest.compatibility.platforms, ["darwin", "win32", "linux"]);
  assert.equal(manifest.compatibility.runtimes.node, pkg.engines.node);
  assert.equal(files.get(manifest.icon).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(manifest.server.type, "node");
  assert.equal(manifest.server.entry_point, "scripts/mcp.mjs");
  const { command, args } = manifest.server.mcp_config;
  assert.equal(command, "node");
  assert.deepEqual(args, ["${__dirname}/scripts/mcp.mjs"]);
  const draft = {
    runthrough: 1, name: "Sprout", goal: "Water a plant", timeLimitMinutes: 2,
    steps: [{ title: "Water", owner: "Jo", seconds: 90, notes: "Show the pump" }],
    backup: { when: "Pump fails", then: "Play a video" }, questions: [], link: "full",
  };
  const requests = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    { id: 3, method: "tools/call", params: { name: "create_demo_plan", arguments: draft } },
  ];
  const output = execFileSync(command, args.map(arg => arg.replace("${__dirname}", () => directory)), {
    cwd: temp, encoding: "utf8", timeout: 60_000, env: { ...process.env, RUNTHROUGH_URL: "https://runthrough-app.vercel.app/app/" },
    input: requests.map(request => JSON.stringify({ jsonrpc: "2.0", ...request }) + "\n").join(""),
  });
  const [init, list, plan] = output.trim().split("\n").map(line => JSON.parse(line).result);
  assert.deepEqual(init.serverInfo, { name: pkg.name, version: pkg.version });
  assert.deepEqual(manifest.tools.map(tool => tool.name), ["create_demo_plan", "read_demo_plan"]);
  assert.deepEqual(manifest.tools, list.tools.map(({ name, description }) => ({ name, description })));
  assert.equal(plan.isError, false);
  const link = new URL(plan.content[0].text.split("\n").at(-1));
  assert.equal(link.origin + link.pathname, "https://runthrough-app.vercel.app/app/");
  assert.equal(fromLink(link.hash).steps[0].owner, "Jo");
});
