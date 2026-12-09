import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

/**
 * The lens. One final pass does the fisheye from scroll-fisheye-dolly-zoom
 * (sample at centre + delta·(1 + curve·r²)/(1 + curve), with r² measured
 * from the rider's place on screen), a little speed blur toward the edges,
 * then the grade.
 */
const LensShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uCurve: { value: 0 },
    uAspect: { value: 1 },
    uMaxR2: { value: 1 },
    uBlur: { value: 0 },
    uVanish: { value: new THREE.Vector2(0.5, 0.5) },
    uExposure: { value: 1 },
    uTime: { value: 0 },
    uFade: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main(){
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform vec2 uVanish;
    uniform float uCurve;
    uniform float uAspect;
    uniform float uMaxR2;
    uniform float uBlur;
    uniform float uExposure;
    uniform float uTime;
    uniform float uFade;
    varying vec2 vUv;

    vec3 aces(vec3 x){
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }
    float hash(vec2 p){
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    void main(){
      /* fisheye about the rider */
      vec2 delta = vUv - uCenter;
      vec2 ad = vec2(delta.x * uAspect, delta.y);
      float r2 = dot(ad, ad) / uMaxR2;
      vec2 uv = uCenter + delta * (1.0 + uCurve * r2) / (1.0 + uCurve);

      /* speed pulls the edges of the frame toward the vanishing point */
      vec2 dir = uv - uVanish;
      float dist = length(vec2(dir.x * uAspect, dir.y));
      /* the rider stays sharp; the streaks belong to the ground rushing by */
      float keep = smoothstep(0.10, 0.34, length(vec2(delta.x * uAspect, delta.y)));
      float amt = uBlur * smoothstep(0.2, 0.95, dist) * keep;
      vec3 col = vec3(0.0);
      float jitter = hash(gl_FragCoord.xy + uTime) - 0.5;
      for (int i = 0; i < 7; i++){
        float t = (float(i) + jitter) / 7.0;
        col += texture2D(tDiffuse, uv - dir * amt * t).rgb;
      }
      col /= 7.0;

      col *= uExposure;
      col = aces(col);
      /* a slight lift toward the corners is reversed: gentle vignette */
      vec2 q = vUv - 0.5;
      col *= 1.0 - dot(q, q) * 0.55;
      col = pow(col, vec3(1.0 / 2.2));
      /* a little more colour and contrast than the tone curve leaves */
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, 1.16);
      col = clamp((col - 0.5) * 1.08 + 0.5, 0.0, 1.0);
      /* dither so the sky gradients never band */
      col += (hash(gl_FragCoord.xy * 1.37 + fract(uTime) * 61.0) - 0.5) / 255.0 * 1.6;
      gl_FragColor = vec4(col * uFade, 1.0);
    }
  `,
};

export function makePost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, samples: number) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.4, 0.5, 3.4);
  composer.addPass(bloom);
  const lens = new ShaderPass(LensShader);
  composer.addPass(lens);
  return { composer, bloom, lens };
}
