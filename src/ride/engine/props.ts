import * as THREE from "three";
import { LIGHT_GLSL, lin, type Shared } from "./atmosphere";
import { at, jitter, merge, paint, rng } from "./geo";
import { BACK, FAR } from "./ground";
import { LOOP, ROAD_GLSL } from "./road";

/**
 * Things beside the road. Each instance has a home station somewhere on the
 * lap and is placed on the ground by the GPU; one that is more than a
 * kilometre ahead or well behind is simply not drawn.
 */
const VIS = 940;
const WIRES_FROM = 630;
const WIRES_TO = 3510;
const BEHIND = 170;

function propMaterial(shared: Shared, opts: { sway?: number; gloss?: number; cards?: THREE.Texture } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uLeaf: { value: opts.cards ?? null } },
    vertexShader: /* glsl */ `
      ${ROAD_GLSL}
      uniform float uTime;
      attribute vec4 aI;   /* x, home station, scale, yaw */
      attribute vec4 aJ;   /* tint, y squash, y offset, seed */
      attribute vec3 color;
      attribute float leaf;
      ${opts.cards ? "attribute vec2 corner;" : ""}
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying float vLeaf;
      varying float vUp;
      varying vec2 vUv;
      void main(){
        float d = mod(aI.y - uS + ${BEHIND.toFixed(1)}, LOOP) - ${BEHIND.toFixed(1)};
        float s = uS + d;
        float h = terrainH(aI.x, s);
        float c = cos(aI.w), sn = sin(aI.w);
        vec3 p = position * aI.z * vec3(1.0, aJ.y, 1.0);
        p.xz = vec2(c * p.x + sn * p.z, -sn * p.x + c * p.z);
        vec3 n = normal / vec3(1.0, aJ.y, 1.0);
        n.xz = vec2(c * n.x + sn * n.z, -sn * n.x + c * n.z);
        float sway = ${(opts.sway ?? 0).toFixed(3)} * leaf;
        p.x += sin(uTime * 1.15 + aJ.w * 6.28 + p.y * 0.35) * sway * p.y;
        p.z += cos(uTime * 0.9 + aJ.w * 4.1 + p.y * 0.3) * sway * 0.6 * p.y;
        vec3 wp = roadPos(aI.x, h + aJ.z, d) + p;
        if (d > ${VIS.toFixed(1)}) wp.y = -5000.0;
        vWp = wp;
        vN = normalize(n);
        vCol = color * (0.78 + 0.44 * aJ.x);
        vLeaf = leaf;
        vUp = position.y;
        vUv = uv;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        /* leaf cards open toward the camera around their anchor */
        ${opts.cards ? "mv.xy += corner * aI.z * vec2(1.0, mix(1.0, aJ.y, 0.5));" : ""}
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      ${opts.cards ? "uniform sampler2D uLeaf;" : ""}
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying float vLeaf;
      varying float vUp;
      varying vec2 vUv;
      void main(){
        ${opts.cards ? "if (vLeaf > 0.5 && texture2D(uLeaf, vUv).a < 0.5) discard;" : ""}
        vec3 n = normalize(vN);
        vec3 v = normalize(vWp - cameraPosition);
        float dab = texture2D(uNoise, vWp.xy * 0.09 + vWp.z * 0.05).g;
        vec3 col = vCol * (0.86 + 0.28 * dab);
        vec3 lit = shade(col, n, vWp, mix(1.0, 0.72 + 0.28 * smoothstep(0.0, 3.0, vUp), vLeaf));
        /* foliage glows at its edges when the sun is behind it */
        float through = pow(max(dot(v, uSun), 0.0), 3.0) * vLeaf * smoothstep(-0.02, 0.08, uSun.y);
        float rim = pow(1.0 - abs(dot(n, v)), 2.0);
        lit += col * uKeyCol * through * (0.25 + 0.9 * rim);
        ${opts.gloss ? `lit += skyGradient(reflect(v, n)) * ${opts.gloss.toFixed(2)} * pow(1.0 - max(dot(n, -v), 0.0), 3.0);` : ""}
        lit = applyFog(lit, vWp, 1.0);
        lit = mix(lit, hazeColor(v), smoothstep(${(VIS * 0.72).toFixed(1)}, ${(VIS * 0.99).toFixed(1)}, -vWp.z));
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

type Inst = { x: number; s: number; scale: number; yaw: number; tint: number; squash: number; yOff: number };

/** A slice of the lap. The engine hides the slices that are out of sight. */
export type Bucket = { mesh: THREE.Mesh; from: number; to: number };
const SLICE = 300;

function instanced(geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial, list: Inst[]) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", geo.getAttribute("position"));
  g.setAttribute("normal", geo.getAttribute("normal"));
  g.setAttribute("color", geo.getAttribute("color"));
  g.setAttribute("leaf", geo.getAttribute("leaf"));
  if (geo.getAttribute("corner")) g.setAttribute("corner", geo.getAttribute("corner"));
  if (geo.getAttribute("uv")) g.setAttribute("uv", geo.getAttribute("uv"));
  if (geo.index) g.setIndex(geo.index);
  const a = new Float32Array(list.length * 4);
  const b = new Float32Array(list.length * 4);
  list.forEach((it, i) => {
    a.set([it.x, it.s, it.scale, it.yaw], i * 4);
    b.set([it.tint, it.squash, it.yOff, (i * 0.6180339) % 1], i * 4);
  });
  g.setAttribute("aI", new THREE.InstancedBufferAttribute(a, 4));
  g.setAttribute("aJ", new THREE.InstancedBufferAttribute(b, 4));
  g.instanceCount = list.length;
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

/* ── shapes ── */

/** A clump of leaves as an alpha mask, shared by every tree. */
function leafTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  const r = rng(515);
  ctx.fillStyle = "#fff";
  ctx.filter = "blur(1.2px)";
  for (let i = 0; i < 120; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.pow(r(), 0.62) * 96;
    ctx.save();
    ctx.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d);
    ctx.rotate(r() * Math.PI);
    ctx.beginPath();
    ctx.ellipse(0, 0, 10 + r() * 12, 4.5 + r() * 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/**
 * Trees are a trunk plus a cloud of small leaf cards. Each card sits on the
 * surface of a canopy volume, keeps that volume's normal for soft round
 * shading, and turns to the camera, which gives a ragged painted edge instead
 * of a low-poly silhouette.
 */
class TreeBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  leaf: number[] = [];
  corner: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  private r = rng(8128);
  private c0 = new THREE.Color();
  private c1 = new THREE.Color();

  solid(g: THREE.BufferGeometry, bottom: string, top: string) {
    const geo = paint(g, bottom, top);
    const p = geo.getAttribute("position");
    const n = geo.getAttribute("normal");
    const c = geo.getAttribute("color");
    const base = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(c.getX(i), c.getY(i), c.getZ(i));
      this.leaf.push(0);
      this.corner.push(0, 0);
      this.uv.push(0.5, 0.5);
      this.idx.push(base + i);
    }
  }
  card(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, dark: string, light: string, tone: number) {
    const r = this.r;
    const base = this.pos.length / 3;
    this.c0.set(dark);
    this.c1.set(light);
    const t = THREE.MathUtils.clamp(tone + (r() - 0.5) * 0.14, 0, 1);
    const cr = this.c0.r + (this.c1.r - this.c0.r) * t;
    const cg = this.c0.g + (this.c1.g - this.c0.g) * t;
    const cb = this.c0.b + (this.c1.b - this.c0.b) * t;
    const fx = r() < 0.5 ? 1 : -1;
    const fy = r() < 0.5 ? 1 : -1;
    const len = Math.hypot(nx, ny + 0.35, nz) || 1;
    for (const [cx, cy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      this.pos.push(x, y, z);
      this.nor.push(nx / len, (ny + 0.35) / len, nz / len);
      this.col.push(cr, cg, cb);
      this.leaf.push(1);
      this.corner.push(cx * size, cy * size);
      this.uv.push(0.5 + cx * fx * 0.5, 0.5 + cy * fy * 0.5);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  /** Cards over an ellipsoid; lower and inner cards are darker. */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, dark: string, light: string, n = 34, size = 0.5) {
    const r = this.r;
    for (let i = 0; i < n; i++) {
      // even-ish points on a sphere
      const u = (i + 0.5) / n;
      const th = Math.acos(1 - 2 * u);
      const ph = i * 2.399963 + r() * 0.5;
      const nx = Math.sin(th) * Math.cos(ph);
      const ny = Math.cos(th);
      const nz = Math.sin(th) * Math.sin(ph);
      const k = 0.72 + r() * 0.3;
      this.card(cx + nx * rx * k, cy + ny * ry * k, cz + nz * rz * k, nx, ny, nz, Math.max(rx, rz) * size * (0.8 + r() * 0.5), dark, light, 0.5 + ny * 0.42);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("leaf", new THREE.Float32BufferAttribute(this.leaf, 1));
    g.setAttribute("corner", new THREE.Float32BufferAttribute(this.corner, 2));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return g;
  }
}

function pineGeo() {
  const b = new TreeBuilder();
  b.solid(at(new THREE.CylinderGeometry(0.09, 0.2, 3.2, 6), 0, 1.6, 0), "#34261d", "#4a3828");
  const r = rng(31);
  /* whorls of drooping boughs, narrowing to the leader */
  for (let y = 1.5; y < 7.4; y += 0.5) {
    const t = (y - 1.5) / 5.9;
    const rad = 2.0 * Math.pow(1 - t, 0.85) + 0.18;
    const n = Math.round(6 + rad * 7);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + y * 2.1 + r() * 0.4;
      const k = 0.55 + r() * 0.5;
      b.card(Math.cos(a) * rad * k, y - k * rad * 0.22 + r() * 0.2, Math.sin(a) * rad * k, Math.cos(a), 0.5, Math.sin(a), 0.34 + rad * 0.17, "#12301f", "#3f6c40", 0.2 + t * 0.5 + k * 0.25);
    }
  }
  b.card(0, 7.6, 0, 0, 1, 0, 0.34, "#12301f", "#3f6c40", 0.9);
  return b.build();
}

function cypressGeo() {
  const b = new TreeBuilder();
  b.solid(at(new THREE.CylinderGeometry(0.1, 0.14, 1.2, 5), 0, 0.5, 0), "#3a2a20", "#3a2a20");
  b.blob(0, 4.3, 0, 0.78, 3.6, 0.78, "#14291b", "#3f6238", 120, 0.5);
  return b.build();
}

function broadleafGeo() {
  const b = new TreeBuilder();
  b.solid(at(new THREE.CylinderGeometry(0.13, 0.3, 3.2, 6), 0, 1.6, 0, 0, 0, 0.06), "#3a2a20", "#54402e");
  b.solid(at(new THREE.CylinderGeometry(0.06, 0.12, 1.8, 5), 0.5, 3.4, 0.1, 0, 0, -0.6), "#3a2a20", "#54402e");
  b.solid(at(new THREE.CylinderGeometry(0.06, 0.12, 1.7, 5), -0.45, 3.4, -0.2, 0.3, 0, 0.55), "#3a2a20", "#54402e");
  const D = "#1f4421";
  const L = "#8aa63e";
  b.blob(0, 4.6, 0, 2.0, 1.6, 2.0, D, L, 70, 0.36);
  b.blob(1.5, 3.9, 0.5, 1.4, 1.1, 1.4, D, L, 40, 0.4);
  b.blob(-1.4, 4.0, -0.4, 1.5, 1.2, 1.5, D, L, 42, 0.4);
  b.blob(0.2, 3.8, 1.5, 1.3, 1.0, 1.3, D, L, 34, 0.4);
  b.blob(-0.3, 3.7, -1.5, 1.35, 1.0, 1.35, D, L, 34, 0.4);
  b.blob(0.5, 5.6, -0.2, 1.3, 1.0, 1.3, D, L, 36, 0.4);
  return b.build();
}

function bushGeo() {
  const b = new TreeBuilder();
  b.blob(0, 0.55, 0, 0.8, 0.6, 0.8, "#1f3d1b", "#789a3a", 26, 0.5);
  b.blob(0.6, 0.4, 0.2, 0.55, 0.42, 0.55, "#1f3d1b", "#789a3a", 14, 0.52);
  b.blob(-0.5, 0.42, -0.25, 0.6, 0.45, 0.6, "#1f3d1b", "#789a3a", 15, 0.52);
  return b.build();
}

function rockGeo() {
  const r = new THREE.IcosahedronGeometry(1, 1);
  jitter(r, 0.5, 8.8);
  return merge([paint(at(r, 0, 0.25, 0, 0, 0, 0, 1, 0.62, 0.85), "#4f4a48", "#8a8078")], true);
}

function moundGeo() {
  /* a low hill: a bell profile, roughened and cut into facets */
  const g = new THREE.PlaneGeometry(3.4, 3.4, 16, 16);
  g.rotateX(-Math.PI / 2);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    p.setY(i, Math.exp(-(x * x + z * z) * 2.1) - 0.04);
  }
  jitter(g, 0.09, 4.4);
  return merge([paint(g, "#2f5234", "#5c7c40")], true);
}

function poleGeo() {
  const parts = [
    paint(at(new THREE.CylinderGeometry(0.09, 0.14, 8.6, 6), 0, 4.0, 0), "#33281f", "#4b3b2c"),
    paint(at(new THREE.BoxGeometry(2.3, 0.11, 0.11), 0, 7.72, 0), "#3d3024"),
    paint(at(new THREE.BoxGeometry(1.4, 0.09, 0.09), 0, 7.1, 0), "#3d3024"),
  ];
  for (const x of [-1.0, 0, 1.0]) parts.push(paint(at(new THREE.CylinderGeometry(0.045, 0.06, 0.16, 6), x, 7.85, 0), "#c9d2cf"));
  return merge(parts, true);
}

function railPostGeo() {
  return merge([paint(at(new THREE.BoxGeometry(0.09, 0.9, 0.12), 0, 0.42, 0), "#8d9296", "#b4b9bd")], true);
}

function markerGeo() {
  return merge(
    [
      paint(at(new THREE.BoxGeometry(0.12, 1.05, 0.04), 0, 0.5, 0), "#e9e6dc"),
      paint(at(new THREE.BoxGeometry(0.125, 0.16, 0.045), 0, 0.84, 0), "#c8402a"),
    ],
    true,
  );
}

/** A stretch of road where nothing should grow: a sign stands there. */
export type Clearing = { s: number; r: number; side: -1 | 0 | 1 };

function isClear(clear: Clearing[], s: number, x: number) {
  for (const c of clear) {
    let d = Math.abs(s - c.s);
    d = Math.min(d, LOOP - d);
    if (d < c.r && (c.side === 0 || Math.sign(x) === c.side)) return true;
  }
  return false;
}

export function makeProps(shared: Shared, clear: Clearing[], quality: number) {
  const group = new THREE.Group();
  const buckets: Bucket[] = [];
  /* split a scattering into slices of the lap, one mesh each */
  const sliced = (geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial, list: Inst[]) => {
    for (let from = 0; from < LOOP; from += SLICE) {
      const part = list.filter((it) => it.s >= from && it.s < from + SLICE);
      if (!part.length) continue;
      const mesh = instanced(geo, mat, part);
      buckets.push({ mesh, from, to: from + SLICE });
      group.add(mesh);
    }
  };
  const r = rng(4242);
  const mk = (x: number, s: number, scale: number, squash = 1, yOff = 0): Inst => ({ x, s, scale, yaw: r() * Math.PI * 2, tint: r(), squash, yOff });

  const pines: Inst[] = [];
  const cypress: Inst[] = [];
  const broad: Inst[] = [];
  const rocks: Inst[] = [];
  const bushes: Inst[] = [];

  /* woodland density changes along the lap, so each chapter has its own roadside */
  const wood = (s: number) => 0.5 + 0.5 * Math.sin((s / LOOP) * Math.PI * 2 * 4 + 1.1);
  const nTrees = Math.round(1500 * quality);
  for (let i = 0; i < nTrees; i++) {
    const s = r() * LOOP;
    const right = r() < 0.72;
    if (right) {
      /* trees stand back from the verge, leaving the side camera a clear run along the bank */
      const x = 26 + Math.pow(r(), 1.5) * 135;
      if (isClear(clear, s, x) && x < 46) continue;
      if (r() > 0.25 + 0.75 * wood(s)) continue;
      const kind = r();
      const sc = 0.8 + r() * 1.0;
      if (kind < 0.5) pines.push(mk(x, s, sc * 1.25, 0.9 + r() * 0.5, -0.3));
      else if (kind < 0.82) broad.push(mk(x, s, sc * 1.15, 0.85 + r() * 0.3, -0.3));
      else cypress.push(mk(x, s, sc * 1.2, 0.9 + r() * 0.5, -0.3));
    } else {
      // the valley side stays open: a few trees on the rim, more down the slope
      const rim = r() < 0.16;
      const x = rim ? -(7.2 + r() * 3.5) : -(16 + Math.pow(r(), 1.3) * 150);
      if (isClear(clear, s, x)) continue;
      if (rim && r() > 0.5) continue;
      const sc = 0.8 + r() * 1.1;
      if (rim) cypress.push(mk(x, s, sc * 0.95, 0.9 + r() * 0.5, -0.4));
      else if (r() < 0.7) pines.push(mk(x, s, sc * 1.5, 1 + r() * 0.5, -0.6));
      else broad.push(mk(x, s, sc * 1.3, 0.9, -0.5));
    }
  }
  const nRocks = Math.round(520 * quality);
  for (let i = 0; i < nRocks; i++) {
    const s = r() * LOOP;
    const x = r() < 0.6 ? 6 + Math.pow(r(), 2) * 70 : -(8.2 + Math.pow(r(), 2) * 110);
    if (isClear(clear, s, x) && Math.abs(x) < 20) continue;
    rocks.push(mk(x, s, 0.35 + Math.pow(r(), 2.2) * 2.6, 0.7 + r() * 0.6, -0.1));
  }
  const nBush = Math.round(700 * quality);
  for (let i = 0; i < nBush; i++) {
    const s = r() * LOOP;
    const x = r() < 0.7 ? 6.5 + Math.pow(r(), 1.4) * 60 : -(7.2 + Math.pow(r(), 2) * 40);
    if (isClear(clear, s, x) && Math.abs(x) < 16) continue;
    bushes.push(mk(x, s, 0.7 + r() * 1.1, 0.8 + r() * 0.4, -0.1));
  }

  const leaves = leafTexture();
  sliced(pineGeo(), propMaterial(shared, { sway: 0.012, cards: leaves }), pines);
  sliced(cypressGeo(), propMaterial(shared, { sway: 0.014, cards: leaves }), cypress);
  sliced(broadleafGeo(), propMaterial(shared, { sway: 0.016, cards: leaves }), broad);
  sliced(rockGeo(), propMaterial(shared), rocks);
  sliced(bushGeo(), propMaterial(shared, { sway: 0.03, cards: leaves }), bushes);

  /* mounds and copses out on the valley floor: the slow middle layer of the parallax */
  const mounds: Inst[] = [];
  for (let i = 0; i < 190; i++) {
    const s = r() * LOOP;
    const x = -(240 + Math.pow(r(), 1.2) * 1500);
    mounds.push(mk(x, s, 60 + r() * 130, 0.25 + r() * 0.5, -2));
  }
  group.add(instanced(moundGeo(), propMaterial(shared), mounds));

  /* telegraph poles on the bank side, every 45 m */
  const poles: Inst[] = [];
  /* none along the opening stretch, where the camera rides on the bank */
  for (let s = 0; s < LOOP; s += 45) if (s >= WIRES_FROM && s <= WIRES_TO) poles.push({ x: 7.8, s, scale: 1, yaw: 0, tint: 0.5, squash: 1, yOff: -0.3 });
  group.add(instanced(poleGeo(), propMaterial(shared), poles));

  /* guard rail posts on the valley side, every 4 m, and marker posts on the bank side */
  const posts: Inst[] = [];
  for (let s = 0; s < LOOP; s += 4) posts.push({ x: -4.95, s, scale: 1, yaw: 0, tint: 0.5, squash: 1, yOff: -0.05 });
  group.add(instanced(railPostGeo(), propMaterial(shared, { gloss: 0.25 }), posts));
  const markers: Inst[] = [];
  for (let s = 15; s < LOOP; s += 30) markers.push({ x: 4.75, s, scale: 1, yaw: 0, tint: 0.5, squash: 1, yOff: -0.05 });
  group.add(instanced(markerGeo(), propMaterial(shared), markers));

  group.add(makeRail(shared));
  group.add(makeWires(shared));

  /** Show only the slices that overlap the visible stretch around station S. */
  const update = (S: number) => {
    for (const b of buckets) {
      const a0 = ((b.from - S + BEHIND) % LOOP + LOOP) % LOOP - BEHIND;
      b.mesh.visible = a0 < VIS || a0 + SLICE > LOOP - BEHIND;
    }
  };
  return { group, update };
}

/** The guard rail beam: a ribbon that follows the road exactly as the tarmac does. */
function makeRail(shared: Shared) {
  const cell = 4;
  const rows = Math.round((BACK + FAR) / cell) + 1;
  const pos = new Float32Array(rows * 2 * 3);
  const idx: number[] = [];
  for (let i = 0; i < rows; i++) {
    pos.set([0, 0.46, -BACK + i * cell, 0, 0.8, -BACK + i * cell], i * 6);
    if (i < rows - 1) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${ROAD_GLSL}
      varying vec3 vWp;
      varying float vV;
      void main(){
        float d = position.z - mod(uS, ${cell.toFixed(1)});
        vec3 wp = roadPos(-4.86, position.y, d);
        vWp = wp;
        vV = (position.y - 0.46) / 0.34;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      varying vec3 vWp;
      varying float vV;
      void main(){
        /* a W-beam: two ridges across the height */
        float ridge = cos(vV * 12.566);
        vec3 n = normalize(vec3(1.0, ridge * 0.9, 0.0));
        vec3 v = normalize(vWp - cameraPosition);
        vec3 col = ${lin("#9ea4a8")} * (0.8 + 0.2 * ridge);
        vec3 lit = shade(col, n, vWp, 1.0);
        lit += skyGradient(reflect(v, n)) * 0.35 * pow(1.0 - abs(dot(n, v)), 2.0);
        lit += ${lin("#fff2d0")} * headlamp(vWp) * 0.9;
        lit = applyFog(lit, vWp, 1.0);
        lit = mix(lit, hazeColor(v), smoothstep(${(FAR * 0.7).toFixed(1)}, ${(FAR * 0.985).toFixed(1)}, -vWp.z));
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

/** Three sagging wires between the poles. */
function makeWires(shared: Shared) {
  const cell = 3;
  const rows = Math.round((BACK + 600) / cell) + 1;
  const pos: number[] = [];
  for (const x of [-1.0, 0, 1.0]) {
    for (let i = 0; i < rows - 1; i++) {
      pos.push(x, 0, -BACK + i * cell, x, 0, -BACK + (i + 1) * cell);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    transparent: true,
    vertexShader: /* glsl */ `
      ${ROAD_GLSL}
      varying vec3 vWp;
      varying float vGate;
      void main(){
        float d = position.z - mod(uS, ${cell.toFixed(1)});
        float s = uS + d;
        float sm = mod(s, LOOP);
        vGate = step(${WIRES_FROM.toFixed(1)}, sm) * step(sm, ${WIRES_TO.toFixed(1)});
        float f = fract(s / 45.0);
        float h = terrainH(7.8, s - f * 45.0);
        float h2 = terrainH(7.8, s - f * 45.0 + 45.0);
        float y = mix(h, h2, f) + 7.6 - 4.0 * f * (1.0 - f) * 0.9;
        vec3 wp = roadPos(7.8 + position.x, y, d);
        vWp = wp;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      varying vec3 vWp;
      varying float vGate;
      void main(){
        if (vGate < 0.99) discard;
        vec3 col = applyFog(vec3(0.02, 0.02, 0.025), vWp, 1.0);
        float a = 0.85 * (1.0 - smoothstep(380.0, 590.0, -vWp.z));
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const lines = new THREE.LineSegments(g, mat);
  lines.frustumCulled = false;
  return lines;
}
