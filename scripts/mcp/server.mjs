// MCP over stdio, for any set of tools. Keep stdout for JSON-RPC, even on errors.
import { once } from "node:events";
import { readFileSync } from "node:fs";

const current = "2026-07-28";
const legacy = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const supported = [current, ...legacy];
const { name, version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url)));
const serverInfo = { name, version };
const capabilities = { tools: {} };

const MOST_WAITING = 100; // Requests that can wait while one runs. The next ones get an error at once. The input is always read, so that a cancel arrives.
const MOST_UNREAD = 4 * 1024 * 1024; // Bytes of these errors for a client that does not read its answers. Only after so many, the input waits too.

let now; // Requests run one after the other, so there is only one.
/** Tells a slow tool that nobody waits for its answer any more: the client cancelled the request, or it is gone. */
export const callSignal = () => now?.stop.signal;
/** True only after a cancel. At the end of the input, the last requests still run, but nothing waits any more. */
export const isCancelled = () => Boolean(now?.isCancelled);

function failure(id, code, message, data) {
  return { jsonrpc: "2.0", id, error: { code, message, data } };
}

const tooMany = (id) => failure(id, -32000, "Too many requests wait. Send them again later, and not so many at a time.");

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
        now = open.get(id);
        try { return success(await callTool(params.name, params.arguments)); } finally { now = undefined; }
    }
    return failure(id, -32601, "Method not found");
  }

  const isNotification = (message) => object(message) && message.jsonrpc === "2.0" && typeof message.method === "string" && message.id === undefined;

  /**
   * Runs at once, also while a request runs. `run` gives the answer when the ones before it are done, and `count` says for how many it waits.
   * Without `run`, there is nothing to do later: `now` is the answer, if there is one.
   */
  function receive(line) {
    const later = (run, count = 1) => (waiting + count > MOST_WAITING ? { now: tooMany(null) } : { run, count });
    if (!line) return later(() => failure(null, -32600, "Request exceeds 256 KiB."));
    let input;
    try {
      input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
    } catch {
      return later(() => failure(null, -32700, "Invalid JSON"));
    }
    const isList = Array.isArray(input), all = [input].flat().filter(object);
    for (const { method, params } of all) {
      const request = method === "notifications/cancelled" && open.get(params?.requestId);
      if (request) request.isCancelled = true, request.stop.abort();
    }
    // Notifications need no answer. In the queue, they would have no limit.
    if (isList ? sessionVersion === "2025-03-26" && input.length && input.every(isNotification) : isNotification(input)) return {};
    const ids = all.filter(({ id, method }) => method !== undefined && (typeof id === "string" || Number.isInteger(id)))
      .map(({ id }) => id), count = Math.max(1, ids.length);
    if (waiting + count > MOST_WAITING) return { now: isList && ids.length ? ids.map(tooMany) : tooMany(ids[0] ?? null) };
    const own = ids.map((id) => ({ id, isCancelled: false, stop: new AbortController() }));
    for (const request of own) open.set(request.id, request);
    if (isOver) own.forEach(({ stop }) => stop.abort());
    return later(async () => {
      try {
        return await dispatch(input);
      } finally {
        for (const request of own) if (open.get(request.id) === request) open.delete(request.id);
      }
    }, count);
  }

  async function dispatch(input) {
    if (Array.isArray(input) && input.length && sessionVersion === "2025-03-26") {
      const replies = [];
      for (const message of input) {
        const reply = await answer(message);
        if (reply) replies.push(reply);
      }
      return replies.length ? replies : undefined;
    }
    return answer(input);
  }

  /** A request that the client cancelled does not start, and it gets no answer. */
  async function answer(message) {
    const request = open.get(message?.id);
    if (request?.isCancelled) return undefined;
    const reply = await handle(message);
    return request?.isCancelled ? undefined : reply;
  }

  // Bound memory even when the sender never supplies a newline. Drop one whole
  // oversized line and resume at the next request. Count bytes, not characters.
  const line = Buffer.alloc(256 * 1024);
  let length = 0, last = Promise.resolve(), waiting = 0;
  let drained; // One for all writes that wait, because Node warns about many listeners.
  async function write(reply) {
    if (reply && !process.stdout.write(JSON.stringify(reply) + "\n")) await (drained ??= once(process.stdout, "drain").finally(() => { drained = undefined; }));
  }
  async function finishLine() {
    const { run, count, now: answer } = receive(length > line.length ? null : line.subarray(0, length));
    length = 0;
    if (!run) {
      const written = write(answer);
      if (process.stdout.writableLength > MOST_UNREAD) await written;
      return;
    }
    waiting += count;
    last = last.then(async () => {
      await write(await run());
      waiting -= count;
    });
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
