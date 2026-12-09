import * as THREE from "three";
import { LIGHT_GLSL, lin, type Shared } from "./atmosphere";
import { ROAD_GLSL } from "./road";

type Pool = { count: number; period: number; back: number; xMin: number; xMax: number; hMin: number; hMax: number; width: number; bias: number };

/**
 * Grass is a fixed pool of blades that lives in a short stretch around the
 * bike. A blade that has cleared the back of the stretch returns to the front
 * (the modulo below), and the ground under it is looked up by true station, so
 * the meadow never repeats visibly even though the blades do.
 */
function makePool(shared: Shared, pool: Pool, seed: number) {
  const blade = new THREE.BufferGeometry();
  // a tapered blade: two quads and a tip
  const v = new Float32Array([-1, 0, 0, 1, 0, 0, -0.72, 0.45, 0, 0.72, 0.45, 0, -0.42, 0.8, 0, 0.42, 0.8, 0, 0, 1, 0]);
  blade.setAttribute("position", new THREE.BufferAttribute(v, 3));
  blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]);

  const geo = new THREE.InstancedBufferGeometry();
  geo.index = blade.index;
  geo.setAttribute("position", blade.getAttribute("position"));
  const a = new Float32Array(pool.count * 4);
  const b = new Float32Array(pool.count * 4);
  let sd = seed;
  const rnd = () => {
    sd = (sd * 1664525 + 1013904223) >>> 0;
    return sd / 4294967296;
  };
  for (let i = 0; i < pool.count; i++) {
    // lateral position, biased toward the verge
    const side = rnd() < (pool.xMax - 4.5) / (pool.xMax - 4.5 + (-pool.xMin - 4.5)) ? 1 : -1;
    const span = side > 0 ? pool.xMax - 4.5 : -pool.xMin - 4.5;
    const x = side * (4.5 + Math.pow(rnd(), pool.bias) * span);
    a[i * 4] = x;
    a[i * 4 + 1] = rnd() * pool.period;
    a[i * 4 + 2] = rnd();
    a[i * 4 + 3] = rnd();
    b[i * 4] = rnd();
    b[i * 4 + 1] = rnd();
    b[i * 4 + 2] = rnd();
    b[i * 4 + 3] = rnd();
  }
  geo.setAttribute("aA", new THREE.InstancedBufferAttribute(a, 4));
  geo.setAttribute("aB", new THREE.InstancedBufferAttribute(b, 4));
  geo.instanceCount = pool.count;

  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${ROAD_GLSL}
      uniform float uTime;
      uniform float uSpeed;
      attribute vec4 aA;
      attribute vec4 aB;
      varying vec3 vWp;
      varying float vY;
      varying vec3 vTint;
      varying float vFlower;
      varying float vShade;
      void main(){
        const float P = ${pool.period.toFixed(1)};
        const float BACK = ${pool.back.toFixed(1)};
        float d = mod(aA.y - uS + BACK, P) - BACK;
        float s = uS + d;
        float x = aA.x;
        float ax = abs(x);
        float h = terrainH(x, s);
        /* shorter by the gravel, taller in the open, nothing on rock or past the far edge */
        float e = 0.9;
        float slope = abs(terrainH(x + e, s) - terrainH(x - e, s)) / (2.0 * e);
        float grow = smoothstep(4.6, 7.5, ax) * (1.0 - smoothstep(0.78, 1.08, slope));
        float edgeFade = smoothstep(-BACK, -BACK + 5.0, d) * (1.0 - smoothstep(P - BACK - ${(pool.period * 0.22).toFixed(1)}, P - BACK - 1.0, d));
        float patchN = tnoise(vec2(x * 0.09 + 3.0, s / 9.0), 400.0);
        float height = mix(${pool.hMin.toFixed(2)}, ${pool.hMax.toFixed(2)}, aA.z) * (0.55 + 0.9 * patchN) * grow * edgeFade;
        float ang = aA.w * 6.2832;
        vec2 dirv = vec2(cos(ang), sin(ang));
        float wid = ${pool.width.toFixed(3)} * (0.7 + 0.6 * aB.x);

        /* wind in slow gusts, plus the wash of the bike going by */
        float gust = sin(uTime * 1.3 + s * 0.11 + x * 0.17) * 0.5 + sin(uTime * 2.9 + s * 0.43 + aB.y * 6.0) * 0.25;
        float wash = exp(-ax * 0.22) * exp(-abs(d) * 0.08) * min(uSpeed * 0.02, 1.2);
        float bend = position.y * position.y;
        vec3 local = vec3(dirv.x * position.x * wid, position.y * height, dirv.y * position.x * wid);
        local.x += (0.16 + 0.22 * gust) * bend * height;
        local.z += (0.10 * gust + wash * 0.7) * bend * height;
        local.y -= (abs(gust) * 0.05 + wash * 0.25) * bend * height;

        vec3 wp = roadPos(x, h, d) + local;
        vWp = wp;
        vY = position.y;
        vFlower = step(0.965, aB.z) * step(0.5, grow);
        float hue = aB.w;
        vTint = hue < 0.33 ? ${lin("#dedacb")} : (hue < 0.62 ? ${lin("#f2c64a")} : (hue < 0.85 ? ${lin("#d8452e")} : ${lin("#b48be0")}));
        vShade = 0.72 + 0.56 * patchN;
        if (vFlower > 0.5 && position.y > 0.7){
          wp += vec3(dirv.x, 0.0, dirv.y) * position.x * 0.05;
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      varying vec3 vWp;
      varying float vY;
      varying vec3 vTint;
      varying float vFlower;
      varying float vShade;
      void main(){
        vec3 root = ${lin("#24451f")};
        vec3 tip = mix(${lin("#5f8f33")}, ${lin("#a9aa54")}, smoothstep(0.95, 1.3, vShade));
        vec3 col = mix(root, tip, smoothstep(0.0, 0.9, vY)) * vShade;
        col = mix(col, vTint, vFlower * smoothstep(0.72, 0.86, vY));
        /* blades are lit as the ground they stand on, darker at the root */
        float ao = mix(0.45, 1.0, vY);
        vec3 lit = shade(col, normalize(vec3(0.0, 1.0, 0.25)), vWp, ao);
        /* light through the tips when looking toward the sun */
        vec3 v = normalize(vWp - cameraPosition);
        float through = pow(max(dot(v, uSun), 0.0), 4.0) * smoothstep(0.3, 1.0, vY) * smoothstep(-0.02, 0.08, uSun.y);
        lit = min(lit + col * uKeyCol * through * 0.45, vec3(2.8));
        lit = applyFog(lit, vWp, 1.0);
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

export function makeGrass(shared: Shared, quality: number) {
  const g = new THREE.Group();
  // dense verge close to the bike
  g.add(
    makePool(shared, { count: Math.round(64000 * quality), period: 60, back: 12, xMin: -9.5, xMax: 19, hMin: 0.32, hMax: 0.8, width: 0.045, bias: 1.25 }, 11),
  );
  // sparser, bigger tufts across the bank
  g.add(
    makePool(shared, { count: Math.round(72000 * quality), period: 190, back: 30, xMin: -14, xMax: 62, hMin: 0.45, hMax: 1.0, width: 0.06, bias: 1.5 }, 29),
  );
  return g;
}
