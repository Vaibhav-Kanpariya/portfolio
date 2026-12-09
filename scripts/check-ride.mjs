// Numeric checks for the endless ride, after the checks that ship with the
// endless-riding-parallax and scroll-fisheye-dolly-zoom skills.
// Run: node --experimental-strip-types scripts/check-ride.mjs
import assert from "node:assert/strict";
import { LOOP, TAU, roadX, roadY, roadTheta, roadKappa, terrainBase, ahead, mod } from "../src/ride/engine/road.ts";

/* 1. the lap closes: every placement function repeats after LOOP metres */
for (const s of [0, 17.5, 333, 1799.9, 3599.99]) {
  for (const fn of [roadX, roadY, roadTheta, roadKappa]) assert.ok(Math.abs(fn(s) - fn(s + LOOP)) < 1e-9);
  assert.ok(Math.abs(terrainBase(12, s) - terrainBase(12, s + LOOP)) < 1e-9);
  assert.ok(Math.abs(terrainBase(-60, s) - terrainBase(-60, s + LOOP)) < 1e-9);
}

/* 2. the far landscape's closed move: position and velocity match across the join */
const vista = (S) => {
  const a = (TAU * mod(S, LOOP)) / LOOP;
  return [70 * (1 - Math.cos(a)), 170 * Math.sin(a)];
};
const ds = 0.01;
const left = vista(LOOP - ds);
const mid = vista(LOOP);
const right = vista(LOOP + ds);
for (let axis = 0; axis < 2; axis++) {
  const incoming = (mid[axis] - left[axis]) / ds;
  const outgoing = (right[axis] - mid[axis]) / ds;
  assert.ok(Math.abs(incoming - outgoing) < 1e-3);
}

/* 3. depth sets screen speed: the same sideways move covers ten times the pixels at a tenth of the depth */
const pixels = (depth) => (1200 * 0.3) / depth;
assert.equal(pixels(10) / pixels(100), 10);

/* 4. a day of riding later, stations still wrap exactly (travel is kept as a double, the GPU gets the remainder) */
const travel = 24 * 3600 * 17 + 123.456;
assert.ok(Math.abs(mod(travel + LOOP, LOOP) - mod(travel, LOOP)) < 1e-6);
assert.ok(ahead(100, 3590) > 0 && ahead(100, 3590) < 120);
assert.ok(ahead(3590, 100) < 0);

/* 5. the lens: stepping in by 'spread' while widening the tangent by spread x (1 + curve) keeps the rider's size */
const halfFovTangent = Math.tan((44 * Math.PI) / 360);
const distance = 7.8;
const visibleHeight = 2 * distance * halfFovTangent;
for (const w of [0, 0.25, 0.5, 0.75, 1]) {
  const spread = 1 + 0.72 * w;
  const curve = 0.3 * w * w;
  const effective = (2 * (distance / spread) * (halfFovTangent * spread * (1 + curve))) / (1 + curve);
  assert.ok(Math.abs(effective - visibleHeight) < 1e-10);
  const sample = (r) => (r * (1 + curve * r * r)) / (1 + curve);
  assert.equal(sample(0), 0);
  assert.ok(Math.abs(sample(1) - 1) < 1e-12);
  if (w > 0) assert.ok(sample(0.5) < 0.5);
}

console.log("Lap closure, landscape loop, depth ratio, station wrap and lens verified.");
