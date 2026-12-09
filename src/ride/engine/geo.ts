import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const col = new THREE.Color();
const col2 = new THREE.Color();
const v = new THREE.Vector3();

/** Deterministic random stream. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash3(x: number, y: number, z: number) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Give a geometry flat attributes the ride's shaders expect: a vertex colour
 * (a bottom-to-top gradient between two colours) and a 'leaf' flag.
 */
export function paint(g: THREE.BufferGeometry, bottom: string, top: string = bottom, leaf = 0) {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute("uv");
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const pos = geo.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const leafs = new Float32Array(pos.count);
  col.set(bottom);
  col2.set(top);
  const h = Math.max(bb.max.y - bb.min.y, 1e-4);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - bb.min.y) / h;
    colors[i * 3] = col.r + (col2.r - col.r) * t;
    colors[i * 3 + 1] = col.g + (col2.g - col.g) * t;
    colors[i * 3 + 2] = col.b + (col2.b - col.b) * t;
    leafs[i] = leaf;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("leaf", new THREE.BufferAttribute(leafs, 1));
  return geo;
}

/** Push vertices around by a position hash so shared corners stay welded. */
export function jitter(g: THREE.BufferGeometry, amount: number, seed = 0) {
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 3.1;
    const dx = hash3(v.x * k + seed, v.y * k, v.z * k) - 0.5;
    const dy = hash3(v.x * k, v.y * k + seed + 9.2, v.z * k) - 0.5;
    const dz = hash3(v.x * k, v.y * k, v.z * k + seed + 4.7) - 0.5;
    pos.setXYZ(i, v.x + dx * amount, v.y + dy * amount, v.z + dz * amount);
  }
  pos.needsUpdate = true;
  return g;
}

export function at(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  g.applyMatrix4(m);
  return g;
}

/** Merge painted parts. 'faceted' recomputes normals per face for a cut-stone look. */
export function merge(parts: THREE.BufferGeometry[], faceted = false) {
  const list = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  for (const p of list) p.deleteAttribute("uv");
  const g = mergeGeometries(list, false)!;
  if (faceted) g.computeVertexNormals();
  return g;
}

/** A cylinder between two points. */
export function strut(a: THREE.Vector3Like, b: THREE.Vector3Like, r0: number, r1 = r0, seg = 8) {
  const A = new THREE.Vector3(a.x, a.y, a.z);
  const B = new THREE.Vector3(b.x, b.y, b.z);
  const len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** A capsule between two points (rounded limbs). */
export function limb(a: THREE.Vector3Like, b: THREE.Vector3Like, r: number, seg = 10) {
  const A = new THREE.Vector3(a.x, a.y, a.z);
  const B = new THREE.Vector3(b.x, b.y, b.z);
  const len = A.distanceTo(B);
  const g = new THREE.CapsuleGeometry(r, len, 5, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return g;
}
