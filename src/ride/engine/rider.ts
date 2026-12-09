import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { LIGHT_GLSL, type Shared } from "./atmosphere";
import { limb, strut } from "./geo";

/**
 * The rider and the bike, modelled part by part. Forward is -Z; the tyres
 * touch the ground at y = 0.
 */

type Finish = { gloss?: number; metal?: number; emissive?: number };

function finish(shared: Shared, color: string, f: Finish = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(color) },
      uGloss: { value: f.gloss ?? 0.15 },
      uMetal: { value: f.metal ?? 0 },
      uEmissive: { value: f.emissive ?? 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWp;
      varying vec3 vN;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      uniform vec3 uColor;
      uniform float uGloss;
      uniform float uMetal;
      uniform float uEmissive;
      varying vec3 vWp;
      varying vec3 vN;
      void main(){
        vec3 n = normalize(vN);
        vec3 v = normalize(vWp - cameraPosition);
        vec3 lit = shade(uColor * (1.0 - uMetal * 0.65), n, vWp, 0.6 + 0.4 * smoothstep(0.1, 0.9, vWp.y));
        vec3 r = reflect(v, n);
        vec3 refl = skyGradient(r);
        /* what lies below the horizon reflects as dark ground */
        refl = mix(uAmbGround * 0.9, refl, smoothstep(-0.25, 0.1, r.y));
        float fres = pow(1.0 - max(dot(n, -v), 0.0), 4.0);
        lit += refl * uGloss * (0.10 + 0.90 * fres) * mix(vec3(1.0), uColor * 2.4 + 0.1, uMetal);
        vec3 h = normalize(uKey - v);
        lit += uKeyCol * pow(max(dot(n, h), 0.0), mix(24.0, 180.0, uGloss)) * uGloss * 0.8;
        lit += uColor * uEmissive;
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

export type Rider = {
  root: THREE.Group;
  update: (dt: number, time: number, travel: number, speed: number, kappa: number, accel: number, night: number, sun: THREE.Vector3) => void;
};

export function makeRider(shared: Shared): Rider {
  const root = new THREE.Group(); // lean pivot at the contact line
  const body = new THREE.Group(); // suspension
  root.add(body);

  const RED = "#d8442a";
  const m = {
    tank: finish(shared, RED, { gloss: 0.75 }),
    cream: finish(shared, "#e8dfca", { gloss: 0.55 }),
    rubber: finish(shared, "#17171a", { gloss: 0.12 }),
    steel: finish(shared, "#aab0b8", { gloss: 0.9, metal: 1 }),
    dark: finish(shared, "#2a2c32", { gloss: 0.5, metal: 0.6 }),
    engine: finish(shared, "#5d6066", { gloss: 0.6, metal: 0.8 }),
    leather: finish(shared, "#4a3020", { gloss: 0.25 }),
    seat: finish(shared, "#2b211c", { gloss: 0.3 }),
    jacket: finish(shared, "#27304a", { gloss: 0.22 }),
    pants: finish(shared, "#1d2029", { gloss: 0.12 }),
    pack: finish(shared, "#c08a3a", { gloss: 0.1 }),
    packDark: finish(shared, "#6e4a26", { gloss: 0.15 }),
    visor: finish(shared, "#10131c", { gloss: 1.0 }),
    roll: finish(shared, "#69704a", { gloss: 0.08 }),
    lamp: finish(shared, "#ffe6b0", { emissive: 7 }),
    tail: finish(shared, "#ff2a18", { emissive: 6 }),
    plate: finish(shared, "#e9e6dc", { gloss: 0.2 }),
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const add = (g: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = body) => {
    const mesh = new THREE.Mesh(g, mat);
    parent.add(mesh);
    return mesh;
  };
  const ball = (r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, shape?: (p: THREE.Vector3) => void) => {
    const g = new THREE.SphereGeometry(r, 24, 16);
    if (shape) {
      const pos = g.getAttribute("position");
      const p = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).divideScalar(r);
        shape(p);
        pos.setXYZ(i, p.x * r, p.y * r, p.z * r);
      }
      g.computeVertexNormals();
    }
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    return g;
  };
  const tubeAlong = (pts: THREE.Vector3[], r: number, seg = 24) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, 8, false);
  /* an arc around an axle, measured from straight ahead, over the top, to the back */
  const arc = (axle: THREE.Vector3, r: number, a0: number, a1: number, tube: number, wide: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
      const a = a0 + ((a1 - a0) * i) / 12;
      pts.push(V(0, Math.sin(a) * r, -Math.cos(a) * r));
    }
    const g = tubeAlong(pts, tube, 20);
    g.scale(wide, 1, 1);
    g.translate(axle.x, axle.y, axle.z);
    return g;
  };

  /* ── wheels ── */
  const REAR = V(0, 0.33, 0.72);
  const FRONT = V(0, 0.33, -0.74);
  const wheel = (axle: THREE.Vector3) => {
    const w = new THREE.Group();
    w.position.copy(axle);
    const tyre = new THREE.TorusGeometry(0.245, 0.085, 12, 32);
    tyre.rotateY(Math.PI / 2);
    tyre.scale(1.15, 1, 1);
    add(tyre, m.rubber, w);
    const rim = new THREE.TorusGeometry(0.172, 0.022, 8, 28);
    rim.rotateY(Math.PI / 2);
    add(rim, m.steel, w);
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.BoxGeometry(0.026, 0.34, 0.02);
      sp.rotateX((i / 5) * Math.PI);
      add(sp, m.dark, w);
    }
    const hub = new THREE.CylinderGeometry(0.05, 0.05, 0.17, 12);
    hub.rotateZ(Math.PI / 2);
    add(hub, m.steel, w);
    const disc = new THREE.CylinderGeometry(0.125, 0.125, 0.008, 20);
    disc.rotateZ(Math.PI / 2);
    disc.translate(0.07, 0, 0);
    add(disc, m.steel, w);
    body.add(w);
    return w;
  };
  const rearWheel = wheel(REAR);

  /* ── front end: turns a little with the bars ── */
  const HEAD = V(0, 1.0, -0.42);
  const steer = new THREE.Group();
  steer.position.copy(HEAD);
  body.add(steer);
  const front = new THREE.Group();
  front.position.copy(HEAD).negate();
  steer.add(front);
  const frontWheel = wheel(FRONT);
  front.add(frontWheel);
  for (const sx of [-1, 1]) {
    add(strut(V(0.1 * sx, 0.33, -0.74), V(0.1 * sx, 0.62, -0.6), 0.03), m.dark, front);
    add(strut(V(0.1 * sx, 0.6, -0.61), V(0.1 * sx, 1.02, -0.41), 0.021), m.steel, front);
    add(limb(V(0.36 * sx, 1.1, -0.36), V(0.27 * sx, 1.115, -0.405), 0.021), m.rubber, front);
    add(strut(V(0.25 * sx, 1.12, -0.42), V(0.33 * sx, 1.27, -0.45), 0.006), m.dark, front);
    add(ball(0.05, 1, 0.75, 0.25, 0.33 * sx, 1.28, -0.45), m.dark, front);
  }
  add(new THREE.BoxGeometry(0.27, 0.035, 0.08).translate(0, 1.0, -0.42), m.dark, front);
  add(new THREE.BoxGeometry(0.27, 0.03, 0.07).translate(0, 0.86, -0.49), m.dark, front);
  add(arc(FRONT, 0.378, 0.45, 2.25, 0.036, 2.1), m.tank, front);
  add(
    tubeAlong([V(-0.36, 1.1, -0.36), V(-0.24, 1.125, -0.42), V(-0.08, 1.06, -0.445), V(0.08, 1.06, -0.445), V(0.24, 1.125, -0.42), V(0.36, 1.1, -0.36)], 0.013, 28),
    m.steel,
    front,
  );
  add(ball(0.105, 1, 1, 0.82, 0, 0.9, -0.58), m.dark, front);
  const lens = new THREE.CircleGeometry(0.086, 24);
  lens.rotateY(Math.PI);
  lens.translate(0, 0.9, -0.668);
  add(lens, m.lamp, front);
  const bezel = new THREE.TorusGeometry(0.09, 0.011, 8, 24);
  bezel.translate(0, 0.9, -0.662);
  add(bezel, m.steel, front);
  const gauge = new THREE.CylinderGeometry(0.045, 0.045, 0.05, 14);
  gauge.rotateX(-0.9);
  gauge.translate(0, 1.07, -0.5);
  add(gauge, m.dark, front);

  /* ── frame, engine, exhaust ── */
  add(strut(HEAD, V(0, 0.6, -0.27), 0.024), m.dark);
  add(strut(V(0, 0.6, -0.27), V(0, 0.36, -0.06), 0.024), m.dark);
  add(strut(V(0, 0.36, -0.06), V(0, 0.36, 0.26), 0.024), m.dark);
  add(strut(V(0, 0.36, 0.26), V(0, 0.8, 0.3), 0.024), m.dark);
  add(strut(HEAD, V(0, 0.84, 0.18), 0.026), m.dark);
  for (const sx of [-1, 1]) {
    add(strut(V(0.09 * sx, 0.8, 0.16), V(0.09 * sx, 0.85, 0.8), 0.016), m.dark);
    add(strut(V(0.11 * sx, 0.42, 0.2), V(0.11 * sx, 0.33, 0.72), 0.024), m.dark);
    add(strut(V(0.13 * sx, 0.8, 0.5), V(0.13 * sx, 0.37, 0.68), 0.016), m.steel);
    add(strut(V(0.13 * sx, 0.72, 0.535), V(0.13 * sx, 0.48, 0.635), 0.034), m.dark);
    add(strut(V(0.12 * sx, 0.36, 0.24), V(0.25 * sx, 0.36, 0.24), 0.014), m.steel);
    add(new RoundedBoxGeometry(0.13, 0.25, 0.36, 3, 0.04).translate(0.225 * sx, 0.63, 0.62), m.leather);
    add(new THREE.BoxGeometry(0.135, 0.02, 0.3).translate(0.225 * sx, 0.69, 0.62), m.packDark);
  }
  add(new RoundedBoxGeometry(0.25, 0.24, 0.36, 3, 0.04).translate(0, 0.5, -0.02), m.engine);
  const cover = new THREE.CylinderGeometry(0.12, 0.12, 0.31, 20);
  cover.rotateZ(Math.PI / 2);
  cover.translate(0, 0.44, 0.03);
  add(cover, m.steel);
  for (const [z, tilt] of [
    [-0.12, -0.38],
    [0.08, 0.38],
  ]) {
    const cyl = new THREE.Group();
    cyl.position.set(0, 0.6, z);
    cyl.rotation.x = tilt;
    add(new THREE.CylinderGeometry(0.07, 0.08, 0.2, 14).translate(0, 0.1, 0), m.engine, cyl);
    for (let i = 0; i < 5; i++) add(new THREE.CylinderGeometry(0.094, 0.094, 0.012, 14).translate(0, 0.03 + i * 0.036, 0), m.dark, cyl);
    body.add(cyl);
  }
  add(tubeAlong([V(0.1, 0.64, -0.2), V(0.135, 0.44, -0.27), V(0.165, 0.27, -0.1), V(0.185, 0.25, 0.28), V(0.195, 0.3, 0.52)], 0.026, 30), m.steel);
  add(strut(V(0.195, 0.3, 0.5), V(0.205, 0.41, 1.02), 0.048, 0.06, 14), m.steel);
  add(strut(V(0.205, 0.41, 1.02), V(0.206, 0.415, 1.04), 0.045, 0.045, 14), m.dark);

  /* ── bodywork ── */
  add(
    ball(1, 0.19, 0.145, 0.33, 0, 0.9, -0.1, (p) => {
      if (p.y < 0) p.y *= 0.45;
      if (p.z > 0) p.x *= 1 - 0.38 * p.z;
      p.y += 0.12 * Math.max(0, -p.z);
    }),
    m.tank,
  );
  add(
    ball(1, 0.192, 0.03, 0.2, 0, 0.955, -0.12, (p) => {
      p.y = Math.max(p.y, -0.2);
    }),
    m.cream,
  );
  add(
    ball(1, 0.15, 0.065, 0.3, 0, 0.865, 0.34, (p) => {
      if (p.y < 0) p.y *= 0.4;
    }),
    m.seat,
  );
  add(ball(1, 0.125, 0.07, 0.16, 0, 0.885, 0.7), m.tank);
  add(arc(REAR, 0.385, 1.35, 2.75, 0.03, 2.4), m.dark);
  add(new THREE.BoxGeometry(0.1, 0.04, 0.03).translate(0, 0.865, 0.865), m.tail);
  const plate = new THREE.BoxGeometry(0.17, 0.1, 0.01);
  plate.rotateX(-0.25);
  plate.translate(0, 0.66, 0.955);
  add(plate, m.plate);
  const roll = new THREE.CapsuleGeometry(0.085, 0.3, 6, 14);
  roll.rotateZ(Math.PI / 2);
  roll.translate(0, 0.995, 0.72);
  add(roll, m.roll);
  for (const sx of [-0.1, 0.1]) {
    const strap = new THREE.TorusGeometry(0.088, 0.008, 6, 18);
    strap.rotateY(Math.PI / 2);
    strap.translate(sx, 0.995, 0.72);
    add(strap, m.packDark);
  }

  /* ── the rider ── */
  const rider = new THREE.Group();
  body.add(rider);
  const HIP = V(0, 0.99, 0.33);
  const CHEST = V(0, 1.42, 0.03);
  const torso = limb(HIP, CHEST, 0.135, 14);
  torso.translate(0, -1.2, -0.18);
  torso.scale(1.28, 1, 1);
  torso.translate(0, 1.2, 0.18);
  add(torso, m.jacket, rider);
  add(ball(1, 0.17, 0.12, 0.15, 0, 0.98, 0.33), m.pants, rider);
  for (const sx of [-1, 1]) {
    const SH = V(0.2 * sx, 1.44, 0.01);
    const EL = V(0.29 * sx, 1.22, -0.17);
    const HA = V(0.31 * sx, 1.125, -0.375);
    add(ball(0.075, 1, 1, 1, SH.x, SH.y, SH.z), m.jacket, rider);
    add(limb(SH, EL, 0.056), m.jacket, rider);
    add(limb(EL, HA, 0.048), m.jacket, rider);
    add(ball(0.056, 1, 0.9, 1.15, HA.x, HA.y, HA.z), m.rubber, rider);
    const HJ = V(0.11 * sx, 0.95, 0.3);
    const KN = V(0.225 * sx, 0.8, -0.1);
    const AN = V(0.225 * sx, 0.45, 0.2);
    add(limb(HJ, KN, 0.078), m.pants, rider);
    add(limb(KN, AN, 0.06), m.pants, rider);
    add(new RoundedBoxGeometry(0.1, 0.11, 0.27, 3, 0.035).translate(0.225 * sx, 0.385, 0.15), m.leather, rider);
  }
  const head = new THREE.Group();
  head.position.set(0, 1.5, -0.01);
  rider.add(head);
  add(limb(V(0, 0, 0), V(0, 0.1, -0.035), 0.052), m.jacket, head);
  add(ball(0.15, 0.96, 1.0, 1.12, 0, 0.2, -0.07), m.cream, head);
  const visor = new THREE.SphereGeometry(0.153, 24, 10, Math.PI * 1.5 - 1.0, 2.0, 1.12, 0.62);
  visor.scale(0.96, 1.0, 1.12);
  visor.translate(0, 0.2, -0.07);
  add(visor, m.visor, head);
  const stripe = new THREE.TorusGeometry(0.1515, 0.012, 6, 28, Math.PI);
  stripe.rotateY(Math.PI / 2);
  stripe.scale(1, 1.0, 1.12);
  stripe.translate(0, 0.2, -0.07);
  add(stripe, m.tank, head);

  /* backpack, tilted with the spine */
  const pack = new THREE.Group();
  pack.position.set(0, 1.27, 0.31);
  pack.rotation.x = -0.6;
  rider.add(pack);
  add(new RoundedBoxGeometry(0.3, 0.4, 0.17, 4, 0.055), m.pack, pack);
  add(new RoundedBoxGeometry(0.31, 0.13, 0.175, 4, 0.05).translate(0, 0.15, 0.004), m.packDark, pack);
  add(new RoundedBoxGeometry(0.2, 0.15, 0.05, 3, 0.02).translate(0, -0.08, 0.1), m.packDark, pack);
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.045, 0.42, 0.02).translate(0.1 * sx, 0.02, -0.1), m.packDark, pack);

  /* ── scarf: a ribbon in the slipstream ── */
  const scarfGeo = new THREE.PlaneGeometry(0.15, 1, 2, 30);
  const scarfMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uFlow: { value: 0 }, uColor: { value: new THREE.Color(RED) } },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlow;
      varying vec3 vWp;
      varying vec2 vUv;
      varying vec3 vN;
      void main(){
        float u = 1.0 - uv.y;            /* 0 at the neck, 1 at the tail */
        float L = 1.55;
        vec3 dir = normalize(mix(vec3(0.0, -1.0, 0.25), vec3(0.0, 0.16, 1.0), uFlow));
        vec3 side = vec3(1.0, 0.0, 0.0);
        float t = uTime;
        float wave = sin(t * 11.0 - u * 9.0) * 0.085 + sin(t * 5.3 - u * 4.2) * 0.05;
        float lift = cos(t * 9.0 - u * 7.5) * 0.06 + sin(t * 3.1 - u * 3.0) * 0.04;
        float tw = sin(t * 7.0 - u * 6.0) * 0.9 * u;
        vec3 across = side * cos(tw) + cross(dir, side) * sin(tw);
        vec3 p = dir * u * L + across * position.x * (1.0 - 0.25 * u);
        p += side * wave * u * (0.25 + uFlow) + vec3(0.0, 1.0, 0.0) * lift * u * (0.2 + uFlow);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWp = wp.xyz;
        vUv = vec2(uv.x, u);
        vN = normalize(mat3(modelMatrix) * cross(dir, across));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${LIGHT_GLSL}
      uniform vec3 uColor;
      varying vec3 vWp;
      varying vec2 vUv;
      varying vec3 vN;
      void main(){
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        float band = step(0.80, vUv.y) * step(vUv.y, 0.86) + step(0.90, vUv.y) * step(vUv.y, 0.94);
        vec3 col = mix(uColor, vec3(0.86, 0.80, 0.66), band);
        vec3 lit = shade(col, normalize(n + vec3(0.0, 0.7, 0.0)), vWp, 1.0);
        vec3 v = normalize(vWp - cameraPosition);
        lit += col * uKeyCol * pow(max(dot(v, uSun), 0.0), 3.0) * 0.5;
        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
  const scarf = new THREE.Mesh(scarfGeo, scarfMat);
  scarf.position.set(0.03, 1.6, 0.04);
  scarf.frustumCulled = false;
  rider.add(scarf);
  const wrap = new THREE.TorusGeometry(0.07, 0.036, 8, 18);
  wrap.rotateX(Math.PI / 2 - 0.3);
  wrap.translate(0, 1.585, -0.025);
  add(wrap, m.tank, rider);

  /* ── headlamp beam and a soft contact shadow ── */
  const beamGeo = new THREE.CylinderGeometry(0.09, 2.6, 18, 24, 1, true);
  beamGeo.translate(0, -9, 0);
  beamGeo.rotateX(Math.PI / 2 - 0.07);
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying float vT;
      varying vec3 vN;
      varying vec3 vWp;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        vT = clamp(length(position) / 18.0, 0.0, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uHeadlamp;
      varying float vT;
      varying vec3 vN;
      varying vec3 vWp;
      void main(){
        vec3 v = normalize(vWp - cameraPosition);
        float edge = pow(abs(dot(normalize(vN), v)), 1.5);
        float a = (1.0 - vT) * (1.0 - vT) * edge * 0.16 * uHeadlamp;
        gl_FragColor = vec4(vec3(1.0, 0.88, 0.66) * a, a);
      }
    `,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.set(0, 0.9, -0.7);
  beam.frustumCulled = false;
  body.add(beam);

  const sc = document.createElement("canvas");
  sc.width = sc.height = 128;
  const ctx = sc.getContext("2d")!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, "rgba(0,0,0,0.85)");
  grad.addColorStop(0.5, "rgba(0,0,0,0.42)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const shadowTex = new THREE.CanvasTexture(sc);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, color: 0x000000, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -4 }),
  );
  shadow.position.y = 0.025;
  shadow.renderOrder = 2;

  const holder = new THREE.Group();
  holder.add(root, shadow);

  let bob = 0;
  let leanNow = 0;
  let pitch = 0;
  const update: Rider["update"] = (dt, time, travel, speed, kappa, accel, night, sun) => {
    const spin = -(travel / 0.33) % (Math.PI * 2);
    rearWheel.rotation.x = spin;
    frontWheel.rotation.x = spin;
    /* lean into the bend: tan(lean) = v²·κ / g */
    const target = Math.atan((speed * speed * kappa) / 9.81);
    leanNow += (THREE.MathUtils.clamp(target, -0.62, 0.62) - leanNow) * Math.min(1, dt * 5);
    root.rotation.z = -leanNow;
    steer.rotation.y = -kappa * 28;
    /* the road is never quite smooth */
    const rough = Math.min(speed / 40, 1);
    bob += (Math.sin(time * 13.1) * 0.006 + Math.sin(time * 7.3 + 1.7) * 0.008) * rough - bob * Math.min(1, dt * 8);
    body.position.y = bob;
    pitch += (THREE.MathUtils.clamp(-accel * 0.012, -0.06, 0.08) - pitch) * Math.min(1, dt * 4);
    body.rotation.x = pitch;
    head.rotation.z = leanNow * 0.5;
    head.rotation.y = -kappa * 60;
    scarfMat.uniforms.uFlow.value = THREE.MathUtils.clamp(speed / 16, 0, 1);

    /* the shadow slides away from the light and stretches when the sun is low */
    const low = 1 - THREE.MathUtils.clamp(sun.y, 0.05, 1);
    shadow.scale.set(1.5 + low * 1.4, 1, 3.0 + low * 0.6);
    shadow.position.x = -sun.x * (0.25 + low * 0.9) - leanNow * 0.4;
    shadow.position.z = -sun.z * (0.2 + low * 0.5);
    (shadow.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - night * 0.45);
  };

  return { root: holder, update };
}
