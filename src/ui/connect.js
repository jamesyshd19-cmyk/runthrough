// "Your AI": one choice, and the one line that connects it. Two dialogs have this part.
import { AIS, connectLine } from "../ais.js";
import { OTHER_AIS } from "../invite.js";
import { $, BLOCKED, commandWords, make, makeButton } from "./dom.js";

const HINT = "Run this in a terminal, one time. It counts for all your projects, and it needs Node.js 22 or newer and Git.";

/** `desktop` is the id of a part of the page for Claude Desktop, which needs no terminal. Returns a function that chooses an AI by its name. */
export function connectChoice(id, desktop) {
  const options = [...(desktop ? [["desktop", "Claude Desktop"]] : []), ...Object.entries(AIS).map(([ai, { name }]) => [ai, name]), ["", "A different one"]];
  const choice = make("select", { id: `${id}-choice` }, options.map(([value, text]) => make("option", { value, text })));
  const code = make("code", { id: `${id}-line` }), status = make("p", { className: "hint", role: "status" }), hint = make("p", { className: "hint" });
  const line = make("div", { className: "command" }, [code, makeButton("Copy", async () => {
    status.textContent = "";
    try {
      await navigator.clipboard.writeText(code.textContent);
      status.textContent = AIS[choice.value].file ? "Copied." : "Copied. Paste it into a terminal.";
    } catch {
      getSelection().selectAllChildren(code);
      status.textContent = BLOCKED;
    }
  }, { id: `${id}-copy`, "aria-label": "Copy the line for your AI" })]);
  const draw = () => {
    const ai = AIS[choice.value];
    status.textContent = "";
    line.hidden = !ai;
    hint.hidden = choice.value === "desktop";
    if (desktop) $(desktop).hidden = choice.value !== "desktop";
    if (ai) {
      code.replaceChildren(...(ai.file ? [connectLine(choice.value)] : commandWords(connectLine(choice.value))));
      hint.textContent = ai.file ? `${ai.name} has no command for this. Put this text into the file ${ai.file}. If the file has text already, add only the “runthrough” part.` : [HINT, ai.note].filter(Boolean).join(" ");
    } else hint.replaceChildren("Your AI must work in the files on your computer and use MCP tools. ", make("a", { href: OTHER_AIS, target: "_blank", rel: "noopener" }, ["See how to connect it", make("span", { className: "visually-hidden", text: " (opens a new tab)" })]), ".");
  };
  choice.addEventListener("change", draw);
  $(id).append(make("label", { htmlFor: choice.id, text: "Your AI" }), choice, hint, line, status);
  draw();
  return (name) => {
    const found = options.find(([, text]) => text.toLowerCase() === name.trim().toLowerCase());
    choice.value = found ? found[0] : name.trim() ? "" : options[0][0];
    draw();
  };
}
