import { describe, expect, it } from "vitest";

import {
  CUT_DEPTH,
  CYCLE,
  keyframes,
  LOOP,
  loopProgress,
  machining,
  MACHINING_OFFSET,
  PATH,
  shotAt,
  TOOL_TIP_Y,
  WORKPIECE_TOP_Y,
} from "@/app/(marketing)/showcase/choreography";

// Screen anchor as exported by scripts/build-cnc-model.mjs (approximate is fine for path checks).
const anchors = { screen: [1.21, 1.62, 1.14] as [number, number, number], screenNormal: [-0.33, 0.17, 0.93] as [number, number, number] };
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe("camera choreography", () => {
  for (const compact of [false, true]) {
    const keys = keyframes(anchors, compact);
    it(`moves smoothly without jumps (${compact ? "compact" : "desktop"})`, () => {
      let prev = shotAt(keys, 0, compact ? 0.46 : 1.6);
      for (let i = 1; i <= 2000; i++) {
        const s = shotAt(keys, i / 2000, compact ? 0.46 : 1.6);
        expect(dist(s.pos, prev.pos)).toBeLessThan(0.1); // at most 10 cm per 0.05% of the scroll
        expect(Math.abs(s.fov - prev.fov)).toBeLessThan(0.2);
        prev = s;
      }
    });
    it(`crosses the front only through the open half of the door opening (${compact ? "compact" : "desktop"})`, () => {
      const FRONT_Z = 1.04; // plane of the sliding doors
      let prev = shotAt(keys, 0, 1.6).pos;
      for (let i = 1; i <= 4000; i++) {
        const p = shotAt(keys, i / 4000, 1.6).pos;
        if ((prev[2] - FRONT_Z) * (p[2] - FRONT_Z) <= 0) {
          expect(p[0]).toBeGreaterThan(0.4); // right of the slid door
          expect(p[0]).toBeLessThan(0.78);
          expect(p[1]).toBeGreaterThan(0.92);
          expect(p[1]).toBeLessThan(2.04);
        }
        prev = p;
      }
    });
  }
  it("starts and ends on the full machine", () => {
    const keys = keyframes(anchors, false);
    expect(dist(shotAt(keys, 0, 1.6).pos, [0, 1.2, 0])).toBeGreaterThan(6);
    expect(dist(shotAt(keys, 1, 1.6).pos, [0, 1.2, 0])).toBeGreaterThan(6);
  });
});

describe("automatic presentation loop", () => {
  it("loops seamlessly: the last shot is the first shot", () => {
    for (const compact of [false, true]) {
      const keys = keyframes(anchors, compact);
      const a0 = shotAt(keys, 0, 1.6), a1 = shotAt(keys, 1, 1.6);
      expect(dist(a0.pos, a1.pos)).toBeLessThan(1e-9);
      expect(dist(a0.target, a1.target)).toBeLessThan(1e-9);
      expect(a0.fov).toBe(a1.fov);
    }
    expect(loopProgress(LOOP + 1)).toBeCloseTo(1 / LOOP);
  });
  it("keeps every shot centred in the canvas", () => {
    for (const compact of [false, true]) {
      const keys = keyframes(anchors, compact);
      for (let p = 0; p <= 1; p += 0.01) expect(shotAt(keys, p, 1.6).frame[0]).toBe(0.5);
    }
  });
  it("is cutting while the camera is on the cutter, every loop", () => {
    for (const loop of [0, 1, 2]) {
      for (let p = 0.66; p <= 0.8; p += 0.01) {
        expect(machining(loop * LOOP + p * LOOP + MACHINING_OFFSET).cutting).toBe(true);
      }
    }
  });
});

describe("machining cycle", () => {
  it("only cuts at depth and stays on the programmed contour", () => {
    const xs = PATH.map((p) => p[0]);
    const zs = PATH.map((p) => p[1]);
    for (let t = 0; t < CYCLE; t += 0.01) {
      const s = machining(t);
      const tip = TOOL_TIP_Y + s.headY;
      if (s.cutting) {
        expect(tip).toBeLessThan(WORKPIECE_TOP_Y);
        expect(tip).toBeGreaterThanOrEqual(WORKPIECE_TOP_Y - CUT_DEPTH - 1e-9);
        expect(s.spindleRpm).toBeGreaterThan(0);
        const onEdge = [Math.min(...xs), Math.max(...xs)].some((x) => Math.abs(s.x - x) < 1e-9) || [Math.min(...zs), Math.max(...zs)].some((z) => Math.abs(s.z - z) < 1e-9);
        expect(onEdge).toBe(true);
      } else {
        // Clear of the stock whenever it is not cutting, except during the plunge.
        if (s.line !== 5) expect(tip).toBeGreaterThan(WORKPIECE_TOP_Y);
      }
    }
  });
  it("machines the whole contour once per cycle", () => {
    expect(machining(1.0).cut).toBe(0);
    expect(machining(11.7).cut).toBe(1);
    expect(machining(CYCLE + 1.0).cut).toBe(0);
  });
});
