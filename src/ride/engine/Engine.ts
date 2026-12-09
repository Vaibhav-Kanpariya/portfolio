import * as THREE from "three";
import { beatAt, chapterAt, type Beat, type ChapterId } from "../content";
import { applyDay, makeNoiseTexture, makeShared, type DayState, type Shared } from "./atmosphere";
import { makeGrass } from "./grass";
import { makeRoad, makeTerrain } from "./ground";
import { CORRIDOR, makeParticles } from "./particles";
import { makePost } from "./post";
import { makeProps } from "./props";
import { makeRider, type Rider } from "./rider";
import { LANE, LOOP, TAU, ahead, clamp, damp, lerp, makeFrame, mod, roadKappa, roadPoint, roadTheta, setFrame, smoothstep, terrainBase } from "./road";
import { makeSigns, type Landmark } from "./signs";
import { makeSky } from "./sky";
import { makeVista } from "./vista";

export type Quality = "low" | "mid" | "high";
export type ViewMode = "auto" | "chase" | "side";

export type RideState = {
  ready: boolean;
  chapter: ChapterId;
  beat: Beat | null;
  stopped: boolean;
  view: ViewMode;
};
export type RideFrame = { speed: number; travel: number; station: number; clock: number; label: string; lap: number; lens: number };

type Shot = { az: number; el: number; dist: number; fov: number; lx: number; ly: number; lz: number };

/** Camera set-ups. 'az' swings from directly behind the rider (0) round to the bank side (+). */
const SHOTS: Record<string, Shot> = {
  chase: { az: 0.16, el: 0.17, dist: 7.8, fov: 44, lx: -2.2, ly: 1.4, lz: -7 },
  side: { az: 1.2, el: 0.1, dist: 15.5, fov: 38, lx: -6, ly: 2.4, lz: 3.5 },
  valley: { az: 0.62, el: 0.2, dist: 10.5, fov: 42, lx: -7, ly: 1.2, lz: -9 },
  low: { az: 0.12, el: 0.085, dist: 6.4, fov: 50, lx: -1.4, ly: 1.6, lz: -8 },
  night: { az: 0.26, el: 0.14, dist: 8.2, fov: 44, lx: -1.4, ly: 1.5, lz: -7 },
};
const CHAPTER_SHOT: Record<ChapterId, string> = {
  start: "side",
  career: "chase",
  impact: "valley",
  projects: "chase",
  skills: "low",
  contact: "night",
};

const CRUISE = 17;
const VMAX = 62;
const SUBJECT = new THREE.Vector3(0, 1.2, 0);

export class RideEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(44, 1, 0.4, 16000);
  private shared: Shared;
  private frame = makeFrame();
  private day: DayState = { clock: 0, label: "", bloom: 0.4, exposure: 1, night: 0 };
  private post!: ReturnType<typeof makePost>;
  private rider!: Rider;
  private vista!: THREE.Group;
  private sky!: THREE.Mesh;
  private marks: Landmark[] = [];
  private particles!: ReturnType<typeof makeParticles>;
  private props: ReturnType<typeof makeProps> | null = null;
  private raf = 0;
  private last = 0;
  private time = 0;
  private disposed = false;
  private cleanup: (() => void)[] = [];

  /* motion */
  travel = 236;
  speed = 0;
  private gas = 0;
  private held = { up: false, down: false };
  private warp: { from: number; to: number; t: number; dur: number } | null = null;
  private lens = 0;
  private fade = 0;
  private panelOpen = false;
  private reduced: boolean;

  /* camera */
  private shot: Shot = { ...SHOTS.side };
  private orbit = { az: 0, el: 0, idle: 99, dragging: false };
  private view: ViewMode = "auto";
  private debugShot: Shot | null = null;
  private debugLens: number | null = null;

  /* reporting */
  private state: RideState = { ready: false, chapter: "start", beat: null, stopped: false, view: "auto" };
  private frameOut: RideFrame = { speed: 0, travel: 0, station: 0, clock: 0, label: "", lap: 1, lens: 0 };
  onState: (s: RideState) => void = () => {};
  onFrame: (f: RideFrame) => void = () => {};

  /* adaptive resolution */
  private ratio = 1;
  private maxRatio = 1;
  private slow = 0;
  private quality: Quality;

  constructor(
    private canvas: HTMLCanvasElement,
    opts: { quality: Quality; reduced: boolean },
  ) {
    this.quality = opts.quality;
    this.reduced = opts.reduced;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", alpha: false, stencil: false });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x05070f, 1);
    this.shared = makeShared(makeNoiseTexture());
  }

  /** Build the world. Resolves when the first frame can be drawn. */
  async init() {
    const q = this.quality;
    const density = q === "high" ? 1 : q === "mid" ? 0.6 : 0.28;
    this.maxRatio = Math.min(window.devicePixelRatio || 1, q === "high" ? 2 : q === "mid" ? 1.5 : 1);
    this.ratio = this.maxRatio;

    this.sky = makeSky(this.shared);
    this.scene.add(this.sky);
    this.vista = makeVista(this.shared);
    this.scene.add(this.vista);
    this.scene.add(makeTerrain(this.shared));
    this.scene.add(makeRoad(this.shared));

    const signs = await makeSigns(this.shared, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    if (this.disposed) return;
    this.marks = signs.marks;
    for (const m of this.marks) this.scene.add(m.obj);

    this.props = makeProps(this.shared, signs.clear, density);
    this.scene.add(this.props.group);
    this.scene.add(makeGrass(this.shared, density));
    this.rider = makeRider(this.shared);
    this.scene.add(this.rider.root);
    this.particles = makeParticles(this.shared, q === "high" ? 920 : 425);
    this.scene.add(this.particles.mesh);

    this.post = makePost(this.renderer, this.scene, this.camera, q === "high" ? 4 : q === "mid" ? 2 : 0);
    this.resize();
    this.bind();

    /* compile everything before the curtain lifts */
    this.step(0);
    this.renderer.compile(this.scene, this.camera);
    this.state = { ...this.state, ready: true };
    this.onState(this.state);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── public controls ── */

  /** Ride on to a station, the long way round if it is behind. */
  jumpTo(station: number) {
    const S = mod(this.travel, LOOP);
    let dist = mod(station - S, LOOP);
    if (dist < 30) dist += LOOP;
    this.warp = { from: this.travel, to: this.travel + dist, t: 0, dur: clamp(dist / 620, 1.6, 3.4) };
    this.gas = 0;
  }
  setPanelOpen(open: boolean) {
    this.panelOpen = open;
  }
  cycleView() {
    this.view = this.view === "auto" ? "chase" : this.view === "chase" ? "side" : "auto";
    this.orbit.az = 0;
    this.orbit.el = 0;
    this.emit({ view: this.view });
  }
  stopGo() {
    this.gas = this.gas <= -0.99 ? 0 : -1;
  }
  nudge(amount: number) {
    this.gas = clamp(this.gas + amount, -1, 1.5);
  }
  /** For automated checks: freeze the ride at a station with a given camera. */
  debug(o: { s?: number; shot?: Partial<Shot> | null; gas?: number; lens?: number | null; time?: number; speed?: number }) {
    if (o.s !== undefined) {
      this.travel = Math.floor(this.travel / LOOP) * LOOP + o.s;
      this.warp = null;
    }
    if (o.gas !== undefined) this.gas = o.gas;
    if (o.shot !== undefined) this.debugShot = o.shot ? { ...SHOTS.chase, ...o.shot } : null;
    if (o.lens !== undefined) this.debugLens = o.lens;
    if (o.speed !== undefined) this.speed = o.speed;
    if (o.time !== undefined) this.time = o.time;
  }

  /** For automated checks: where the rider's chest and rear contact land on screen, and the lens curve. */
  probe() {
    const a = SUBJECT.clone().project(this.camera);
    const b = new THREE.Vector3(0, 0, 0.72).project(this.camera);
    return { chest: [a.x, a.y], contact: [b.x, b.y], curve: 0.3 * this.lens * this.lens, lens: this.lens, aspect: this.camera.aspect, speed: this.speed };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanup) c();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else if (mat) mat.dispose();
    });
    this.post?.composer.dispose();
    this.renderer.dispose();
  }

  /* ── input ── */

  private bind() {
    const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K | string, fn: (e: never) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, o);
      this.cleanup.push(() => t.removeEventListener(type, fn as EventListener, o));
    };
    on(window, "resize", () => this.resize());

    /* the wheel is the throttle; modified wheel gestures stay with the browser */
    on(
      this.canvas,
      "wheel",
      (e: WheelEvent) => {
        if (e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        let px = e.deltaY;
        if (e.deltaMode === 1) px *= 16;
        else if (e.deltaMode === 2) px *= window.innerHeight;
        this.nudge(clamp(px, -240, 240) * 0.0019);
      },
      { passive: false },
    );

    on(window, "keydown", (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") this.held.up = true;
      else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") this.held.down = true;
      else if (e.key === " " && tag !== "BUTTON" && tag !== "A") {
        e.preventDefault();
        this.stopGo();
      } else if (e.key === "c" || e.key === "C") this.cycleView();
    });
    on(window, "keyup", (e: KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") this.held.up = false;
      if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") this.held.down = false;
    });

    /* drag to look around; on touch a vertical swipe is the throttle */
    let px = 0;
    let py = 0;
    let mode: "none" | "orbit" | "throttle" | "pending" = "none";
    on(this.canvas, "pointerdown", (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
      mode = e.pointerType === "touch" ? "pending" : "orbit";
      this.orbit.dragging = mode === "orbit";
      this.canvas.setPointerCapture(e.pointerId);
    });
    on(this.canvas, "pointermove", (e: PointerEvent) => {
      if (mode === "none") return;
      const dx = e.clientX - px;
      const dy = e.clientY - py;
      if (mode === "pending") {
        if (Math.abs(dx) + Math.abs(dy) < 8) return;
        mode = Math.abs(dy) > Math.abs(dx) * 1.2 ? "throttle" : "orbit";
        this.orbit.dragging = mode === "orbit";
      }
      px = e.clientX;
      py = e.clientY;
      if (mode === "orbit") {
        this.orbit.az = clamp(this.orbit.az - dx * 0.006, -2.6, 2.6);
        this.orbit.el = clamp(this.orbit.el + dy * 0.004, -0.12, 0.7);
        this.orbit.idle = 0;
      } else if (mode === "throttle") {
        this.nudge(-dy * 0.008);
      }
    });
    const end = () => {
      mode = "none";
      this.orbit.dragging = false;
    };
    on(this.canvas, "pointerup", end);
    on(this.canvas, "pointercancel", end);

    on(document, "visibilitychange", () => {
      if (document.hidden) cancelAnimationFrame(this.raf);
      else if (!this.disposed) {
        this.last = performance.now();
        this.raf = requestAnimationFrame(this.loop);
      }
    });
  }

  private resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    /* keep the pixel count sane on very large screens */
    const budget = this.quality === "high" ? 3.4e6 : this.quality === "mid" ? 2.0e6 : 1.1e6;
    const r = Math.min(this.ratio, Math.sqrt(budget / (w * h)));
    this.renderer.setPixelRatio(r);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.post) {
      this.post.composer.setPixelRatio(r);
      this.post.composer.setSize(w, h);
    }
  }

  private emit(patch: Partial<RideState>) {
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
  }

  /* ── the frame ── */

  private loop = (now: number) => {
    if (this.disposed) return;
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = clamp(raw, 0, 0.05);
    this.step(dt);
    this.post.composer.render(dt);

    /* drop resolution a notch if the machine cannot hold the pace */
    if (raw > 0.03) this.slow += raw;
    else this.slow = Math.max(0, this.slow - raw * 0.5);
    if (this.slow > 1.6 && this.ratio > this.maxRatio * 0.55) {
      this.ratio *= 0.85;
      this.slow = 0;
      this.resize();
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private step(dt: number) {
    this.time += dt;
    const u = this.shared;

    /* 1. throttle, speed, cumulative travel */
    const prevSpeed = this.speed;
    if (this.warp) {
      const w = this.warp;
      w.t = Math.min(1, w.t + dt / w.dur);
      const e = w.t * w.t * w.t * (w.t * (w.t * 6 - 15) + 10);
      const next = lerp(w.from, w.to, e);
      this.speed = dt > 0 ? Math.min((next - this.travel) / dt, 420) : this.speed;
      this.travel = next;
      if (w.t >= 1) {
        this.warp = null;
        this.speed = CRUISE;
      }
    } else {
      if (this.held.up) this.nudge(dt * 1.3);
      if (this.held.down) this.nudge(-dt * 1.8);
      if (this.gas > 0 && !this.held.up) this.gas = Math.max(0, this.gas - dt * 0.2);
      const cruise = this.reduced ? 9 : CRUISE;
      let target = this.gas >= 0 ? cruise + (this.gas / 1.5) * (VMAX - cruise) : cruise * (1 + this.gas);
      if (this.panelOpen) target = Math.min(target, 3.5);
      const rate = target > this.speed ? 13 : 24;
      this.speed += clamp(target - this.speed, -rate * dt, rate * dt);
      this.travel += this.speed * dt;
    }
    const accel = dt > 0 ? (this.speed - prevSpeed) / dt : 0;
    const S = mod(this.travel, LOOP);
    setFrame(this.frame, S);
    const f = this.frame;

    /* 2. the day, and the uniforms everything shares */
    applyDay(u, S, f.th0, this.day);
    u.uTime.value = this.time;
    u.uS.value = S;
    u.uX0.value = f.X0;
    u.uTh0.value = f.th0;
    u.uY0.value = f.Y0;
    u.uSl0.value = f.sl0;
    u.uSpeed.value = Math.min(this.speed, 90);
    if (this.particles) this.particles.uniforms.uField.value = this.travel % CORRIDOR;

    /* 3. far landscape: turns with the heading and makes one small closed move per lap */
    if (this.vista) {
      const a = (TAU * S) / LOOP;
      this.vista.rotation.y = f.th0;
      this.vista.position.set(70 * (1 - Math.cos(a)), -f.Y0 * 0.8, 170 * Math.sin(a));
    }

    /* 4. landmarks ride the road */
    for (const m of this.marks) {
      const d = ahead(m.s, S, m.behind);
      if (d > m.reach) {
        m.obj.visible = false;
        continue;
      }
      m.obj.visible = true;
      roadPoint(f, m.x, m.y, d, m.obj.position);
      m.obj.rotation.y = m.yaw - (roadTheta(S + d) - f.th0);
    }

    this.props?.update(S);

    /* 5. rider */
    const kappa = roadKappa(S);
    this.rider?.update(dt, this.time, this.travel, Math.min(this.speed, 70), kappa, accel, this.day.night, u.uKey.value);

    /* 6. lens width follows speed */
    const wTarget = this.reduced ? 0 : this.warp ? 1 : smoothstep(CRUISE * 1.2, 56, this.speed);
    this.lens = this.debugLens ?? damp(this.lens, wTarget, 2.6, dt);
    this.updateCamera(dt, S);

    /* 7. post */
    if (this.post) {
      this.fade = Math.min(1, this.fade + dt * 0.8);
      const L = this.post.lens.uniforms;
      L.uTime.value = this.time;
      L.uExposure.value = this.day.exposure;
      L.uFade.value = smoothstep(0, 1, this.fade);
      L.uBlur.value = this.reduced ? 0 : 0.022 * smoothstep(4, 30, this.speed) + 0.085 * this.lens;
      this.post.bloom.strength = this.day.bloom * 0.75;
    }

    /* 8. tell the interface */
    const ch = chapterAt(S).id;
    const beat = beatAt(S);
    const stopped = !this.warp && this.gas <= -0.99 && this.speed < 0.5;
    if (ch !== this.state.chapter || beat !== this.state.beat || stopped !== this.state.stopped) this.emit({ chapter: ch, beat, stopped });
    const o = this.frameOut;
    o.speed = this.speed;
    o.travel = this.travel;
    o.station = S;
    o.clock = this.day.clock;
    o.label = this.day.label;
    o.lap = Math.floor(this.travel / LOOP) + 1;
    o.lens = this.lens;
    this.onFrame(o);
  }

  private camPos = new THREE.Vector3();
  private basePos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private ndc0 = new THREE.Vector3();
  private ndc1 = new THREE.Vector3();
  private vp = new THREE.Vector3();
  private tmp = { x: 0, y: 0, z: 0 };

  private updateCamera(dt: number, S: number) {
    const cam = this.camera;
    const portrait = cam.aspect < 0.9;

    /* which shot: the chapter's, the visitor's choice, or a debug override */
    let name = CHAPTER_SHOT[chapterAt(S).id];
    if (this.view === "chase") name = "chase";
    if (this.view === "side") name = "side";
    const goal = this.debugShot ?? SHOTS[name];
    const k = this.debugShot ? 1 : 1 - Math.exp(-dt * 1.1);
    const sh = this.shot;
    sh.az += (goal.az - sh.az) * k;
    sh.el += (goal.el - sh.el) * k;
    sh.dist += (goal.dist - sh.dist) * k;
    sh.fov += (goal.fov - sh.fov) * k;
    sh.lx += (goal.lx - sh.lx) * k;
    sh.ly += (goal.ly - sh.ly) * k;
    sh.lz += (goal.lz - sh.lz) * k;

    /* a drag holds for a few seconds, then the camera drifts back */
    const ob = this.orbit;
    if (!ob.dragging) {
      ob.idle += dt;
      if (ob.idle > 3.5) {
        ob.az = damp(ob.az, 0, 1.6, dt);
        ob.el = damp(ob.el, 0, 1.6, dt);
      }
    }
    const az = sh.az + ob.az;
    const el = clamp(sh.el + ob.el, 0.02, 1.1);
    const dist = sh.dist * (portrait ? 1.3 : 1);
    const fov0 = sh.fov * (portrait ? 1.5 : 1);

    /* saved pose (the lens is rebuilt from it every frame) */
    const base = this.basePos.set(SUBJECT.x + Math.sin(az) * Math.cos(el) * dist, SUBJECT.y + Math.sin(el) * dist, SUBJECT.z + Math.cos(az) * Math.cos(el) * dist);
    const swing = Math.abs(ob.az) > 0.05 ? 1 - smoothstep(0.05, 0.6, Math.abs(ob.az)) : 1;
    /* on a tall screen, aim low so the rider sits above the caption */
    this.look.set(sh.lx * swing * (portrait ? 0.4 : 1), sh.ly - (portrait ? 3.4 : 0), sh.lz * swing);
    this.keepAbove(base, S);
    cam.position.copy(base);
    cam.fov = fov0;
    cam.updateProjectionMatrix();
    cam.lookAt(this.look);
    cam.updateMatrixWorld();
    this.ndc0.copy(SUBJECT).project(cam);

    /* scroll-fisheye-dolly-zoom: step in by 'spread', widen the tangent by the same, add overscan for the curve */
    const w = this.lens;
    const spread = 1 + 0.72 * w;
    const curve = 0.3 * w * w;
    const pos = this.camPos.copy(base).sub(SUBJECT).divideScalar(spread).add(SUBJECT);
    this.keepAbove(pos, S);
    cam.position.copy(pos);
    const tan = Math.tan((fov0 * Math.PI) / 360) * spread * (1 + curve);
    cam.fov = (Math.atan(tan) * 360) / Math.PI;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    /* shift the projection so the rider stays where they were on screen */
    this.ndc1.copy(SUBJECT).project(cam);
    cam.projectionMatrix.elements[8] = -(this.ndc0.x - this.ndc1.x);
    cam.projectionMatrix.elements[9] = -(this.ndc0.y - this.ndc1.y);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    if (this.post) {
      const L = this.post.lens.uniforms;
      const cx = this.ndc0.x * 0.5 + 0.5;
      const cy = this.ndc0.y * 0.5 + 0.5;
      L.uCenter.value.set(cx, cy);
      L.uCurve.value = curve;
      L.uAspect.value = cam.aspect;
      const fx = Math.max(cx, 1 - cx) * cam.aspect;
      const fy = Math.max(cy, 1 - cy);
      L.uMaxR2.value = fx * fx + fy * fy;
      /* where the road runs out, for the speed blur */
      roadPoint(this.frame, LANE, 1.2, 260, this.tmp);
      this.vp.set(this.tmp.x, this.tmp.y, this.tmp.z).project(cam);
      L.uVanish.value.set(clamp(this.vp.x * 0.5 + 0.5, 0.1, 0.9), clamp(this.vp.y * 0.5 + 0.5, 0.2, 0.8));
    }
    this.sky.position.copy(cam.position);
  }

  /** Lift a camera position clear of the bank. */
  private keepAbove(p: THREE.Vector3, S: number) {
    const ground = terrainBase(p.x + LANE, S - p.z);
    const min = ground + (Math.abs(p.x + LANE) > 6 ? 2.6 : 0.9);
    if (p.y < min) p.y = min;
  }
}
