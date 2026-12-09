import * as THREE from "three";
import { LIGHT_GLSL, lin, type Shared } from "./atmosphere";
import { ROAD_GLSL } from "./road";

/** Rows are CELL metres apart and snap to whole stations, so heights never swim. */
export const CELL = 6;
export const BACK = 180;
export const FAR = 960;

const COLS = [
  -2600, -1700, -1100, -720, -480, -330, -250, -205, -170, -140, -115, -95, -78, -64, -52, -42, -34, -27, -21.5, -17, -13.5, -11, -9.2,
  -7.8, -6.6, -5.6, -4.9, -4.4, 0, 4.4, 4.9, 5.6, 6.6, 7.8, 9.2, 11, 13.5, 17, 21.5, 27, 34, 42, 52, 64, 78, 95, 115, 140, 170,
];

function stripGeometry(cols: number[]) {
  const rows = Math.round((BACK + FAR) / CELL) + 1;
  const pos = new Float32Array(cols.length * rows * 3);
  let p = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols.length; c++) {
      pos[p++] = cols[c];
      pos[p++] = 0;
      pos[p++] = -BACK + r * CELL; // metres ahead, before the per-frame snap
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols.length - 1; c++) {
      const a = r * cols.length + c;
      const b = a + 1;
      const d = a + cols.length;
      const e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const SNAP = /* glsl */ `
  float d = position.z - mod(uS, ${CELL.toFixed(1)});
  float s = uS + d;
  float x = position.x;
`;

export function makeTerrain(shared: Shared) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      ${ROAD_GLSL}
      varying vec3 vWp;
      varying vec3 vN;
      varying vec2 vXs;
      varying float vD;
      void main(){
        ${SNAP}
        float h = terrainH(x, s);
        float e = 0.8;
        float hx = terrainH(x + e, s) - terrainH(x - e, s);
        float hs = terrainH(x, s + e) - terrainH(x, s - e);
        vN = normalize(vec3(-hx / (2.0 * e), 1.0, hs / (2.0 * e)));
        vec3 wp = roadPos(x, h, d);
        vWp = wp;
        vXs = vec2(x, s);
        vD = d;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      const float W1 = ${(Math.PI * 2 / 3600).toPrecision(10)};
      varying vec3 vWp;
      varying vec3 vN;
      varying vec2 vXs;
      varying float vD;
      float h1(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      void main(){
        float x = vXs.x;
        float s = vXs.y;
        float ax = abs(x);
        vec2 uv = vec2(x, s);
        float n1 = texture2D(uNoise, uv * 0.011).r;
        float n2 = texture2D(uNoise, uv * 0.047 + 0.31).g;
        float n3 = texture2D(uNoise, uv * 0.21).b;
        vec3 n = normalize(vN + vec3(n2 - 0.5, 0.0, n3 - 0.5) * 0.38);

        /* meadow */
        vec3 col = mix(${lin("#2c4f24")}, ${lin("#4c7a2e")}, smoothstep(0.28, 0.72, n1));
        col = mix(col, ${lin("#84a03a")}, smoothstep(0.52, 0.92, n2) * 0.6);
        col = mix(col, ${lin("#a59a50")}, smoothstep(0.60, 0.86, n1 * 0.55 + n3 * 0.45) * 0.42);
        /* gravel shoulder */
        float sh = 1.0 - smoothstep(4.5, 6.2 + n3 * 1.6, ax);
        col = mix(col, ${lin("#7a7268")} * (0.75 + 0.5 * n3), sh);
        /* rock where the bank is steep */
        float steep = smoothstep(0.80, 0.60, vN.y + (n2 - 0.5) * 0.14);
        vec3 rock = mix(${lin("#6c6866")}, ${lin("#84705c")}, n1) * (0.62 + 0.7 * n3);
        col = mix(col, rock, steep);

        /* the valley floor: a patchwork of fields, dark woods and a river */
        float fl = smoothstep(120.0, 205.0, -x);
        if (fl > 0.0){
          vec2 fc = floor(uv / vec2(110.0, 150.0) + vec2(n1, n2) * 0.9);
          float fh = h1(fc);
          vec3 field = mix(${lin("#3f6b36")}, ${lin("#8c9a48")}, fh);
          field = mix(field, ${lin("#b9a560")}, step(0.72, fh) * 0.7);
          float wood = smoothstep(0.50, 0.62, texture2D(uNoise, uv * 0.0031 + 0.7).g);
          field = mix(field, ${lin("#22402e")} * (0.8 + 0.4 * n3), wood);
          float rx = -520.0 + 80.0 * sin(s * W1 * 5.0 + 1.0) + 34.0 * sin(s * W1 * 13.0 + 0.4);
          float rw = 15.0 + 9.0 * n1;
          float water = 1.0 - smoothstep(rw - 4.0, rw, abs(x - rx));
          vec3 vdir = normalize(cameraPosition - vWp);
          vec3 refl = skyGradient(reflect(-vdir, vec3(0.0, 1.0, 0.0)));
          float glint = pow(max(dot(reflect(-vdir, vec3(0.0, 1.0, 0.0)), uSun), 0.0), 60.0);
          vec3 wcol = refl * 0.85 + uKeyCol * glint * 1.4;
          col = mix(col, field, fl);
          n = normalize(mix(n, vec3(0.0, 1.0, 0.0), fl * 0.8));
          vec3 lit = shade(col, n, vWp, 1.0);
          lit = mix(lit, wcol, water * fl);
          lit = applyFog(lit, vWp, 1.0);
          float endF = smoothstep(${(FAR * 0.7).toFixed(1)}, ${(FAR * 0.985).toFixed(1)}, vD) + smoothstep(1500.0, 2500.0, -x);
          lit = mix(lit, hazeColor(-vdir), clamp(endF, 0.0, 1.0));
          gl_FragColor = vec4(lit, 1.0);
          return;
        }

        /* drifting cloud shadow */
        float cs = texture2D(uNoise, uv * 0.0019 + vec2(uTime * 0.004, 0.0)).r;
        float ao = mix(0.62, 1.0, smoothstep(0.34, 0.6, cs));
        vec3 lit = shade(col, n, vWp, ao);
        lit = applyFog(lit, vWp, 1.0);
        vec3 vdir = normalize(vWp - cameraPosition);
        lit = mix(lit, hazeColor(vdir), smoothstep(${(FAR * 0.7).toFixed(1)}, ${(FAR * 0.985).toFixed(1)}, vD));
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(stripGeometry(COLS), mat);
  mesh.frustumCulled = false;
  return mesh;
}

export function makeRoad(shared: Shared) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      ${ROAD_GLSL}
      varying vec3 vWp;
      varying vec2 vXs;
      varying float vD;
      void main(){
        ${SNAP}
        vec3 wp = roadPos(x, 0.0, d);
        vWp = wp;
        vXs = vec2(x, s);
        vD = d;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      varying vec3 vWp;
      varying vec2 vXs;
      varying float vD;
      /* shadows of the telegraph poles, thrown across the road by the sun or the moon */
      float poleShadow(float x, float s){
        if (uKey.y < 0.03) return 0.0;
        vec2 dir = vec2(-uKey.x, uKey.z);
        float len = length(dir);
        if (len < 0.001) return 0.0;
        dir /= len;
        float reach = 8.4 * len / uKey.y;
        float k0 = floor(s / 45.0);
        float sh = 0.0;
        for (int i = -2; i <= 2; i++){
          float sp = (k0 + float(i)) * 45.0;
          float spm = mod(sp, 3600.0);
          if (spm < 630.0 || spm > 3510.0) continue;
          vec2 rel = vec2(x - 7.8, s - sp);
          float t = dot(rel, dir);
          float perp = abs(rel.x * dir.y - rel.y * dir.x);
          float soft = 0.16 + t * 0.02;
          sh = max(sh, (1.0 - smoothstep(soft, soft * 2.2, perp)) * step(0.0, t) * (1.0 - smoothstep(reach * 0.8, reach, t)));
        }
        return sh;
      }
      void main(){
        float x = vXs.x;
        float s = vXs.y;
        float ax = abs(x);
        float grain = texture2D(uNoise, vec2(x, s) * 0.83).a;
        float streak = texture2D(uNoise, vec2(x * 0.11, s * 0.013)).r;
        float blot = texture2D(uNoise, vec2(x * 0.05, s * 0.05) + 0.5).g;
        vec3 col = mix(${lin("#26272c")}, ${lin("#3b3b40")}, streak * 0.7 + blot * 0.3) * (0.84 + 0.32 * grain);
        /* tyres polish two tracks in each lane */
        float tr = exp(-pow((abs(abs(x) - 1.75) - 0.72) / 0.30, 2.0));
        col *= 1.0 + 0.16 * tr;

        float aa = fwidth(x) * 1.3 + 0.002;
        float fs = fwidth(s);
        float dash = smoothstep(0.0, fs, 0.36 - fract(s / 12.0)) ;
        dash = mix(dash, 0.36, smoothstep(2.5, 9.0, fs));
        float centre = (1.0 - smoothstep(0.07, 0.07 + aa, ax)) * dash;
        float edge = 1.0 - smoothstep(0.07, 0.07 + aa, abs(ax - 3.32));
        float wear = 0.62 + 0.38 * smoothstep(0.25, 0.6, streak);
        col = mix(col, ${lin("#e9e2cf")}, edge * wear * 0.92);
        col = mix(col, ${lin("#e8b93e")}, centre * wear * 0.95);
        float paint = max(edge, centre) * wear;
        /* shoulder */
        float shoulder = smoothstep(3.55, 3.9, ax);
        col = mix(col, ${lin("#756d62")} * (0.7 + 0.55 * grain), shoulder);

        vec3 n = normalize(vec3((streak - 0.5) * 0.08, 1.0, (blot - 0.5) * 0.08));
        float cs = texture2D(uNoise, vec2(x, s) * 0.0019 + vec2(uTime * 0.004, 0.0)).r;
        float ao = mix(0.62, 1.0, smoothstep(0.34, 0.6, cs));
        vec3 lit = shade(col, n, vWp, ao);
        lit *= 1.0 - 0.55 * poleShadow(x, s) * (1.0 - uNight * 0.6);

        /* low sun and sky lie on the tarmac at grazing angles */
        vec3 v = normalize(cameraPosition - vWp);
        float fres = pow(1.0 - max(v.y, 0.0), 5.0) * (1.0 - shoulder);
        vec3 refl = skyGradient(reflect(-v, n));
        lit = mix(lit, refl, fres * 0.5 * (0.55 + 0.45 * streak));
        vec3 hv = normalize(v + uSun);
        lit += uKeyCol * pow(max(dot(n, hv), 0.0), 260.0) * 0.55 * (1.0 - shoulder) * smoothstep(-0.02, 0.05, uSun.y);
        /* painted lines answer the headlamp */
        lit += ${lin("#fff2d0")} * paint * headlamp(vWp) * 1.8;

        lit = applyFog(lit, vWp, 1.0);
        lit = mix(lit, hazeColor(-v), smoothstep(${(FAR * 0.7).toFixed(1)}, ${(FAR * 0.985).toFixed(1)}, vD));
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(stripGeometry([-4.4, -3.7, -1.85, 0, 1.85, 3.7, 4.4]), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}
