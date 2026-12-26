// The team in the example: the same people and project as the example demo plan.
import { emptyTeam, finish, join, say, setPlan, start } from "./team.js";

const MINUTE = 60_000;

/** A team in the middle of its work. `now` makes the times on the board look recent. */
export function exampleTeam(now, sensorCommit = "") {
  const at = (minutes) => now - minutes * MINUTE;
  let team = emptyTeam();
  for (const [name, agent] of [["Ana", "Claude Code"], ["Ben", "Codex"], ["Chloe", "Claude Code"]]) team = join(team, { name, agent });
  team = setPlan(team, {
    name: "Plant Pal (example)",
    goal: "A dry plant sends a message to its owner, and the owner waters it",
    tasks: [
      { id: "T1", title: "Read the soil sensor", owner: "Ben", files: ["sensor/"], minutes: 60, done: "The script prints a new value every second." },
      { id: "T2", title: "Send a message when the soil is dry", owner: "Ana", files: ["server/"], minutes: 75, done: "A value under 20 sends one message to a phone." },
      { id: "T3", title: "Build the plant page", owner: "Chloe", files: ["web/"], minutes: 90, done: "The page shows the last value and the time of it." },
      { id: "T4", title: "Connect the sensor to the server", owner: "Ben", files: ["sensor/", "server/readings.js"], needs: ["T1", "T2"], minutes: 45, done: "A dry sensor sends a real message." },
      { id: "T5", title: "Record the backup video", owner: "Ana", files: ["demo/"], needs: ["T4"], minutes: 30, done: "A 30-second video plays without the internet." },
    ],
  });
  team = start(team, "Ben", "T1", at(95));
  team = finish(team, "Ben", "T1", { commit: sensorCommit, note: "Values come as JSON lines: {\"soil\": 42}.", checked: "The script ran for one minute and printed 60 values.", changed: ["sensor/read.py"] }, at(40));
  team = start(team, "Ana", "T2", at(70));
  team = start(team, "Chloe", "T3", at(65));
  team = say(team, { from: "Ben", to: "Ana", task: "T2", text: "The sensor calls its value “soil”. Use that name in your code." }, at(38));
  return say(team, { from: "Chloe", to: "Ana", task: "T3", text: "Which address gives the last value? I use /api/last for now." }, at(12));
}
