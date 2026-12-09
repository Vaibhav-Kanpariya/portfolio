import * as THREE from "three";
import { LOOP, lerp, mod } from "./road";

/**
 * One lap is one day. Each key is a station on the road with the light that
 * belongs there; the engine blends between neighbours as the bike rides.
 *
 * Azimuths are in the landscape's frame: 0° is straight ahead where the road
 * heading is zero, negative is over the valley on the left.
 */
type Key = {
  s: number;
  clock: number; // minutes since midnight, for the HUD
  label: string;
  sunAz: number;
  sunEl: number;
  keyAz: number; // the light that actually shades things (sun by day, moon at night)
  keyEl: number;
  keyCol: [string, number];
  ambSky: [string, number];
  ambGround: [string, number];
  zenith: string;
  mid: string;
  haze: string;
  hazeSun: [string, number];
  cloudLit: string;
  cloudShade: string;
  cover: number;
  fog: number;
  night: number;
  stars: number;
  bloom: number;
  exposure: number;
};

const KEYS: Key[] = [
  {
    s: 0, clock: 5 * 60 + 40, label: "First light",
    sunAz: -58, sunEl: 2.6, keyAz: -58, keyEl: 8, keyCol: ["#ffae78", 1.5],
    ambSky: ["#8a86c0", 0.6], ambGround: ["#5a4a5e", 0.4],
    zenith: "#27356c", mid: "#a87aa0", haze: "#e09a80", hazeSun: ["#ff8a48", 1.0],
    cloudLit: "#ffb292", cloudShade: "#4c4a7c", cover: 0.52, fog: 1.25, night: 0.1, stars: 0.12, bloom: 0.55, exposure: 1.02,
  },
  {
    s: 300, clock: 6 * 60 + 30, label: "Sunrise",
    sunAz: -63, sunEl: 8.5, keyAz: -63, keyEl: 13, keyCol: ["#ffd0a0", 2.1],
    ambSky: ["#9fb4de", 0.74], ambGround: ["#5c5a50", 0.42],
    zenith: "#5478bc", mid: "#e6b6ba", haze: "#f0a884", hazeSun: ["#ffa858", 0.95],
    cloudLit: "#ffe0c2", cloudShade: "#7880aa", cover: 0.48, fog: 1.05, night: 0, stars: 0, bloom: 0.5, exposure: 1.0,
  },
  {
    s: 760, clock: 9 * 60, label: "Morning",
    sunAz: -72, sunEl: 30, keyAz: -72, keyEl: 30, keyCol: ["#fff0dc", 2.5],
    ambSky: ["#a9c8f0", 0.9], ambGround: ["#5f6c4c", 0.45],
    zenith: "#2f6cc6", mid: "#86b8ee", haze: "#d3e2ef", hazeSun: ["#fff0d6", 0.35],
    cloudLit: "#ffffff", cloudShade: "#93a6c4", cover: 0.4, fog: 0.85, night: 0, stars: 0, bloom: 0.32, exposure: 1.0,
  },
  {
    s: 1300, clock: 12 * 60 + 30, label: "Midday",
    sunAz: -24, sunEl: 46, keyAz: -24, keyEl: 46, keyCol: ["#fff6e8", 2.7],
    ambSky: ["#a6c6f2", 0.95], ambGround: ["#636f4e", 0.48],
    zenith: "#2862c0", mid: "#76aeec", haze: "#c9dcee", hazeSun: ["#fff6e0", 0.25],
    cloudLit: "#ffffff", cloudShade: "#98aac8", cover: 0.36, fog: 0.75, night: 0, stars: 0, bloom: 0.28, exposure: 1.0,
  },
  {
    s: 1800, clock: 15 * 60 + 40, label: "Afternoon",
    sunAz: 6, sunEl: 30, keyAz: 6, keyEl: 30, keyCol: ["#ffe6c2", 2.6],
    ambSky: ["#a8bfe6", 0.85], ambGround: ["#676a4c", 0.46],
    zenith: "#3266b8", mid: "#86b2e6", haze: "#dcdfe2", hazeSun: ["#ffe0b0", 0.5],
    cloudLit: "#fff4e2", cloudShade: "#8d9bbb", cover: 0.42, fog: 0.9, night: 0, stars: 0, bloom: 0.34, exposure: 1.0,
  },
  {
    s: 2250, clock: 17 * 60 + 50, label: "Golden hour",
    sunAz: 16, sunEl: 12, keyAz: 16, keyEl: 13, keyCol: ["#ffbf74", 2.5],
    ambSky: ["#b0a6c8", 0.72], ambGround: ["#6a5c4c", 0.44],
    zenith: "#4a66a6", mid: "#dcc4bc", haze: "#f3c08e", hazeSun: ["#ffa040", 1.0],
    cloudLit: "#ffd9a6", cloudShade: "#7c7598", cover: 0.5, fog: 1.2, night: 0, stars: 0, bloom: 0.5, exposure: 1.0,
  },
  {
    s: 2620, clock: 18 * 60 + 55, label: "Sunset",
    sunAz: 6, sunEl: 1.6, keyAz: 6, keyEl: 6, keyCol: ["#ff7a40", 1.9],
    ambSky: ["#8d7ab4", 0.62], ambGround: ["#553f50", 0.4],
    zenith: "#33346e", mid: "#c8789a", haze: "#f58a5c", hazeSun: ["#ff5a2a", 1.25],
    cloudLit: "#ff9a70", cloudShade: "#4d456e", cover: 0.58, fog: 1.4, night: 0.12, stars: 0.1, bloom: 0.62, exposure: 1.02,
  },
  {
    s: 2820, clock: 19 * 60 + 40, label: "Dusk",
    sunAz: 0, sunEl: -5, keyAz: -8, keyEl: 14, keyCol: ["#b08cc0", 0.45],
    ambSky: ["#6a66a8", 0.6], ambGround: ["#2e2a48", 0.42],
    zenith: "#1b2052", mid: "#5a4a8c", haze: "#8a5c86", hazeSun: ["#ff6a4a", 0.7],
    cloudLit: "#c07a8c", cloudShade: "#2e2c52", cover: 0.5, fog: 1.25, night: 0.55, stars: 0.5, bloom: 0.6, exposure: 1.05,
  },
  {
    s: 3080, clock: 21 * 60 + 30, label: "Night",
    sunAz: -4, sunEl: -22, keyAz: -30, keyEl: 34, keyCol: ["#a9bcff", 0.8],
    ambSky: ["#3d4f8c", 0.62], ambGround: ["#141a2c", 0.5],
    zenith: "#070b24", mid: "#101a3c", haze: "#1b2646", hazeSun: ["#35487e", 0.6],
    cloudLit: "#5a6ea8", cloudShade: "#101630", cover: 0.34, fog: 1.1, night: 1, stars: 1, bloom: 0.7, exposure: 1.12,
  },
  {
    s: 3400, clock: 26 * 60 + 30, label: "Small hours",
    sunAz: -30, sunEl: -20, keyAz: -40, keyEl: 30, keyCol: ["#a9bcff", 0.8],
    ambSky: ["#3d4f8c", 0.62], ambGround: ["#141a2c", 0.5],
    zenith: "#080c26", mid: "#111b3e", haze: "#1e2848", hazeSun: ["#35487e", 0.6],
    cloudLit: "#5a6ea8", cloudShade: "#101630", cover: 0.36, fog: 1.2, night: 1, stars: 1, bloom: 0.7, exposure: 1.12,
  },
  {
    s: 3520, clock: 28 * 60 + 50, label: "Before dawn",
    sunAz: -56, sunEl: -5, keyAz: -50, keyEl: 16, keyCol: ["#a8a0d8", 0.6],
    ambSky: ["#5c5e9c", 0.6], ambGround: ["#2c2840", 0.45],
    zenith: "#161d48", mid: "#4a4480", haze: "#84607e", hazeSun: ["#e0705a", 0.7],
    cloudLit: "#b07a88", cloudShade: "#24264a", cover: 0.46, fog: 1.4, night: 0.6, stars: 0.55, bloom: 0.6, exposure: 1.06,
  },
];

const c1 = new THREE.Color();
const c2 = new THREE.Color();
const DEG = Math.PI / 180;

function mixCol(out: THREE.Color, a: string, b: string, t: number, ia = 1, ib = 1) {
  c1.set(a).multiplyScalar(ia);
  c2.set(b).multiplyScalar(ib);
  return out.copy(c1).lerp(c2, t);
}
function dirFrom(out: THREE.Vector3, azDeg: number, elDeg: number, heading: number) {
  const az = azDeg * DEG - heading;
  const el = elDeg * DEG;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

/** Uniforms every material in the ride shares, by reference. */
export function makeShared(noise: THREE.Texture) {
  return {
    uTime: { value: 0 },
    uS: { value: 0 },
    uX0: { value: 0 },
    uTh0: { value: 0 },
    uY0: { value: 0 },
    uSl0: { value: 0 },
    uSpeed: { value: 0 },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uKey: { value: new THREE.Vector3(0, 1, 0) },
    uKeyCol: { value: new THREE.Color() },
    uAmbSky: { value: new THREE.Color() },
    uAmbGround: { value: new THREE.Color() },
    uZenith: { value: new THREE.Color() },
    uMid: { value: new THREE.Color() },
    uHaze: { value: new THREE.Color() },
    uHazeSun: { value: new THREE.Color() },
    uCloudLit: { value: new THREE.Color() },
    uCloudShade: { value: new THREE.Color() },
    uCover: { value: 0.5 },
    uFogD: { value: 0.0012 },
    uNight: { value: 0 },
    uStars: { value: 0 },
    uHead: { value: 0 },
    uHeadlamp: { value: 0 },
    uNoise: { value: noise },
  };
}
export type Shared = ReturnType<typeof makeShared>;

export type DayState = { clock: number; label: string; bloom: number; exposure: number; night: number };

/** Blend the day keys for station S and write the shared uniforms. */
export function applyDay(u: Shared, S: number, heading: number, out: DayState) {
  const s = mod(S, LOOP);
  let i = KEYS.length - 1;
  for (let k = 0; k < KEYS.length; k++) if (KEYS[k].s <= s) i = k;
  const a = KEYS[i];
  const b = KEYS[(i + 1) % KEYS.length];
  const span = mod(b.s - a.s, LOOP) || LOOP;
  let t = mod(s - a.s, LOOP) / span;
  t = t * t * (3 - 2 * t);

  dirFrom(u.uSun.value, lerp(a.sunAz, b.sunAz, t), lerp(a.sunEl, b.sunEl, t), heading);
  dirFrom(u.uKey.value, lerp(a.keyAz, b.keyAz, t), lerp(a.keyEl, b.keyEl, t), heading);
  mixCol(u.uKeyCol.value, a.keyCol[0], b.keyCol[0], t, a.keyCol[1], b.keyCol[1]);
  mixCol(u.uAmbSky.value, a.ambSky[0], b.ambSky[0], t, a.ambSky[1], b.ambSky[1]);
  mixCol(u.uAmbGround.value, a.ambGround[0], b.ambGround[0], t, a.ambGround[1], b.ambGround[1]);
  mixCol(u.uZenith.value, a.zenith, b.zenith, t);
  mixCol(u.uMid.value, a.mid, b.mid, t);
  mixCol(u.uHaze.value, a.haze, b.haze, t);
  mixCol(u.uHazeSun.value, a.hazeSun[0], b.hazeSun[0], t, a.hazeSun[1], b.hazeSun[1]);
  mixCol(u.uCloudLit.value, a.cloudLit, b.cloudLit, t);
  mixCol(u.uCloudShade.value, a.cloudShade, b.cloudShade, t);
  u.uCover.value = lerp(a.cover, b.cover, t);
  u.uFogD.value = 0.0006 * lerp(a.fog, b.fog, t);
  u.uNight.value = lerp(a.night, b.night, t);
  u.uStars.value = lerp(a.stars, b.stars, t);
  u.uHead.value = heading;
  u.uHeadlamp.value = Math.min(1, u.uNight.value * 1.6);

  let cb = b.clock;
  if (cb < a.clock) cb += 24 * 60;
  out.clock = mod(lerp(a.clock, cb, t), 24 * 60);
  out.label = t < 0.5 ? a.label : b.label;
  out.bloom = lerp(a.bloom, b.bloom, t);
  out.exposure = lerp(a.exposure, b.exposure, t);
  out.night = u.uNight.value;
}

/** A small tileable noise texture: R/G smooth at two seeds, B finer, A white. */
export function makeNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const layer = (cells: number) => {
    const lat = new Float32Array(cells * cells);
    for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells;
        const fy = (y / size) * cells;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        let tx = fx - x0;
        let ty = fy - y0;
        tx = tx * tx * (3 - 2 * tx);
        ty = ty * ty * (3 - 2 * ty);
        const x1 = (x0 + 1) % cells;
        const y1 = (y0 + 1) % cells;
        const a = lat[y0 * cells + x0];
        const b = lat[y0 * cells + x1];
        const c = lat[y1 * cells + x0];
        const d = lat[y1 * cells + x1];
        out[y * size + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
      }
    }
    return out;
  };
  const r = layer(16);
  const g = layer(16);
  const bl = layer(64);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = r[i] * 255;
    data[i * 4 + 1] = g[i] * 255;
    data[i * 4 + 2] = bl[i] * 255;
    data[i * 4 + 3] = rnd() * 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** sRGB hex to a linear GLSL vec3 literal, for palette constants inside shaders. */
export function lin(hex: string) {
  c1.set(hex);
  return `vec3(${c1.r.toFixed(4)}, ${c1.g.toFixed(4)}, ${c1.b.toFixed(4)})`;
}

/**
 * Lighting and aerial perspective shared by every shader. The haze colour is a
 * function of view direction, and the sky uses the same function at its
 * horizon, so distant ground dissolves into exactly the sky behind it.
 */
export const LIGHT_GLSL = /* glsl */ `
uniform float uTime;
uniform float uSpeed;
uniform vec3 uSun;
uniform vec3 uKey;
uniform vec3 uKeyCol;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHaze;
uniform vec3 uHazeSun;
uniform float uFogD;
uniform float uNight;
uniform float uHeadlamp;
uniform sampler2D uNoise;

vec3 hazeColor(vec3 dir){
  vec3 f = normalize(vec3(dir.x, max(dir.y, 0.0) * 0.55 + 0.03, dir.z));
  float sd = max(dot(f, uSun), 0.0);
  return uHaze + uHazeSun * (pow(sd, 8.0) * 0.32 + pow(sd, 64.0) * 0.55);
}
vec3 skyGradient(vec3 dir){
  float h = clamp(dir.y, 0.0, 1.0);
  vec3 col = mix(hazeColor(dir), uMid, smoothstep(0.0, 0.13, h));
  col = mix(col, uZenith, smoothstep(0.08, 0.6, h));
  float sd = max(dot(dir, uSun), 0.0);
  col += uHazeSun * pow(sd, 14.0) * 0.18;
  return col;
}
/* beam from the bike's headlamp; the bike sits at the origin facing -Z */
float headlamp(vec3 wp){
  vec3 v = wp - vec3(0.0, 0.95, -0.9);
  float dist = length(v);
  vec3 l = v / max(dist, 0.001);
  float cone = smoothstep(0.80, 0.985, dot(l, normalize(vec3(0.0, -0.10, -1.0))));
  return uHeadlamp * cone * smoothstep(0.2, 2.5, dist) / (1.0 + dist * dist * 0.0035);
}
vec3 shade(vec3 albedo, vec3 n, vec3 wp, float ao){
  float ndl = dot(n, uKey);
  float diff = clamp(ndl * 0.6 + 0.4, 0.0, 1.0);
  diff *= diff;
  vec3 amb = mix(uAmbGround, uAmbSky, n.y * 0.5 + 0.5);
  vec3 c = albedo * (amb * ao + uKeyCol * diff * mix(0.55, 1.0, ao));
  c += albedo * vec3(1.0, 0.86, 0.62) * headlamp(wp) * 2.2 * max(dot(n, normalize(vec3(0.0, 0.5, 1.0))), 0.25);
  /* lit surfaces stay below the bloom threshold; only lamps, neon and the sun cross it */
  return min(c, vec3(2.6));
}
/* analytic height fog: thick in the valley, thin on the peaks */
vec3 applyFog(vec3 col, vec3 wp, float k){
  vec3 v = wp - cameraPosition;
  float d = length(v);
  vec3 dir = v / max(d, 0.001);
  const float b = 0.011;
  float t = b * d * dir.y;
  float integ = abs(t) > 0.0001 ? (1.0 - exp(-t)) / t : 1.0;
  float amt = uFogD * k * d * integ * exp(-b * max(cameraPosition.y, -60.0));
  float f = 1.0 - exp(-max(amt, 0.0));
  return mix(col, hazeColor(dir), clamp(f, 0.0, 1.0));
}
`;
