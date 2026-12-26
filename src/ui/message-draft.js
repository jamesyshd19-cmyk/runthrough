// One draft per project and joined name. A check number identifies a click, not some words on the board.
export const DECISION = "-decision", CHOOSE = "-choose"; // A name cannot start with a dash.
const RECEIPTS = 2;
const RECEIPT_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/; // Same numbers as page-actions.mjs.

// Preserve the order of the fields. The server checks the whole original request on a retry.
export function messageBody(me, text, to, task) {
  return { do: "say", reviewedBy: me, text, task, ...(to === DECISION ? { decision: true } : { to }) };
}

export function matchesDraft(body, text, to) {
  return Boolean(body && body.text === text && (body.decision ? DECISION : body.to) === to);
}

/** Store text just once. After an edit we can still ask about the old click, but never send its words automatically. */
export function writeMessage({ pending, older }, text, to) {
  if (!text && !to && !pending.length && !older) return "";
  const receipts = pending.map(({ id, server, ask, uncertain, body, decision, edited, replacesMissing }) => ({
    id, server, ask, uncertain, decision, edited, replacesMissing,
    ...(matchesDraft(body, text, to) && { same: true, task: body.task }),
  }));
  return JSON.stringify({ text, to, receipts, older });
}

/** A missing choice is different from the empty string, which explicitly means Everyone. */
export function readMessage(raw, me) {
  if (!raw) return { text: "", to: "", pending: [], older: false };
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (typeof value?.text !== "string") return null;
  const to = typeof value.to === "string" ? value.to : CHOOSE;
  const pending = [];
  let older = value.older === true;
  for (const receipt of Array.isArray(value.receipts) ? value.receipts : []) {
    if (pending.length >= RECEIPTS || typeof receipt?.id !== "string" || !RECEIPT_ID.test(receipt.id) || pending.some(item => item.id === receipt.id)) {
      older = true;
      continue;
    }
    const { id, server, ask, uncertain, decision, same, task, edited, replacesMissing } = receipt;
    const linked = same === true && to !== CHOOSE && Boolean(decision) === (to === DECISION);
    const body = linked ? messageBody(me, value.text, to, task) : null;
    pending.push({ id, server, ask, uncertain, me, decision, edited, replacesMissing, body });
  }
  return { text: value.text, to, pending, older };
}

/** Save before the request goes out. A reload can happen while it is on the way. */
export function trackMessage(draft, action) {
  finishMessage(draft, action.id);
  for (const earlier of draft.pending) earlier.edited = true;
  action.decision = action.body.decision === true;
  draft.pending.unshift(action);
  if (draft.pending.length > RECEIPTS) {
    draft.pending.pop();
    draft.older = true;
  }
}

/** Typing the same words again can mean a new message. A receipt can only clear the original draft. */
export function editMessage(draft, text, to) {
  for (const action of draft.pending) if (!matchesDraft(action.body, text, to)) action.edited = true;
}

export function finishMessage(draft, id) {
  draft.pending = draft.pending.filter(action => action.id !== id);
}
