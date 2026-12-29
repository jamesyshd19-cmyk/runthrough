// The marble run of the first page goes behind no words. This has its own file, because without a graphics card it takes the longest.
import assert from "node:assert/strict";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";
import { website } from "./website.js";

/** The words, names and buttons that the marble run goes behind, on the whole page. It looks at the real picture. */
const onTrack = async (y) => {
  const run = document.getElementById("run"), copy = document.createElement("canvas"), pen = copy.getContext("2d", { willReadFrequently: true });
  const words = [...document.querySelectorAll(".part .in :is(h1, h2, h3, p, a, b, button, summary, .crew span, .changes li, .need li, .tube)")].filter((part) => part.checkVisibility());
  const boxes = (part) => {
    if (part.matches(".button, button, .chat p, .tube")) return [part.getBoundingClientRect()];
    const text = document.createRange();
    text.selectNodeContents(part);
    return [...text.getClientRects()];
  };
  const found = new Set();
  [copy.width, copy.height] = [innerWidth, innerHeight];
  // A picture with 3D can only be read in the moment after it is drawn. The run draws first, because it listened first.
  await new Promise((done) => {
    addEventListener("scroll", () => requestAnimationFrame(() => {
      pen.clearRect(0, 0, copy.width, copy.height);
      pen.drawImage(run, 0, 0, copy.width, copy.height);
      done();
    }), { once: true });
    scrollTo({ top: y, behavior: "instant" });
  });
  const { data } = pen.getImageData(0, 0, copy.width, copy.height);
  for (const part of words) {
    let hits = 0;
    for (const { left, right, top, bottom } of boxes(part)) {
      for (let v = Math.max(0, Math.round(top)); v < Math.min(bottom, innerHeight); v += 2) for (let u = Math.max(0, Math.round(left)); u < Math.min(right, innerWidth); u += 2) {
        if (data[(v * copy.width + u) * 4 + 3] > 128) hits++; // The shadow is lighter than this.
      }
    }
    if (hits > 40) found.add(part.textContent.trim().slice(0, 40));
  }
  // The track can leave a narrow screen for a while. It must appear somewhere in the section.
  let visible = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 128) { visible = true; break; }
  }
  return { overlaps: [...found], visible };
};

// A short, wide window needs many large pictures. Test it in sections so slow software rendering has time for each one.
function checkTrack(width, height, people, part, parts) {
  const section = parts === 1 ? "" : `, part ${part + 1}/${parts}`;
  scenario(`no words, names or buttons lie on the track at ${width}x${height} with ${people} friends${section}`, async (open) => {
    const p = controls(await open(undefined, "about:blank"));
    await p.send("Page.bringToFront");
    await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await p.go(p.url);
    await until(() => p.evaluate('document.getElementById("stop").hasAttribute("aria-pressed")'), "The marble run did not start", 60_000);
    for (let i = 4; i < people; i++) await p.click("#more");
    if (people === 6) await p.click(".messages summary");
    await p.evaluate("new Promise((done) => setTimeout(done, 400))"); // The card is higher now, so the page builds the run once more.
    assert.equal(await p.text("#people"), String(people));
    const end = await p.evaluate("document.documentElement.scrollHeight - innerHeight");
    // Split the full sequence, including the last partial step, so the sections meet without a gap.
    const positions = [];
    for (let y = 1; y <= end; y = y < end ? Math.min(end, y + Math.round(height / 2)) : end + 1) {
      positions.push(y);
    }
    const boundary = (index) => Math.floor(positions.length * index / parts);
    let sawTrack = false;
    for (const y of positions.slice(boundary(part), boundary(part + 1))) {
      const { overlaps, visible } = await p.evaluate(`(${onTrack})(${y})`);
      assert.deepEqual(overlaps, [], `at ${y}`);
      sawTrack ||= visible;
    }
    assert.ok(sawTrack, "No solid track appeared in any picture");
  }, website);
}

for (const [width, height, people = 4, parts = 1] of [
  [1024, 768], [1280, 720], [1366, 640, 4, 2], [1440, 500, 6, 3], [1440, 789], [1440, 900],
  [844, 390], [390, 844], [320, 640, 6],
]) {
  for (let part = 0; part < parts; part++) checkTrack(width, height, people, part, parts);
}
