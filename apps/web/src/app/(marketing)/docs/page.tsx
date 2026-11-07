import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Documentation" };

const SECTIONS = [
  { t: "Install and run", d: "Copy .env.example to .env, run make setup (or scripts/dev.ps1 setup on Windows), pull the Ollama model, seed, ingest and start." },
  { t: "Add manuals", d: "Place manufacturer PDFs in data/manuals/fanuc, data/manuals/siemens and data/manuals/mitsubishi. The folder defines the manufacturer; file names do not matter. Then run make ingest." },
  { t: "Synthetic demo data", d: "make seed loads 36 months of synthetic fault records, all flagged as synthetic. Administrators can purge them from Administration > System once real data is imported." },
  { t: "Roles", d: "Viewer, Operator, Technician, Engineer and Admin. Permissions are enforced by the API; see docs/security/PERMISSIONS.md." },
  { t: "Evidence rules", d: "Manual knowledge, fault history and forecasts are always shown separately. Unsupported questions return: Insufficient information available for this fault." },
];

export default function DocsPage() {
  return (
    <section className="mx-auto max-w-3xl px-6 pb-20 pt-32">
      <p className="font-mono-label text-accent">Documentation</p>
      <h1 className="mt-4 text-4xl font-medium">Getting started with CNC Clarity</h1>
      <p className="mt-4 text-muted">The full documentation lives in the repository README and the docs/ directory. This page summarises the essentials.</p>
      <dl className="mt-10 divide-y divide-line border-y border-line">
        {SECTIONS.map((s) => (
          <div key={s.t} className="py-5"><dt className="font-medium">{s.t}</dt><dd className="mt-1 text-sm text-muted">{s.d}</dd></div>
        ))}
      </dl>
      <Link href="/login" className="mt-10 inline-flex h-11 items-center rounded-[4px] bg-accent px-5 font-medium text-white hover:bg-accent-hover">Sign in to the console</Link>
    </section>
  );
}
