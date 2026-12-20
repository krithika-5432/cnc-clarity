import {
  BookOpenCheck,
  Database,
  FileSearch,
  History,
  Lock,
  ScanSearch,
  Server,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import fs from "node:fs";
import path from "node:path";

import { Hero } from "./hero";
import { WatchDemo } from "./watch-demo";

const STEPS = [
  { n: "01", title: "Select the controller", body: "Choose the machine or the controller manufacturer and series. Retrieval is locked to that manufacturer before anything is ranked." },
  { n: "02", title: "Enter the alarm", body: "Type the alarm code exactly as the control shows it, with an optional description of what the operator saw." },
  { n: "03", title: "Retrieve manual evidence", body: "Exact code matching, full-text search and vector search run over the indexed manufacturer manual and are fused into one ranking." },
  { n: "04", title: "Explain with citations", body: "A local model explains only the retrieved passages. Every citation is checked against the retrieved pages; anything else is discarded." },
  { n: "05", title: "Compare with history", body: "Previous occurrences, resolutions and downtime come from your fault database and are shown separately from the manual." },
];

const CAPABILITIES = [
  { icon: ScanSearch, title: "Manual-grounded diagnosis", body: "Alarm explanations, causes and checks taken from the supplied manual, with the document and page for each statement." },
  { icon: History, title: "Fault history intelligence", body: "Recurring alarms, affected machines, typical resolution time and downtime calculated with SQL from recorded incidents." },
  { icon: TrendingUp, title: "Maintenance forecasting", body: "Fault-count forecasts from backtested statistical models. When history is too short, the forecast is withheld." },
  { icon: FileSearch, title: "Troubleshooting assistant", body: "A conversational assistant that routes each question to the manual, the database or both, and labels every source." },
];

const SCREENS = [
  { file: "diagnose.png", title: "Diagnose", caption: "Manual evidence with page citations next to historical findings." },
  { file: "insights.png", title: "Plant Insights", caption: "Plant-level fault aggregates calculated in PostgreSQL." },
  { file: "assistant.png", title: "Assistant", caption: "Answers routed to manual and history sources, labelled separately." },
];

function availableScreens() {
  const dir = path.join(process.cwd(), "public", "images", "screens");
  return SCREENS.filter((s) => fs.existsSync(path.join(dir, s.file)));
}

export default function LandingPage() {
  const screens = availableScreens();
  return (
    <>
      <Hero />
      <div className="mt-12 overflow-hidden border-y border-line bg-surface py-4 md:mt-16" aria-label="Supported controller manufacturers">
        <div className="marquee-track flex w-max gap-16 whitespace-nowrap font-mono-label text-muted">
          {Array.from({ length: 2 }).flatMap((_, k) =>
            ["FANUC", "Siemens SINUMERIK", "Mitsubishi Electric", "FANUC", "Siemens SINUMERIK", "Mitsubishi Electric"].map((b, i) => (
              <span key={`${k}-${i}`} aria-hidden={k > 0 || i > 2}>{b}</span>
            )),
          )}
        </div>
        <p className="sr-only">Supports manuals for FANUC, Siemens SINUMERIK and Mitsubishi Electric controllers. No partnership or endorsement is implied.</p>
      </div>

      <section id="product" className="mx-auto max-w-[1440px] px-6 py-20 md:py-28">
        <p className="font-mono-label text-accent">The problem</p>
        <div className="mt-4 grid gap-10 md:grid-cols-2">
          <h2 className="text-3xl font-medium leading-tight md:text-4xl">Alarm troubleshooting still depends on thick manuals and memory.</h2>
          <div className="space-y-4 text-muted">
            <p>An alarm stops the spindle. The meaning sits somewhere in a manufacturer manual with hundreds of pages, and the fix that worked last time lives in a notebook or in one technician&apos;s head.</p>
            <p>Generic chat assistants make this worse: they answer confidently about controllers they have never seen, mix up manufacturers, and cannot show where an answer came from.</p>
            <p className="text-fg">CNC Clarity answers only from your manuals and your records, and says so when it cannot.</p>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="border-t border-line bg-surface">
        <div className="mx-auto max-w-[1440px] px-6 py-20 md:py-28">
          <p className="font-mono-label text-accent">How it works</p>
          <h2 className="mt-4 max-w-2xl text-3xl font-medium md:text-4xl">Five steps from alarm to evidence.</h2>
          <ol className="mt-12 grid gap-px border border-line bg-line md:grid-cols-5">
            {STEPS.map((s) => (
              <li key={s.n} className="bg-surface p-6">
                <span className="font-mono text-sm text-accent">{s.n}</span>
                <h3 className="mt-3 font-medium">{s.title}</h3>
                <p className="mt-2 text-sm text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-[1440px] px-6 py-20 md:py-28">
        <p className="font-mono-label text-accent">Capabilities</p>
        <div className="mt-10 grid gap-px border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
          {CAPABILITIES.map((c) => (
            <article key={c.title} className="bg-bg p-6">
              <c.icon className="h-5 w-5 text-accent" aria-hidden />
              <h3 className="mt-4 font-medium">{c.title}</h3>
              <p className="mt-2 text-sm text-muted">{c.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="border-t border-line bg-surface" aria-labelledby="screens-title">
        <div className="mx-auto max-w-[1440px] px-6 py-20 md:py-28">
          <p className="font-mono-label text-accent">Inside the console</p>
          <h2 id="screens-title" className="mt-4 text-3xl font-medium md:text-4xl">The working application.</h2>
          {screens.length ? (
            <div className="mt-10 grid gap-6 lg:grid-cols-3">
              {screens.map((s) => (
                <figure key={s.file} className="border border-line bg-bg">
                  <Image src={`/images/screens/${s.file}`} alt={`${s.title} screen of the CNC Clarity application`} width={1440} height={900} className="h-auto w-full" sizes="(min-width: 1024px) 33vw, 100vw" />
                  <figcaption className="border-t border-line p-4 text-sm"><span className="font-medium">{s.title}.</span> <span className="text-muted">{s.caption}</span></figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <p className="mt-6 text-sm text-muted">Application screenshots are generated from the running console with <code className="font-mono">pnpm --filter @cnc-clarity/web e2e screenshots</code>.</p>
          )}
        </div>
      </section>

      <section id="manuals" className="mx-auto max-w-[1440px] px-6 py-20 md:py-28">
        <div className="grid gap-12 md:grid-cols-2">
          <div>
            <p className="font-mono-label text-accent">Evidence and transparency</p>
            <h2 className="mt-4 text-3xl font-medium md:text-4xl">Three sources, never blended.</h2>
            <p className="mt-4 text-muted">Every important statement is labelled with where it came from. If the evidence does not support an answer, the response is a plain refusal instead of a guess.</p>
          </div>
          <ul className="space-y-px border border-line bg-line">
            {[
              { icon: BookOpenCheck, t: "Manual knowledge", d: "Passages from the supplied manufacturer manual, cited as document and page, with the exact retrieved text one click away." },
              { icon: Database, t: "Fault history", d: "Records queried from PostgreSQL. Synthetic demo records are flagged everywhere they appear." },
              { icon: TrendingUp, t: "Forecast", d: "Output of a trained, backtested model with its error metrics, never presented as an observed event." },
            ].map((x) => (
              <li key={x.t} className="flex gap-4 bg-bg p-5">
                <x.icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
                <div><p className="font-medium">{x.t}</p><p className="mt-1 text-sm text-muted">{x.d}</p></div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="security" className="border-t border-line bg-surface">
        <div className="mx-auto grid max-w-[1440px] gap-12 px-6 py-20 md:grid-cols-3 md:py-28">
          <div className="md:col-span-1">
            <p className="font-mono-label text-accent">Security and local-first AI</p>
            <h2 className="mt-4 text-3xl font-medium">Your manuals stay on your network.</h2>
          </div>
          <ul className="grid gap-6 sm:grid-cols-3 md:col-span-2">
            <li><Server className="h-5 w-5 text-accent" aria-hidden /><p className="mt-3 font-medium">Local models</p><p className="mt-1 text-sm text-muted">The language model runs in Ollama on your hardware. No external AI API key is required.</p></li>
            <li><Lock className="h-5 w-5 text-accent" aria-hidden /><p className="mt-3 font-medium">Protected documents</p><p className="mt-1 text-sm text-muted">Manuals are served only to signed-in users, never as public files.</p></li>
            <li><ShieldCheck className="h-5 w-5 text-accent" aria-hidden /><p className="mt-3 font-medium">Audited access</p><p className="mt-1 text-sm text-muted">Role-based permissions enforced by the server and an append-only audit log.</p></li>
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-[1440px] px-6 py-20 text-center md:py-28">
        <h2 className="mx-auto max-w-3xl text-3xl font-medium md:text-5xl">Bring manuals, history and maintenance trends into one console.</h2>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/register" className="inline-flex h-12 items-center rounded-[4px] bg-accent px-6 font-medium text-white hover:bg-accent-hover">Get Started</Link>
          <WatchDemo className="inline-flex h-12 items-center rounded-[4px] border border-line px-6 font-medium hover:bg-raised" />
        </div>
      </section>
    </>
  );
}
