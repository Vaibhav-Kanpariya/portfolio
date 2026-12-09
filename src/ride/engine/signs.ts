import * as THREE from "three";
import { FontLoader, type FontData } from "three/examples/jsm/loaders/FontLoader.js";
import { TextGeometry } from "three/examples/jsm/geometries/TextGeometry.js";
import typeface from "../archivo-wide.typeface.json";
import { CONTACT_S, NAME_S, careerStops, chapters, impactStops, projectStops, skillStops } from "../content";
import { profile } from "@/content/portfolio";
import type { Shared } from "./atmosphere";
import { at, jitter, merge, paint, strut } from "./geo";
import { banner, lit, neon } from "./materials";
import type { Clearing } from "./props";
import { terrainBase } from "./road";

/**
 * Everything on the road that carries the portfolio: chapter gantries, the
 * name on its hill, career town signs, impact figures across the valley,
 * project billboards, skill banners and the neon at the end of the day.
 * Each is placed by station; the engine moves them as the bike rides.
 */

export type Landmark = {
  obj: THREE.Object3D;
  s: number;
  x: number;
  y: number;
  yaw: number;
  /** metres ahead at which it starts to be drawn */
  reach: number;
  /** metres behind at which it stops */
  behind: number;
};

const INK = "#0f1630";
const PAPER = "#f3efe4";
const ACCENT: Record<string, string> = {
  start: "#ff9a52",
  career: "#8fd3ff",
  impact: "#7fddb0",
  projects: "#ffb877",
  skills: "#b9a2ff",
  contact: "#ff8fb4",
};

/* ── canvas type ── */

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
type TextOpts = { size: number; weight?: number; stretch?: string; color?: string; align?: CanvasTextAlign; track?: number; maxWidth?: number; baseline?: CanvasTextBaseline };

function makeCanvasTools(family: string, maxAniso: number) {
  const setFont = (ctx: CanvasRenderingContext2D, o: TextOpts, size = o.size) => {
    ctx.font = `${o.weight ?? 700} ${o.stretch ?? "normal"} ${size}px ${family}`;
  };
  const text = (ctx: CanvasRenderingContext2D, str: string, x: number, y: number, o: TextOpts) => {
    let size = o.size;
    setFont(ctx, o, size);
    const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    if ("letterSpacing" in c) c.letterSpacing = `${o.track ?? 0}px`;
    if (o.maxWidth) {
      const w = ctx.measureText(str).width;
      if (w > o.maxWidth) {
        size = (size * o.maxWidth) / w;
        setFont(ctx, o, size);
      }
    }
    ctx.fillStyle = o.color ?? PAPER;
    ctx.textAlign = o.align ?? "left";
    ctx.textBaseline = o.baseline ?? "alphabetic";
    ctx.fillText(str, x, y);
    return ctx.measureText(str).width;
  };
  const wrap = (ctx: CanvasRenderingContext2D, str: string, x: number, y: number, width: number, lh: number, o: TextOpts) => {
    setFont(ctx, o);
    const words = str.split(" ");
    let line = "";
    let yy = y;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > width && line) {
        text(ctx, line, x, yy, o);
        line = w;
        yy += lh;
      } else line = test;
    }
    if (line) text(ctx, line, x, yy, o);
    return yy;
  };
  const rr = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  };
  const texture = (w: number, h: number, draw: Draw, alpha = false) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { alpha })!;
    draw(ctx, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  return { text, wrap, rr, texture };
}

/* ── steelwork shared by the signs ── */

function postsGeo(xs: number[], height: number, sink: number, size = 0.32) {
  return merge(
    xs.map((x) => paint(at(new THREE.BoxGeometry(size, height + sink, size * 0.8), x, (height - sink) / 2, 0), "#3a4048", "#5a626c")),
    true,
  );
}

function trussGeo(span: number, y0: number, y1: number) {
  const parts: THREE.BufferGeometry[] = [];
  const steel = (g: THREE.BufferGeometry) => paint(g, "#4a525c", "#6a737e");
  for (const z of [-0.35, 0.35]) {
    parts.push(steel(strut({ x: -span / 2, y: y0, z }, { x: span / 2, y: y0, z }, 0.07, 0.07, 6)));
    parts.push(steel(strut({ x: -span / 2, y: y1, z }, { x: span / 2, y: y1, z }, 0.07, 0.07, 6)));
    const n = Math.round(span / 1.3);
    for (let i = 0; i < n; i++) {
      const xa = -span / 2 + (i / n) * span;
      const xb = -span / 2 + ((i + 1) / n) * span;
      parts.push(steel(strut({ x: xa, y: i % 2 ? y0 : y1, z }, { x: xb, y: i % 2 ? y1 : y0, z }, 0.035, 0.035, 5)));
    }
  }
  for (const x of [-span / 2, span / 2]) {
    parts.push(steel(at(new THREE.BoxGeometry(0.42, y1 + 0.4 + 3, 0.9), x, (y1 + 0.4 - 3) / 2, 0)));
  }
  return merge(parts, true);
}

export async function makeSigns(shared: Shared, maxAniso: number) {
  /* the page's own Archivo, so signs match the interface type */
  let family = getComputedStyle(document.documentElement).getPropertyValue("--font-archivo").trim() || "Archivo";
  family = `${family}, "Archivo", system-ui, sans-serif`;
  try {
    await Promise.all([
      document.fonts.load(`800 extra-expanded 64px ${family}`),
      document.fonts.load(`600 normal 32px ${family}`),
      document.fonts.load(`800 extra-condensed 64px ${family}`),
    ]);
  } catch {
    /* a fallback face still reads */
  }
  const { text, wrap, rr, texture } = makeCanvasTools(family, maxAniso);
  const font = new FontLoader().parse(typeface as unknown as FontData);

  const marks: Landmark[] = [];
  const clear: Clearing[] = [];
  const steel = lit(shared, { vertexColors: true, gloss: 0.2 });

  const board = (w: number, h: number, map: THREE.Texture, glow: number) => {
    const g = new THREE.Group();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lit(shared, { map, glow }));
    face.position.z = 0.09;
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, h + 0.24, 0.16), lit(shared, { color: "#2b3038", gloss: 0.15 }));
    g.add(back, face);
    return g;
  };

  /* ── chapter gantries: one before each chapter begins ── */
  chapters.forEach((ch) => {
    const s = (ch.s - 32 + 3600) % 3600;
    const tex = texture(1504, 432, (ctx, w, h) => {
      ctx.fillStyle = "#0f1a3c";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(243,239,228,0.9)";
      ctx.lineWidth = 7;
      rr(ctx, 16, 16, w - 32, h - 32, 26);
      ctx.stroke();
      ctx.fillStyle = ACCENT[ch.id];
      rr(ctx, 56, 92, 250, 250, 40);
      ctx.fill();
      text(ctx, ch.no, 181, 268, { size: 150, weight: 800, stretch: "normal", color: "#0f1a3c", align: "center" });
      text(ctx, ch.label.toUpperCase(), 356, 256, { size: 176, weight: 800, stretch: "extra-expanded", maxWidth: 800, track: 2 });
      text(ctx, ch.note, 360, 344, { size: 58, weight: 500, color: ACCENT[ch.id], maxWidth: 800 });
      /* straight-on arrow */
      const ax = w - 170;
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = 30;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(ax, 336);
      ctx.lineTo(ax, 104);
      ctx.moveTo(ax - 78, 186);
      ctx.lineTo(ax, 100);
      ctx.lineTo(ax + 78, 186);
      ctx.stroke();
    });
    const g = new THREE.Group();
    g.add(new THREE.Mesh(trussGeo(15.2, 7.5, 8.4), steel));
    const b = board(9.8, 2.82, tex, 0.85);
    b.position.set(0, 6.25, 0.5);
    g.add(b);
    marks.push({ obj: g, s, x: 0, y: 0, yaw: 0, reach: 900, behind: 60 });
    clear.push({ s, r: 14, side: 0 });
  });

  /* ── the name, standing on a hill across the valley ── */
  {
    const g = new THREE.Group();
    const hillG = new THREE.PlaneGeometry(720, 680, 40, 36);
    hillG.rotateX(-Math.PI / 2);
    const hp = hillG.getAttribute("position");
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i);
      const z = hp.getZ(i);
      const h = 118 * Math.exp(-((x / 175) ** 2) - (z / 250) ** 2) - 6;
      hp.setY(i, h);
    }
    jitter(hillG, 5, 1.7);
    hillG.computeVertexNormals();
    const hill = new THREE.Mesh(paint(hillG, "#2c4a30", "#6c8a42"), lit(shared, { vertexColors: true }));
    g.add(hill);

    /* cream faces that hold their own light, vermilion returns to cut them out of the haze */
    const letters = [lit(shared, { color: "#f8f1e2", glow: 1.1, emissive: 0.32 }), lit(shared, { color: "#e2452a", glow: 0.9, emissive: 0.12 })];
    const scaffold: THREE.BufferGeometry[] = [];
    const line = (str: string, size: number, lx: number, ly: number, lz: number) => {
      const tg = new TextGeometry(str, { font, size, depth: size * 0.16, curveSegments: 5, bevelEnabled: true, bevelThickness: size * 0.012, bevelSize: size * 0.008, bevelSegments: 1 });
      tg.computeBoundingBox();
      const bb = tg.boundingBox!;
      const width = bb.max.x - bb.min.x;
      tg.translate(-bb.min.x - width / 2, 0, -size * 0.08);
      const m = new THREE.Mesh(tg, letters);
      m.position.set(lx, ly, lz);
      m.rotation.y = Math.PI / 2 - 0.42;
      g.add(m);
      /* legs down to the hillside */
      const n = Math.round(width / 11);
      for (let i = 0; i <= n; i++) {
        const u = -width / 2 + (i / n) * width;
        const c = Math.cos(m.rotation.y);
        const sn = Math.sin(m.rotation.y);
        const px = lx + u * c - size * 0.2 * sn;
        const pz = lz - u * sn - size * 0.2 * c;
        scaffold.push(paint(at(new THREE.BoxGeometry(0.7, 46, 0.7), px, ly - 20, pz), "#2a2f36", "#4a525c"));
      }
    };
    line(profile.firstName.toUpperCase(), 30, 92, 84, -6);
    line(profile.lastName.toUpperCase(), 30, 136, 58, -6);
    g.add(new THREE.Mesh(merge(scaffold, true), steel));
    marks.push({ obj: g, s: NAME_S, x: -420, y: -76, yaw: 0, reach: 980, behind: 700 });
  }

  /* ── career: three town signs on the bank side ── */
  careerStops.forEach(({ job, s }) => {
    const tex = texture(1280, 736, (ctx, w, h) => {
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 16;
      rr(ctx, 22, 22, w - 44, h - 44, 34);
      ctx.stroke();
      text(ctx, `${job.start}  →  ${job.end}`.toUpperCase(), 84, 150, { size: 62, weight: 700, color: "#c8402a", track: 4 });
      text(ctx, job.label.toUpperCase(), 80, 372, { size: 210, weight: 800, stretch: "extra-expanded", color: INK, maxWidth: w - 160 });
      ctx.fillStyle = INK;
      ctx.fillRect(84, 428, w - 168, 8);
      wrap(ctx, job.title, 84, 520, w - 168, 76, { size: 64, weight: 600, color: INK });
      text(ctx, job.place, 84, 660, { size: 46, weight: 500, color: "#4a5373" });
    });
    const g = new THREE.Group();
    const b = board(7.8, 4.48, tex, 0.8);
    b.position.set(0, 5.0, 0);
    g.add(b, new THREE.Mesh(postsGeo([-2.6, 2.6], 5.2, 6), steel));
    const x = 9.4;
    marks.push({ obj: g, s, x, y: terrainBase(x, s), yaw: -0.3, reach: 900, behind: 60 });
    clear.push({ s, r: 26, side: 1 });
  });

  /* ── impact: a figure on its own mound, out over the valley ── */
  const figureMat = [lit(shared, { color: "#f8f1e2", glow: 1.1, emissive: 0.32 }), lit(shared, { color: "#e2452a", glow: 0.9, emissive: 0.12 })];
  const moundG = (() => {
    const mg = new THREE.PlaneGeometry(420, 520, 26, 30);
    mg.rotateX(-Math.PI / 2);
    const mp = mg.getAttribute("position");
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i);
      const z = mp.getZ(i);
      mp.setY(i, 78 * Math.exp(-((x / 95) ** 2) - (z / 140) ** 2) - 6);
    }
    jitter(mg, 4, 3.3);
    mg.computeVertexNormals();
    return paint(mg, "#2c4a30", "#6c8a42");
  })();
  const moundMat = lit(shared, { vertexColors: true });
  impactStops.forEach(({ value, s }) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(moundG, moundMat));
    const size = 27;
    const tg = new TextGeometry(value, { font, size, depth: size * 0.18, curveSegments: 5, bevelEnabled: true, bevelThickness: size * 0.012, bevelSize: size * 0.008, bevelSegments: 1 });
    tg.computeBoundingBox();
    const bb = tg.boundingBox!;
    const width = bb.max.x - bb.min.x;
    tg.translate(-bb.min.x - width / 2, 0, 0);
    const m = new THREE.Mesh(tg, figureMat);
    m.position.set(34, 66, 0);
    m.rotation.y = Math.PI / 2 - 0.5;
    g.add(m);
    const legs: THREE.BufferGeometry[] = [];
    const n = Math.max(2, Math.round(width / 12));
    for (let i = 0; i <= n; i++) {
      const u = -width / 2 + (i / n) * width;
      legs.push(paint(at(new THREE.BoxGeometry(0.7, 30, 0.7), 34 + u * Math.cos(m.rotation.y) - 3, 54, -u * Math.sin(m.rotation.y)), "#2a2f36", "#4a525c"));
    }
    g.add(new THREE.Mesh(merge(legs, true), steel));
    marks.push({ obj: g, s, x: -300, y: -76, yaw: 0, reach: 900, behind: 500 });
  });

  /* ── projects: billboards, alternating sides ── */
  projectStops.forEach((p) => {
    const tex = texture(1664, 832, (ctx, w, h) => {
      ctx.fillStyle = p.color;
      ctx.fillRect(0, 0, w, h);
      /* the figure fills the left of the poster */
      text(ctx, p.figure, 70, 470, { size: 400, weight: 900, stretch: "extra-condensed", color: p.ink, maxWidth: 720 });
      text(ctx, p.unit.toUpperCase(), 76, 560, { size: 46, weight: 700, color: p.ink, track: 5, maxWidth: 720 });
      ctx.fillStyle = p.ink;
      ctx.fillRect(820, 70, 6, h - 140);
      text(ctx, p.project.kind.toUpperCase(), 868, 130, { size: 40, weight: 700, color: p.ink, track: 4, maxWidth: 730 });
      text(ctx, p.project.label, 862, 300, { size: 150, weight: 800, stretch: "expanded", color: p.ink, maxWidth: 740 });
      wrap(ctx, p.line, 868, 390, 720, 56, { size: 42, weight: 500, color: p.ink });
      /* tools as outlined tags along the foot */
      let tx = 76;
      ctx.lineWidth = 4;
      ctx.strokeStyle = p.ink;
      for (const tag of p.tags) {
        ctx.font = `700 normal 40px ${family}`;
        const tw = ctx.measureText(tag).width + 56;
        if (tx + tw > w - 70) break;
        rr(ctx, tx, h - 150, tw, 76, 38);
        ctx.stroke();
        text(ctx, tag, tx + 28, h - 98, { size: 40, weight: 700, color: p.ink });
        tx += tw + 20;
      }
    });
    const g = new THREE.Group();
    const b = board(13.6, 6.8, tex, 0.95);
    b.position.set(0, 7.4, 0);
    g.add(b, new THREE.Mesh(postsGeo([-3.8, 3.8], 6.4, 22, 0.5), steel));
    /* catwalk and lamps along the top edge */
    const top: THREE.BufferGeometry[] = [paint(at(new THREE.BoxGeometry(13.6, 0.1, 0.8), 0, 3.9, 0.55), "#3a4048")];
    const bulbs: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      const lx = -5.6 + i * 2.8;
      top.push(paint(strut({ x: lx, y: 3.95, z: 0.9 }, { x: lx, y: 3.75, z: 1.7 }, 0.035, 0.035, 5), "#3a4048"));
      bulbs.push(at(new THREE.BoxGeometry(0.5, 0.1, 0.22), lx, 3.72, 1.72));
    }
    g.add(new THREE.Mesh(merge(top, true), steel));
    const bulbG = merge(bulbs);
    g.add(new THREE.Mesh(bulbG, lit(shared, { color: "#ffe2b0", glow: 5, emissive: 0.2 })));
    const x = p.side > 0 ? 12.5 : -9.4;
    marks.push({ obj: g, s: p.s, x, y: terrainBase(x, p.s) + (p.side > 0 ? 0 : 0.2), yaw: -0.36 * p.side, reach: 900, behind: 60 });
    clear.push({ s: p.s, r: 30, side: p.side });
    clear.push({ s: p.s + 50, r: 44, side: p.side });
  });

  /* ── skills: a banner per tool, both sides of the road ── */
  const poleFor = (dir: 1 | -1) =>
    merge(
      [
        paint(at(new THREE.CylinderGeometry(0.045, 0.06, 6.4, 6), 0, 3.0, 0), "#d9d4c6", "#f1ecdf"),
        paint(strut({ x: 0, y: 6.05, z: 0 }, { x: 1.2 * dir, y: 6.05, z: 0 }, 0.03, 0.03, 5), "#d9d4c6"),
      ],
      true,
    );
  const poles = { [1]: poleFor(1), [-1]: poleFor(-1) };
  skillStops.forEach((sk, i) => {
    const tex = texture(160, 704, (ctx, w, h) => {
      ctx.fillStyle = sk.color;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, w, 20);
      ctx.fillRect(0, h - 20, w, 20);
      ctx.save();
      ctx.translate(w / 2 + 36, h - 50);
      ctx.rotate(-Math.PI / 2);
      text(ctx, sk.skill.label.toUpperCase(), 0, 0, { size: 104, weight: 800, stretch: "condensed", color: INK, maxWidth: h - 100 });
      ctx.restore();
    });
    /* the cloth hangs from the pole toward the road, facing the oncoming rider */
    const dir = (sk.side > 0 ? -1 : 1) as 1 | -1;
    const g = new THREE.Group();
    g.add(new THREE.Mesh(poles[dir], steel));
    const cloth = new THREE.PlaneGeometry(1.08, 4.75, 6, 16);
    cloth.translate(0.6 * dir, 3.6, 0);
    g.add(new THREE.Mesh(cloth, banner(shared, tex, i * 1.7, dir < 0)));
    const x = sk.side * 5.75;
    marks.push({ obj: g, s: sk.s, x, y: terrainBase(x, sk.s), yaw: -0.22 * sk.side, reach: 700, behind: 40 });
  });
  clear.push({ s: 2840, r: 240, side: 0 });

  /* ── contact: neon by the roadside ── */
  {
    const tex = texture(
      1792,
      832,
      (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        const tube = (draw: () => void, color: string, width: number) => {
          ctx.lineJoin = "round";
          ctx.lineCap = "round";
          ctx.shadowColor = color;
          ctx.strokeStyle = color;
          for (const [blur, lw, a] of [
            [70, width * 1.6, 0.5],
            [26, width, 0.9],
          ] as const) {
            ctx.shadowBlur = blur;
            ctx.lineWidth = lw;
            ctx.globalAlpha = a;
            draw();
          }
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 1;
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = width * 0.34;
          draw();
        };
        ctx.font = `800 extra-expanded 300px ${family}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        tube(() => ctx.strokeText("SAY HELLO", w / 2, 360), "#58ecff", 13);
        ctx.font = `600 normal 92px ${family}`;
        tube(() => ctx.strokeText(profile.email, w / 2, 560), "#ff7fb0", 5);
        tube(
          () => {
            ctx.beginPath();
            ctx.moveTo(200, 700);
            ctx.lineTo(w - 200, 700);
            ctx.stroke();
          },
          "#ffd166",
          8,
        );
      },
      true,
    );
    const g = new THREE.Group();
    const frame: THREE.BufferGeometry[] = [];
    const W2 = 7.4;
    for (let i = 0; i <= 8; i++) frame.push(paint(strut({ x: -W2 + (i / 8) * W2 * 2, y: 3.4, z: 0 }, { x: -W2 + (i / 8) * W2 * 2, y: 10.2, z: 0 }, 0.04, 0.04, 5), "#20242c"));
    for (let j = 0; j <= 4; j++) frame.push(paint(strut({ x: -W2, y: 3.4 + j * 1.7, z: 0 }, { x: W2, y: 3.4 + j * 1.7, z: 0 }, 0.04, 0.04, 5), "#20242c"));
    g.add(new THREE.Mesh(merge(frame, true), steel), new THREE.Mesh(postsGeo([-5, 5], 4, 22, 0.5), steel));
    const tubes = new THREE.Mesh(new THREE.PlaneGeometry(14.6, 6.78), neon(shared, tex));
    tubes.position.set(0, 6.8, 0.2);
    tubes.renderOrder = 5;
    g.add(tubes);
    const x = 11.5;
    marks.push({ obj: g, s: CONTACT_S, x, y: terrainBase(x, CONTACT_S), yaw: -0.36, reach: 900, behind: 60 });
    clear.push({ s: CONTACT_S, r: 40, side: 1 });
    clear.push({ s: CONTACT_S + 60, r: 50, side: 1 });
  }

  /* ── hot-air balloons over the valley: slow travellers in the middle distance ── */
  {
    const envelope = (a: string, b: string) => {
      const pts = [
        [0.0, 0.0],
        [0.9, 0.6],
        [2.6, 2.4],
        [4.2, 5.0],
        [5.0, 8.0],
        [4.6, 10.6],
        [3.2, 12.6],
        [1.4, 13.6],
        [0.0, 13.9],
      ].map(([r, y]) => new THREE.Vector2(r, y));
      const g = new THREE.LatheGeometry(pts, 16).toNonIndexed();
      g.deleteAttribute("uv");
      const pos = g.getAttribute("position");
      const colr = new Float32Array(pos.count * 3);
      const ca = new THREE.Color(a);
      const cb = new THREE.Color(b);
      for (let i = 0; i < pos.count; i += 3) {
        /* colour whole triangles by the gore they sit in */
        const mx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
        const mz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
        const gore = Math.floor(((Math.atan2(mz, mx) + Math.PI) / (Math.PI * 2)) * 16 + 0.001);
        const c = gore % 2 ? ca : cb;
        for (let k = 0; k < 3; k++) colr.set([c.r, c.g, c.b], (i + k) * 3);
      }
      g.setAttribute("color", new THREE.BufferAttribute(colr, 3));
      g.setAttribute("leaf", new THREE.BufferAttribute(new Float32Array(pos.count), 1));
      g.translate(0, 2.6, 0);
      const parts = [g, paint(at(new THREE.BoxGeometry(1.3, 1.0, 1.3), 0, 0.5, 0), "#6a4a2c", "#8a6238")];
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        parts.push(paint(strut({ x: 0.6 * sx, y: 1.0, z: 0.6 * sz }, { x: 0.8 * sx, y: 3.3, z: 0.8 * sz }, 0.03, 0.03, 4), "#3a2a20"));
      return merge(parts);
    };
    const mat = lit(shared, { vertexColors: true, side: THREE.DoubleSide });
    const fleet: [number, number, number, number, string, string][] = [
      [140, -260, 70, 3.2, "#f0492c", "#f6efe0"],
      [470, -560, 150, 4.6, "#f2b23c", "#f6efe0"],
      [690, -330, 110, 3.4, "#3a78b8", "#f6efe0"],
      [1010, -700, 190, 5.2, "#f0492c", "#f2b23c"],
      [1500, -420, 130, 3.8, "#5aa878", "#f6efe0"],
      [2080, -520, 160, 4.4, "#f0492c", "#f6efe0"],
      [2460, -300, 95, 3.2, "#f2b23c", "#3a78b8"],
    ];
    for (const [s, x, y, scale, a, b] of fleet) {
      const m = new THREE.Mesh(envelope(a, b), mat);
      m.scale.setScalar(scale);
      marks.push({ obj: m, s, x, y, yaw: s * 0.7, reach: 900, behind: 600 });
    }
  }

  for (const m of marks) {
    m.obj.traverse((o) => {
      o.frustumCulled = false;
    });
  }
  return { marks, clear };
}
