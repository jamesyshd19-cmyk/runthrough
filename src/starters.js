// Ready-made text, so a team does not start with an empty page.
import { createItem, createPlan, createQuestion, createStep } from "./plan.js";

export const COMMON_ITEMS = [
  "Record a short demo video",
  "Publish the code and copy the public link",
  "Write how to install and run the project",
  "Write the project description",
  "Add screenshots",
  "Add every team member to the submission",
  "List the tools, data and AI help that we used",
  "Open each link in a private window to check that it works",
  "Press submit and check the confirmation",
];

export const COMMON_QUESTIONS = [
  "Who is this for, and what problem do they have?",
  "What do people use today, and why is this better?",
  "What did you build during the event?",
  "How does it work?",
  "Which part was the hardest to build?",
  "What does not work yet?",
  "How do you know that people want this?",
  "How do you protect people's data?",
  "What would you do next?",
];

/** Adds an entry for each text that is not in the list yet. `create` is createItem or createQuestion. */
export function addMissing(list, texts, create, limit) {
  const plain = (text) => text.trim().toLowerCase();
  const known = new Set(list.map((entry) => plain(entry.text)));
  const result = [...list];
  for (const text of texts) {
    if (result.length >= limit) break;
    if (known.has(plain(text))) continue;
    known.add(plain(text));
    result.push(create({ text }));
  }
  return result;
}

/** A finished plan that shows a new team what good answers look like. It has no deadline, because any date would soon be old. */
export function examplePlan() {
  return {
    ...createPlan(),
    name: "Plant Pal (example)",
    moment: "A dry plant sends a message to its owner, and the owner waters it",
    limitSeconds: 180,
    backup: {
      trigger: "The message does not arrive in 10 seconds",
      action: "Ben says \"here is one from this morning\" and plays the 30-second video",
    },
    steps: [
      createStep({
        title: "Show the problem",
        owner: "Ana",
        seconds: 30,
        notes: "Hold up the dead plant. \"I forgot to water this one for two weeks.\"",
      }),
      createStep({
        title: "Put the sensor in dry soil and wait for the message",
        owner: "Ben",
        seconds: 60,
        notes: "Show the phone to the judges. Do not talk while the message arrives.",
      }),
      createStep({
        title: "Explain how it works",
        owner: "Chloe",
        seconds: 45,
        notes: "Sensor, then server, then message. One sentence for each.",
      }),
      createStep({
        title: "Say what comes next",
        owner: "Ana",
        seconds: 25,
        notes: "End with the living plant, and then stop.",
      }),
    ],
    submission: {
      dueAt: "",
      items: [
        createItem({ text: "Record a short demo video", owner: "Ben", done: true }),
        createItem({ text: "Publish the code and copy the public link", owner: "Chloe" }),
        createItem({ text: "Write the project description", owner: "Ana" }),
      ],
    },
    questions: [
      createQuestion({
        text: "What do people use today, and why is this better?",
        answer: "Most people set a phone alarm. An alarm does not know if the soil is dry. Our sensor does.",
        owner: "Ana",
      }),
      createQuestion({
        text: "What does not work yet?",
        answer: "The battery lasts two days. A sensor that sleeps between checks would last for months.",
        owner: "Chloe",
      }),
    ],
  };
}
