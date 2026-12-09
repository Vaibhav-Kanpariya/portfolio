"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import gsap from "gsap";
import { profile } from "@/content/portfolio";
import { chapters, panels, type Beat } from "./content";
import type { RideEngine, RideState } from "./engine/Engine";
import { LOOP } from "./engine/road";

const INITIAL: RideState = { ready: false, chapter: "start", beat: null, stopped: false, view: "auto" };
const VIEW_LABEL = { auto: "Auto", chase: "Chase", side: "Side" } as const;

function hasWebGL2() {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

function pickQuality(): "low" | "mid" | "high" {
  const q = new URLSearchParams(window.location.search).get("q");
  if (q === "low" || q === "mid" || q === "high") return q;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700;
  if (coarse || small) return "mid";
  return (navigator.hardwareConcurrency ?? 8) <= 4 ? "mid" : "high";
}

export default function Ride() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RideEngine | null>(null);
  const [state, setState] = useState<RideState>(INITIAL);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [menu, setMenu] = useState(false);

  const speedRef = useRef<HTMLSpanElement>(null);
  const odoRef = useRef<HTMLSpanElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const dayRef = useRef<HTMLSpanElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const lensRef = useRef<HTMLSpanElement>(null);

  /* ── engine life cycle ── */
  useEffect(() => {
    const ok = hasWebGL2();
    setSupported(ok);
    if (!ok || !canvasRef.current) return;
    let engine: RideEngine | null = null;
    let cancelled = false;
    const last = { speed: -1, odo: "", clock: "", day: "" };
    import("./engine/Engine").then(({ RideEngine: Engine }) => {
      if (cancelled || !canvasRef.current) return;
      engine = new Engine(canvasRef.current, {
        quality: pickQuality(),
        reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      engineRef.current = engine;
      (window as unknown as { __ride?: RideEngine }).__ride = engine;
      engine.onState = (s) => setState(s);
      engine.onFrame = (f) => {
        const kmh = Math.round(Math.min(f.speed, 80) * 3.6);
        if (kmh !== last.speed && speedRef.current) {
          speedRef.current.textContent = String(kmh);
          last.speed = kmh;
        }
        const odo = (f.travel / 1000).toFixed(1);
        if (odo !== last.odo && odoRef.current) {
          odoRef.current.textContent = odo;
          last.odo = odo;
        }
        const m = Math.floor(f.clock);
        const clock = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        if (clock !== last.clock && clockRef.current) {
          clockRef.current.textContent = clock;
          last.clock = clock;
        }
        const day = `Day ${f.lap} · ${f.label}`;
        if (day !== last.day && dayRef.current) {
          dayRef.current.textContent = day;
          last.day = day;
        }
        if (dotRef.current) dotRef.current.style.left = `${(f.station / LOOP) * 100}%`;
        if (lensRef.current) lensRef.current.style.transform = `scaleX(${0.04 + f.lens * 0.96})`;
      };
      engine.init().catch((err) => {
        console.error(err);
        setSupported(false);
      });
    });
    return () => {
      cancelled = true;
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  /* the ride idles while a panel is open */
  useEffect(() => {
    engineRef.current?.setPanelOpen(panelId !== null);
  }, [panelId]);

  const beat = state.beat;
  const openPanel = useCallback(() => {
    if (beat?.panel) setPanelId(beat.panel);
  }, [beat]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPanelId(null);
        setMenu(false);
      } else if (e.key === "Enter" && (e.target as HTMLElement)?.tagName !== "BUTTON" && (e.target as HTMLElement)?.tagName !== "A") openPanel();
    };
    const first = () => setTouched(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", first, { once: true, passive: true });
    window.addEventListener("pointerdown", first, { once: true });
    window.addEventListener("keydown", first, { once: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", first);
      window.removeEventListener("pointerdown", first);
      window.removeEventListener("keydown", first);
    };
  }, [openPanel]);

  if (supported === false) {
    return (
      <main className="rd-fallback">
        <h1>{profile.name}</h1>
        <p>{profile.headline}</p>
        <p className="rd-fallback-note">This page is a 3D ride, and this browser can&rsquo;t draw it. The one-page version has everything.</p>
        <Link href="/resume" className="rd-btn rd-btn-solid">
          Open the one-page version
        </Link>
      </main>
    );
  }

  const chapter = chapters.find((c) => c.id === state.chapter) ?? chapters[0];
  const panel = panelId ? panels[panelId] : null;

  return (
    <div className="rd-root">
      <h1 className="sr-only">{profile.name}</h1>
      <p className="sr-only">{profile.headline}</p>
      <canvas ref={canvasRef} className="rd-canvas" aria-label="A rider on an endless road through the portfolio" />
      <div className="rd-scrim-top" aria-hidden />
      <div className="rd-scrim-bottom" aria-hidden />

      {/* top bar: who, where on the lap, and the way out to the plain version */}
      <header className={`rd-top ${state.ready ? "is-in" : ""}`}>
        <div className="rd-brand">
          <span className="rd-brand-name">{profile.name}</span>
          <span className="rd-brand-role">
            {profile.role} · {profile.focus}
          </span>
        </div>
        <nav className={`rd-route ${menu ? "is-open" : ""}`} aria-label="Chapters">
          <span className="rd-route-line" aria-hidden />
          <span ref={dotRef} className="rd-route-dot" aria-hidden />
          {chapters.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`rd-stop ${c.id === state.chapter ? "is-on" : ""}`}
              style={{ left: `${(c.s / LOOP) * 100}%` }}
              aria-current={c.id === state.chapter ? "step" : undefined}
              onClick={() => {
                engineRef.current?.jumpTo(c.s + (c.id === "start" ? 236 : 6));
                setPanelId(null);
                setMenu(false);
              }}
            >
              <span className="rd-stop-pin" aria-hidden />
              <span className="rd-stop-label">{c.label}</span>
            </button>
          ))}
        </nav>
        <div className="rd-actions">
          <button type="button" className="rd-btn rd-menu-btn" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            {chapter.label}
          </button>
          <button type="button" className="rd-btn rd-view-btn" onClick={() => engineRef.current?.cycleView()} title="Change the camera (C)">
            View: {VIEW_LABEL[state.view]}
          </button>
          <Link href="/resume" className="rd-btn rd-btn-solid">
            Résumé
          </Link>
        </div>
      </header>

      {/* chapter card, shown as each chapter begins */}
      {state.ready && <ChapterCard key={chapter.id} no={chapter.no} label={chapter.label} note={chapter.note} />}

      {/* caption for whatever is coming up on the road */}
      <BeatCard beat={state.ready ? beat : null} onOpen={openPanel} dim={panel !== null} />

      {/* instruments */}
      <div className={`rd-dash ${state.ready ? "is-in" : ""}`}>
        <div className="rd-speed">
          <span ref={speedRef} className="rd-speed-num">
            0
          </span>
          <span className="rd-speed-unit">km/h</span>
        </div>
        <span className="rd-lens" aria-hidden>
          <span ref={lensRef} />
        </span>
        <div className="rd-meta">
          <span>
            <span ref={clockRef}>05:40</span>
            <span className="rd-meta-sep">/</span>
            <span ref={dayRef}>Day 1</span>
          </span>
          <span>
            <span ref={odoRef}>0.0</span> km ridden
          </span>
        </div>
        <div className="rd-pad">
          <button type="button" className="rd-btn" onClick={() => engineRef.current?.nudge(-0.5)} aria-label="Slow down">
            Slower
          </button>
          <button type="button" className="rd-btn" onClick={() => engineRef.current?.stopGo()}>
            {state.stopped ? "Ride" : "Stop"}
          </button>
          <button type="button" className="rd-btn" onClick={() => engineRef.current?.nudge(0.6)} aria-label="Speed up">
            Faster
          </button>
        </div>
      </div>

      <p className={`rd-hint ${state.ready && !touched ? "is-in" : ""}`}>
        <span className="rd-hint-desk">Scroll to open the throttle · drag to look around · space to stop</span>
        <span className="rd-hint-touch">Swipe up to ride faster · drag sideways to look around</span>
      </p>
      {state.stopped && <p className="rd-stopped">Stopped. Scroll down or press space to ride on.</p>}

      <DetailPanel panel={panel} onClose={() => setPanelId(null)} />

      {/* curtain while the world is built */}
      <div className={`rd-loader ${state.ready ? "is-out" : ""}`} aria-hidden={state.ready}>
        <span className="rd-loader-name">{profile.name}</span>
        <span className="rd-loader-line">
          <span />
        </span>
        <span className="rd-loader-note">Laying the road</span>
      </div>
    </div>
  );
}

function ChapterCard({ no, label, note }: { no: string; label: string; note: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const tl = gsap.timeline();
    tl.fromTo(el, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.5, ease: "power2.out" })
      .fromTo(el.querySelectorAll("[data-rise]"), { yPercent: 110 }, { yPercent: 0, duration: 0.8, ease: "expo.out", stagger: 0.07 }, 0)
      .to(el, { autoAlpha: 0, duration: 0.7, ease: "power2.in" }, 2.6);
    return () => {
      tl.kill();
    };
  }, []);
  return (
    <div ref={ref} className="rd-chapter" aria-hidden>
      <span className="rd-chapter-row">
        <span data-rise className="rd-chapter-no">
          {no}
        </span>
      </span>
      <span className="rd-chapter-row">
        <span data-rise className="rd-chapter-label">
          {label}
        </span>
      </span>
      <span className="rd-chapter-row">
        <span data-rise className="rd-chapter-note">
          {note}
        </span>
      </span>
    </div>
  );
}

function BeatCard({ beat, onOpen, dim }: { beat: Beat | null; onOpen: () => void; dim: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  /* keep the last beat on screen while it animates out */
  const [shown, setShown] = useState<Beat | null>(beat);
  if (beat && beat !== shown) setShown(beat);

  const id = beat?.id ?? null;
  useEffect(() => {
    const el = ref.current;
    if (!el || !el.querySelector("[data-in]")) return;
    if (id) {
      const tw = gsap.fromTo(el.querySelectorAll("[data-in]"), { y: 18, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.7, ease: "expo.out", stagger: 0.06, overwrite: true });
      return () => {
        tw.kill();
      };
    }
    const tw = gsap.to(el.querySelectorAll("[data-in]"), { autoAlpha: 0, y: -8, duration: 0.35, ease: "power2.in", overwrite: true });
    return () => {
      tw.kill();
    };
  }, [id]);

  const b = shown;
  return (
    <section ref={ref} className={`rd-beat ${dim ? "is-dim" : ""} ${b?.id === "start" ? "is-hero" : ""}`} aria-live="polite">
      {b && (
        <>
          <p data-in className="rd-beat-kicker">
            {b.kicker}
          </p>
          <h2 data-in className="rd-beat-title">
            {b.title}
          </h2>
          <p data-in className="rd-beat-text">
            {b.text}
          </p>
          {b.chips && (
            <ul data-in className="rd-chips">
              {b.chips.map((c) => (
                <li key={c.label}>
                  <span style={{ background: c.color }} />
                  {c.label}
                </li>
              ))}
            </ul>
          )}
          {(b.panel || b.links) && (
            <div data-in className="rd-beat-actions">
              {b.panel && (
                <button type="button" className="rd-btn rd-btn-solid" onClick={onOpen}>
                  Pull over for the details
                  <kbd>↵</kbd>
                </button>
              )}
              {b.links?.map((l) =>
                l.href.startsWith("/") ? (
                  <Link key={l.label} href={l.href} className="rd-btn">
                    {l.label}
                  </Link>
                ) : (
                  <a key={l.label} href={l.href} className="rd-btn" {...(l.external ? { target: "_blank", rel: "noreferrer" } : {})}>
                    {l.label}
                  </a>
                ),
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function DetailPanel({ panel, onClose }: { panel: (typeof panels)[string] | null; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(panel);
  if (panel && panel !== shown) setShown(panel);
  const open = panel !== null;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      const tl = gsap.timeline();
      tl.fromTo(el, { xPercent: 104, autoAlpha: 0 }, { xPercent: 0, autoAlpha: 1, duration: 0.7, ease: "expo.out" }).fromTo(
        el.querySelectorAll("[data-in]"),
        { y: 16, autoAlpha: 0 },
        { y: 0, autoAlpha: 1, duration: 0.6, ease: "expo.out", stagger: 0.05 },
        0.12,
      );
      el.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
      return () => {
        tl.kill();
      };
    }
    const tw = gsap.to(el, { xPercent: 104, autoAlpha: 0, duration: 0.45, ease: "power3.in" });
    return () => {
      tw.kill();
    };
  }, [open, shown?.id]);

  const p = shown;
  return (
    <aside ref={ref} className="rd-panel" aria-hidden={!open} role="dialog" aria-label={p?.title}>
      {p && (
        <>
          <button type="button" className="rd-btn rd-panel-close" onClick={onClose} tabIndex={open ? 0 : -1}>
            Ride on <kbd>esc</kbd>
          </button>
          <p data-in className="rd-beat-kicker">
            {p.kicker}
          </p>
          <h2 data-in className="rd-panel-title">
            {p.title}
          </h2>
          {p.lines.map((line, i) => (
            <p data-in key={i} className={i === 0 ? "rd-panel-lead" : "rd-panel-line"}>
              {line}
            </p>
          ))}
          {p.tags && (
            <ul data-in className="rd-tags">
              {p.tags.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
          {p.links && (
            <div data-in className="rd-beat-actions">
              {p.links.map((l) => (
                <a key={l.label} href={l.href} className="rd-btn" tabIndex={open ? 0 : -1} {...(l.external ? { target: "_blank", rel: "noreferrer" } : {})}>
                  {l.label}
                </a>
              ))}
            </div>
          )}
        </>
      )}
    </aside>
  );
}
