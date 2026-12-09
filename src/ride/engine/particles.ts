import * as THREE from "three";
import type { Shared } from "./atmosphere";

/** Depth of the corridor the motes live in, and how far ahead it starts (ride-particles-and-clouds). */
export const CORRIDOR = 34;
const AHEAD = 24;

/**
 * Pollen by day, fireflies after dark. A fixed pool is seeded once and
 * advanced through a short corridor by the road station, so the air streams
 * past at exactly the speed of the ground.
 */
export function makeParticles(shared: Shared, count: number) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.getAttribute("position"));
  geo.setAttribute("uv", quad.getAttribute("uv"));
  const seed = new Float32Array(count * 4);
  const extra = new Float32Array(count * 4);
  let s = 99;
  const r = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    seed[i * 4] = -16 + r() * 40; // across
    seed[i * 4 + 1] = 0.15 + Math.pow(r(), 1.6) * 6.5; // altitude
    seed[i * 4 + 2] = r() * CORRIDOR; // field station
    // mostly tiny grains, a few recognisable seeds
    seed[i * 4 + 3] = r() < 0.86 ? 0.01 + r() * 0.014 : 0.026 + r() * 0.02;
    extra[i * 4] = r() * 6.283;
    extra[i * 4 + 1] = r();
    extra[i * 4 + 2] = r();
    extra[i * 4 + 3] = r();
  }
  geo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 4));
  geo.setAttribute("aExtra", new THREE.InstancedBufferAttribute(extra, 4));
  geo.instanceCount = count;

  const uniforms = { ...shared, uField: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uField;
      uniform float uSpeed;
      attribute vec4 aSeed;
      attribute vec4 aExtra;
      varying vec2 vUv;
      varying float vVis;
      varying float vFly;
      varying float vPulse;
      void main(){
        float flutter = sin(uTime * 0.7 + aExtra.x) * 0.6;
        float z = mod(aSeed.z + uField + flutter, ${CORRIDOR.toFixed(1)}) - ${AHEAD.toFixed(1)};
        vec3 c = vec3(
          aSeed.x + sin(uTime * 0.9 + aExtra.x * 2.0) * 0.35,
          aSeed.y + sin(uTime * 1.3 + aExtra.x) * 0.22,
          z
        );
        /* a streak along the direction of travel, turned to face the camera */
        vec3 toCam = normalize(cameraPosition - c);
        vec3 along = vec3(0.0, 0.0, 1.0);
        vec3 across = normalize(cross(along, toCam));
        float len = aSeed.w + min(uSpeed * 0.011, 0.7) * (0.4 + aExtra.y);
        vec3 wp = c + across * position.x * aSeed.w * 2.0 + along * position.y * len * 2.0;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        float depth = -mv.z;
        /* fade at both ends of the wrap, and very near and very far from the lens */
        float field = smoothstep(${(-AHEAD).toFixed(1)}, ${(-AHEAD + 4).toFixed(1)}, z) * (1.0 - smoothstep(${(CORRIDOR - AHEAD - 3).toFixed(1)}, ${(CORRIDOR - AHEAD).toFixed(1)}, z));
        vVis = field * smoothstep(2.2, 6.0, depth) * (1.0 - smoothstep(15.0, 23.0, depth));
        vUv = uv;
        vFly = step(0.74, aExtra.z);
        vPulse = 0.5 + 0.5 * sin(uTime * (1.2 + aExtra.w * 2.0) + aExtra.x * 3.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uKeyCol;
      uniform vec3 uAmbSky;
      uniform float uNight;
      varying vec2 vUv;
      varying float vVis;
      varying float vFly;
      varying float vPulse;
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        float d = dot(p, p);
        float a = smoothstep(1.0, 0.15, d);
        vec3 day = uAmbSky * 0.7 + uKeyCol * 0.5;
        day *= 0.8 / max(0.8, max(day.r, max(day.g, day.b)));
        vec3 fly = vec3(0.82, 1.0, 0.32) * (0.4 + 4.0 * vPulse * vPulse);
        vec3 col = mix(day, fly, vFly * uNight);
        float alpha = a * vVis * mix(0.45, mix(0.15, 0.9, vFly), uNight);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  return { mesh, uniforms };
}
