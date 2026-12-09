import * as THREE from "three";
import { LIGHT_GLSL, type Shared } from "./atmosphere";

type LitOpts = {
  color?: string;
  map?: THREE.Texture;
  /** self-lit amount after dark (floodlit boards, lit letters) */
  glow?: number;
  /** always-on emission, in multiples of the base colour */
  emissive?: number;
  gloss?: number;
  vertexColors?: boolean;
  side?: THREE.Side;
};

/** A lit, fogged surface for the hand-placed landmarks. */
export function lit(shared: Shared, o: LitOpts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(o.color ?? "#ffffff") },
      uMap: { value: o.map ?? null },
      uGlow: { value: o.glow ?? 0 },
      uEmissive: { value: o.emissive ?? 0 },
      uGloss: { value: o.gloss ?? 0 },
    },
    side: o.side ?? THREE.FrontSide,
    vertexShader: /* glsl */ `
      ${o.vertexColors ? "attribute vec3 color;" : ""}
      varying vec3 vWp;
      varying vec3 vN;
      varying vec2 vUv;
      varying vec3 vCol;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vUv = uv;
        vCol = ${o.vertexColors ? "color" : "vec3(1.0)"};
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      uniform vec3 uColor;
      uniform float uGlow;
      uniform float uEmissive;
      uniform float uGloss;
      ${o.map ? "uniform sampler2D uMap;" : ""}
      varying vec3 vWp;
      varying vec3 vN;
      varying vec2 vUv;
      varying vec3 vCol;
      void main(){
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        vec3 v = normalize(vWp - cameraPosition);
        vec3 col = uColor * vCol;
        ${o.map ? "col *= texture2D(uMap, vUv).rgb;" : ""}
        vec3 c = shade(col, n, vWp, 1.0);
        c += skyGradient(reflect(v, n)) * uGloss * pow(1.0 - abs(dot(n, v)), 3.0);
        c += col * (uGlow * uNight + uEmissive);
        c = applyFog(c, vWp, 1.0);
        /* nothing hand-placed is drawn past a kilometre; it arrives out of the haze */
        c = mix(c, hazeColor(v), smoothstep(660.0, 900.0, length(vWp.xz)));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

/** Cloth on a pole: a textured strip that ripples from its fixed edge. */
export function banner(shared: Shared, map: THREE.Texture, phase: number, flip: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uMap: { value: map }, uPhase: { value: phase }, uFlip: { value: flip ? 1 : 0 } },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPhase;
      uniform float uFlip;
      varying vec3 vWp;
      varying vec2 vUv;
      varying float vFold;
      void main(){
        /* 0 at the pole, 1 at the free edge */
        float free = mix(uv.x, 1.0 - uv.x, uFlip);
        float t = uTime * 3.2 + uPhase;
        float w = sin(t - free * 4.0 + uv.y * 2.2) * 0.16 + sin(t * 1.7 - free * 7.0 + uv.y * 5.0) * 0.06;
        vec3 p = position;
        p.z += w * free;
        p.x -= abs(w) * 0.25 * free * (1.0 - 2.0 * uFlip);
        vFold = w * free;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWp = wp.xyz;
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      uniform sampler2D uMap;
      varying vec3 vWp;
      varying vec2 vUv;
      varying float vFold;
      void main(){
        vec3 col = texture2D(uMap, vUv).rgb;
        vec3 v = normalize(vWp - cameraPosition);
        vec3 c = shade(col, normalize(vec3(0.2, 0.6, 0.7)), vWp, 0.82 + vFold * 1.6);
        /* thin cloth lets the low sun through */
        c += col * uKeyCol * pow(max(dot(v, uSun), 0.0), 2.0) * 0.45;
        c += col * headlamp(vWp) * 1.2;
        c += col * uNight * 0.16;
        c = applyFog(c, vWp, 1.0);
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

/** Tube light: additive, bright enough to bloom, with a slow breath. */
export function neon(shared: Shared, map: THREE.Texture) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uMap: { value: map } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWp;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uNight;
      varying vec2 vUv;
      varying vec3 vWp;
      void main(){
        vec4 t = texture2D(uMap, vUv);
        float breath = 0.9 + 0.1 * sin(uTime * 2.3) + 0.04 * sin(uTime * 37.0);
        float far = exp(-length(vWp - cameraPosition) * 0.0016);
        vec3 c = t.rgb * t.a * (0.5 + 5.0 * uNight) * breath * far;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}
