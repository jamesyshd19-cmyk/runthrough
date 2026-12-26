// A browser can repeat a request when a connection closes before the answer arrives.
// Keep one short receipt per click in this server. A receipt is never a copy of the board.
import { createHash, randomUUID } from "node:crypto";
import { TeamError } from "../../src/team.js";

const KEEP_MS = 10 * 60_000;
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const unknown = (code = "UNKNOWN_ACTION") => new TeamError("Runthrough cannot confirm this change. Check the board before you send it again.", code);

export function pageActions({ limit = 128, now = Date.now } = {}) {
  const serverId = randomUUID(), recent = new Map();

  /** Only a successful change can clear a draft. Identical words in the history do not prove who sent them. */
  function check(id) {
    if (!ID.test(id)) return {};
    const receipt = recent.get(id);
    if (!receipt || receipt.until <= now()) return { missing: id };
    return receipt.pending || receipt.error ? {} : { confirmed: id };
  }

  /** The first call gives the team after the change. A repeat gives no team, so the caller reads the latest one. */
  async function run({ id, server, retry }, body, save) {
    if ((server && server !== serverId) || (retry && !id)) throw unknown();
    if (id === undefined) return save(); // A window opened with an older version.
    if (!ID.test(id)) throw new TeamError("Runthrough cannot read the number of this change. Reload the page.");
    const fingerprint = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    for (const [key, receipt] of recent) if (receipt.until <= now()) recent.delete(key);
    const before = recent.get(id);
    if (before) {
      if (before.fingerprint !== fingerprint) throw new TeamError("This number belongs to a different change. Check the board.", "MAYBE_SAVED");
      if (before.pending) await before.pending;
      if (before.error) throw before.error;
      return;
    }
    // A restart or a full list can lose a receipt. Neither says that the change failed.
    if (retry) throw unknown();
    if (recent.size >= limit) {
      const oldest = [...recent].find(([, receipt]) => !receipt.pending);
      if (!oldest) throw new TeamError("Runthrough is busy saving changes. Wait for them to finish.");
      recent.delete(oldest[0]);
    }
    const receipt = { fingerprint, until: Infinity };
    // Everyone waits on this same result, including a repeat that arrived before the first answer.
    receipt.pending = Promise.resolve().then(save).catch(error => {
      if (!(error instanceof TeamError)) console.error(error);
      // Only the message for the page stays in memory, never the original Git output.
      receipt.error = error instanceof TeamError ? new TeamError(error.message, error.code) : unknown("MAYBE_SAVED");
      throw receipt.error;
    });
    recent.set(id, receipt);
    try {
      return await receipt.pending;
    } finally {
      receipt.pending = null;
      receipt.until = now() + KEEP_MS;
    }
  }
  return { run, serverId, check };
}
