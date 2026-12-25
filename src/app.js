// The start of the page. Each part of the screen has its own file in ui/.
// The rules live in the other files in this folder, so they can be tested without a browser.
import { listenForOtherTabs, redrawAll, sayStartProblem } from "./ui/state.js";
import { followMouse } from "./ui/marble.js";
import { connectViews } from "./ui/views.js";
import { connectTeam } from "./ui/team.js";
import { connectDemo } from "./ui/demo.js";
import { connectTop } from "./ui/top.js";
import { connectPractice } from "./ui/practice.js";
import { connectQuestions } from "./ui/questions.js";
import { connectSubmission } from "./ui/submission.js";
import { connectPlans } from "./ui/plans.js";
import { connectSharing, openSharedLink } from "./ui/sharing.js";
import { connectAssistant } from "./ui/assist.js";
import { connectPrint } from "./ui/print.js";
import { connectStage, offerLastRun } from "./ui/stage.js";
import { connectGrow } from "./ui/grow.js";

document.getElementById("not-started").remove(); // All files are here.
connectViews();
connectTeam();
connectDemo();
connectTop();
connectPractice();
connectQuestions();
connectSubmission();
connectPlans();
connectSharing();
connectAssistant();
connectPrint();
connectStage({ onEnd: openSharedLink });
connectGrow(); // The last one, because it looks at what the others drew.
followMouse();

redrawAll();
listenForOtherTabs();
sayStartProblem();
await offerLastRun();
openSharedLink();
