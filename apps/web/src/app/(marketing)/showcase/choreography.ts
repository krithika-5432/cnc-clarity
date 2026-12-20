// Choreography for the landing hero: an automatic, looping camera timeline and a deterministic
// machining cycle. Pure functions (no three.js objects) so they can be unit tested and shared by the DOM
// captions, the camera, the live controller screen and the cut simulation.

export type Vec3 = [number, number, number];

/* ------------------------------------------------------------------ machine reference points */
// Values match scripts/build-cnc-model.mjs (metres, +Y up, machine front faces +Z).
export const SPINDLE_X = 0.15; // spindle axis, world X
export const SPINDLE_Z = 0.0; // spindle axis, world Z
export const TOOL_TIP_Y = 1.235; // cutter tip with the head at its zero position
export const WORKPIECE_TOP_Y = 1.225; // top face of the aluminium stock
export const CUT_DEPTH = 0.002; // depth of the contour cut
export const MACHINE_CENTRE: Vec3 = [0, 1.2, 0];

export function smootherstep(x: number) {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/* ------------------------------------------------------------------ automatic camera timeline */
// One loop of the presentation, in seconds. A whole number of machining cycles (3 x 14 s) so the cut is
// always in progress when the camera reaches it.
export const LOOP = 42;
// Offset applied to the machining clock so cutting starts as the camera settles on the cutter.
export const MACHINING_OFFSET = 3.2;
export const loopProgress = (t: number) => (((t % LOOP) + LOOP) % LOOP) / LOOP;

export type Anchors = { screen: Vec3; screenNormal: Vec3 };
export type Shot = { pos: Vec3; target: Vec3; fov: number; frame: [number, number] };
type Key = Shot & { at: number; close?: boolean };

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export function orbit(az: number, el: number, r: number, target: Vec3): Vec3 {
  return [target[0] + Math.sin(az) * Math.cos(el) * r, target[1] + Math.sin(el) * r, target[2] + Math.cos(az) * Math.cos(el) * r];
}

const TOOL: Vec3 = [SPINDLE_X, 1.215, 0.03];

/**
 * Keyframes in loop progress (0..1). Every shot keeps its subject centred in the canvas (`frame`). The last keyframe equals the first so the loop is
 * seamless. The interior path enters and leaves through the open half of the door opening (x 0.4..0.78), so
 * the camera never passes through a panel or the glass.
 */
export function keyframes(a: Anchors, compact: boolean): Key[] {
  // The canvas occupies only the right side of the hero (the top on small screens), so every subject is
  // centred within it and never sits behind the text.
  const F: [number, number] = compact ? [0.5, 0.5] : [0.5, 0.52];
  const C: [number, number] = compact ? [0.5, 0.48] : [0.5, 0.48];
  const hero: Key = { at: 0, pos: orbit(0.62, 0.15, 8.2, MACHINE_CENTRE), target: MACHINE_CENTRE, fov: 30, frame: F };
  const screenShot = (dist: number, side: number, at: number, fov: number): Key => ({
    at, pos: add(add(a.screen, a.screenNormal, dist), [side, 0.03, 0]), target: a.screen, fov, frame: C, close: true,
  });
  const keys: Key[] = [
    hero,
    { at: 0.1, pos: orbit(0.5, 0.13, 5.6, [0.1, 1.25, 0]), target: [0.1, 1.25, 0], fov: 30, frame: F },
    screenShot(1.3, 0.05, 0.2, 28),
    screenShot(1.12, -0.05, 0.3, 27),
    { at: 0.38, pos: [0.86, 1.48, 2.75], target: [SPINDLE_X, 1.2, 0], fov: 30, frame: F },
    { at: 0.46, pos: [0.56, 1.38, 1.08], target: [SPINDLE_X, 1.2, 0.02], fov: 36, frame: C, close: true },
    { at: 0.55, pos: [0.46, 1.35, 0.8], target: [SPINDLE_X, 1.2, 0.02], fov: 34, frame: C, close: true },
    { at: 0.63, pos: [0.4, 1.29, 0.42], target: TOOL, fov: 30, frame: C, close: true },
    { at: 0.8, pos: [0.12, 1.31, 0.46], target: TOOL, fov: 30, frame: C, close: true },
    { at: 0.85, pos: [0.58, 1.38, 0.78], target: [SPINDLE_X, 1.22, 0], fov: 34, frame: C, close: true },
    { at: 0.9, pos: [0.9, 1.6, 2.9], target: [0.1, 1.25, 0], fov: 30, frame: F },
    { ...hero, at: 1 },
  ];
  // Smaller screens get a simplified sequence: no intermediate holds, wider lens.
  if (!compact) return keys;
  return keys
    .filter((_, i) => ![1, 3, 6, 8].includes(i))
    .map((k) => ({ ...k, fov: k.fov + (k.close ? 10 : 8) }));
}

/** Camera shot at a loop progress. `aspect` widens framing on portrait screens. */
export function shotAt(keys: Key[], progress: number, aspect: number): Shot {
  const p = Math.min(1, Math.max(0, progress));
  let i = 0;
  while (i < keys.length - 2 && p > keys[i + 1]!.at) i++;
  const k0 = keys[i]!, k1 = keys[i + 1]!;
  const t = smootherstep((p - k0.at) / (k1.at - k0.at || 1));
  const lerp = (x: number, y: number) => x + (y - x) * t;
  const lerp3 = (x: Vec3, y: Vec3): Vec3 => [lerp(x[0], y[0]), lerp(x[1], y[1]), lerp(x[2], y[2])];
  const pos = lerp3(k0.pos, k1.pos);
  const target = lerp3(k0.target, k1.target);
  // On narrow screens move the camera back along its view line so the subject still fits.
  const close = (k0.close ? 1 - t : 0) + (k1.close ? t : 0);
  const fit = aspect < 1 ? Math.min(1.75, 0.95 / aspect) : 1;
  const k = 1 + (fit - 1) * (1 - close * 0.55);
  return {
    pos: [target[0] + (pos[0] - target[0]) * k, target[1] + (pos[1] - target[1]) * k, target[2] + (pos[2] - target[2]) * k],
    target,
    fov: lerp(k0.fov, k1.fov),
    frame: [lerp(k0.frame[0], k1.frame[0]), lerp(k0.frame[1], k1.frame[1])],
  };
}

/* ------------------------------------------------------------------ machining cycle */
// Contour cut on the top face of the stock, in workpiece coordinates (metres, X along the table, Z = machine Y).
export const PATH: [number, number][] = [[-0.1, 0.0], [0.08, 0.0], [0.08, 0.1], [-0.1, 0.1], [-0.1, 0.0]];
const SEG = PATH.slice(1).map((p, i) => Math.hypot(p[0] - PATH[i]![0], p[1] - PATH[i]![1]));
export const PATH_LENGTH = SEG.reduce((s, l) => s + l, 0);

export function pathPoint(u: number): { x: number; z: number; edge: number; heading: number } {
  let d = Math.min(1, Math.max(0, u)) * PATH_LENGTH;
  for (let i = 0; i < SEG.length; i++) {
    const a = PATH[i]!, b = PATH[i + 1]!;
    if (d <= SEG[i]! || i === SEG.length - 1) {
      const f = SEG[i]! ? Math.min(1, d / SEG[i]!) : 0;
      return { x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, edge: i, heading: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
    d -= SEG[i]!;
  }
  return { x: PATH[0]![0], z: PATH[0]![1], edge: 0, heading: 0 };
}

export const CYCLE = 14; // seconds
export const PROGRAM = [
  "O1001 (CONTOUR POCKET)",
  "N10 G90 G54 G17",
  "N20 T05 M06",
  "N30 S8000 M03",
  "N40 G00 X-100.0 Y0.0 Z2.0 M08",
  "N50 G01 Z-2.0 F300",
  "N60 G01 X80.0 F1800",
  "N70 Y100.0",
  "N80 X-100.0",
  "N90 Y0.0",
  "N100 G00 Z50.0 M09",
  "N110 M05",
  "N120 M30",
];

export type MachiningState = {
  x: number; // tool position on the workpiece (m)
  z: number;
  headY: number; // head offset from zero (m); tool tip = TOOL_TIP_Y + headY
  cut: number; // 0..1 of the contour machined
  grooveOpacity: number;
  cutting: boolean;
  coolant: boolean;
  spindleRpm: number;
  feed: number; // mm/min
  line: number; // index into PROGRAM
  status: "CYCLE RUNNING" | "IN POSITION";
};

const CLEAR = 0.06; // retract height above zero
const APPROACH = 0.012; // tool tip 2 mm above the top face
const DEPTH = WORKPIECE_TOP_Y - CUT_DEPTH - TOOL_TIP_Y; // head offset at cutting depth
const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));

/** Machine state at time t (seconds). The table and saddle move the stock under the fixed spindle. */
export function machining(time: number): MachiningState {
  const t = ((time % CYCLE) + CYCLE) % CYCLE;
  const start = pathPoint(0);
  const base = { x: start.x, z: start.z, cut: 0, grooveOpacity: 1, cutting: false, coolant: true, spindleRpm: 8000, status: "CYCLE RUNNING" as const };
  if (t < 0.8) {
    const f = smootherstep(t / 0.8);
    return { ...base, headY: CLEAR + (APPROACH - CLEAR) * f, feed: 0, line: 4 };
  }
  if (t < 1.6) {
    const f = ramp(t, 0.8, 1.6);
    const headY = APPROACH + (DEPTH - APPROACH) * f;
    return { ...base, headY, cutting: TOOL_TIP_Y + headY < WORKPIECE_TOP_Y, feed: 300, line: 5 };
  }
  if (t < 11.6) {
    const u = ramp(t, 1.6, 11.6);
    const p = pathPoint(u);
    return { ...base, x: p.x, z: p.z, headY: DEPTH, cut: u, cutting: true, feed: 1800, line: 6 + p.edge };
  }
  if (t < 12.4) {
    const f = smootherstep(ramp(t, 11.6, 12.4));
    const headY = DEPTH + (CLEAR - DEPTH) * f;
    return { ...base, cut: 1, headY, cutting: TOOL_TIP_Y + headY < WORKPIECE_TOP_Y, coolant: f < 0.5, feed: 0, line: 10 };
  }
  // Dwell: spindle stops, the finished part is swapped for fresh stock (the cut fades out).
  const f = ramp(t, 12.4, 13.6);
  return {
    ...base, cut: 1, headY: CLEAR, coolant: false, feed: 0, spindleRpm: Math.round(8000 * (1 - smootherstep(f))),
    grooveOpacity: 1 - ramp(t, 12.8, 13.6), line: f < 0.5 ? 11 : 12, status: "IN POSITION",
  };
}
