import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { PlanError } from "../../src/plan.js";
import { fromLink, toLink } from "../../src/share.js";

const defaultBase = "https://runthrough-app.vercel.app/app/";
const destinations = new Map();
const maxLinks = 32;
let server;
let host;

function appUrl() {
  const base = process.env.RUNTHROUGH_URL ?? defaultBase;
  const url = URL.canParse(base) && new URL(base);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || url.username || url.password || url.search || url.hash
      || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new PlanError("Set RUNTHROUGH_URL to an HTTPS app address or a local HTTP address without credentials, query or fragment.");
  }
  return url.href;
}

function redirect(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.headers.host !== host || req.headersDistinct.host?.length !== 1) return res.writeHead(403).end();
  if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405, { Allow: "GET, HEAD" }).end();
  const location = destinations.get(req.url);
  if (!location) return res.writeHead(404).end();
  res.writeHead(302, { Location: location }).end();
}

export async function planLink(plan, full) {
  const destination = toLink(plan, appUrl());
  if (full) return destination;
  if (!server) {
    server = createServer(redirect);
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      host = "127.0.0.1:" + server.address().port;
    } catch {
      closeLinks();
      throw new PlanError('Could not open a local port. Try again with link set to "full".');
    }
  }
  const path = "/" + randomBytes(18).toString("base64url");
  if (destinations.size >= maxLinks) destinations.delete(destinations.keys().next().value);
  destinations.set(path, destination);
  return "http://" + host + path;
}

export function readLink(link) {
  const url = URL.canParse(link) && new URL(link);
  if (url && !url.username && !url.password && !url.search) {
    if (url.protocol === "http:" && url.host === host && !url.hash) {
      const destination = destinations.get(url.pathname);
      if (destination) return fromLink(new URL(destination).hash);
    }
    if (url.origin + url.pathname === appUrl() || url.origin + url.pathname === defaultBase) {
      const plan = fromLink(url.hash);
      if (plan) return plan;
    }
  }
  throw new PlanError("Use a current short link or copy the full plan link from Runthrough.");
}

export function closeLinks() {
  server?.close();
  server?.closeAllConnections();
  server = undefined;
}
