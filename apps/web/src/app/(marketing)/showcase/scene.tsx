"use client";

import { ContactShadows, Environment, Lightformer, useGLTF } from "@react-three/drei";
import { Canvas, createPortal, useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import {
  type Anchors,
  CUT_DEPTH,
  keyframes,
  LOOP,
  loopProgress,
  machining,
  MACHINING_OFFSET,
  type MachiningState,
  PATH_LENGTH,
  pathPoint,
  PROGRAM,
  shotAt,
  SPINDLE_X,
  SPINDLE_Z,
  TOOL_TIP_Y,
  WORKPIECE_TOP_Y,
} from "./choreography";

export const MODEL_URL = "/models/cnc-machining-centre.glb";

// Presentation clock (seconds). Advanced by <Clock /> with a capped step, so returning to a background tab
// or a slow frame never makes the camera jump.
type Timeline = { t: number };
type Props = { animate: boolean; running: boolean; compact: boolean; onReady: () => void };
const machineAt = (tl: RefObject<Timeline>) => machining((tl.current?.t ?? 0) + MACHINING_OFFSET);

function Clock({ timeline, animate }: { timeline: RefObject<Timeline>; animate: boolean }) {
  useFrame((_, delta) => {
    if (animate && timeline.current) timeline.current.t = (timeline.current.t + Math.min(delta, 0.1)) % (LOOP * 100);
  });
  return null;
}

/* ------------------------------------------------------------------ machine and moving axes */
function useMachine() {
  const { scene } = useGLTF(MODEL_URL);
  return useMemo(() => {
    const model = scene.clone(true);
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat.transparent) m.renderOrder = 2;
      mat.envMapIntensity = 1.1;
    });
    const get = (n: string) => model.getObjectByName(n) ?? new THREE.Object3D();
    return { model, saddle: get("saddle"), table: get("table"), head: get("head"), spindle: get("spindle"), screen: get("screen-anchor") };
  }, [scene]);
}

/* ------------------------------------------------------------------ live controller screen */
const SCREEN_W = 1024;
const SCREEN_H = 712;

function drawHmi(ctx: CanvasRenderingContext2D, s: MachiningState, mono: string, sans: string, blink: boolean) {
  const W = SCREEN_W, H = SCREEN_H;
  ctx.fillStyle = "#2b2b2b";
  ctx.fillRect(0, 0, W, H);
  // Header.
  ctx.fillStyle = "#202020";
  ctx.fillRect(0, 0, W, 64);
  ctx.font = `700 26px ${mono}`;
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f0f0ed";
  ctx.fillText("MEM", 24, 32);
  ctx.fillStyle = "#e66a37";
  ctx.fillText("AUTO", 104, 32);
  ctx.fillStyle = "#f0f0ed";
  const n = PROGRAM[s.line]?.split(" ")[0] ?? "";
  ctx.fillText(`O1001  ${n.startsWith("N") ? n : "N10"}`, 230, 32);
  const running = s.status === "CYCLE RUNNING";
  ctx.fillStyle = running ? "#e66a37" : "#b8b8b5";
  ctx.beginPath();
  ctx.arc(W - 300, 32, 9, 0, Math.PI * 2);
  if (running || blink) ctx.fill();
  ctx.font = `700 24px ${mono}`;
  ctx.fillText(s.status, W - 280, 33);

  const panel = (x: number, y: number, w: number, h: number, title: string) => {
    ctx.fillStyle = "#202020";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#686868";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ctx.fillStyle = "#b8b8b5";
    ctx.font = `600 20px ${sans}`;
    ctx.fillText(title, x + 20, y + 26);
  };

  // Position.
  panel(20, 84, 480, 300, "POSITION  (ABSOLUTE, MM)");
  const pos = [
    ["X", s.x * 1000],
    ["Y", s.z * 1000],
    ["Z", (TOOL_TIP_Y + s.headY - WORKPIECE_TOP_Y) * 1000],
  ] as const;
  pos.forEach(([axis, v], i) => {
    const y = 140 + i * 80;
    ctx.fillStyle = "#b8b8b5";
    ctx.font = `700 46px ${mono}`;
    ctx.fillText(axis, 44, y + 20);
    ctx.fillStyle = "#f0f0ed";
    ctx.textAlign = "right";
    ctx.fillText(v.toFixed(3), 470, y + 20);
    ctx.textAlign = "left";
  });

  // Spindle and feed.
  panel(520, 84, 484, 300, "SPINDLE / FEED");
  const row = (y: number, label: string, value: string, unit: string, frac: number, color: string) => {
    ctx.fillStyle = "#b8b8b5";
    ctx.font = `600 22px ${sans}`;
    ctx.fillText(label, 544, y);
    ctx.fillStyle = "#f0f0ed";
    ctx.font = `700 40px ${mono}`;
    ctx.fillText(value, 544, y + 44);
    ctx.fillStyle = "#b8b8b5";
    ctx.font = `600 20px ${mono}`;
    ctx.fillText(unit, 544 + ctx.measureText(value).width + 150, y + 46);
    ctx.fillStyle = "#2b2b2b";
    ctx.fillRect(544, y + 72, 436, 10);
    ctx.fillStyle = color;
    ctx.fillRect(544, y + 72, 436 * Math.min(1, frac), 10);
  };
  row(150, "S  SPINDLE SPEED", String(s.spindleRpm), "RPM", s.spindleRpm / 12000, "#e66a37");
  row(266, "F  FEED RATE", String(s.feed), "MM/MIN", s.feed / 3000, "#b8b8b5");

  // Program listing.
  panel(20, 404, 680, 232, "PROGRAM");
  const first = Math.max(0, Math.min(PROGRAM.length - 5, s.line - 2));
  for (let i = 0; i < 5; i++) {
    const idx = first + i;
    const y = 472 + i * 33;
    if (idx === s.line) {
      ctx.fillStyle = "#c44d20";
      ctx.fillRect(28, y - 16, 664, 32);
    }
    ctx.fillStyle = idx === s.line ? "#ffffff" : "#b8b8b5";
    ctx.font = `${idx === s.line ? 700 : 400} 24px ${mono}`;
    ctx.fillText(PROGRAM[idx] ?? "", 44, y + 1);
  }

  // Tool and machine status.
  panel(720, 404, 284, 232, "TOOL / STATUS");
  ctx.font = `700 28px ${mono}`;
  ctx.fillStyle = "#f0f0ed";
  ctx.fillText("T05  D12.0", 744, 460);
  ctx.font = `500 20px ${sans}`;
  ctx.fillStyle = "#b8b8b5";
  ctx.fillText("Flat end mill, carbide", 744, 492);
  const flags = [["COOLANT", s.coolant], ["SPINDLE", s.spindleRpm > 0], ["ALARM", false]] as const;
  flags.forEach(([label, on], i) => {
    const y = 532 + i * 32;
    ctx.fillStyle = label === "ALARM" ? "#2b2b2b" : on ? "#e66a37" : "#686868";
    ctx.fillRect(744, y - 9, 18, 18);
    ctx.fillStyle = "#b8b8b5";
    ctx.font = `600 20px ${mono}`;
    ctx.fillText(label === "ALARM" ? "NO ALARM" : `${label} ${on ? "ON" : "OFF"}`, 776, y + 1);
  });

  // Footer soft keys.
  const keys = ["POS", "PROG", "OFFSET", "SYSTEM", "MESSAGE", "GRAPH"];
  keys.forEach((k, i) => {
    const w = (W - 40 - 5 * 10) / 6;
    const x = 20 + i * (w + 10);
    ctx.fillStyle = i === 0 ? "#c44d20" : "#202020";
    ctx.fillRect(x, H - 58, w, 42);
    ctx.fillStyle = "#f0f0ed";
    ctx.font = `700 20px ${mono}`;
    ctx.textAlign = "center";
    ctx.fillText(k, x + w / 2, H - 36);
    ctx.textAlign = "left";
  });
}

function ControllerScreen({ anchor, timeline }: { anchor: THREE.Object3D; timeline: RefObject<Timeline> }) {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = SCREEN_W;
    c.height = SCREEN_H;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return { canvas: c, texture: tex };
  }, []);
  const fonts = useMemo(() => {
    const probe = (cls: string) => {
      const el = document.createElement("span");
      el.className = cls;
      document.body.appendChild(el);
      const f = getComputedStyle(el).fontFamily;
      el.remove();
      return f;
    };
    return { mono: probe("font-mono-label"), sans: getComputedStyle(document.body).fontFamily };
  }, []);
  const last = useRef(-1);
  useEffect(() => () => texture.dispose(), [texture]);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const p = loopProgress(timeline.current?.t ?? 0);
    // Redraw often only while the controller is on camera.
    const interval = p > 0.12 && p < 0.42 ? 0.1 : 1.0;
    if (last.current >= 0 && t - last.current < interval) return;
    last.current = t;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawHmi(ctx, machineAt(timeline), fonts.mono, fonts.sans, Math.floor(t * 2) % 2 === 0);
    texture.needsUpdate = true;
  });
  return createPortal(
    <mesh position={[0, 0, 0.0012]}>
      <planeGeometry args={[0.344, 0.239]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>,
    anchor,
  );
}

/* ------------------------------------------------------------------ cut, chips and coolant */
const GROOVE_SEGMENTS = 160;

function CutGroove({ table, timeline }: { table: THREE.Object3D; timeline: RefObject<Timeline> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#2b2b2b", roughness: 0.55, metalness: 0.9, transparent: true }), []);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const len = (PATH_LENGTH / GROOVE_SEGMENTS) * 1.08;
    for (let i = 0; i < GROOVE_SEGMENTS; i++) {
      const p = pathPoint((i + 0.5) / GROOVE_SEGMENTS);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -p.heading);
      // Workpiece coordinates map to table-local space (workpiece centred at x = 0).
      m.compose(new THREE.Vector3(p.x, WORKPIECE_TOP_Y + 0.0004, p.z), q, new THREE.Vector3(len, 1, 1));
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const s = machineAt(timeline);
    mesh.count = Math.floor(s.cut * GROOVE_SEGMENTS);
    mat.opacity = s.grooveOpacity;
    mesh.visible = mesh.count > 0 && s.grooveOpacity > 0.01;
  });
  return createPortal(
    <instancedMesh ref={ref} args={[undefined, mat, GROOVE_SEGMENTS]} frustumCulled={false}>
      <boxGeometry args={[1, 0.0012, 0.022]} />
    </instancedMesh>,
    table,
  );
}

const CHIPS = 36;
type Chip = { life: number; p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3 };

function Chips({ timeline }: { timeline: RefObject<Timeline> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const pool = useMemo<Chip[]>(() => Array.from({ length: CHIPS }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3() })), []);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3() }), []);
  const spawn = useRef(0);
  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    const dt = Math.min(delta, 1 / 30);
    const st = machineAt(timeline);
    if (st.cutting) spawn.current += dt * 45;
    while (spawn.current >= 1) {
      spawn.current -= 1;
      const c = pool.find((x) => x.life <= 0);
      if (!c) break;
      const a = Math.random() * Math.PI * 2;
      const sp = 0.12 + Math.random() * 0.22;
      c.life = 0.3 + Math.random() * 0.3;
      c.p.set(SPINDLE_X + Math.cos(a) * 0.012, WORKPIECE_TOP_Y - CUT_DEPTH * 0.5, SPINDLE_Z + Math.sin(a) * 0.012);
      c.v.set(Math.cos(a) * sp, 0.15 + Math.random() * 0.3, Math.sin(a) * sp);
      c.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      c.w.set(Math.random() * 30, Math.random() * 30, Math.random() * 30);
    }
    pool.forEach((c, i) => {
      if (c.life > 0) {
        c.life -= dt;
        c.v.y -= 4.9 * dt;
        c.p.addScaledVector(c.v, dt);
        c.r.set(c.r.x + c.w.x * dt, c.r.y + c.w.y * dt, c.r.z + c.w.z * dt);
        if (c.p.y < WORKPIECE_TOP_Y - 0.12) c.life = 0;
      }
      tmp.s.setScalar(c.life > 0 ? 1 : 0);
      tmp.m.compose(c.p, tmp.q.setFromEuler(c.r), tmp.s);
      mesh.setMatrixAt(i, tmp.m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, CHIPS]} frustumCulled={false}>
      <tetrahedronGeometry args={[0.0022]} />
      <meshStandardMaterial color="#f0f0ed" metalness={0.55} roughness={0.35} emissive="#202020" />
    </instancedMesh>
  );
}

// Coolant jets from the two nozzles (see the hoses in the model) to the cutter.
const NOZZLES: [number, number, number][] = [[SPINDLE_X - 0.033, 1.292, 0.03], [SPINDLE_X + 0.035, 1.292, 0.035]];
function Coolant({ timeline }: { timeline: RefObject<Timeline> }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#f0f0ed", roughness: 0.1, metalness: 0, transparent: true, opacity: 0.32, depthWrite: false }), []);
  const v = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame((state) => {
    const s = machineAt(timeline);
    mat.opacity = 0.22 + Math.sin(state.clock.elapsedTime * 40) * 0.04;
    refs.current.forEach((m, i) => {
      if (!m) return;
      m.visible = s.coolant;
      v.a.set(...NOZZLES[i]!);
      v.b.set(SPINDLE_X, TOOL_TIP_Y + s.headY + 0.004, SPINDLE_Z);
      const len = v.a.distanceTo(v.b);
      m.position.copy(v.a).add(v.b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(v.up, v.b.clone().sub(v.a).normalize());
      m.scale.set(1, len, 1);
    });
  });
  return (
    <>
      {NOZZLES.map((_, i) => (
        <mesh key={i} ref={(m) => { refs.current[i] = m; }} material={mat} renderOrder={3}>
          <cylinderGeometry args={[0.0022, 0.0035, 1, 10, 1, true]} />
        </mesh>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ camera director */
function CameraDirector({ timeline, compact, anchors }: { timeline: RefObject<Timeline>; compact: boolean; anchors: Anchors }) {
  const { camera, size } = useThree();
  const keys = useMemo(() => keyframes(anchors, compact), [anchors, compact]);
  const target = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => () => (camera as THREE.PerspectiveCamera).clearViewOffset(), [camera]);
  useFrame(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const shot = shotAt(keys, loopProgress(timeline.current?.t ?? 0), size.width / size.height);
    cam.position.set(...shot.pos);
    target.set(...shot.target);
    cam.lookAt(target);
    cam.fov = shot.fov;
    // Place the subject at shot.frame on screen (centred, slightly below the middle, behind the hero text).
    cam.setViewOffset(size.width, size.height, (0.5 - shot.frame[0]) * size.width, (0.5 - shot.frame[1]) * size.height, size.width, size.height);
    cam.updateProjectionMatrix();
  });
  return null;
}

/* ------------------------------------------------------------------ scene */
function Showcase({ animate, compact, onReady }: Omit<Props, "running">) {
  const timeline = useRef<Timeline>({ t: 0 });
  const m = useMachine();
  const invalidate = useThree((s) => s.invalidate);
  const anchors = useMemo<Anchors>(() => {
    m.model.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    m.screen.getWorldPosition(p);
    m.screen.getWorldQuaternion(q);
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    return { screen: [p.x, p.y, p.z], screenNormal: [n.x, n.y, n.z] };
  }, [m]);

  useEffect(() => {
    invalidate();
    onReady();
  }, [invalidate, onReady]);

  useFrame((state, delta) => {
    const s = machineAt(timeline);
    // The stock moves under the fixed spindle: table = machine X, saddle = machine Y, head = machine Z.
    m.table.position.x = SPINDLE_X - s.x;
    m.saddle.position.z = SPINDLE_Z - s.z;
    m.head.position.y = s.headY;
    if (animate) m.spindle.rotation.y += Math.min(delta, 1 / 30) * (s.spindleRpm / 8000) * 36;
  });

  return (
    <>
      <Clock timeline={timeline} animate={animate} />
      <CameraDirector timeline={timeline} compact={compact} anchors={anchors} />
      <primitive object={m.model} />
      <ControllerScreen anchor={m.screen} timeline={timeline} />
      <CutGroove table={m.table} timeline={timeline} />
      {animate && <Chips timeline={timeline} />}
      {animate && <Coolant timeline={timeline} />}
    </>
  );
}

export default function ShowcaseCanvas({ animate, running, compact, onReady }: Props) {
  return (
    <Canvas
      frameloop={running ? (animate ? "always" : "demand") : "never"}
      dpr={compact ? [1, 1.25] : [1, 1.5]}
      gl={{ antialias: true, powerPreference: "high-performance", alpha: true }}
      camera={{ fov: 30, near: 0.02, far: 40, position: [5, 2.5, 6] }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.05;
      }}
      aria-hidden
    >
      <ambientLight intensity={0.15} />
      <directionalLight position={[3, 6, 4]} intensity={1.6} color="#ffffff" />
      <directionalLight position={[-4, 3, -2]} intensity={0.6} color="#f0f0ed" />
      {/* Work-zone lighting: the machine's own LED lamp illuminates the table and cutter. */}
      <spotLight position={[-0.1, 1.98, 0.75]} angle={0.9} penumbra={0.8} intensity={9} distance={3} decay={1.6} color="#ffffff" target-position={[0.1, 1.0, -0.1]} />
      <pointLight position={[0.3, 1.42, 0.45]} intensity={1.4} distance={1.2} decay={1.5} color="#f0f0ed" />
      <Showcase animate={animate} compact={compact} onReady={onReady} />
      <ContactShadows position={[0, 0.001, 0]} scale={7} blur={2.4} opacity={0.65} far={2.5} resolution={512} frames={1} color="#000000" />
      {/* Studio lighting from local light formers: no HDR file is downloaded. */}
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.2} position={[0, 5, 2]} scale={[8, 2, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.4} position={[-5, 2, 1]} scale={[3, 4, 1]} rotation-y={Math.PI / 2} color="#f0f0ed" />
        <Lightformer form="rect" intensity={1.8} position={[5, 2.5, 2]} scale={[3, 4, 1]} rotation-y={-Math.PI / 2} color="#ffffff" />
        <Lightformer form="rect" intensity={0.8} position={[0, -2, 3]} scale={[6, 2, 1]} rotation-x={-Math.PI / 2} color="#f0f0ed" />
        <Lightformer form="rect" intensity={0.3} position={[0, 1, -6]} scale={[10, 3, 1]} color="#f0f0ed" />
      </Environment>
    </Canvas>
  );
}

useGLTF.preload(MODEL_URL);
