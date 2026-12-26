// The invitation and the app each have several buttons for one clipboard.
// A slow browser can finish two writes in either order.
let latest;

// The app has a persistent warning outside all its dialogs. A late write can replace
// a manual copy too, long after the original button and its instructions disappear.
function warnOutsideDialog(show) {
  const warning = document.getElementById("copy-warning");
  if (warning) warning.hidden = !show;
}

/** A failed copy must not replace text the person selected while waiting. */
function stillWaiting() {
  const focus = document.activeElement;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
  return () => {
    const selection = getSelection();
    return document.activeElement === focus && (selection.isCollapsed ||
      (selection.anchorNode === anchorNode && selection.anchorOffset === anchorOffset &&
        selection.focusNode === focusNode && selection.focusOffset === focusOffset));
  };
}

/** Report only the latest request in the same window and project. Never write a second time on our own. */
export async function copyText(text, status, done, { current, blocked, replaced, changed, visible, notice }) {
  latest?.clear?.();
  status.textContent = "";
  const waiting = stillWaiting(), request = { text };
  latest = request;
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = false;
  }
  if (request !== latest) {
    if (copied && latest.text !== text) {
      latest.warn?.();
      warnOutsideDialog(true);
    }
    return;
  }
  if (!current()) {
    changed?.(copied);
    if (copied) warnOutsideDialog(true);
    return;
  }
  // A closed step gets no new confirmation or selection. An existing paste instruction
  // still needs a warning if a late write makes it wrong before the step reopens.
  if (visible && !visible()) {
    if (copied) warnOutsideDialog(true);
    return;
  }
  if (copied) warnOutsideDialog(false);
  // Sharing closes its dialog on success. Its warning must outlive the brief confirmation.
  if (copied && notice) {
    notice.show(done);
    request.clear = notice.clear;
    request.warn = notice.warn;
    return true;
  }
  if (copied) {
    status.textContent = done;
  } else if (waiting()) {
    blocked();
  } else {
    status.textContent = "This browser blocked the copy. Try again to select the text.";
  }
  let shown = status.textContent;
  request.clear = () => { if (shown && status.textContent === shown) status.textContent = ""; };
  request.warn = () => {
    if (!shown || status.textContent !== shown) return;
    if (!current()) return request.clear();
    status.textContent = "The clipboard may have changed. Copy this text again before you paste it.";
    shown = status.textContent;
    replaced?.();
  };
  return copied;
}
