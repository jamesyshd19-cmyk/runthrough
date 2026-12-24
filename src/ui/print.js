// The run sheet on paper. The browser draws it just before it prints.
import { formatTime, totalSeconds } from "../plan.js";
import { $, make } from "./dom.js";
import { app } from "./state.js";
import { paint } from "./people.js";

function drawSheet() {
  const { plan } = app;
  let start = 0;
  const rows = plan.steps.map((step, index) => {
    const what = make("td", {}, [make("b", { text: step.title || "Not decided yet" })]);
    if (step.notes) what.append(make("p", { text: step.notes }));
    const row = make("tr", {}, [
      make("td", {}, [make("span", { className: "tile", text: index + 1 })]),
      make("td", { text: formatTime(start) }),
      make("td", { text: step.owner || "No owner" }),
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
    make("h1", { text: plan.name || "Untitled demo" }),
    make("p", { className: "print-moment", text: `Judges must see: ${plan.moment || "not decided yet"}` }),
    make("table", {}, [make("thead", {}, [make("tr", {}, head)]), make("tbody", {}, rows)]),
    make("p", { text: `Total ${formatTime(totalSeconds(plan))} of ${formatTime(plan.limitSeconds)}` }),
    make("section", { className: "print-backup" }, [
      make("h2", { text: "If it breaks" }),
      make("p", { text: `Switch when: ${plan.backup.trigger || "not decided yet"}` }),
      make("p", { text: `Then: ${plan.backup.action || "not decided yet"}` }),
    ]),
  );
}

export function connectPrint() {
  window.addEventListener("beforeprint", drawSheet);
  $("print").addEventListener("click", () => {
    $("share-dialog").close();
    window.print();
  });
}
