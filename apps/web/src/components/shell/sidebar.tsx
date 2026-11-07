"use client";

import { LogOut, PanelLeftClose, PanelLeftOpen, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { Tip } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { Me } from "@/types/api";

import { visibleAdminNav, WORKSPACE_NAV, type NavItem } from "./nav";

function NavLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={cn(
        "relative flex h-9 items-center gap-3 px-3 text-sm transition-colors duration-150",
        active ? "bg-raised text-fg" : "text-muted hover:bg-raised/60 hover:text-fg",
        collapsed && "justify-center px-0",
      )}
    >
      {active && <span className="absolute inset-y-1 left-0 w-[2px] bg-accent" aria-hidden />}
      <item.icon className="h-4 w-4 shrink-0" aria-hidden />
      {!collapsed && <span>{item.label}</span>}
    </Link>
  );
  return collapsed ? <Tip label={item.label}>{link}</Tip> : link;
}

export function Sidebar({ me, collapsed, onToggle, onSignOut, onNavigate, version, mobile }: {
  me: Me; collapsed: boolean; onToggle?: () => void; onSignOut: () => void; onNavigate?: () => void; version: string; mobile?: boolean;
}) {
  const admin = visibleAdminNav(me.permissions);
  return (
    <nav aria-label="Main navigation" className={cn("flex h-full flex-col border-r border-line bg-surface", collapsed ? "w-16" : "w-60")}>
      <div className={cn("flex h-16 items-center border-b border-line px-4", collapsed && "justify-center px-0")}>
        <Link href="/home" className="flex items-center gap-2" aria-label="CNC Clarity home">
          <span className="grid h-7 w-7 place-items-center border border-accent font-mono text-xs text-accent">CC</span>
          {!collapsed && <span className="text-[15px] font-medium tracking-tight">CNC Clarity</span>}
        </Link>
      </div>
      <div className="flex-1 overflow-y-auto py-3">
        {!collapsed && <p className="font-mono-label px-4 pb-2 text-muted">Workspace</p>}
        <ul className="space-y-0.5">
          {WORKSPACE_NAV.map((i) => <li key={i.href}><NavLink item={i} collapsed={collapsed} onNavigate={onNavigate} /></li>)}
        </ul>
        {admin.length > 0 && (
          <>
            {!collapsed ? <p className="font-mono-label px-4 pb-2 pt-5 text-muted">Administration</p> : <div className="my-3 border-t border-line" />}
            <ul className="space-y-0.5">
              {admin.map((i) => <li key={i.href}><NavLink item={i} collapsed={collapsed} onNavigate={onNavigate} /></li>)}
            </ul>
          </>
        )}
      </div>
      <div className="border-t border-line py-2">
        <NavLink item={{ href: "/settings", label: "Settings", icon: Settings }} collapsed={collapsed} onNavigate={onNavigate} />
        <button
          type="button"
          onClick={onSignOut}
          className={cn("flex h-9 w-full items-center gap-3 px-3 text-sm text-muted transition-colors duration-150 hover:bg-raised/60 hover:text-fg", collapsed && "justify-center px-0")}
          aria-label="Sign out"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          {!collapsed && "Sign Out"}
        </button>
        {!collapsed && (
          <div className="mt-2 px-4">
            <p className="truncate text-sm">{me.full_name}</p>
            <p className="truncate text-xs capitalize text-muted">{me.role}</p>
            <p className="font-mono-label mt-2 text-muted">v{version}</p>
          </div>
        )}
        {!mobile && onToggle && (
          <button
            type="button"
            onClick={onToggle}
            className="mt-2 flex h-9 w-full items-center justify-center text-muted hover:text-fg"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>
    </nav>
  );
}
