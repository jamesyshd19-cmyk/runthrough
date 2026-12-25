// MCP over stdio, for any set of tools. Keep stdout for JSON-RPC, even on errors.
import { once } from "node:events";
import { readFileSync } from "node:fs";

const current = "2026-07-28";
const legacy = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const supported = [current, ...legacy];
const { name, version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url)));
const serverInfo = { name, version };
const capabilities = { tools: {} };

const MOST_WAITING = 4 * 1024 * 1024; // Bytes of the requests that can wait while one runs. More of them stay in the pipe. An AI never comes near this, so a cancel always arrives.

let now; // Requests run one after the other, so there is only one.
/** Tells a slow tool that nobody waits for its answer any more: the client cancelled the request, or it is gone. */
export const callSignal = () => now?.signal;

function failure(id, code, message, data) {
  return { jsonrpc: "2.0", id, error: { code, message, data } };
}

const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

/** Answers requests until the client closes the connection. `instructions` tell the assistant when to use the tools. */
export async function serveTools({ tools, callTool, instructions }) {
  let sessionVersion;
  const open = new Map(); // The requests that wait or run, by their id.
  let isOver = false;

  async function handle(message) {
    const { id, method, params = {} } = message ?? {};
    if (!object(message) || message.jsonrpc !== "2.0" || typeof method !== "string"
        || (id !== undefined && typeof id !== "string" && !Number.isInteger(id))) {
      return failure(null, -32600, "Invalid request");
    }
    if (id === undefined) return; // Notifications, including notifications/initialized, need no reply.
    if (!object(params)) return failure(id, -32602, "Expected an object for params.");

    // Since July 2026, clients declare the version per request instead of initialising.
    const version = params._meta?.["io.modelcontextprotocol/protocolVersion"];
    const modern = version !== undefined || (!sessionVersion && method !== "initialize");
    if (modern) {
      if (typeof version !== "string" || !object(params._meta?.["io.modelcontextprotocol/clientCapabilities"])) {
        return failure(id, -32602, "Include the protocol version and client capabilities in params._meta.");
      }
      if (version !== current) {
        return failure(id, -32022, "Unsupported protocol version", { requested: version, supported });
      }
    }
    function success(result) {
      if (modern) {
        result.resultType = "complete";
        result._meta = { "io.modelcontextprotocol/serverInfo": serverInfo };
      }
      return { jsonrpc: "2.0", id, result };
    }

    const cache = modern ? { ttlMs: 300_000, cacheScope: "public" } : {};
    switch (method) {
      case "initialize":
        if (modern) break;
        if (typeof params.protocolVersion !== "string") return failure(id, -32602, "Supply protocolVersion.");
        sessionVersion = legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0];
        return success({ protocolVersion: sessionVersion, serverInfo, capabilities, ...(instructions ? { instructions } : {}) });
      case "server/discover":
        if (!modern) break;
        return success({ supportedVersions: supported, capabilities, ...(instructions ? { instructions } : {}), ...cache });
      case "ping":
        return success({});
      case "tools/list":
        return success({ tools, ...cache });
      case "tools/call":
        if (!tools.some((tool) => tool.name === params.name)) {
          return failure(id, -32602, `Choose one of these tools: ${tools.map((tool) => tool.name).join(", ")}.`);
        }
        if (params.arguments !== undefined && !object(params.arguments)) return failure(id, -32602, "Send the arguments as an object.");
        now = open.get(id)?.stop;
        try { return success(await callTool(params.name, params.arguments)); } finally { now = undefined; }
    }
    return failure(id, -32601, "Method not found");
  }

  /** Runs at once, also while a request runs. It gives back what to do when the ones before it are done. */
  function receive(line) {
    let input;
    try {
      input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
    } catch {
      return () => failure(null, -32700, "Invalid JSON");
    }
    const all = [input].flat().filter(object);
    for (const { method, params } of all) {
      const request = method === "notifications/cancelled" && open.get(params?.requestId);
      if (request) request.isCancelled = true, request.stop.abort();
    }
    const own = all.filter(({ id, method }) => method !== undefined && (typeof id === "string" || Number.isInteger(id)))
      .map(({ id }) => ({ id, isCancelled: false, stop: new AbortController() }));
    for (const request of own) open.set(request.id, request);
    if (isOver) own.forEach(({ stop }) => stop.abort());
    return async () => {
      try {
        if (own.length === 1 && own[0].isCancelled) return undefined; // Nobody wants it any more, so it does not start.
        const reply = await dispatch(input);
        return own.length === 1 && own[0].isCancelled ? undefined : reply;
      } finally {
        for (const request of own) if (open.get(request.id) === request) open.delete(request.id);
      }
    };
  }

  async function dispatch(input) {
    if (Array.isArray(input) && input.length && sessionVersion === "2025-03-26") {
      const replies = [];
      for (const message of input) {
        const reply = await handle(message);
        if (reply) replies.push(reply);
      }
      return replies.length ? replies : undefined;
    }
    return handle(input);
  }

  // Bound memory even when the sender never supplies a newline. Drop one whole
  // oversized line and resume at the next request. Count bytes, not characters.
  const line = Buffer.alloc(256 * 1024);
  let length = 0, last = Promise.resolve(), waiting = 0;
  async function finishLine() {
    const run = length > line.length ? () => failure(null, -32600, "Request exceeds 256 KiB.") : receive(line.subarray(0, length));
    const size = Math.min(length, line.length) + 1024;
    length = 0;
    waiting += size;
    last = last.then(async () => {
      const reply = await run();
      if (reply && !process.stdout.write(JSON.stringify(reply) + "\n")) await once(process.stdout, "drain");
      waiting -= size;
    });
    if (waiting >= MOST_WAITING) await last;
  }

  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline < 0 ? chunk.length : newline;
      if (length <= line.length) {
        chunk.copy(line, length, start, end);
        length += end - start;
      }
      if (newline < 0) break;
      await finishLine();
      start = end + 1;
    }
  }
  if (length) await finishLine();
  isOver = true;
  for (const { stop } of open.values()) stop.abort();
  await last;
}
