// The invitation and the app each have several buttons for one clipboard.
// A slow browser can finish two writes in either order.
let latest;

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
    if (copied && latest.text !== text) latest.warn?.();
    return;
  }
  if (!current()) {
    changed?.(copied);
    return;
  }
  // A closed step gets no new confirmation or selection. An existing paste instruction
  // still needs a warning if a late write makes it wrong before the step reopens.
  if (visible && !visible()) return;
  // Sharing closes its dialog on success. Keep the notice on the page tied to this write.
  const target = copied && notice ? notice.element : status;
  const show = copied && notice ? notice.show : (words) => { target.textContent = words; };
  if (copied) {
    notice?.close();
    show(done);
  } else if (waiting()) {
    blocked();
  } else {
    status.textContent = "This browser blocked the copy. Try again to select the text.";
  }
  let shown = target.textContent;
  request.clear = () => { if (shown && target.textContent === shown) show(""); };
  request.warn = () => {
    if (!shown || target.textContent !== shown) return;
    if (!current()) return request.clear();
    show("The clipboard may have changed. Copy this text again before you paste it.");
    shown = target.textContent;
    replaced?.();
  };
  return copied;
}
