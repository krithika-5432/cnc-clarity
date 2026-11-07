"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { FlaskConical, Menu } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button, ErrorState, LoadingState } from "@/components/ui";
import { useDataStatus, useMe, useSystemStatus } from "@/hooks/queries";
import { ApiError, sendJson } from "@/lib/api";
import { fmtNumber } from "@/lib/utils";

import { CommandPalette } from "./command-palette";
import { breadcrumb } from "./nav";
import { ReadinessIndicator } from "./readiness";
import { Sidebar } from "./sidebar";

export function DemoDataBanner() {
  const d = useDataStatus();
  if (!d.data || d.data.synthetic_records === 0) return null;
  return (
    <div role="note" className="flex items-center gap-2 border-b border-medium/40 bg-medium/10 px-6 py-2 text-xs text-medium">
      <FlaskConical className="h-3.5 w-3.5" aria-hidden />
      <span className="font-mono-label">Demo data</span>
      <span className="text-fg/80">
        {fmtNumber(d.data.synthetic_records)} synthetic fault records are present for testing. They are not real factory events.
      </span>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const status = useSystemStatus();
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (me.data) {
      setCollapsed(Boolean((me.data.preferences as { sidebar_collapsed?: boolean } | undefined)?.sidebar_collapsed));
      const theme = (me.data.preferences as { theme?: string } | undefined)?.theme ?? "dark";
      document.documentElement.dataset.theme = theme;
    }
  }, [me.data]);

  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [me.error, pathname, router]);

  const toggle = async () => {
    const next = !collapsed;
    setCollapsed(next);
    if (me.data) {
      // Remember collapsed state per user (persisted through the API).
      const prefs = { theme: "dark", notify_critical: true, notify_weekly_summary: false, ...(me.data.preferences as object), sidebar_collapsed: next };
      try {
        await sendJson("PUT", "/auth/me/preferences", prefs);
        qc.invalidateQueries({ queryKey: ["me"] });
      } catch {
        /* non-critical */
      }
    }
  };

  const signOut = async () => {
    try {
      await sendJson("POST", "/auth/logout");
    } finally {
      qc.clear();
      router.replace("/login");
    }
  };

  if (me.isLoading) return <div className="p-10"><LoadingState label="Loading your workspace" rows={4} /></div>;
  if (me.isError || !me.data) {
    return (
      <div className="p-10">
        {me.error instanceof ApiError && me.error.status === 401 ? <LoadingState label="Redirecting to sign in" /> : <ErrorState error={me.error} onRetry={() => me.refetch()} title="Cannot load your session" />}
      </div>
    );
  }
  const crumbs = breadcrumb(pathname);
  const version = status.data?.api_version ?? "0.1.0";

  return (
    <div className="flex h-dvh overflow-hidden">
      <div className="hidden lg:block">
        <Sidebar me={me.data} collapsed={collapsed} onToggle={toggle} onSignOut={signOut} version={version} />
      </div>
      <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 lg:hidden" />
          <Dialog.Content className="fixed inset-y-0 left-0 z-50 lg:hidden" aria-label="Navigation">
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <Dialog.Description className="sr-only">Application navigation menu</Dialog.Description>
            <Sidebar me={me.data} collapsed={false} onSignOut={signOut} onNavigate={() => setMobileOpen(false)} version={version} mobile />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-bg px-4 md:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </Button>
          <nav aria-label="Breadcrumb" className="hidden min-w-0 sm:block">
            <ol className="flex items-center gap-2 text-sm text-muted">
              {crumbs.map((c, i) => (
                <li key={c} className="flex items-center gap-2">
                  {i > 0 && <span aria-hidden>/</span>}
                  <span className={i === crumbs.length - 1 ? "text-fg" : undefined} aria-current={i === crumbs.length - 1 ? "page" : undefined}>{c}</span>
                </li>
              ))}
            </ol>
          </nav>
          <div className="ml-auto flex flex-1 items-center justify-end gap-3">
            <CommandPalette permissions={me.data.permissions} />
            <ReadinessIndicator />
            <span className="hidden text-sm text-muted md:inline" aria-label="Signed in user">{me.data.full_name}</span>
          </div>
        </header>
        <DemoDataBanner />
        <main id="main" className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1440px] px-4 py-6 md:px-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
