import Link from "next/link";

const NAV = [
  { href: "/#product", label: "Product" },
  { href: "/#how-it-works", label: "How It Works" },
  { href: "/#manuals", label: "Manuals" },
  { href: "/#security", label: "Security" },
  { href: "/docs", label: "Docs" },
];

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="fixed inset-x-0 top-0 z-30 h-16 border-b border-white/10 bg-[#1f1d1e]/80 backdrop-blur-sm">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-6">
          <Link href="/" className="flex items-center gap-2" aria-label="CNC Clarity home">
            <span className="grid h-7 w-7 place-items-center border border-accent font-mono text-xs text-accent">CC</span>
            <span className="font-medium tracking-tight">CNC Clarity</span>
          </Link>
          <nav aria-label="Primary" className="flex items-center gap-1 text-sm">
            <ul className="hidden items-center gap-1 lg:flex">
              {NAV.map((n) => (
                <li key={n.href}><Link href={n.href} className="px-3 py-2 text-muted transition-colors duration-150 hover:text-fg">{n.label}</Link></li>
              ))}
            </ul>
            <Link href="/login" className="px-3 py-2 text-muted hover:text-fg">Sign In</Link>
            <Link href="/home" className="ml-1 inline-flex h-9 items-center rounded-[4px] bg-accent px-4 font-medium text-white hover:bg-accent-hover">Open Console</Link>
          </nav>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-4 px-6 py-10 text-sm text-muted md:flex-row md:items-center md:justify-between">
          <p>CNC Clarity. Open source under the Apache-2.0 licence.</p>
          <p className="max-w-xl text-xs">FANUC, SINUMERIK and Mitsubishi Electric are trademarks of their respective owners. CNC Clarity is independent and not affiliated with or endorsed by them.</p>
          <nav aria-label="Footer" className="flex gap-4"><Link href="/docs" className="hover:text-fg">Docs</Link><Link href="/login" className="hover:text-fg">Sign In</Link></nav>
        </div>
      </footer>
    </div>
  );
}
