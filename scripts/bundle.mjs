// Build a self-contained Claude Desktop extension. Only these files leave the checkout.
import { realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { tools } from "./mcp/tools.mjs";

const root = new URL("../", import.meta.url);
const entry = "scripts/mcp.mjs";
const sources = ["LICENSE", entry, "scripts/mcp/links.mjs", "scripts/mcp/server.mjs", "scripts/mcp/tools.mjs",
  "src/assist.js", "src/plan.js", "src/readiness.js", "src/share.js"];
const repository = "https://github.com/jamesyshd19-cmyk/runthrough";
const guide = repository + "/blob/main/docs/connect-your-ai.md";
const json = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

// ZIP and PNG use the same CRC. Node 22.0 and 22.1 lack zlib.crc32.
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// The same two rectangles as the app icon. PNG uses big-endian chunk lengths and CRCs.
function icon() {
  function chunk(kind, payload) {
    const bytes = Buffer.alloc(payload.length + 12);
    bytes.writeUInt32BE(payload.length);
    bytes.write(kind, 4);
    payload.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(64);
  header.writeUInt32BE(64, 4);
  header[8] = 8;
  header[9] = 2; // RGB
  const stride = 1 + 64 * 3;
  const pixels = Buffer.alloc(64 * stride);
  for (let y = 0; y < 64; y++) {
    pixels.fill(y < 28 ? "14201b" : "2447d8", y * stride + 1, (y + 1) * stride, "hex");
  }
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

// Small ZIP32 archive. Store each file verbatim with a fixed DOS timestamp.
function zip(files) {
  const records = [];
  const directory = [];
  let offset = 0;
  for (const name of Object.keys(files).sort()) {
    const data = files[name];
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(33, 12); // 1980-01-01 00:00
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.write(name, 30, "ascii");
    records.push(local, data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30); // version through extra field length
    central.writeUInt32LE(offset, 42);
    central.write(name, 46, "ascii");
    directory.push(central);
    offset += local.length + data.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, index, end]);
}

export async function buildBundle(output = new URL("dist/runthrough.mcpb", root)) {
  const { name, version, type, license, engines } = JSON.parse(await readFile(new URL("package.json", root)));
  const manifest = {
    manifest_version: "0.4", name, version, display_name: "Runthrough",
    description: "Plan a hackathon demo, check the timing and open a draft to practise.",
    long_description: "The tools work on this computer. Your assistant sees tool results. Anyone with a full plan link can read the speaker notes. Leave out secrets.",
    author: { name: "Runthrough contributors" },
    repository: { type: "git", url: repository }, license, icon: "icon.png",
    homepage: "https://runthrough-app.vercel.app/", documentation: guide,
    privacy_policies: [guide + "#what-stays-private"],
    server: {
      type: "node", entry_point: entry,
      mcp_config: { command: "node", args: ["${__dirname}/" + entry] },
    },
    tools: tools.map(({ name, description }) => ({ name, description })),
    compatibility: { platforms: ["darwin", "win32", "linux"], runtimes: { node: engines.node } },
  };
  const files = {
    "manifest.json": json(manifest), "package.json": json({ name, version, type }), "icon.png": icon(),
  };
  for (const path of sources) files[path] = await readFile(new URL(path, root));
  await writeFile(output, zip(files));
}

if (realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await mkdir(new URL("dist/", root), { recursive: true });
  await buildBundle();
}
