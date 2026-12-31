// "Your AI": one choice, and the one line that connects it. Two dialogs have this part.
import { AIS, connectLine } from "../ais.js";
import { copyText } from "../clipboard.js";
import { OTHER_AIS, versionNote } from "../invite.js";
import { $, BLOCKED, RELEASE_HELP, commandAddress, commandWords, make, makeButton } from "./dom.js";

const HINT = "Run this in a terminal, one time. It counts for all your projects, and it needs Node.js 22 or newer and Git.";

/** `desktop` is the id of a part of the page for Claude Desktop, which needs no terminal. Returns a function that chooses an AI by its name. */
export function connectChoice(id, copyContext, desktop) {
  const options = [...(desktop ? [["desktop", "Claude Desktop"]] : []), ...Object.entries(AIS).map(([ai, { name }]) => [ai, name]), ["", "A different one"]];
  const choice = make("select", { id: `${id}-choice`, "aria-describedby": `${id}-hint` }, options.map(([value, text]) => make("option", { value, text })));
  const code = make("code", { id: `${id}-line` }), status = make("p", { className: "hint", role: "status" }), hint = make("p", { id: `${id}-hint`, className: "hint" });
  let revision = 0;
  const line = make("div", { className: "command" }, [code, makeButton("Copy", () => {
    const here = copyContext(status), selected = revision;
    copyText(code.textContent, status, "Copied. Paste it into a terminal.", {
      current: () => here() && selected === revision,
      visible: () => code.getClientRects().length > 0,
      blocked() {
        getSelection().selectAllChildren(code);
        status.textContent = BLOCKED;
      },
    });
  }, { id: `${id}-copy`, "aria-label": "Copy the line for your AI" })]);
  const draw = () => {
    revision++;
    const ai = AIS[choice.value];
    status.textContent = "";
    const address = commandAddress();
    line.hidden = !ai || !address;
    if (!ai) code.replaceChildren();
    hint.hidden = choice.value === "desktop";
    if (desktop) $(desktop).hidden = choice.value !== "desktop";
    if (ai) {
      code.replaceChildren(...commandWords(address ? connectLine(choice.value, address) : ""));
      hint.textContent = address ? [HINT, versionNote(address), ai.replaces && "It replaces an older entry with the name “runthrough”.", ai.note].filter(Boolean).join(" ")
        : RELEASE_HELP;
    } else hint.replaceChildren("Your AI must work in the files on your computer and use MCP tools. ", make("a", { href: OTHER_AIS, target: "_blank", rel: "noopener" }, ["See how to connect it", make("span", { className: "visually-hidden", text: " (opens a new tab)" })]), ".");
  };
  choice.addEventListener("change", draw);
  document.addEventListener("runthrough-version-changed", draw);
  $("setup-release").addEventListener("input", draw);
  $(id).append(make("label", { htmlFor: choice.id, text: "Your AI" }), choice, hint, line, status);
  draw();
  return (name) => {
    const found = options.find(([, text]) => text.toLowerCase() === name.trim().toLowerCase());
    choice.value = found ? found[0] : name.trim() ? "" : options[0][0];
    draw();
  };
}
