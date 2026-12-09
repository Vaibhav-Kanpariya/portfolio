import * as THREE from "three";
import { LIGHT_GLSL, lin, type Shared } from "./atmosphere";
import { at, merge, paint, rng } from "./geo";

/**
 * The far landscape: ridges, a plain and a citadel on its crag, all children of
 * one transform (endless-riding-parallax, step 3). The engine gives that
 * transform a small closed move each lap and turns it with the road heading, so
 * nearer ridges slide against farther ones while nothing is ever passed.
 */

const DEG = Math.PI / 180;

function vnoise(x: number, y: number) {
  const h = (i: number, j: number) => {
    const n = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let tx = x - xi;
  let ty = y - yi;
  tx = tx * tx * (3 - 2 * tx);
  ty = ty * ty * (3 - 2 * ty);
  const a = h(xi, yi);
  const b = h(xi + 1, yi);
  const c = h(xi, yi + 1);
  const d = h(xi + 1, yi + 1);
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}
function fbm(x: number, y: number, oct = 4) {
  let f = 0;
  let a = 0.5;
  for (let i = 0; i < oct; i++) {
    f += a * vnoise(x, y);
    x = x * 2.03 + 11.7;
    y = y * 2.03 + 5.3;
    a *= 0.5;
  }
  return f;
}
const ridged = (x: number, y: number) => {
  let f = 0;
  let a = 0.55;
  for (let i = 0; i < 4; i++) {
    f += a * (1 - Math.abs(2 * vnoise(x, y) - 1));
    x = x * 2.1 + 3.3;
    y = y * 2.1 + 8.1;
    a *= 0.5;
  }
  return f;
};

function vistaMaterial(shared: Shared, kind: "ridge" | "stone" | "plain") {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uSnow: { value: 900 } },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float leaf;
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying float vGlow;
      varying vec3 vLocal;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        vLocal = position;
        vN = normalize(mat3(modelMatrix) * normal);
        vCol = color;
        vGlow = leaf;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      uniform float uSnow;
      varying vec3 vWp;
      varying vec3 vN;
      varying vec3 vCol;
      varying float vGlow;
      varying vec3 vLocal;
      void main(){
        vec3 n = normalize(vN);
        vec3 v = normalize(vWp - cameraPosition);
        float n1 = texture2D(uNoise, vLocal.xz * 0.0009 + vLocal.y * 0.0011).r;
        float n2 = texture2D(uNoise, vLocal.xz * 0.0041 + vLocal.y * 0.006).g;
        vec3 col = vCol;
        ${
          kind === "ridge"
            ? /* glsl */ `
          float alt = vLocal.y;
          /* dark woods low down, bare rock above, snow on the high faces */
          vec3 woods = mix(${lin("#24402e")}, ${lin("#3c5a3a")}, n1);
          vec3 rock = mix(${lin("#5c5a66")}, ${lin("#857a74")}, n2) * (0.8 + 0.4 * n1);
          col = mix(woods, rock, smoothstep(0.12, 0.42, vCol.r + (n2 - 0.5) * 0.25));
          float snow = smoothstep(uSnow - 120.0, uSnow + 160.0, alt + (n2 - 0.5) * 320.0) * smoothstep(0.35, 0.7, n.y + (n1 - 0.5) * 0.4);
          col = mix(col, ${lin("#eef2fa")}, snow);
          n = normalize(n + vec3(n2 - 0.5, 0.0, n1 - 0.5) * 0.5);
        `
            : kind === "plain"
              ? /* glsl */ `
          col = mix(${lin("#3d6238")}, ${lin("#8a9648")}, smoothstep(0.3, 0.7, n1));
          col = mix(col, ${lin("#22402e")}, smoothstep(0.52, 0.66, n2));
        `
              : /* glsl */ `
          col *= 0.82 + 0.36 * n2;
        `
        }
        vec3 lit = shade(col, n, vWp, 1.0);
        /* lit windows after dark */
        lit = mix(lit, vec3(1.0, 0.62, 0.26) * 5.0, vGlow * uNight * step(0.5, vGlow));
        lit = applyFog(lit, vWp, 1.0);
        /* thin haze with distance alone, to separate one ridge from the next */
        float far = 1.0 - exp(-length(vWp - cameraPosition) * 0.00007);
        lit = mix(lit, hazeColor(v), far * 0.6);
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

/** One wall of mountains as a ring around the rider. */
function ridge(R: number, depth: number, height: number, freq: number, seed: number, gap: (az: number) => number) {
  const N = 260;
  const M = 9;
  const pos: number[] = [];
  const colr: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= N; j++) {
    const az = (j / N) * Math.PI * 2;
    const cx = Math.cos(az) * freq + seed;
    const cy = Math.sin(az) * freq + seed * 1.7;
    const crest = height * (0.22 + 0.95 * Math.pow(ridged(cx, cy), 1.6)) * gap(az);
    const wob = (fbm(cx * 0.7 + 40, cy * 0.7, 3) - 0.5) * depth * 0.5;
    for (let k = 0; k <= M; k++) {
      const t = (k / M) * 2 - 1;
      const r = R + t * depth * 0.5 + wob * (1 - Math.abs(t));
      const shape = 1 - Math.pow(Math.abs(t), 1.35);
      const detail = 0.75 + 0.5 * fbm(cx * 3.1 + t * 2.3, cy * 3.1 - t * 1.9, 3);
      const y = -90 + crest * shape * detail;
      pos.push(Math.sin(az) * r, y, -Math.cos(az) * r);
      colr.push(shape * detail, 0, 0);
    }
  }
  for (let j = 0; j < N; j++) {
    for (let k = 0; k < M; k++) {
      const a = j * (M + 1) + k;
      const b = a + 1;
      const c = a + (M + 1);
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colr, 3));
  g.setAttribute("leaf", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A citadel on a crag, with a viaduct striding off across the valley. */
function citadel() {
  const r = rng(77);
  const parts: THREE.BufferGeometry[] = [];
  const STONE_A = "#8f8377";
  const STONE_B = "#d9c8ae";
  const ROOF_A = "#2f4458";
  const ROOF_B = "#587890";

  const tower = (x: number, z: number, base: number, rad: number, h: number, roof = true) => {
    parts.push(paint(at(new THREE.CylinderGeometry(rad * 0.9, rad, h, 10), x, base + h / 2, z), STONE_A, STONE_B));
    parts.push(paint(at(new THREE.CylinderGeometry(rad * 1.12, rad * 0.95, h * 0.08, 10), x, base + h * 1.02, z), STONE_B));
    if (roof) parts.push(paint(at(new THREE.ConeGeometry(rad * 1.25, rad * 3.1, 10), x, base + h * 1.06 + rad * 1.55, z), ROOF_A, ROOF_B));
  };
  const block = (x: number, z: number, base: number, w: number, h: number, d: number, yaw = 0) => {
    parts.push(paint(at(new THREE.BoxGeometry(w, h, d), x, base + h / 2, z, 0, yaw, 0), STONE_A, STONE_B));
  };
  /* a pitched roof: ridge along local z, 'w' wide, 'h' high, 'd' long */
  const gable = (x: number, z: number, base: number, w: number, h: number, d: number, yaw = 0) => {
    const tri = new THREE.Shape();
    tri.moveTo(-w / 2, 0);
    tri.lineTo(w / 2, 0);
    tri.lineTo(0, h);
    tri.lineTo(-w / 2, 0);
    const g = new THREE.ExtrudeGeometry(tri, { depth: d, bevelEnabled: false });
    g.translate(0, 0, -d / 2);
    parts.push(paint(at(g, x, base, z, 0, yaw, 0), ROOF_A, ROOF_B));
  };

  const top = 300; // summit of the crag, local y
  /* curtain wall with towers */
  const ringR = 125;
  for (let i = 0; i < 9; i++) {
    const a0 = (i / 9) * Math.PI * 2;
    const a1 = ((i + 1) / 9) * Math.PI * 2;
    const x0 = Math.cos(a0) * ringR;
    const z0 = Math.sin(a0) * ringR;
    const x1 = Math.cos(a1) * ringR;
    const z1 = Math.sin(a1) * ringR;
    const len = Math.hypot(x1 - x0, z1 - z0);
    block((x0 + x1) / 2, (z0 + z1) / 2, top - 46, len, 78, 12, -Math.atan2(z1 - z0, x1 - x0));
    tower(x0, z0, top - 50, 15, 108 + r() * 46);
  }
  /* keep, great hall, chapel */
  block(0, 0, top, 96, 96, 78);
  gable(0, 0, top + 96, 102, 54, 86);
  block(-58, 44, top, 54, 64, 110, 0.3);
  gable(-58, 44, top + 64, 60, 40, 116, 0.3);
  block(64, -36, top, 46, 124, 46, 0.2);
  gable(64, -36, top + 124, 52, 46, 52, 0.2);
  /* the tall towers that make the silhouette */
  tower(14, 12, top + 60, 19, 250);
  tower(-34, -26, top + 20, 14, 176);
  tower(48, 44, top, 13, 150);
  tower(-76, -6, top - 10, 12, 132);
  tower(82, 6, top - 10, 11, 168);
  tower(2, -58, top, 10, 118);
  for (let i = 0; i < 5; i++) tower((r() - 0.5) * 190, (r() - 0.5) * 190, top - 20, 7 + r() * 4, 70 + r() * 70);

  /* lit windows (flagged for the night glow) */
  const glow: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 150; i++) {
    const a = r() * Math.PI * 2;
    const rad = 20 + r() * 115;
    const y = top - 20 + r() * 210 * (1 - rad / 190);
    glow.push(paint(at(new THREE.BoxGeometry(4.2, 6.5, 4.2), Math.cos(a) * rad, y, Math.sin(a) * rad), "#ffb060", "#ffb060", 1));
  }

  /* the crag itself: a flat shoulder for the walls, ragged cliffs below */
  const crag = new THREE.CylinderGeometry(165, 450, 400, 30, 10, false);
  const cp = crag.getAttribute("position");
  for (let i = 0; i < cp.count; i++) {
    const x = cp.getX(i);
    const y = cp.getY(i);
    const z = cp.getZ(i);
    const t = (y + 200) / 400; // 0 at the foot, 1 at the top
    const rad = Math.hypot(x, z);
    const a = Math.atan2(z, x);
    const side = 165 + (450 - 165) * (1 - t);
    const n = 100 * (fbm(Math.cos(a) * 2.2 + 9, Math.sin(a) * 2.2 + t * 3, 3) - 0.45) * (1 - t * 0.6) * Math.min(1, rad / side);
    const k = rad > 1 ? (rad + n) / rad : 1;
    cp.setXYZ(i, x * k, y + 100, z * k);
  }
  const cragG = paint(crag, "#3a4a3c", "#8a7d70");
  cragG.computeVertexNormals();

  /* viaduct: tall arches walking away from the crag */
  const span = 640;
  const arches = 9;
  const deckY = 210;
  const shape = new THREE.Shape();
  shape.moveTo(0, -120);
  shape.lineTo(span, -120);
  shape.lineTo(span, deckY);
  shape.lineTo(0, deckY);
  shape.lineTo(0, -120);
  const aw = span / arches;
  for (let i = 0; i < arches; i++) {
    const hole = new THREE.Path();
    const x0 = i * aw + aw * 0.16;
    const x1 = (i + 1) * aw - aw * 0.16;
    const springY = deckY - 26 - (x1 - x0) / 2;
    hole.moveTo(x0, -121);
    hole.lineTo(x0, springY);
    hole.absarc((x0 + x1) / 2, springY, (x1 - x0) / 2, Math.PI, 0, true);
    hole.lineTo(x1, -121);
    hole.lineTo(x0, -121);
    shape.holes.push(hole);
  }
  const viaduct = new THREE.ExtrudeGeometry(shape, { depth: 16, bevelEnabled: false, curveSegments: 10 });
  parts.push(paint(at(viaduct, 150, 0, -8, 0, -0.22, 0), STONE_A, STONE_B));

  const all = merge([cragG, ...parts, ...glow]);
  return all;
}

export function makeVista(shared: Shared) {
  const group = new THREE.Group();

  /* the nearest ridge opens toward the front-left, where the citadel stands */
  const open = (az: number) => {
    let d = az - -28 * DEG;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return 0.35 + 0.65 * Math.min(1, Math.abs(d) / (38 * DEG));
  };
  const one = () => 1;
  const layers: [number, number, number, number, number, (az: number) => number, number][] = [
    [1700, 950, 210, 2.4, 3.1, open, 9999],
    [2900, 1400, 350, 2.9, 17.7, open, 9999],
    [4500, 1900, 560, 3.3, 41.2, one, 360],
    [6900, 2600, 860, 3.6, 73.9, one, 470],
    [9800, 3300, 1250, 4.1, 101.3, one, 560],
  ];
  for (const [R, depth, h, freq, seed, gap, snow] of layers) {
    const mat = vistaMaterial(shared, "ridge");
    mat.uniforms.uSnow.value = snow;
    const m = new THREE.Mesh(ridge(R, depth, h, freq, seed, gap), mat);
    m.frustumCulled = false;
    group.add(m);
  }

  /* the plain the ridges stand on */
  const plainG = new THREE.RingGeometry(600, 11000, 96, 6);
  plainG.rotateX(-Math.PI / 2);
  const plain = new THREE.Mesh(paint(plainG, "#3d6238"), vistaMaterial(shared, "plain"));
  plain.position.y = -90;
  plain.frustumCulled = false;
  group.add(plain);

  const cit = new THREE.Mesh(citadel(), vistaMaterial(shared, "stone"));
  const az = -28 * DEG;
  const dist = 2750;
  cit.position.set(Math.sin(az) * dist, -90, -Math.cos(az) * dist);
  cit.rotation.y = 0.5;
  cit.frustumCulled = false;
  group.add(cit);

  return group;
}
