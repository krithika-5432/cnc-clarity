import {
  Activity,
  BookOpen,
  ClipboardList,
  FileClock,
  Gauge,
  History,
  House,
  MessageSquareText,
  ScanSearch,
  ServerCog,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  permission?: string;
}

export const WORKSPACE_NAV: NavItem[] = [
  { href: "/home", label: "Home", icon: House },
  { href: "/insights", label: "Plant Insights", icon: Gauge },
  { href: "/diagnose", label: "Diagnose", icon: ScanSearch },
  { href: "/assistant", label: "Assistant", icon: MessageSquareText },
  { href: "/forecasting", label: "Forecasting", icon: TrendingUp },
  { href: "/history", label: "History", icon: History },
  { href: "/manuals", label: "Manuals", icon: BookOpen },
];

export const ADMIN_NAV: NavItem[] = [
  { href: "/admin/users", label: "Users", icon: Users, permission: "users:manage" },
  { href: "/admin/ingestion", label: "Ingestion", icon: FileClock, permission: "ingestion:manage" },
  { href: "/admin/audit", label: "Audit", icon: ClipboardList, permission: "audit:read" },
  { href: "/admin/system", label: "System", icon: ServerCog, permission: "system:read" },
];

export const ALL_PAGES = [...WORKSPACE_NAV, ...ADMIN_NAV, { href: "/settings", label: "Settings", icon: Activity }];

export function visibleAdminNav(permissions: string[] | undefined): NavItem[] {
  return ADMIN_NAV.filter((i) => !i.permission || permissions?.includes(i.permission));
}

export function breadcrumb(pathname: string): string[] {
  const match = [...ALL_PAGES].sort((a, b) => b.href.length - a.href.length).find((p) => pathname.startsWith(p.href));
  if (!match) return ["CNC Clarity"];
  const crumbs = match.href.startsWith("/admin") ? ["Administration", match.label] : ["Workspace", match.label];
  return match.href === "/settings" ? ["Account", "Settings"] : crumbs;
}
