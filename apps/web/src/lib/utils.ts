import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function fmtDate(value: string | null | undefined, withTime = false): string {
  if (!value) return "Not available";
  const d = new Date(value);
  return d.toLocaleString("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export function fmtMinutes(value: number | null | undefined): string {
  if (value === null || value === undefined) return "Not available";
  if (value < 60) return `${Math.round(value)} min`;
  const h = Math.floor(value / 60);
  const m = Math.round(value % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function fmtNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return "Not available";
  return value.toLocaleString("en-GB");
}

export function age(value: string): string {
  const ms = Date.now() - new Date(value).getTime();
  const h = Math.floor(ms / 3_600_000);
  if (h < 1) return "under 1 h";
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** Only allow internal, allowlisted redirect targets after sign-in (no open redirects). */
const ALLOWED_PREFIXES = ["/home", "/insights", "/diagnose", "/assistant", "/forecasting", "/history", "/manuals",
  "/settings", "/admin"];

export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/home";
  try {
    const url = new URL(next, "http://internal.invalid");
    if (url.origin !== "http://internal.invalid") return "/home";
    return ALLOWED_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`))
      ? url.pathname + url.search
      : "/home";
  } catch {
    return "/home";
  }
}
