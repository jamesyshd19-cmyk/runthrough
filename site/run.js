// The marble run behind the page. One ribbon with a lane for each person goes through the ".way" marks, from the top of the page to the bowl.
// The marks are normal elements, so site.css decides where the run goes on each screen.
import {
  BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight, LatheGeometry, MathUtils, Mesh,
  MeshPhysicalMaterial, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, RoomEnvironment, Scene,
  ShadowMaterial, SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from "./vendor/three.js";

const UNIT = 100; // This many pixels are one unit of the scene, so the run and the words move together.
const TILT = 0.92; // How far the run turns its open side to the reader, in radians.
const SPEED = 1.15; // Units for each second.
const COLOURS = ["#ff4b2b", "#2b3bff", "#00a86b", "#ff6fbf", "#ff9f0a", "#12b5cb"];
const TINTS = ["#ffb7a3", "#a7b0ff", "#8ce9c0", "#ffd3ea", "#ffe2a8", "#b5f1f8"];
const EVERY = 3.4; // Units between two marbles of one lane.

const canvas = document.getElementById("run");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const up = new Vector3(0, Math.cos(TILT), Math.sin(TILT));

// ---------- Light ----------

const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
const scene = new Scene();
const camera = new PerspectiveCamera(16, 1, 1, 200);
scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;
scene.add(new HemisphereLight("#ffffff", "#ffe0b0", 0.85));
const sun = new DirectionalLight("#fff3dc", 1.7);
sun.castShadow = true;
sun.shadow.radius = 7;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
// The floor shows only the shadow. The colour comes from the page.
const floor = new Mesh(new PlaneGeometry(400, 400), new ShadowMaterial({ color: "#3a1d00", opacity: 0.18 }));
floor.position.z = -1.6;
floor.receiveShadow = true;
scene.add(floor);

// ---------- The way ----------

/** Straight lines with a true arc at each mark, so the ribbon never folds into itself. The height changes softly. */
function trace(marks, radius) {
  const corners = [];
  marks.forEach((mark, i) => {
    const before = marks[i - 1], after = marks[i + 1];
    if (!before || !after) return corners.push(mark.clone());
    const a = new Vector2(before.x - mark.x, before.y - mark.y), b = new Vector2(after.x - mark.x, after.y - mark.y);
    const [toBefore, toAfter] = [a.length(), b.length()];
    a.normalize(); b.normalize();
    const half = Math.acos(MathUtils.clamp(a.dot(b), -1, 1)) / 2;
    const cut = Math.min(radius / Math.tan(half), toBefore * (marks[i - 2] ? 0.5 : 0.98), toAfter * (marks[i + 2] ? 0.5 : 0.98));
    const r = cut * Math.tan(half), middle = a.clone().add(b).normalize().multiplyScalar(r / Math.sin(half));
    const start = Math.atan2(a.y * cut - middle.y, a.x * cut - middle.x);
    let turn = Math.atan2(b.y * cut - middle.y, b.x * cut - middle.x) - start;
    if (Math.abs(turn) > Math.PI) turn -= Math.sign(turn) * 2 * Math.PI;
    for (let k = 0; k <= 24; k++) {
      const angle = start + turn * k / 24;
      corners.push(new Vector3(mark.x + middle.x + Math.cos(angle) * r, mark.y + middle.y + Math.sin(angle) * r, mark.z));
    }
  });

  const flat = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const at = corners.reduce((sum, corner, i) => [...sum, i ? sum[i - 1] + flat(corner, corners[i - 1]) : 0], []);
  const length = at.at(-1), steps = Math.round(length * 10), points = [];
  for (let i = 0, j = 0; i <= steps; i++) {
    const d = length * i / steps;
    while (j < at.length - 2 && at[j + 1] < d) j++;
    points.push(corners[j].clone().lerp(corners[j + 1], (d - at[j]) / (at[j + 1] - at[j] || 1)));
  }
  for (let pass = 0; pass < 3; pass++) {
    const heights = points.map((point) => point.z);
    points.forEach((point, i) => {
      const near = heights.slice(Math.max(0, i - 12), i + 13);
      point.z = near.reduce((sum, z) => sum + z, 0) / near.length;
    });
  }
  const frames = points.map((p, i) => {
    const along = new Vector3().subVectors(points[Math.min(steps, i + 1)], points[Math.max(0, i - 1)]).normalize();
    const side = new Vector3().crossVectors(along, up).normalize();
    return { p, along, side, top: new Vector3().crossVectors(side, along).normalize() };
  });
  return { length, frames };
}

/** Pulls an outline along the way. Each point of the outline has a place and a colour. */
function sweep(frames, outline) {
  const size = outline.length, places = [], colours = [], faces = [];
  for (const { p, side, top } of frames) for (const [x, y, colour] of outline) {
    places.push(p.x + side.x * x + top.x * y, p.y + side.y * x + top.y * y, p.z + side.z * x + top.z * y);
    colours.push(colour.r, colour.g, colour.b);
  }
  for (let i = 0; i < frames.length - 1; i++) for (let j = 0; j < size; j++) {
    const a = i * size + j, b = i * size + (j + 1) % size;
    faces.push(a, a + size, b, b, a + size, b + size);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(places, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

// ---------- Marbles ----------

/** Each person has a colour and a pattern, because a colour alone does not work for everybody. */
const PATTERNS = [
  (pen) => pen.fillRect(0, 150, 512, 60),
  (pen) => { for (let i = 0; i < 18; i++) { pen.beginPath(); pen.ellipse(i * 85 % 512 + (i / 6 | 0) % 2 * 42, 64 + (i / 6 | 0) * 64, 20, 17, 0, 0, 7); pen.fill(); } },
  (pen) => { for (const y of [70, 186]) { pen.beginPath(); for (let x = 0; x <= 512; x += 8) pen.lineTo(x, y + Math.sin(x / 512 * Math.PI * 6) * 24); pen.stroke(); } },
  (pen) => { for (let i = 0; i < 4; i++) pen.fillRect(i * 128, 0, 44, 256); },
  (pen) => pen.fillRect(0, 0, 256, 256),
  (pen) => { for (let i = 0; i < 8; i++) { pen.beginPath(); pen.moveTo(i * 64, 200); pen.lineTo(i * 64 + 32, 128); pen.lineTo(i * 64 + 64, 200); pen.fill(); } },
];
const skins = COLOURS.map((colour, i) => {
  const picture = Object.assign(document.createElement("canvas"), { width: 512, height: 256 }), pen = picture.getContext("2d");
  pen.fillStyle = colour;
  pen.fillRect(0, 0, 512, 256);
  pen.fillStyle = pen.strokeStyle = TINTS[i];
  pen.lineWidth = 30;
  PATTERNS[i](pen);
  const map = new CanvasTexture(picture);
  map.colorSpace = SRGBColorSpace;
  return new MeshPhysicalMaterial({ map, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04 });
});
const ball = new SphereGeometry(1, 36, 24);
const white = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.25 });
const black = new MeshStandardMaterial({ color: "#1b1430", roughness: 0.1 });

/** The body rolls. The face does not, so that a marble always looks at somebody. */
function makeMarble(lane) {
  const marble = new Group(), body = new Mesh(ball, skins[lane]), face = new Group();
  body.castShadow = true;
  const eyes = [-0.36, 0.36].map((x) => {
    const eye = new Mesh(ball, white), pupil = new Mesh(ball, black);
    eye.position.set(x, 0.2, 0.87);
    face.add(eye, pupil);
    return { x, eye, pupil };
  });
  marble.add(body, face);
  scene.add(marble);
  return Object.assign(marble, { lane, body, face, eyes, hop: 0, lift: 0, blink: Math.random() * 5 });
}

function look(marble, x, y, dt) {
  marble.blink -= dt;
  if (marble.blink < 0) marble.blink = 2 + Math.random() * 5;
  const open = marble.blink < 0.13 ? 0.12 : 1;
  marble.face.rotation.set(-y * 0.13, x * 0.13, 0);
  for (const { x: place, eye, pupil } of marble.eyes) {
    eye.scale.set(0.31, 0.37 * open, 0.16);
    pupil.scale.set(0.17, 0.2 * open, 0.08);
    pupil.position.set(place + x * 0.028, 0.2 + y * 0.03, 1);
  }
}

// ---------- Build it for this screen and this team ----------

const cream = new Color("#fff7e6"), paints = COLOURS.map((colour) => new Color(colour));
const ribbon = new Mesh(new BufferGeometry(), new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.35, side: DoubleSide }));
ribbon.castShadow = ribbon.receiveShadow = true;
scene.add(ribbon);
const bowl = new Mesh(new LatheGeometry([[0, -1], [0.55, -0.96], [0.85, -0.62], [1, -0.06], [1.07, 0], [1.14, -0.06], [1.0, -0.72], [0.62, -1.12], [0, -1.14]].map((point) => new Vector2(...point)), 72), new MeshPhysicalMaterial({ color: "#fff7e6", roughness: 0.4, clearcoat: 0.5, side: DoubleSide }));
bowl.castShadow = bowl.receiveShadow = true;
bowl.rotation.x = TILT;
scene.add(bowl);

let people = Number(document.getElementById("people").textContent), width = 0.6, way = { length: 1, frames: [] }, rolling = [], resting = [], drawn = 0;
const laneAt = (lane) => (lane - (people - 1) / 2) * width;

function build() {
  const wide = innerWidth, high = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(wide, high, false);
  camera.aspect = wide / high;
  camera.updateProjectionMatrix();
  camera.position.x = wide / UNIT / 2;
  camera.position.z = high / UNIT / 2 / Math.tan(MathUtils.degToRad(camera.fov / 2));
  const reach = Math.max(wide, high) / UNIT * 0.75;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 60 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.setScalar(wide < 700 ? 1024 : 2048);

  // A larger team gets narrower lanes, so that the ribbon keeps its place on the page.
  width = Math.min(0.62, Math.max(0.27, wide / 2320)) * (people > 4 ? 4.4 / people : 1);
  const half = people * width / 2, groove = width * 0.44, deep = width * 0.36, size = width * 0.42;
  const marks = [...document.querySelectorAll(".way")].map((mark) => {
    const { left, top } = mark.getBoundingClientRect();
    return new Vector3(left / UNIT, -(top + scrollY) / UNIT, Number(mark.dataset.z ?? 0));
  });
  way = trace(marks, half * 1.7 + 0.35);

  // Across the ribbon: an edge, one round groove for each person with paint on its floor, and an edge.
  const outline = [[-half - width * 0.14, -width * 0.3, cream], [-half - width * 0.16, width * 0.16, cream], [-half - width * 0.06, width * 0.24, cream]];
  for (let lane = 0; lane < people; lane++) for (const [step, colour] of [[0, cream], [1, cream], [2, cream], [2, paints[lane]], [3, paints[lane]], [4, paints[lane]], [5, paints[lane]], [6, paints[lane]], [7, paints[lane]], [8, paints[lane]], [8, cream], [9, cream], [10, cream]]) {
    const angle = Math.PI * (1 - step / 10);
    outline.push([laneAt(lane) + Math.cos(angle) * groove, width * 0.2 - Math.sin(angle) * deep, colour]);
  }
  outline.push([half + width * 0.06, width * 0.24, cream], [half + width * 0.16, width * 0.16, cream], [half + width * 0.14, -width * 0.3, cream]);
  ribbon.geometry.dispose();
  ribbon.geometry = sweep(way.frames, outline);

  for (const marble of [...rolling, ...resting]) scene.remove(marble);
  const each = Math.round((way.length + 1.5) / EVERY);
  rolling = Array.from({ length: each * people }, (_, i) => {
    const lane = i % people;
    return Object.assign(makeMarble(lane), { at: ((i / people | 0) + lane * 0.382 % 1) / each, hop: 0.9 });
  });
  const end = way.frames.at(-1), r = half * 1.12 + 0.12;
  bowl.scale.setScalar(r);
  bowl.position.copy(end.p).addScaledVector(end.along, r * 0.72).addScaledVector(up, -r * 0.42);
  // A heap, from the outside of the bowl to its middle: how far out, and how high.
  resting = [[0.72, -0.36], [0.44, -0.3], [0.14, -0.28], [0.5, 0], [0.2, 0.08]].flatMap(([far, height], ring) => {
    const count = Math.max(1, Math.floor(Math.PI * far * r / size / 1.02));
    return Array.from({ length: count }, (_, i) => {
      const angle = i / count * 2 * Math.PI + ring * 0.7, marble = makeMarble((i + ring) % people);
      const place = new Vector3(Math.cos(angle) * far * r, height * r, Math.sin(angle) * far * r).applyAxisAngle(new Vector3(1, 0, 0), TILT);
      marble.rest = place.add(bowl.position);
      marble.body.rotation.set(angle, angle * 2, 0);
      return marble;
    });
  });
  for (const marble of [...rolling, ...resting]) marble.scale.setScalar(size);
}

// ---------- Move it ----------

const pointer = { x: -1e4, y: 0 }, stop = document.getElementById("stop");
let isStopped = false;
const isStill = () => isStopped || calm.matches;
let last = performance.now(), clock = 0, seen = scrollY, push = 0;

function draw(now) {
  const dt = MathUtils.clamp((now - last) / 1000, 0, 0.05), size = width * 0.42;
  last = now;
  push += (Math.min(6, Math.abs(scrollY - seen) / 60) - push) * 0.1; // The run goes faster while the visitor scrolls.
  seen = scrollY;
  if (!isStill()) clock += dt * (SPEED + push);
  camera.position.y = -(scrollY + innerHeight / 2) / UNIT;
  sun.target.position.set(camera.position.x, camera.position.y, 0);
  sun.position.set(camera.position.x - 7, camera.position.y + 11, 16);
  const mouse = { x: pointer.x / UNIT, y: -(pointer.y + scrollY) / UNIT }, reach = innerHeight / UNIT * 0.6;

  // At the start the ribbon runs into the page.
  if (drawn < 1) {
    drawn = isStill() ? 1 : Math.min(1, drawn + dt / 1.6 * Math.min(1, 14 / way.length) + drawn * dt * 1.2);
    const all = ribbon.geometry.index.count, steps = way.frames.length - 1;
    ribbon.geometry.setDrawRange(0, drawn < 1 ? Math.floor(drawn * steps) * all / steps : all);
  }

  const goal = new Vector3();
  const see = (marble, x, y) => {
    const near = Math.hypot(mouse.x - marble.position.x, mouse.y - marble.position.y);
    goal.set(pointer.x < 0 ? x : mouse.x - marble.position.x, pointer.x < 0 ? y : mouse.y - marble.position.y, 0).clampLength(0, 3);
    look(marble, goal.x, goal.y, dt);
    if (near < size * 1.4 && marble.hop < 0.01 && !isStill()) marble.lift = 3.2; // It jumps when you touch it.
    marble.lift -= dt * 9;
    marble.hop = Math.max(0, marble.hop + marble.lift * dt);
    if (!marble.hop) marble.lift = 0;
  };

  for (const marble of rolling) {
    const far = (marble.at * (way.length + 1.5) + clock) % (way.length + 1.5), over = Math.max(0, far - way.length);
    const frame = way.frames[Math.min(way.frames.length - 1, far / way.length * (way.frames.length - 1) | 0)];
    marble.visible = Math.abs(frame.p.y - camera.position.y) < reach + 1 && far < drawn * way.length + (drawn === 1 ? 2 : 0);
    if (!marble.visible) continue;
    marble.position.copy(frame.p).addScaledVector(frame.side, laneAt(marble.lane) * (1 - over * 0.4)).addScaledVector(frame.top, width * 0.26 + marble.hop).addScaledVector(frame.along, over).addScaledVector(up, -over * over);
    marble.body.quaternion.setFromAxisAngle(frame.side, -far / size);
    see(marble, frame.along.x, frame.along.y);
  }
  for (const marble of resting) {
    marble.visible = drawn === 1 && Math.abs(marble.rest.y - camera.position.y) < reach + 2;
    if (!marble.visible) continue;
    marble.position.copy(marble.rest).addScaledVector(up, marble.hop);
    see(marble, 0, 0);
  }
  bowl.visible = drawn === 1;
  renderer.render(scene, camera);
}

/** A run that stands still needs a new picture only when the page moves. */
const drawStill = () => { if (isStill()) requestAnimationFrame(draw); };

addEventListener("pointermove", (event) => { if (event.pointerType === "mouse") Object.assign(pointer, { x: event.clientX, y: event.clientY }); }, { passive: true });
addEventListener("team", (event) => { people = event.detail; build(); drawStill(); });

await document.fonts.ready; // The words decide how long the page is.
build();
let wait;
new ResizeObserver(() => { clearTimeout(wait); wait = setTimeout(() => { build(); drawStill(); }, 150); }).observe(document.body);

function go() {
  renderer.setAnimationLoop(isStill() ? null : draw);
  stop.hidden = calm.matches; // Then nothing moves, so there is nothing to stop.
  stop.setAttribute("aria-pressed", isStopped);
  drawStill();
}
addEventListener("scroll", drawStill, { passive: true });
calm.addEventListener("change", go);
stop.addEventListener("click", () => { isStopped = !isStopped; go(); });
go();
