import * as THREE from "three";
import { LIGHT_GLSL, type Shared } from "./atmosphere";

/**
 * Sky dome: gradient, sun, moon, stars and two painted cloud decks.
 * It turns with the road heading so the sun and clouds stay fixed to the
 * landscape while the bike takes a bend.
 */
export function makeSky(shared: Shared) {
  const geo = new THREE.SphereGeometry(1, 48, 24);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){
        vDir = position;
        vec4 p = modelViewMatrix * vec4(position, 0.0);
        gl_Position = projectionMatrix * vec4(p.xyz, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      uniform float uHead;
      uniform float uStars;
      uniform float uCover;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudShade;
      varying vec3 vDir;

      float field(vec2 uv){
        float f = 0.0;
        float a = 0.5;
        mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
        for (int i = 0; i < 5; i++){
          f += a * texture2D(uNoise, uv).r;
          uv = m * uv + 0.137;
          a *= 0.5;
        }
        return f;
      }
      float hash3(vec3 p){
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      void main(){
        vec3 dir = normalize(vDir);
        /* landscape-frame direction: undo the road heading */
        float ch = cos(uHead), sh = sin(uHead);
        vec3 dv = vec3(dir.x * ch - dir.z * sh, dir.y, dir.x * sh + dir.z * ch);
        vec3 sunV = vec3(uSun.x * ch - uSun.z * sh, uSun.y, uSun.x * sh + uSun.z * ch);

        vec3 col = skyGradient(dir);
        /* below the horizon the dome is plain haze, the colour distant ground fades to */
        col = mix(hazeColor(dir) * 0.92, col, smoothstep(-0.06, 0.02, dir.y));

        float sd = max(dot(dir, uSun), 0.0);
        float day = 1.0 - uNight;

        /* stars and a faint band of milk */
        if (uStars > 0.01 && dir.y > 0.0){
          vec3 sp = dv * 150.0;
          vec3 ip = floor(sp);
          float h = hash3(ip);
          vec3 fp = fract(sp) - 0.5;
          vec3 off = vec3(hash3(ip + 3.1), hash3(ip + 7.7), hash3(ip + 11.3)) - 0.5;
          float ds = length(fp - off * 0.6);
          float tw = 0.7 + 0.3 * sin(uTime * (1.5 + h * 4.0) + h * 40.0);
          float star = step(0.955, h) * smoothstep(0.11, 0.0, ds) * tw * (0.4 + 2.2 * fract(h * 91.7));
          float band = field(dv.xz * 0.6 + dv.y * 0.9) * smoothstep(0.55, 0.0, abs(dot(dv, normalize(vec3(0.5, 0.55, -0.67))))) * 0.10;
          col += (vec3(0.82, 0.88, 1.0) * star + vec3(0.42, 0.48, 0.8) * band) * uStars * smoothstep(0.0, 0.25, dir.y);
        }

        /* moon, fixed in the landscape frame */
        vec3 moonV = normalize(vec3(-0.50, 0.56, -0.66));
        float md = dot(dv, moonV);
        float moon = smoothstep(0.99962, 0.99974, md);
        float crater = 0.82 + 0.18 * texture2D(uNoise, dv.xy * 9.0).r;
        col += (vec3(0.95, 0.96, 1.0) * moon * crater * 1.6 + vec3(0.35, 0.45, 0.8) * (pow(max(md, 0.0), 600.0) * 0.5 + pow(max(md, 0.0), 40.0) * 0.12)) * uNight;

        /* clouds on two decks, lit from the sun side */
        float veil = 0.0;
        if (dir.y > -0.03){
          float fade = smoothstep(-0.01, 0.09, dir.y);
          vec2 p = dv.xz / (dv.y + 0.11);
          vec2 sun2 = normalize(sunV.xz + vec2(0.0001));
          vec2 uvA = p * 0.085 + vec2(uTime * 0.0016, uTime * 0.0006);
          float fA = field(uvA);
          float th = 1.0 - uCover;
          float dA = smoothstep(th - 0.02, th + 0.24, fA);
          float litA = clamp((fA - field(uvA + sun2 * 0.022)) * 5.0 + 0.55, 0.0, 1.0);
          vec2 uvB = p * vec2(0.035, 0.11) + vec2(-uTime * 0.0009, 0.31);
          float fB = field(uvB);
          float dB = smoothstep(th + 0.08, th + 0.42, fB) * 0.55;
          vec3 glow = uHazeSun * (pow(sd, 6.0) * 1.3 + pow(sd, 60.0) * 2.5);
          vec3 cA = mix(uCloudShade, uCloudLit, litA) + glow * (0.25 + 0.75 * (1.0 - dA));
          vec3 cB = mix(uCloudShade, uCloudLit, 0.72) + glow * 0.5;
          /* distant cloud sinks into the horizon haze */
          vec3 hz = hazeColor(dir);
          float farMix = smoothstep(0.13, 0.0, dir.y) * 0.75;
          cA = mix(cA, hz, farMix);
          cB = mix(cB, hz, farMix);
          col = mix(col, cB, dB * fade);
          col = mix(col, cA, dA * fade * 0.94);
          veil = clamp(dA * 0.9 + dB * 0.5, 0.0, 1.0) * fade;
        }

        /* the sun itself */
        float disc = smoothstep(0.99965, 0.99985, sd);
        vec3 sunCol = mix(vec3(1.0, 0.55, 0.25), vec3(1.0, 0.93, 0.8), smoothstep(0.0, 0.35, uSun.y));
        col += sunCol * (disc * 14.0 * (1.0 - veil) + pow(sd, 1500.0) * 1.4 * (1.0 - veil * 0.7) + pow(sd, 180.0) * 0.4) * smoothstep(-0.06, 0.0, uSun.y) * (0.25 + 0.75 * day);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -100;
  mesh.frustumCulled = false;
  return mesh;
}
