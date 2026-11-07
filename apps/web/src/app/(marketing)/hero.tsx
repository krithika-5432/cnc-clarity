import Image from "next/image";
import Link from "next/link";
import fs from "node:fs";
import path from "node:path";

import { WatchDemo } from "./watch-demo";

// The hero expects a licensed photograph of a CNC machine cutting metal at
// public/images/hero/hero-desktop.avif (and hero-mobile.avif). Until one is supplied, a neutral dark
// placeholder is shown (A13). Asset provenance is tracked in docs/ASSETS.md.
function heroImage() {
  const dir = path.join(process.cwd(), "public", "images", "hero");
  const desktop = ["hero-desktop.avif", "hero-desktop.webp"].find((f) => fs.existsSync(path.join(dir, f)));
  const mobile = ["hero-mobile.avif", "hero-mobile.webp"].find((f) => fs.existsSync(path.join(dir, f)));
  return { desktop, mobile };
}

export function Hero() {
  const img = heroImage();
  return (
    <section className="relative flex min-h-[100svh] items-end overflow-hidden pt-16 md:items-center" aria-labelledby="hero-title">
      <div className="absolute inset-0 -z-10 bg-[#171516]" aria-hidden>
        {img.desktop ? (
          <>
            <Image src={`/images/hero/${img.desktop}`} alt="" fill priority sizes="100vw" className={img.mobile ? "hidden object-cover md:block" : "object-cover"} />
            {img.mobile && <Image src={`/images/hero/${img.mobile}`} alt="" fill priority sizes="100vw" className="object-cover md:hidden" />}
          </>
        ) : (
          <div className="h-full w-full bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:48px_48px]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#1f1d1e] via-[#1f1d1e]/85 to-[#1f1d1e]/20" />
      </div>
      <div className="mx-auto w-full max-w-[1440px] px-6 pb-16 md:pb-0">
        <p className="font-mono-label text-accent">CNC FAULT INTELLIGENCE</p>
        <h1 id="hero-title" className="mt-5 max-w-4xl font-medium leading-[1.05] tracking-tight" style={{ fontSize: "clamp(2.5rem, 1.6rem + 4vw, 5rem)" }}>
          Every CNC machine has a story. CNC Clarity helps you understand it.
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted">
          Explain FANUC, Siemens and Mitsubishi alarms from the manufacturer manuals with page citations, see how the same fault was
          handled before on your machines, and follow maintenance trends from a backtested forecast. Local AI, grounded answers, no guessing.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/register" className="inline-flex h-12 items-center rounded-[4px] bg-accent px-6 font-medium text-white transition-colors duration-150 hover:bg-accent-hover">Get Started</Link>
          <WatchDemo className="inline-flex h-12 items-center rounded-[4px] border border-white/25 px-6 font-medium transition-colors duration-150 hover:bg-white/10" />
        </div>
      </div>
    </section>
  );
}
