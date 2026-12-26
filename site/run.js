// The marble run behind the page. One ribbon with a lane for each person goes through the ".way" marks, from the top of the page to the bowl.
// The marks are normal elements, so site.css decides where the run goes on each screen.
import {
  BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight, InstancedMesh, LatheGeometry, MathUtils, Mesh,
  MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, RoomEnvironment, Scene,
  ShadowMaterial, SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from "./vendor/three.js";
import { openPace } from "./pace.js";

const UNIT = 100; // This many pixels are one unit of the scene, so the run and the words move together.
const TILT = 0.92; // How far the run turns its open side to the reader, in radians.
const SPEED = 1.15; // Units for each second.
const COLOURS = ["#ff4b2b", "#2b3bff", "#00a86b", "#ff6fbf", "#ff9f0a", "#12b5cb"];
const TINTS = ["#ffb7a3", "#a7b0ff", "#8ce9c0", "#ffd3ea", "#ffe2a8", "#b5f1f8"];
const EVERY = 5.8; // Units between two marbles of one lane.

const canvas = document.getElementById("run");
// Switch every drawn bend together, even in browsers without CSS :has().
const drawings = document.querySelectorAll(".still-run");
function showDrawings(show) {
  for (const drawing of drawings) drawing.toggleAttribute("hidden", !show);
}
let firstPicture = true;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const up = new Vector3(0, Math.cos(TILT), Math.sin(TILT));
/** The start is a lot of work. Between its steps, the page can answer a click. */
const pause = () => new Promise((done) => setTimeout(done));

// ---------- Light ----------

// Keep the drawn track if 3D is unavailable or would need software rendering.
const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, failIfMajorPerformanceCaveat: true });
const card = gl?.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
if (!gl || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(card)) throw new Error("No 3D"); // Not each browser says it by itself.
const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.sortObjects = false; // The scene is a few large parts, so there is nothing to sort.
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
const scene = new Scene();
const camera = new PerspectiveCamera(16, 1, 1, 200);
await pause();
// The light comes from a picture of a room. The graphics card gets its shaders ready while the page makes the marbles.
const room = new RoomEnvironment();
renderer.outputColorSpace = "srgb-linear"; // As in that picture, because the shaders depend on it.
const roomIsReady = renderer.compileAsync(room, camera);
renderer.outputColorSpace = SRGBColorSpace;
await pause();
scene.environmentIntensity = 0.5;
scene.add(new HemisphereLight("#ffffff", "#f9efe2", 0.8));
const sun = new DirectionalLight("#fff9ef", 1.7);
sun.castShadow = true;
sun.shadow.radius = 7;
sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);
// The floor shows only the shadow. The colour comes from the page.
const floor = new Mesh(new PlaneGeometry(400, 400), new ShadowMaterial({ color: "#1b1430", opacity: 0.1 }));
floor.receiveShadow = true;
scene.add(floor);

// ---------- The way ----------

/** Straight lines with a true arc at each mark. Two arcs share the line between them, each as much as it needs, so that no arc is tighter than the ribbon.
 * An arc uses "most" of the line on each side of its mark, so a small turn gets a wide arc. */
function trace(marks, most) {
  const bends = marks.map((mark, i) => {
    const before = marks[i - 1], after = marks[i + 1];
    if (!before || !after) return { need: 0 };
    const a = new Vector2(before.x - mark.x, before.y - mark.y), b = new Vector2(after.x - mark.x, after.y - mark.y);
    const [toBefore, toAfter] = [a.length(), b.length()];
    a.normalize(); b.normalize();
    const half = Math.acos(MathUtils.clamp(a.dot(b), -1, 1)) / 2;
    return { a, b, half, toBefore, toAfter, need: 1 / Math.tan(half) }; // The length of line that an arc with a radius of 1 needs.
  });
  const corners = [];
  marks.forEach((mark, i) => {
    const { a, b, half, toBefore, toAfter, need } = bends[i];
    if (!a || need < 1e-3) return corners.push(mark.clone()); // An end, or a straight line.
    const r = Math.min(most / need, toBefore / (need + bends[i - 1].need), toAfter / (need + bends[i + 1].need)), cut = r * need;
    const middle = a.clone().add(b).normalize().multiplyScalar(r / Math.sin(half));
    const start = Math.atan2(a.y * cut - middle.y, a.x * cut - middle.x);
    let turn = Math.atan2(b.y * cut - middle.y, b.x * cut - middle.x) - start;
    if (Math.abs(turn) > Math.PI) turn -= Math.sign(turn) * 2 * Math.PI;
    const from = MathUtils.lerp(mark.z, marks[i - 1].z, cut / toBefore), to = MathUtils.lerp(mark.z, marks[i + 1].z, cut / toAfter);
    const pieces = Math.ceil(Math.abs(turn) * r * 50); // Very small, because a large piece shows as a dent in the edge.
    for (let k = 0; k <= pieces; k++) {
      const t = k / pieces, angle = start + turn * t;
      const height = MathUtils.lerp(MathUtils.lerp(from, mark.z, t), MathUtils.lerp(mark.z, to, t), t); // It changes softly.
      corners.push(new Vector3(mark.x + middle.x + Math.cos(angle) * r, mark.y + middle.y + Math.sin(angle) * r, height));
    }
  });

  const at = [0];
  for (let i = 1; i < corners.length; i++) at.push(at[i - 1] + Math.hypot(corners[i].x - corners[i - 1].x, corners[i].y - corners[i - 1].y));
  const length = at.at(-1), steps = Math.round(length * 10), points = [];
  for (let i = 0, j = 0; i <= steps; i++) {
    const d = length * i / steps;
    while (j < at.length - 2 && at[j + 1] < d) j++;
    points.push(corners[j].clone().lerp(corners[j + 1], (d - at[j]) / (at[j + 1] - at[j] || 1)));
  }
  const frames = points.map((p, i) => {
    const along = new Vector3().subVectors(points[Math.min(steps, i + 1)], points[Math.max(0, i - 1)]).normalize();
    const side = new Vector3(along.x, along.y, 0).cross(up).normalize(); // Without the slope, because a change of height must not bend the edges.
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
  for (const turn of [-512, 0, 512]) { // Also over the two ends, because they meet at the back of the marble.
    pen.setTransform(1, 0, 0, 1, turn, 0);
    PATTERNS[i](pen);
  }
  const map = new CanvasTexture(picture);
  map.colorSpace = SRGBColorSpace;
  return new MeshStandardMaterial({ map, roughness: 0.18 });
});
const ball = new SphereGeometry(1, 36, 24), small = new SphereGeometry(1, 14, 14, -0.2 * Math.PI, 1.4 * Math.PI); // Nobody sees the back of an eye.
const white = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.25 });
const black = new MeshStandardMaterial({ color: "#1b1430", roughness: 0.1 });

/** All parts that look the same are one drawing job for the graphics card: the bodies of one lane, all eyes and all pupils. */
let bodies = [], eyes, pupils;
function makeParts(marbles) {
  for (const part of [...bodies, eyes, pupils].filter(Boolean)) {
    scene.remove(part);
    part.dispose();
  }
  const many = (geometry, material, count) => {
    const part = new InstancedMesh(geometry, material, count);
    part.frustumCulled = false; // It moves, and "draw" leaves out what nobody sees.
    scene.add(part);
    return part;
  };
  bodies = skins.slice(0, people).map((skin, lane) => many(ball, skin, marbles.filter((marble) => marble.lane === lane).length));
  for (const body of bodies) body.castShadow = true;
  eyes = many(small, white, marbles.length * 2);
  pupils = many(small, black, marbles.length * 2);
}
/** One more ball at this place, in the next picture. */
const put = (part, { matrixWorld }) => matrixWorld.toArray(part.instanceMatrix.array, part.count++ * 16);

/** The body rolls. The face does not, so that a marble always looks at somebody. */
function makeMarble(lane) {
  const marble = new Group(), body = new Group(), face = new Group();
  const sides = [-0.36, 0.36].map((x) => {
    const eye = new Group(), pupil = new Group();
    eye.position.set(x, 0.2, 0.87);
    eye.scale.set(0.31, 0.37, 0.16);
    face.add(eye, pupil);
    return { x, eye, pupil };
  });
  marble.add(body, face);
  return Object.assign(marble, { lane, body, face, sides, gaze: new Vector2(), hop: 0, lift: 0, blink: Math.random() * 5 });
}

/** The eyes go softly to a new goal, also if the mouse or a picture comes late. */
function look(marble, goal, dt) {
  marble.blink -= dt;
  if (marble.blink < 0) marble.blink = 2 + Math.random() * 5;
  const isOpen = isStill() || marble.blink > 0.13, { x, y } = marble.gaze.lerp(goal, isStill() ? 1 : 1 - Math.exp(-dt * 12));
  marble.face.rotation.set(-y * 0.13, x * 0.13, 0);
  for (const { x: place, pupil } of marble.sides) {
    if (isOpen) pupil.scale.set(0.17, 0.2, 0.08); else pupil.scale.set(0.26, 0.05, 0.08); // A closed eye is one line.
    pupil.position.set(place + x * 0.028, 0.2 + y * 0.03, 1);
  }
  marble.updateMatrixWorld();
  put(bodies[marble.lane], marble.body);
  for (const { eye, pupil } of marble.sides) {
    if (isOpen) put(eyes, eye);
    put(pupils, pupil);
  }
}

// ---------- Build it for this screen and this team ----------

const rail = new Color("#eef2fc"), bed = new Color("#a7afbe"), edge = new Color("#737c95");
const paints = COLOURS.map((colour) => new Color(colour));
const ribbon = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.64, side: DoubleSide }));
ribbon.castShadow = ribbon.receiveShadow = true;
scene.add(ribbon);
/** A part of an ellipse, from one angle to the other. */
const curve = (x, y, wide, high, from, to) => Array.from({ length: 17 }, (_, i) => {
  const angle = MathUtils.lerp(from, to, i / 16) * Math.PI;
  return new Vector2(x + Math.cos(angle) * wide, y + Math.sin(angle) * high);
});
// The inside, the round edge and the outside.
const bowl = new Mesh(new LatheGeometry([...curve(0, 0, 1, 0.98, -0.5, 0), ...curve(1.07, 0, 0.07, 0.07, 1, 0), ...curve(0, 0, 1.14, 1.12, 0, -0.5)], 96), new MeshStandardMaterial({ color: rail, roughness: 0.5, side: DoubleSide }));
bowl.castShadow = bowl.receiveShadow = true;
bowl.rotation.x = TILT;
scene.add(bowl);

const pointer = { x: -1e4, y: 0 }, stop = document.getElementById("stop");
let isStopped = false;
const isStill = () => isStopped || calm.matches;

let people = Number(document.getElementById("people").textContent), width = 0.6, way = { length: 1, frames: [] }, fall = { far: 1, deep: 1, wait: 1 }, rolling = [], resting = [], high = 1;

// ---------- Fast on each computer ----------

/** From the best picture to the lightest one. "sharp": this many pixels for each pixel of the page, two also on a simple screen, so that the edges are smooth. "shade": the size of the shadow. */
const LEVELS = [{ sharp: 2, shade: 2048 }, { sharp: 1.5, shade: 1024 }, { sharp: 1, shade: 1024 }, { sharp: 1, shade: 0 }, { sharp: 0.7, shade: 0 }];
const MOST = 6e6; // Pixels. A very large screen gets fewer for each pixel of the page.
const pace = openPace(LEVELS.length - 1);
let level = 0, isChosen = false;

function setQuality() {
  const { sharp, shade } = LEVELS[level], size = innerWidth < 700 ? Math.min(shade, 1024) : shade;
  const most = Math.max(0.7, Math.sqrt(MOST / innerWidth / high));
  renderer.setDrawingBufferSize(innerWidth, high, Math.min(sharp, most, level && sharp > 1 ? Math.max(1, devicePixelRatio) : 2));
  sun.castShadow = floor.visible = size > 0;
  if (!size || sun.shadow.mapSize.x === size) return;
  sun.shadow.mapSize.setScalar(size);
  sun.shadow.map?.dispose();
  sun.shadow.map = null;
}

/** After each picture. If pictures come late, the next one is lighter. */
function measure(gap) {
  const next = pace.next(gap);
  if (next === null) return;
  if (next !== "stop") {
    level = next;
    setQuality();
  } else if (!isChosen) stand(true); // Not even the lightest picture is easy. The marbles stand still, and the button starts them again.
}

const laneAt = (lane) => (lane - (people - 1) / 2) * width;

function build() {
  const wide = innerWidth;
  high = canvas.clientHeight; // Not of the window, because that one changes when a phone hides its address bar.
  setQuality();
  camera.aspect = wide / high;
  camera.updateProjectionMatrix();
  camera.position.x = wide / UNIT / 2;
  camera.position.z = high / UNIT / 2 / Math.tan(MathUtils.degToRad(camera.fov / 2));
  const reach = Math.max(wide, high) / UNIT * 0.75;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 60 });
  sun.shadow.camera.updateProjectionMatrix();

  // A larger team gets narrower lanes, so that the ribbon keeps its place on the page.
  width = Math.min(0.62, Math.max(0.34, wide / 2320)) * (people > 4 ? 4.4 / people : 1);
  const half = people * width / 2, groove = width * 0.44, deep = width * 0.36, size = width * 0.42;
  const marks = [...document.querySelectorAll(".way")].map((mark) => {
    const { left, top } = mark.getBoundingClientRect();
    return new Vector3(left / UNIT, -(top + scrollY) / UNIT, Number(mark.dataset.z ?? 0) * width);
  });
  sun.shadow.normalBias = width * 0.2; // Less than this, and the track throws a grainy shadow on itself.
  floor.position.z = -width * 1.7; // Narrow lanes are nearer to the page, so that their shadow does not go under the words.
  way = trace(marks, half * 3);

  // A stripe on the floor of each groove leaves the sides clear behind the marbles.
  const outline = [[-half - width * 0.14, -width * 0.3, edge], [-half - width * 0.16, width * 0.16, rail], [-half - width * 0.06, width * 0.24, rail]];
  for (let lane = 0; lane < people; lane++) {
    const stripe = paints[lane];
    // Two colours at the same point give the stripe a sharp edge.
    for (const [step, colour] of [[0, rail], [1, rail], [2, bed], [3, bed], [4, bed], [4, stripe], [5, stripe], [6, stripe], [6, bed], [7, bed], [8, bed], [9, rail], [10, rail]]) {
      const angle = Math.PI * (1 - step / 10);
      outline.push([laneAt(lane) + Math.cos(angle) * groove, width * 0.2 - Math.sin(angle) * deep, colour]);
    }
  }
  outline.push([half + width * 0.06, width * 0.24, rail], [half + width * 0.16, width * 0.16, rail], [half + width * 0.14, -width * 0.3, edge]);
  ribbon.geometry.dispose();
  ribbon.geometry = sweep(way.frames, outline);
  ribbon.each = outline.length * 6; // Corners of the faces between two points of the way.

  const end = way.frames.at(-1), r = half * 0.95 + width * 0.8;
  bowl.scale.setScalar(r);
  bowl.position.copy(end.p).addScaledVector(end.along, r * 0.4).addScaledVector(up, -r * 0.42);
  bowl.position.y += r * 0.14; // It leans back, so its far edge looks nearer. Now each lane ends above the bowl.
  // Through the air to the middle of the bowl. There a marble waits, until the next one pushes it down.
  fall = { far: r * 0.8, deep: r * 0.68, high: r * 0.14 };
  const each = Math.round((way.length + fall.far) / EVERY);
  fall.wait = (way.length + fall.far) / (each * people - 1);
  const order = [0, 3, 1, 4, 2, 5].filter((lane) => lane < people); // They come to the bowl one after the other.
  rolling = Array.from({ length: each * people }, (_, i) => Object.assign(makeMarble(order[i % people]), { at: i / people / each, hop: isStill() ? 0 : Math.min(0.9, width * 1.5) }));
  // A heap of two layers, as balls lie in a box, so that no marble is in another one. The middle is free for the marbles from the track.
  resting = [];
  const step = size * 2.04, room = (r * 0.91 - size) / step;
  for (const [layer, inner, outer] of [[0, 0.5, room], [1, 1.1, room * 0.85]]) for (let row = -6; row <= 6; row++) for (let place = -9; place <= 9; place++) {
    const x = place + row / 2 + layer / 2, z = (row + layer / 3) * Math.sqrt(3) / 2, far = Math.hypot(x, z);
    if (far < inner || far > outer) continue;
    const marble = makeMarble(resting.length % people);
    marble.rest = new Vector3(x * step, layer * step * 0.82 - r * 0.14, z * step).applyAxisAngle(new Vector3(1, 0, 0), TILT).add(bowl.position);
    marble.body.rotation.set(x, z, 0);
    marble.isFree = layer === 1;
    resting.push(marble);
  }
  for (const marble of [...rolling, ...resting]) marble.scale.setScalar(size);
  makeParts([...rolling, ...resting]);
  pace.skip(); // This work is not a slow picture.
}

// ---------- Move it ----------

const goal = new Vector2(), NAMES = ["p", "along", "side", "top"];
const frame = { p: new Vector3(), along: new Vector3(), side: new Vector3(), top: new Vector3() }; // Where one marble is, between two points of the way.
let last = performance.now(), clock = 0, seen = scrollY, push = 0;

function draw(now) {
  const dt = MathUtils.clamp((now - last) / 1000, 0, 0.05), size = width * 0.42;
  if (!isStill()) measure(now - last);
  last = now;
  push += (Math.min(6, Math.abs(scrollY - seen) / 60) - push) * 0.1; // The run goes faster while the visitor scrolls.
  seen = scrollY;
  if (!isStill()) clock += dt * (SPEED + push);
  camera.position.y = -(scrollY + high / 2) / UNIT;
  sun.target.position.set(camera.position.x, camera.position.y, 0);
  sun.position.set(camera.position.x - 5, camera.position.y + 6, 17); // Nearly from the front, so that the shadow stays near the track.
  const mouse = { x: pointer.x / UNIT, y: -(pointer.y + scrollY) / UNIT }, reach = high / UNIT * 0.6;

  for (const part of [...bodies, eyes, pupils]) part.count = 0;
  const see = (marble, x, y, isFree) => {
    const near = Math.hypot(mouse.x - marble.position.x, mouse.y - marble.position.y);
    goal.set(pointer.x < 0 ? x : mouse.x - marble.position.x, pointer.x < 0 ? y : mouse.y - marble.position.y).clampLength(0, 3);
    look(marble, goal, dt);
    if (isFree && near < size * 1.4 && marble.hop < 0.01 && !isStill()) marble.lift = 3.2; // It jumps when you touch it, if no other marble is above it.
    marble.lift -= dt * 9;
    marble.hop = Math.max(0, marble.hop + marble.lift * dt);
    if (!marble.hop) marble.lift = 0;
  };

  for (const marble of rolling) {
    const lap = way.length + fall.far + fall.wait, far = (marble.at * lap + clock) % lap, over = Math.max(0, far - way.length), air = Math.min(1, over / fall.far);
    const next = Math.max(0, over - fall.wait) / fall.far, push = Math.max(0, size * 2 - fall.deep * (1 - next ** 3)); // The next marble comes down on this one.
    const place = Math.min(0.99999, far / way.length) * (way.frames.length - 1), before = way.frames[place | 0], after = way.frames[(place | 0) + 1];
    for (const name of NAMES) frame[name].lerpVectors(before[name], after[name], place % 1);
    if (Math.abs(frame.p.y - camera.position.y) > reach + 1) continue;
    marble.position.copy(frame.p).addScaledVector(frame.side, laneAt(marble.lane) * (1 - air) ** 2).addScaledVector(frame.top, width * 0.26 + marble.hop).addScaledVector(frame.along, fall.far * air * (1 - air / 2)).addScaledVector(up, -fall.deep * air ** 3 - (air === 1 ? push : 0));
    marble.position.y += fall.high * air; // As the bowl.
    marble.body.quaternion.setFromAxisAngle(frame.side, -far / size);
    see(marble, frame.along.x, frame.along.y, !over);
  }
  for (const marble of resting) {
    if (Math.abs(marble.rest.y - camera.position.y) > reach + 2) continue;
    marble.position.copy(marble.rest).addScaledVector(up, marble.hop);
    see(marble, 0, 0, marble.isFree);
  }
  for (const { instanceMatrix, count } of [...bodies, eyes, pupils]) {
    instanceMatrix.clearUpdateRanges();
    instanceMatrix.addUpdateRange(0, count * 16);
    instanceMatrix.needsUpdate = true;
  }
  // Only the part of the ribbon that this picture shows, and a little more for its shadow.
  const isNear = ({ p }) => Math.abs(p.y - camera.position.y) < reach + people * width, from = Math.max(0, way.frames.findIndex(isNear) - 1), to = way.frames.findLastIndex(isNear) + 1;
  ribbon.geometry.setDrawRange(from * ribbon.each, Math.max(0, to - from) * ribbon.each);
  renderer.render(scene, camera);
  if (firstPicture) {
    showDrawings(false); // Only now can the picture take the place of the drawing.
    firstPicture = false;
  }
}

/** A run that stands still needs a new picture only when the page moves. */
let isAsked = false;
const drawStill = () => {
  if (!isStill() || isAsked) return;
  isAsked = true;
  requestAnimationFrame((now) => { isAsked = false; draw(now); });
};

addEventListener("pointermove", (event) => { if (event.pointerType === "mouse") Object.assign(pointer, { x: event.clientX, y: event.clientY }); }, { passive: true });
addEventListener("team", (event) => { people = event.detail; build(); drawStill(); });

await document.fonts.ready; // The words decide how long the page is.
await roomIsReady;
const light = () => { scene.environment = new PMREMGenerator(renderer).fromScene(room, 0.04).texture; };
light();
canvas.addEventListener("webglcontextrestored", () => { light(); drawStill(); }); // The graphics card made this picture itself, so a card that comes back does not have it.
await pause();
build();
const size = () => [innerWidth, canvas.clientHeight, document.body.offsetHeight].join();
let wait, built = size();
const observer = new ResizeObserver(() => {
  clearTimeout(wait);
  wait = setTimeout(() => {
    if (built === size()) return; // The observer also reports the first size, and that run is there.
    built = size();
    build();
    drawStill();
  }, 150);
});
for (const part of [document.body, canvas]) observer.observe(part); // A lower window does not always change the page.

function go() {
  last = performance.now(); // The time that the run stood still is not a slow picture.
  pace.skip();
  renderer.setAnimationLoop(isStill() ? null : draw);
  stop.hidden = calm.matches; // Then nothing moves, so there is nothing to stop.
  stop.setAttribute("aria-pressed", isStopped);
  drawStill();
}
addEventListener("scroll", drawStill, { passive: true });
calm.addEventListener("change", go);
document.addEventListener("visibilitychange", () => { last = performance.now(); pace.skip(); }); // Nor the time in another tab.
/** The marbles stand still, or they roll again. */
function stand(isNow) {
  isStopped = isNow;
  go();
}
stop.addEventListener("click", () => {
  isChosen = true; // From now on, only the visitor decides.
  stand(!isStopped);
});
await renderer.compileAsync(scene, camera); // The shaders of the first picture, also without a wait of the page.
go();

// A graphics card can stop, for example when the computer sleeps, and not each one comes back. Then the still marble takes the place of the run.
let missing;
canvas.addEventListener("webglcontextlost", () => { missing = setTimeout(() => { showDrawings(true); stop.hidden = true; }, 2000); });
canvas.addEventListener("webglcontextrestored", () => { clearTimeout(missing); showDrawings(false); stop.hidden = calm.matches; });
