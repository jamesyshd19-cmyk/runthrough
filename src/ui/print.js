// The run sheet on paper. The browser draws it just before it prints.
import { formatTime, totalSeconds } from "../plan.js";
import { $, make } from "./dom.js";
import { app } from "./state.js";
import { paint } from "./people.js";

/** Judges ask right after the demo, so the answers are on the same sheet. Returns nothing if no question is written. */
function drawQuestions(questions) {
  const written = questions.filter((question) => question.text.trim());
  if (written.length === 0) return [];
  const items = written.map(({ text, owner, answer }) => make("li", {}, [
    make("b", { text }),
    make("p", {}, [make("b", { text: `${owner.trim() || "No owner"}: ` }), answer.trim() || "No answer yet"]),
  ]));
  return [make("section", { className: "print-questions" }, [make("h2", { text: "If judges ask" }), make("ul", {}, items)])];
}

function drawSheet() {
  const { plan } = app;
  const withNotes = $("print-notes").checked;
  let start = 0;
  const rows = plan.steps.map((step, index) => {
    const what = make("td", {}, [make("b", { text: step.title.trim() || "Not decided yet" })]);
    const notes = step.notes.trim();
    if (withNotes && notes) what.append(make("p", { text: notes }));
    const row = make("tr", {}, [
      make("td", {}, [make("span", { className: "tile", text: index + 1 })]),
      make("td", { text: formatTime(start) }),
      make("td", { text: step.owner.trim() || "No owner" }),
      what,
      make("td", { text: formatTime(step.seconds) }),
    ]);
    paint(row, step.owner);
    start += step.seconds;
    return row;
  });
  const head = ["", "Starts", "Who", "What the judges see", "Time"].map((text) => make("th", { scope: "col", text }));

  $("print-sheet").classList.toggle("dense", plan.steps.length > 7);
  $("print-sheet").replaceChildren(
    make("h1", { text: plan.name.trim() || "Untitled demo" }),
    make("p", { className: "print-moment", text: `Judges must see: ${plan.moment.trim() || "not decided yet"}` }),
    make("table", {}, [make("thead", {}, [make("tr", {}, head)]), make("tbody", {}, rows)]),
    make("p", { text: `Total ${formatTime(totalSeconds(plan))} of ${formatTime(plan.limitSeconds)}` }),
    make("section", { className: "print-backup" }, [
      make("h2", { text: "If it breaks" }),
      make("p", { text: `Switch when: ${plan.backup.trigger.trim() || "not decided yet"}` }),
      make("p", { text: `Then: ${plan.backup.action.trim() || "not decided yet"}` }),
    ]),
    ...drawQuestions(plan.questions),
  );
}

export function connectPrint() {
  window.addEventListener("beforeprint", drawSheet);
  $("print").addEventListener("click", () => {
    $("share-dialog").close();
    window.print();
  });
}
