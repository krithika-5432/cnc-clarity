// Builds public/models/cnc-machining-centre.glb: an original vertical machining centre model created for
// CNC Clarity (no third-party geometry). Units are metres, +Y up, the machine front faces +Z.
//
// Animated parts are separate named nodes so the hero can move them in mechanically plausible ways:
//   "saddle"  Y-axis traverse (along Z in scene space); carries the table
//   "table"   X-axis traverse (table, vise and workpiece)
//   "head"    Z-axis (vertical) travel of the spindle head
//   "spindle" rotation about the spindle axis (holder and cutter)
// Static parts are merged per material to keep draw calls low.
//
// Usage: node scripts/build-cnc-model.mjs
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// GLTFExporter uses FileReader for binary output; Node has Blob but not FileReader.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then((b) => { this.result = b; this.onloadend?.(); this.onload?.({ target: this }); }); }
  readAsDataURL(blob) { blob.arrayBuffer().then((b) => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString("base64")}`; this.onloadend?.(); this.onload?.({ target: this }); }); }
};

/* ------------------------------------------------------------------ materials */
const std = (name, color, roughness, metalness, extra = {}) =>
  Object.assign(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }), { name });
// Palette (strict): matte black #202020, dark charcoal #2B2B2B, industrial grey #686868, light metallic grey
// #B8B8B5, off-white #F0F0ED, CNC Clarity orange #C44D20, orange highlight #E66A37. The emergency stop and
// coolant hoses use the theme orange (as requested). Kept on purpose: the e-stop's yellow ring and the stack
// light (red / amber / green), which follow safety conventions.
const M = {
  panel: std("enclosure-off-white", 0xf0f0ed, 0.5, 0.15),
  apron: std("enclosure-metallic-grey", 0xb8b8b5, 0.38, 0.55),
  charcoal: std("dark-charcoal", 0x2b2b2b, 0.6, 0.25),
  doorFrame: std("door-frame-charcoal", 0x2b2b2b, 0.5, 0.35),
  housing: std("pendant-housing-black", 0x202020, 0.7, 0.2),
  accent: std("accent-orange", 0xc44d20, 0.45, 0.1),
  accentHi: std("accent-orange-highlight", 0xe66a37, 0.4, 0.1),
  casting: std("casting-industrial-grey", 0x686868, 0.5, 0.45),
  steel: std("machined-steel", 0xb8b8b5, 0.28, 0.95),
  darkSteel: std("dark-steel", 0x686868, 0.38, 0.9),
  stainless: std("interior-grey", 0x686868, 0.45, 0.8),
  aluminium: std("workpiece-aluminium", 0xf0f0ed, 0.32, 0.85),
  carbide: std("carbide-tool", 0x686868, 0.3, 0.95),
  holder: std("tool-holder", 0x202020, 0.35, 0.8),
  rubber: std("rubber-seal", 0x202020, 0.85, 0.0),
  coolantHose: std("coolant-hose", 0xc44d20, 0.45, 0.1),
  hoseNozzle: std("coolant-nozzle", 0x2b2b2b, 0.4, 0.3),
  screen: std("hmi-screen", 0x2b2b2b, 0.25, 0.1, { emissive: new THREE.Color(0x202020), emissiveIntensity: 1 }),
  key: std("keypad", 0x2b2b2b, 0.6, 0.2),
  estop: std("estop-orange", 0xc44d20, 0.35, 0.05),
  estopRing: std("estop-yellow", 0xf2c200, 0.45, 0.05),
  lamp: std("work-lamp", 0xffffff, 0.3, 0.0, { emissive: new THREE.Color(0xf0f0ed), emissiveIntensity: 2.2 }),
  towerGreen: std("tower-green", 0x2ecc71, 0.3, 0.0, { emissive: new THREE.Color(0x22c55e), emissiveIntensity: 1.6, transparent: true, opacity: 0.95 }),
  towerAmber: std("tower-amber", 0x8a5a12, 0.35, 0.0, { transparent: true, opacity: 0.85 }),
  towerRed: std("tower-red", 0x6b1414, 0.35, 0.0, { transparent: true, opacity: 0.85 }),
  glass: Object.assign(new THREE.MeshPhysicalMaterial({ color: 0x2b2b2b, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.3, depthWrite: false }), { name: "tinted-window" }),
};

/* ------------------------------------------------------------------ helpers */
// Static geometry is collected per material and merged at the end.
const buckets = new Map();
function add(geo, mat, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)));
  for (const k of Object.keys(g.attributes)) if (!["position", "normal"].includes(k)) g.deleteAttribute(k); // untextured: UVs are not needed
  if (!buckets.has(mat)) buckets.set(mat, []);
  buckets.get(mat).push(g);
}
const box = (w, h, d, mat, p, radius = 0.006, r) => add(radius > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d), mat, { p, r });
const cyl = (rt, rb, h, mat, p, r, seg = 40) => add(new THREE.CylinderGeometry(rt, rb, h, seg), mat, { p, r });

function bake(target, entries = buckets) {
  for (const [mat, geos] of entries) {
    const merged = mergeVertices(mergeGeometries(geos, false), 1e-5);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `${target.name || "static"}-${mat.name}`;
    target.add(mesh);
  }
}
// Moving parts get their own buckets.
function part(name, build) {
  const saved = new Map(buckets);
  buckets.clear();
  build();
  const g = new THREE.Group();
  g.name = name;
  bake(g);
  buckets.clear();
  for (const [k, v] of saved) buckets.set(k, v);
  return g;
}

/* ------------------------------------------------------------------ dimensions */
const W = 2.4; // enclosure width
const D = 1.9; // enclosure depth
const H = 2.35; // enclosure height
const T = 0.035; // sheet thickness
const FZ = D / 2; // front face z
const OPEN = { x0: -1.02, x1: 0.78, y0: 0.92, y1: 2.04 }; // front opening
const BED = 0.86; // chip pan / interior floor height

/* ------------------------------------------------------------------ base */
box(W + 0.06, 0.14, D + 0.04, M.charcoal, [0, 0.07, 0], 0.01);
for (const x of [-1.05, 1.05]) for (const z of [-0.8, 0.8]) {
  cyl(0.05, 0.06, 0.04, M.darkSteel, [x, 0.02, z]);
}
// Toe kick recess along the front.
box(W - 0.2, 0.06, 0.02, M.rubber, [0, 0.12, FZ + 0.01], 0);

/* ------------------------------------------------------------------ enclosure shell */
box(W, H - 0.14, T, M.panel, [0, 0.14 + (H - 0.14) / 2, -FZ + T / 2], 0.01); // back
box(T, H - 0.14, D, M.panel, [-W / 2 + T / 2, 0.14 + (H - 0.14) / 2, 0], 0.01); // left side
box(T, H - 0.14, D, M.panel, [W / 2 - T / 2, 0.14 + (H - 0.14) / 2, 0], 0.01); // right side
box(W, T, D, M.panel, [0, H - T / 2, 0], 0.01); // roof
// Front: lower apron, header, left pillar, right control column.
box(W - 2 * T - 0.004, OPEN.y0 - 0.14, T * 2, M.apron, [0, 0.14 + (OPEN.y0 - 0.14) / 2, FZ - T + 0.004], 0.012);
for (const x of [-0.6, 0.6]) box(0.004, OPEN.y0 - 0.3, 0.004, M.rubber, [x, 0.14 + (OPEN.y0 - 0.14) / 2, FZ + 0.001], 0); // apron panel seams
for (const z of [-0.3, 0.45]) box(0.004, H - 0.3, 0.004, M.rubber, [-W / 2 - 0.001, H / 2 + 0.05, z], 0); // side seams
box(W, H - OPEN.y1, T * 2, M.panel, [0, OPEN.y1 + (H - OPEN.y1) / 2, FZ - T], 0.012);
box(OPEN.x0 + W / 2, OPEN.y1 - OPEN.y0, T * 2, M.panel, [(-W / 2 + OPEN.x0) / 2, (OPEN.y0 + OPEN.y1) / 2, FZ - T], 0.01);
box(W / 2 - OPEN.x1, OPEN.y1 - OPEN.y0, T * 2, M.panel, [(OPEN.x1 + W / 2) / 2, (OPEN.y0 + OPEN.y1) / 2, FZ - T], 0.01);
// Charcoal framing band and orange accent stripe on the header.
box(W + 0.004, 0.05, T * 2 + 0.006, M.charcoal, [0, OPEN.y1 + 0.025, FZ - T], 0.004);
box(W + 0.004, 0.035, T * 2 + 0.008, M.accent, [0, H - 0.09, FZ - T], 0.004);
box(0.62, 0.11, 0.012, M.charcoal, [-0.62, OPEN.y1 + 0.17, FZ + 0.006], 0.01); // name plate
box(0.5, 0.025, 0.004, M.accentHi, [-0.62, OPEN.y1 + 0.17, FZ + 0.013], 0.003);
// Rubber seal around the opening.
box(OPEN.x1 - OPEN.x0, 0.02, 0.02, M.rubber, [(OPEN.x0 + OPEN.x1) / 2, OPEN.y0, FZ + 0.005], 0);
box(OPEN.x1 - OPEN.x0, 0.02, 0.02, M.rubber, [(OPEN.x0 + OPEN.x1) / 2, OPEN.y1, FZ + 0.005], 0);
// Door tracks.
box(OPEN.x1 - OPEN.x0 + 0.1, 0.03, 0.12, M.darkSteel, [(OPEN.x0 + OPEN.x1) / 2, OPEN.y1 + 0.02, FZ + 0.06], 0.004);
box(OPEN.x1 - OPEN.x0 + 0.1, 0.03, 0.12, M.darkSteel, [(OPEN.x0 + OPEN.x1) / 2, OPEN.y0 - 0.025, FZ + 0.06], 0.004);
// Side ventilation louvres and service panel.
for (let i = 0; i < 9; i++) box(0.006, 0.018, 0.42, M.charcoal, [W / 2 + 0.002, 0.45 + i * 0.045, -0.45], 0.003);
box(0.006, 0.9, 0.7, M.charcoal, [W / 2 + 0.001, 1.25, 0.35], 0.004);
box(0.008, 0.88, 0.68, M.panel, [W / 2 + 0.004, 1.25, 0.35], 0.006);
box(0.02, 0.12, 0.03, M.darkSteel, [W / 2 + 0.015, 1.25, 0.65], 0.006);
// Rear electrical cabinet and coolant tank.
box(0.9, 1.7, 0.42, M.panel, [0.55, 0.14 + 0.85, -FZ - 0.21], 0.012);
box(0.004, 1.6, 0.004, M.charcoal, [0.55, 0.99, -FZ - 0.42], 0);
box(1.1, 0.42, 0.55, M.charcoal, [-0.55, 0.35, -FZ - 0.28], 0.012);

/* ------------------------------------------------------------------ interior */
box(W - 2 * T - 0.01, 0.03, D - 0.1, M.stainless, [0, BED, 0], 0.004); // chip pan
box(W - 2 * T - 0.01, 1.3, 0.01, M.stainless, [0, BED + 0.65, -FZ + T + 0.02], 0); // back liner
box(0.01, 1.2, D - 0.15, M.stainless, [-W / 2 + T + 0.01, BED + 0.6, 0], 0);
box(0.01, 1.2, D - 0.15, M.stainless, [W / 2 - T - 0.01, BED + 0.6, 0], 0);
// Sloped chip guards.
box(W - 0.12, 0.012, 0.32, M.stainless, [0, BED + 0.1, 0.62], 0, [-0.5, 0, 0]);
// Interior LED work lamp.
box(1.2, 0.02, 0.05, M.lamp, [-0.1, OPEN.y1 - 0.05, FZ - 0.1], 0.006);
box(1.24, 0.03, 0.07, M.darkSteel, [-0.1, OPEN.y1 - 0.03, FZ - 0.1], 0.006);

// Column: a ribbed casting at the back carrying the spindle head.
const COL = { x: 0.15, z: -0.48, w: 0.62, d: 0.5, y0: BED, y1: 2.2 };
box(COL.w, COL.y1 - COL.y0, COL.d, M.charcoal, [COL.x, (COL.y0 + COL.y1) / 2, COL.z], 0.02);
for (const dx of [-0.2, 0.2]) box(0.07, COL.y1 - COL.y0 - 0.1, 0.04, M.steel, [COL.x + dx, (COL.y0 + COL.y1) / 2, COL.z + COL.d / 2 + 0.02], 0.006); // linear guides
// Way covers (bellows) on the column face.
for (let i = 0; i < 10; i++) box(0.32, 0.012, 0.03, M.darkSteel, [COL.x, 1.1 + i * 0.022, COL.z + COL.d / 2 + 0.02], 0.003);

// Y-axis bed ways (static); the saddle riding on them is a moving part below.
box(0.84, 0.02, 1.2, M.casting, [0, BED + 0.022, 0.05], 0.006);
for (const dx of [-0.3, 0.3]) box(0.05, 0.02, 1.16, M.steel, [dx, BED + 0.035, 0.05], 0.004);

// Tool changer carousel (umbrella type) on the left.
const TC = { x: -0.62, y: 1.78, z: -0.32 };
cyl(0.26, 0.26, 0.05, M.casting, [TC.x, TC.y + 0.18, TC.z]);
cyl(0.04, 0.04, 0.3, M.darkSteel, [TC.x, TC.y + 0.36, TC.z]);
for (let i = 0; i < 16; i++) {
  const a = (i / 16) * Math.PI * 2;
  const x = TC.x + Math.cos(a) * 0.22;
  const z = TC.z + Math.sin(a) * 0.22;
  cyl(0.028, 0.018, 0.06, M.holder, [x, TC.y + 0.12, z], [0, 0, 0], 20);
  cyl(0.024, 0.024, 0.02, M.steel, [x, TC.y + 0.08, z], [0, 0, 0], 20);
  const len = 0.05 + (i % 4) * 0.02;
  cyl(0.008 + (i % 3) * 0.004, 0.008 + (i % 3) * 0.004, len, M.carbide, [x, TC.y + 0.07 - len / 2, z], [0, 0, 0], 12);
}
box(0.6, 0.3, 0.02, M.stainless, [TC.x + 0.02, TC.y + 0.05, TC.z + 0.33], 0.004); // carousel guard

// Coolant hoses: articulated ball-and-socket segments along a curve, ending in orange nozzles.
function hose(points) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const n = 26;
  for (let i = 0; i <= n; i++) {
    const p = curve.getPoint(i / n);
    add(new THREE.SphereGeometry(0.014, 14, 10), M.coolantHose, { p: [p.x, p.y, p.z], s: [1, 0.85, 1] });
  }
  const end = curve.getPoint(1);
  const dir = curve.getTangent(1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const e = new THREE.Euler().setFromQuaternion(q);
  add(new THREE.CylinderGeometry(0.006, 0.011, 0.035, 16), M.hoseNozzle, { p: [end.x + dir.x * 0.015, end.y + dir.y * 0.015, end.z + dir.z * 0.015], r: [e.x, e.y, e.z] });
}

/* ------------------------------------------------------------------ doors (sliding, glazed) */
function door(cx, z) {
  const w = 0.96, h = OPEN.y1 - OPEN.y0 + 0.08, cy = (OPEN.y0 + OPEN.y1) / 2;
  const fw = 0.075;
  box(w, fw, 0.04, M.doorFrame, [cx, cy + h / 2 - fw / 2, z], 0.01);
  box(w, fw * 2.2, 0.04, M.doorFrame, [cx, cy - h / 2 + fw * 1.1, z], 0.01);
  box(fw, h, 0.04, M.doorFrame, [cx - w / 2 + fw / 2, cy, z], 0.01);
  box(fw, h, 0.04, M.doorFrame, [cx + w / 2 - fw / 2, cy, z], 0.01);
  box(w - 2 * fw + 0.02, h - fw * 3.2 + 0.02, 0.012, M.rubber, [cx, cy + fw * 0.6, z], 0.004);
  box(w - 2 * fw - 0.01, h - fw * 3.2 - 0.01, 0.008, M.glass, [cx, cy + fw * 0.6, z + 0.002], 0);
  // Handle.
  cyl(0.014, 0.014, 0.42, M.steel, [cx + w / 2 - 0.12, cy, z + 0.065], [0, 0, 0], 20);
  for (const dy of [-0.19, 0.19]) box(0.03, 0.03, 0.05, M.steel, [cx + w / 2 - 0.12, cy + dy, z + 0.04], 0.006);
}
door(-0.56, FZ + 0.035); // left door closed
door(-0.1, FZ + 0.09); // right door slid open over the left door, exposing the work zone

/* ------------------------------------------------------------------ control pendant */
const PX = 1.34, PY = 1.45, PZ = FZ + 0.18;
box(0.06, 0.06, 0.24, M.darkSteel, [W / 2 + 0.02, 1.95, FZ + 0.06], 0.01); // swing arm
cyl(0.03, 0.03, 0.42, M.darkSteel, [PX, 1.76, FZ + 0.17], [0, 0, 0], 24);
const tilt = [-0.18, -0.35, 0];
const P = (dx, dy, dz) => {
  const v = new THREE.Vector3(dx, dy, dz).applyEuler(new THREE.Euler(...tilt));
  return [PX + v.x, PY + v.y, PZ + v.z];
};
box(0.5, 0.66, 0.11, M.housing, P(0, 0, 0), 0.02, tilt);
box(0.36, 0.25, 0.008, M.screen, P(0, 0.15, 0.056), 0.004, tilt);
for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) box(0.04, 0.03, 0.012, M.key, P(-0.15 + c * 0.05, -0.06 - r * 0.042, 0.058), 0.004, tilt);
cyl(0.034, 0.034, 0.02, M.estopRing, P(-0.15, -0.26, 0.06), [tilt[0] + Math.PI / 2, tilt[1], 0]);
cyl(0.026, 0.03, 0.03, M.estop, P(-0.15, -0.26, 0.08), [tilt[0] + Math.PI / 2, tilt[1], 0]);
cyl(0.04, 0.04, 0.018, M.steel, P(0.1, -0.26, 0.062), [tilt[0] + Math.PI / 2, tilt[1], 0]); // handwheel
cyl(0.012, 0.012, 0.03, M.darkSteel, P(0.0, -0.26, 0.068), [tilt[0] + Math.PI / 2, tilt[1], 0]); // feed override knob

/* ------------------------------------------------------------------ light tower */
const LT = [W / 2 - 0.16, H, -FZ + 0.2];
cyl(0.02, 0.02, 0.12, M.darkSteel, [LT[0], LT[1] + 0.06, LT[2]]);
cyl(0.038, 0.038, 0.07, M.towerRed, [LT[0], LT[1] + 0.155, LT[2]]);
cyl(0.038, 0.038, 0.07, M.towerAmber, [LT[0], LT[1] + 0.225, LT[2]]);
cyl(0.038, 0.038, 0.07, M.towerGreen, [LT[0], LT[1] + 0.295, LT[2]]);
cyl(0.03, 0.038, 0.02, M.charcoal, [LT[0], LT[1] + 0.34, LT[2]]);

// Coolant hoses mounted under the spindle head housing, aimed at the cutter.
hose([[COL.x - 0.13, 1.6, -0.02], [COL.x - 0.17, 1.5, 0.03], [COL.x - 0.1, 1.38, 0.04], [COL.x - 0.035, 1.3, 0.02]]);
hose([[COL.x + 0.13, 1.6, -0.02], [COL.x + 0.18, 1.48, 0.0], [COL.x + 0.1, 1.37, 0.05], [COL.x + 0.035, 1.3, 0.025]]);

/* ------------------------------------------------------------------ moving parts */
const TABLE_TOP = BED + 0.165;
const saddle = part("saddle", () => {
  box(1.1, 0.07, 0.72, M.casting, [0, BED + 0.08, 0.05], 0.015);
  for (const dz of [-0.22, 0.22]) box(1.0, 0.03, 0.06, M.steel, [0, BED + 0.115, 0.05 + dz], 0.006);
});
const table = part("table", () => {
  box(1.36, 0.1, 0.5, M.casting, [0, TABLE_TOP - 0.05, 0.05], 0.012);
  box(1.38, 0.012, 0.52, M.steel, [0, TABLE_TOP + 0.004, 0.05], 0.004);
  for (let i = 0; i < 4; i++) box(1.36, 0.008, 0.024, M.rubber, [0, TABLE_TOP + 0.007, -0.13 + i * 0.12 + 0.05], 0);
  // Vise.
  box(0.36, 0.07, 0.2, M.casting, [0, TABLE_TOP + 0.045, 0.05], 0.01);
  box(0.36, 0.09, 0.04, M.darkSteel, [0, TABLE_TOP + 0.12, -0.035], 0.006);
  box(0.36, 0.09, 0.04, M.darkSteel, [0, TABLE_TOP + 0.12, 0.135], 0.006);
  cyl(0.012, 0.012, 0.18, M.steel, [0, TABLE_TOP + 0.06, 0.23], [Math.PI / 2, 0, 0], 20);
  box(0.03, 0.03, 0.03, M.steel, [0, TABLE_TOP + 0.06, 0.33], 0.006);
  for (const x of [-0.5, 0.5]) box(0.08, 0.03, 0.06, M.darkSteel, [x, TABLE_TOP + 0.02, 0.05], 0.006); // clamps
  // Aluminium workpiece (stock block); the cut itself is drawn live by the hero.
  const wy = TABLE_TOP + 0.165;
  box(0.3, 0.07, 0.13, M.aluminium, [0, wy, 0.05], 0.002);
});
const head = part("head", () => {
  // Spindle head housing riding on the column guides, with the spindle motor on top.
  box(0.36, 0.55, 0.42, M.charcoal, [COL.x, 1.84, COL.z + 0.4], 0.025);
  box(0.37, 0.04, 0.43, M.accent, [COL.x, 2.04, COL.z + 0.4], 0.01);
  cyl(0.11, 0.11, 0.17, M.charcoal, [COL.x, 2.15, COL.z + 0.42], [0, 0, 0], 40);
  cyl(0.115, 0.115, 0.02, M.darkSteel, [COL.x, 2.245, COL.z + 0.42]);
  box(0.06, 0.04, 0.1, M.darkSteel, [COL.x + 0.12, 2.17, COL.z + 0.42], 0.008);
  cyl(0.085, 0.085, 0.09, M.darkSteel, [COL.x, 1.53, 0.0], [0, 0, 0], 40); // spindle quill housing
  cyl(0.09, 0.09, 0.012, M.steel, [COL.x, 1.48, 0.0], [0, 0, 0], 40);
});
const spindle = part("spindle", () => {
  // Built around the spindle axis (x = 0, z = 0) and positioned below.
  cyl(0.07, 0.07, 0.045, M.steel, [0, -0.02, 0], [0, 0, 0], 40); // spindle nose
  box(0.03, 0.03, 0.03, M.darkSteel, [0.075, -0.02, 0], 0.004); // drive key (makes rotation readable)
  cyl(0.05, 0.05, 0.03, M.holder, [0, -0.06, 0], [0, 0, 0], 40); // holder flange
  box(0.02, 0.02, 0.03, M.steel, [0.045, -0.06, 0], 0.003);
  cyl(0.032, 0.046, 0.06, M.holder, [0, -0.105, 0], [0, 0, 0], 40); // taper
  cyl(0.024, 0.03, 0.03, M.steel, [0, -0.15, 0], [0, 0, 0], 32); // collet nut
  cyl(0.011, 0.011, 0.07, M.carbide, [0, -0.2, 0], [0, 0, 0], 20); // end mill
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    box(0.004, 0.06, 0.004, M.darkSteel, [Math.cos(a) * 0.01, -0.205, Math.sin(a) * 0.01], 0, [0.35 * Math.cos(a), a, 0.35 * Math.sin(a)]); // flutes
  }
});
spindle.position.set(COL.x, 1.47, 0.0);

/* ------------------------------------------------------------------ assemble and export */
const root = new THREE.Group();
root.name = "cnc-machining-centre";
const staticGroup = new THREE.Group();
staticGroup.name = "frame";
bake(staticGroup);
head.add(spindle);
saddle.add(table);
// Empty node marking the controller display surface, so the hero can mount a live screen on it.
const screenAnchor = new THREE.Object3D();
screenAnchor.name = "screen-anchor";
screenAnchor.position.set(...P(0, 0.15, 0.0612));
screenAnchor.rotation.set(...tilt);
root.add(staticGroup, saddle, head, screenAnchor);
root.userData = {
  generator: "apps/web/scripts/build-cnc-model.mjs",
  licence: "Original model created for CNC Clarity",
  spindleTipY: 1.47 - 0.235,
  workpieceTopY: TABLE_TOP + 0.165 + 0.035,
  screenSize: [0.36, 0.25],
};

const exporter = new GLTFExporter();
const glb = await exporter.parseAsync(root, { binary: true, onlyVisible: true });
const out = path.resolve(import.meta.dirname, "..", "public", "models", "cnc-machining-centre.glb");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.from(glb));
let tris = 0, meshes = 0;
root.traverse((o) => { if (o.isMesh) { meshes++; tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; } });
console.log(`wrote ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB, ${meshes} meshes, ${Math.round(tris)} triangles)`);
