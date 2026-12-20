"use client";

import { ArrowRight } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { WatchDemo } from "./watch-demo";

// three.js, React Three Fiber, Drei and the GLB load only in the browser, after the hero text has rendered.
const ShowcaseCanvas = dynamic(() => import("./showcase/scene"), { ssr: false });

export const HERO_POSTER = "/images/hero/cnc-3d-poster.jpg";
export const HERO_POSTER_MOBILE = "/images/hero/cnc-3d-poster-mobile.jpg";

function hasWebGL() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

function useMedia(query: string, initial = false) {
  const [match, setMatch] = useState(initial);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return match;
}

/**
 * Full-screen hero: the 3D machining centre occupies the right side (the top on small screens) and runs an automatic looping
 * camera presentation (full machine, controller, chamber, cut, full machine). The heading, description and
 * calls to action sit bottom-left in the foreground. Nothing here depends on scrolling.
 */
export function HeroShowcase() {
  const ref = useRef<HTMLElement>(null);
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const [visible, setVisible] = useState(true);
  const [ready, setReady] = useState(false);
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const compact = !useMedia("(min-width: 1024px)", true);

  useEffect(() => setWebgl(hasWebGL()), []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Stop rendering while the hero is scrolled out of view.
    const io = new IntersectionObserver(([e]) => setVisible(e?.isIntersecting ?? true), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const onReady = useCallback(() => setReady(true), []);

  return (
    <section ref={ref} aria-labelledby="hero-title" className="relative isolate h-[100svh] min-h-[620px] overflow-hidden" data-testid="hero-showcase">
      {/* Background: the machine. */}
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_62%,#2f2d2f_0%,#1c1a1b_52%,#121011_100%)]">
        <div className="absolute inset-x-0 top-0 h-[48svh] [mask-image:linear-gradient(to_bottom,black_72%,transparent)] lg:inset-y-0 lg:left-auto lg:right-0 lg:h-auto lg:w-[56%] lg:[mask-image:linear-gradient(to_right,transparent,black_18%)]" data-testid="hero-visual" data-motion={reduced ? "static" : "animated"} data-state={webgl === false ? "fallback" : ready ? "ready" : "loading"}>
          <picture>
            <source media="(min-width: 1024px)" srcSet={HERO_POSTER} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={HERO_POSTER_MOBILE} alt="" aria-hidden decoding="async"
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${ready ? "opacity-0" : "opacity-100"}`} />
          </picture>
          {webgl && (
            <div className={`absolute inset-0 transition-opacity duration-1000 ${ready ? "opacity-100" : "opacity-0"}`}>
              <ShowcaseCanvas animate={!reduced} running={visible} compact={compact} onReady={onReady} />
            </div>
          )}
        </div>
        {/* The machine renders only in the right-hand area (top area on small screens), so it never sits
            behind the text. Shade under the navigation and a fade into the page at the bottom. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-[#121011]/75 to-transparent" aria-hidden />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#1f1d1e] via-[#1f1d1e]/60 to-transparent lg:h-40 lg:via-transparent" aria-hidden />
      </div>

      {/* Foreground: bottom-left, left-aligned heading, description and calls to action. */}
      <div className="absolute inset-x-0 bottom-0 px-6 pb-[9svh] sm:px-[7vw] lg:pb-[12svh]">
        <div className="max-w-[600px] lg:max-w-[min(600px,40vw)]">
          <h1 id="hero-title" className="font-medium leading-[1.06] tracking-tight text-white [text-shadow:0_2px_24px_rgba(0,0,0,0.45)] [text-wrap:balance]" style={{ fontSize: "clamp(2.1rem, 1.3rem + 2.2vw, 3.3rem)" }}>
            Every CNC Machine Has a Story. CNC Clarity Helps You Understand It.
          </h1>
          <p className="mt-5 text-base leading-relaxed text-[#d4d6d9] [text-shadow:0_1px_16px_rgba(0,0,0,0.6)] md:text-lg">
            AI-powered fault intelligence that decodes CNC machine alarm codes into clear explanations, possible causes, and practical
            troubleshooting guidance, helping operators reduce downtime and make faster maintenance decisions.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/register" className="inline-flex h-12 items-center gap-2 rounded-[4px] bg-accent px-6 font-medium text-white transition-colors duration-150 hover:bg-accent-hover">
              Get Started <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <WatchDemo className="inline-flex h-12 items-center rounded-[4px] border border-white/30 bg-[#121011]/40 px-6 font-medium text-white backdrop-blur-sm transition-colors duration-150 hover:border-white/50 hover:bg-white/10" />
          </div>
        </div>
      </div>

      {webgl && !ready && (
        <div role="status" className="font-mono-label absolute right-6 top-20 flex items-center gap-2 text-muted">
          <span className="h-3 w-3 animate-spin rounded-full border border-current border-t-transparent motion-reduce:animate-none" aria-hidden />
          Loading 3D model
        </div>
      )}
    </section>
  );
}
