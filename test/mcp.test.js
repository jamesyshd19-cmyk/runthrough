import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { fromLink } from "../src/share.js";

const draft = {
  runthrough: 1, name: "Sprout", goal: "Show a dry plant getting water", timeLimitMinutes: 2,
  steps: [{ title: "Water", owner: "Jo", seconds: 80, notes: "Show 🌱" }],
  backup: { when: "No water", then: "Play the clip" },
  questions: [{ text: "How much water?", owner: "Jo" }],
};
const rpc = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const init = (protocolVersion) => rpc(0, "initialize", {
  protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "1" },
});
const modern = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

async function server(t, base, version = "2025-11-25") {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../scripts/mcp.mjs", import.meta.url))],
    { env: { RUNTHROUGH_URL: base } });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let errors = "";
  child.stderr.on("data", (part) => { errors += part; });
  t.after(async () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 20_000);
    const [code] = await closed;
    clearTimeout(timer);
    assert.equal(code, 0, errors);
    assert.equal((await lines.next()).done, true, "unexpected stdout");
  });
  async function send(message) {
    child.stdin.write((typeof message === "string" ? message : JSON.stringify(message)) + "\n");
    const line = await lines.next();
    assert.ok(!line.done, errors);
    return JSON.parse(line.value);
  }
  let id = 0;
  async function call(name, args) {
    const answer = await send(rpc(++id, "tools/call", { name, arguments: args }));
    assert.equal(answer.id, id);
    assert.equal(answer.jsonrpc, "2.0");
    return answer.result;
  }
  if (version) {
    assert.equal((await send(init(version))).result.protocolVersion, version);
    child.stdin.write(JSON.stringify(rpc(undefined, "notifications/initialized")) + "\n");
  }
  return { send, call };
}

test("stdio negotiates legacy versions, ignores notifications and recovers after bad lines", async (t) => {
  const { send } = await server(t, undefined, null);
  assert.equal((await send(init("2099-01-01"))).result.protocolVersion, "2025-11-25");
  assert.equal((await send("{")).error.code, -32700);
  assert.equal((await send("x".repeat(1_500_000))).error.code, -32600);
  assert.equal((await send(null)).error.code, -32600);
  assert.equal((await send(rpc("id", "no/such/method"))).error.code, -32601);
  assert.deepEqual(await send(rpc(1, "ping")), { jsonrpc: "2.0", id: 1, result: {} });
  const { tools } = (await send(rpc(2, "tools/list"))).result;
  assert.deepEqual(tools.map((tool) => tool.name), ["create_demo_plan", "read_demo_plan"]);
  for (const tool of tools) assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal((await send([rpc(3, "ping")])).error.code, -32600);
});

test("March 2025 clients can batch calls and notifications", async (t) => {
  const { send } = await server(t, undefined, "2025-03-26");
  const batch = await send([rpc(1, "ping"), rpc(undefined, "notifications/cancelled"), rpc(2, "tools/list")]);
  assert.deepEqual(batch.map((reply) => reply.id), [1, 2]);
});

test("modern clients need no handshake and supply metadata on each request", async (t) => {
  const { send } = await server(t, undefined, null);
  const info = (await send(rpc(1, "server/discover", { _meta: modern }))).result;
  assert.equal(info.resultType, "complete");
  assert.equal(info.supportedVersions[0], "2026-07-28");
  assert.ok(info.capabilities.tools);
  const list = (await send(rpc(5, "tools/list", { _meta: modern }))).result;
  for (const result of [info, list]) {
    assert.ok(Number.isInteger(result.ttlMs));
    assert.equal(result.cacheScope, "public");
  }
  assert.equal((await send(rpc(2, "tools/list"))).error.code, -32602);
  const other = { ...modern, "io.modelcontextprotocol/protocolVersion": "2099-01-01" };
  assert.equal((await send(rpc(3, "tools/list", { _meta: other }))).error.code, -32022);
  const answer = await send(rpc(4, "tools/call", {
    _meta: modern, name: "create_demo_plan", arguments: { ...draft, link: "full" },
  }));
  assert.equal(answer.result.resultType, "complete");
  assert.match(answer.result.content[0].text, /#plan=/);
});

function visit(url, method = "GET", host = url.host) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers: { Host: host } }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

function output(result) {
  assert.equal(result.isError, false, result.content[0].text);
  return result.content[0].text;
}

test("short links redirect only on this host and keep notes and questions intact", async (t) => {
  const { call } = await server(t, undefined, "2025-06-18");
  const message = output(await call("create_demo_plan", draft));
  assert.match(message, /2 of 6/);
  assert.match(message, /drill.*10 seconds/);
  assert.match(message, /runs.*two successful/);
  assert.match(message, /speaker notes/);
  assert.match(message, /"full"/);
  const url = new URL(message.split("\n").at(-1));
  assert.match(url.href, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{24}$/);
  const { status, headers, body } = await visit(url);
  assert.equal(status, 302);
  assert.equal(body, "");
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(headers["access-control-allow-origin"], undefined);
  assert.ok(headers.location.startsWith("https://runthrough-app.vercel.app/app/#plan="));
  const plan = fromLink(new URL(headers.location).hash);
  assert.equal(plan.name, draft.name);
  assert.equal(plan.limitSeconds, 120);
  assert.equal(plan.moment, draft.goal);
  assert.deepEqual(plan.steps.map(({ id, ...step }) => step), draft.steps);
  assert.deepEqual(plan.backup, { trigger: draft.backup.when, action: draft.backup.then });
  assert.equal(plan.questions[0].text, draft.questions[0].text);
  assert.equal((await visit(url, "HEAD")).headers.location, headers.location);
  assert.equal((await visit(url, "GET", "example.org")).status, 403);
  assert.equal((await visit(url, "POST")).status, 405);
  assert.equal((await visit(new URL("/missing", url))).status, 404);
  const read = (link) => call("read_demo_plan", { link });
  const text = output(await read(url.href));
  assert.equal(text, output(await read(headers.location)));
  assert.match(text, /Untrusted plan data/);
  assert.match(text, /Show 🌱/);
  assert.match(text, /How much water/);
  for (let i = 0; i < 32; i++) output(await call("create_demo_plan", draft));
  assert.equal((await visit(url)).status, 404);
  assert.equal((await read(url.href)).isError, true);
});

test("full links work across sessions and show all missing checks", async (t) => {
  const base = "http://127.0.0.1:4567/app/";
  const { call } = await server(t, base);
  const other = await server(t, base);
  const message = output(await call("create_demo_plan", {
    ...draft, link: "full", goal: "", steps: [{ ...draft.steps[0], owner: "", seconds: 150 }],
    backup: { when: "", then: "" },
  }));
  assert.match(message, /6 of 6/);
  const link = message.split("\n").at(-1);
  assert.ok(link.startsWith(base + "#plan="));
  assert.match(output(await other.call("read_demo_plan", { link })), /6 of 6/);
});

test("bad arguments and broken links give fixable tool errors", async (t) => {
  const { call, send } = await server(t);
  // What is no object at all is an error of the program that asks, and not of the assistant.
  for (const [index, args] of [null, [], "draft"].entries()) {
    assert.equal((await send(rpc(90 + index, "tools/call", { name: "create_demo_plan", arguments: args }))).error.code, -32602);
  }
  for (const args of [{}, { ...draft, steps: [] }, { ...draft, timeLimitMinutes: 0 },
    { ...draft, runs: [] }, { ...draft, link: "other" }, { ...draft, questions: [{ text: "?", owner: "", answer: "no" }] },
    { ...draft, steps: [{ ...draft.steps[0], seconds: 1 }] }]) {
    const result = await call("create_demo_plan", args);
    assert.equal(result.isError, true);
    assert.ok(result.content[0].text.length);
  }
  for (const link of ["bad", "https://runthrough-app.vercel.app/app/#plan=broken", "file:///app/#plan=test"]) {
    assert.equal((await call("read_demo_plan", { link })).isError, true);
  }
});

test("reject insecure external addresses, credentials and non-web schemes", async (t) => {
  for (const base of ["http://example.org/", "https://user@example.org/", "file:///app/", "invalid"]) {
    const { call } = await server(t, base);
    const result = await call("create_demo_plan", draft);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /RUNTHROUGH_URL/);
  }
});
