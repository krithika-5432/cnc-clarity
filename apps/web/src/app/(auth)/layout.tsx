import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <main id="main" className="flex flex-col px-6 py-8 sm:px-12">
        <Link href="/" className="flex items-center gap-2" aria-label="CNC Clarity home">
          <span className="grid h-7 w-7 place-items-center border border-accent font-mono text-xs text-accent">CC</span>
          <span className="font-medium tracking-tight">CNC Clarity</span>
        </Link>
        <div className="flex flex-1 items-center">
          <div className="mx-auto w-full max-w-sm py-10">{children}</div>
        </div>
      </main>
      <aside className="relative hidden overflow-hidden border-l border-line bg-[#171516] lg:block" aria-hidden>
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:48px_48px]" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#1f1d1e] via-[#1f1d1e]/70 to-transparent" />
        <div className="absolute inset-x-12 bottom-12">
          <p className="font-mono-label text-accent">CNC fault intelligence</p>
          <p className="mt-4 max-w-md text-3xl font-medium leading-tight">Manual evidence, machine history and maintenance trends in one console.</p>
        </div>
      </aside>
    </div>
  );
}
