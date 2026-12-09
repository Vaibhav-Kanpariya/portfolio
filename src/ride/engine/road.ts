/**
 * The road, as numbers.
 *
 * Everything in the ride is placed by "station": metres travelled along the
 * road. The lap is LOOP metres long and every placement function below is
 * LOOP-periodic, so the GPU only ever sees `travel % LOOP` while the true
 * cumulative distance stays a JavaScript double (see endless-riding-parallax).
 *
 * The same curve and bank formulas exist twice: here in JS (camera, landmarks)
 * and in GLSL (terrain, road, grass, props). Keep the two in step.
 */

export const LOOP = 3600;
export const TAU = Math.PI * 2;
/** The bike keeps to the left lane, as at home; x = 0 is the centre line. */
export const LANE = -1.75;
const W = TAU / LOOP;

/** Curvature harmonics: k(s) = Σ a·sin(n·W·s + p). Bends of ~420 m radius. */
export const CURVE = [
  { n: 3, a: 1 / 420, p: 0.6 },
  { n: 7, a: 1 / 900, p: 2.1 },
] as const;

/** Road elevation harmonics: Y(s) = Σ b·sin(n·W·s + p). */
export const HILL = [
  { n: 2, b: 9, p: 1.3 },
  { n: 5, b: 3.2, p: 0.2 },
] as const;

export const mod = (a: number, n: number) => ((a % n) + n) % n;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent ease toward a target. */
export const damp = (a: number, b: number, lambda: number, dt: number) => lerp(a, b, 1 - Math.exp(-lambda * dt));

/** Lateral position of the road centre (double integral of curvature). */
export function roadX(s: number) {
  let x = 0;
  for (const c of CURVE) {
    const w = c.n * W;
    x -= (c.a / (w * w)) * Math.sin(w * s + c.p);
  }
  return x;
}
/** Heading in radians, positive when the road turns right. */
export function roadTheta(s: number) {
  let t = 0;
  for (const c of CURVE) {
    const w = c.n * W;
    t -= (c.a / w) * Math.cos(w * s + c.p);
  }
  return t;
}
export function roadKappa(s: number) {
  let k = 0;
  for (const c of CURVE) k += c.a * Math.sin(c.n * W * s + c.p);
  return k;
}
export function roadY(s: number) {
  let y = 0;
  for (const h of HILL) y += h.b * Math.sin(h.n * W * s + h.p);
  return y;
}
export function roadSlope(s: number) {
  let y = 0;
  for (const h of HILL) y += h.b * h.n * W * Math.cos(h.n * W * s + h.p);
  return y;
}

/** Distance ahead of the bike (negative = behind) for something at station s. */
export function ahead(s: number, S: number, back = 120) {
  return mod(s - S + back, LOOP) - back;
}

/** Per-frame road frame, anchored at the bike. */
export type RoadFrame = { S: number; X0: number; th0: number; Y0: number; sl0: number };
export function makeFrame(): RoadFrame {
  return { S: 0, X0: 0, th0: 0, Y0: 0, sl0: 0 };
}
export function setFrame(f: RoadFrame, S: number) {
  f.S = S;
  f.X0 = roadX(S);
  f.th0 = roadTheta(S);
  f.Y0 = roadY(S);
  f.sl0 = roadSlope(S);
}

/**
 * Road-frame coordinates (x metres right of the centre line, y metres above
 * the tarmac, d metres ahead) to scene coordinates. The bike sits at the origin
 * facing -Z.
 */
export function roadPoint(f: RoadFrame, x: number, y: number, d: number, out: { x: number; y: number; z: number }) {
  const s = f.S + d;
  out.x = roadX(s) - f.X0 - f.th0 * d + x - LANE;
  out.y = roadY(s) - f.Y0 - f.sl0 * d + y;
  out.z = -d;
  return out;
}

/* ── bank profile (analytic part; mirrored in GLSL) ── */

export const bankAmp = (s: number) => 10 + 5 * Math.sin(W * 4 * s + 0.7) + 3 * Math.sin(W * 9 * s + 2.9);
export const dropAmp = (s: number) => 58 + 10 * Math.sin(W * 3 * s + 4.1);

/** Smooth ground height without the noise detail. Good to about a metre near the road. */
export function terrainBase(x: number, s: number) {
  const ax = Math.abs(x);
  let h: number;
  if (x >= 0) {
    h = smoothstep(4.6, 44, x) * bankAmp(s) + Math.max(x - 44, 0) * 0.3;
  } else {
    const xl = -x;
    h = -smoothstep(9.5, 85, xl) * dropAmp(s) - smoothstep(85, 230, xl) * 14;
  }
  h -= 0.25 * (1 - smoothstep(4.0, 4.6, ax));
  return h;
}

const f = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : v.toPrecision(10));

/** GLSL for the curve, the bank and the noise detail on top of it. */
export const ROAD_GLSL = /* glsl */ `
const float LOOP = ${f(LOOP)};
const float W1 = ${f(W)};
const float LANE_X = ${f(LANE)};
uniform float uS;
uniform float uX0;
uniform float uTh0;
uniform float uY0;
uniform float uSl0;

float roadXf(float s){
  return ${CURVE.map((c) => `- ${f(c.a / (c.n * W) ** 2)} * sin(${f(c.n * W)} * s + ${f(c.p)})`).join(" ")};
}
float roadYf(float s){
  return ${HILL.map((h) => `${f(h.b)} * sin(${f(h.n * W)} * s + ${f(h.p)})`).join(" + ")};
}
/* road frame (x right, y up, d ahead) -> scene position */
vec3 roadPos(float x, float y, float d){
  float s = uS + d;
  return vec3(roadXf(s) - uX0 - uTh0 * d + x - LANE_X, roadYf(s) - uY0 - uSl0 * d + y, -d);
}

float hash2(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
/* value noise that repeats every 'per' cells along y, so the lap closes */
float tnoise(vec2 p, float per){
  vec2 i = floor(p);
  vec2 q = fract(p);
  q = q * q * (3.0 - 2.0 * q);
  float y0 = mod(i.y, per);
  float y1 = mod(i.y + 1.0, per);
  float a = hash2(vec2(i.x, y0));
  float b = hash2(vec2(i.x + 1.0, y0));
  float c = hash2(vec2(i.x, y1));
  float d = hash2(vec2(i.x + 1.0, y1));
  return mix(mix(a, b, q.x), mix(c, d, q.x), q.y);
}
float bankAmp(float s){ return 10.0 + 5.0 * sin(W1 * 4.0 * s + 0.7) + 3.0 * sin(W1 * 9.0 * s + 2.9); }
float dropAmp(float s){ return 58.0 + 10.0 * sin(W1 * 3.0 * s + 4.1); }
float terrainBase(float x, float s){
  float ax = abs(x);
  float hR = smoothstep(4.6, 44.0, x) * bankAmp(s) + max(x - 44.0, 0.0) * 0.3;
  float xl = -x;
  float hL = -smoothstep(9.5, 85.0, xl) * dropAmp(s) - smoothstep(85.0, 230.0, xl) * 14.0;
  float h = x >= 0.0 ? hR : hL;
  h -= 0.25 * (1.0 - smoothstep(4.0, 4.6, ax));
  return h;
}
float terrainH(float x, float s){
  float ax = abs(x);
  float n2 = tnoise(vec2(x * 0.045 + 31.0, s / 18.0), 200.0) - 0.5;
  float n3 = tnoise(vec2(x * 0.21 + 7.0, s / 4.5), 800.0) - 0.5;
  float amp = smoothstep(6.0, 28.0, ax);
  float far = smoothstep(30.0, 120.0, ax);
  float h = terrainBase(x, s) + amp * (n2 * 4.5 + n3 * 0.9) + far * n2 * 14.0;
  /* the valley floor settles to one level so the plain can carry on from it */
  return mix(h, -76.0, smoothstep(150.0, 215.0, -x));
}
`;
