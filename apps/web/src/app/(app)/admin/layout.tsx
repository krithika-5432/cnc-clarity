"use client";

import { ShieldAlert } from "lucide-react";
import { usePathname } from "next/navigation";

import { LoadingState } from "@/components/ui";
import { ADMIN_NAV } from "@/components/shell/nav";
import { useMe } from "@/hooks/queries";

/** Client-side guard for presentation only; every admin endpoint is authorised by the API (403). */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const pathname = usePathname();
  if (me.isLoading) return <LoadingState />;
  const item = ADMIN_NAV.find((n) => pathname.startsWith(n.href));
  const allowed = !!me.data && (!item?.permission || me.data.permissions.includes(item.permission)) && me.data.role === "admin";
  if (!allowed) {
    return (
      <div role="alert" className="mx-auto mt-16 max-w-md border border-line bg-surface p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-critical" aria-hidden />
        <p className="font-mono-label mt-4 text-muted">Error 403</p>
        <h1 className="mt-2 text-[22px] font-medium">Access denied</h1>
        <p className="mt-2 text-sm text-muted">Administration pages require the administrator role. Your role is {me.data?.role ?? "unknown"}.</p>
      </div>
    );
  }
  return <>{children}</>;
}
