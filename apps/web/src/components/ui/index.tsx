"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { AlertTriangle, Inbox, Loader2, RotateCw, X } from "lucide-react";
import * as React from "react";

import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ Button */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[4px] text-sm font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
  {
    variants: {
      variant: {
        primary: "bg-accent text-white hover:bg-accent-hover",
        secondary: "border border-line bg-raised text-fg hover:bg-surface",
        ghost: "text-muted hover:bg-raised hover:text-fg",
        danger: "border border-critical/50 text-critical hover:bg-critical/10",
        link: "text-accent underline-offset-4 hover:underline px-0",
      },
      size: { sm: "h-8 px-3", md: "h-10 px-4", lg: "h-12 px-6 text-base", icon: "h-9 w-9" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...props}>
        {asChild ? children : (
          <>
            {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";

/* ------------------------------------------------------------------ Form controls */
const fieldBase =
  "w-full rounded-[4px] border border-line bg-bg px-3 text-sm text-fg placeholder:text-muted/70 transition-colors duration-150 focus:border-accent focus:outline-none disabled:opacity-60 aria-[invalid=true]:border-critical";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(fieldBase, "h-10", className)} {...props} />,
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => <textarea ref={ref} className={cn(fieldBase, "min-h-24 py-2", className)} {...props} />,
);
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select ref={ref} className={cn(fieldBase, "h-10 pr-8", className)} {...props}>
      {children}
    </select>
  ),
);
Select.displayName = "Select";

export function Field({ label, htmlFor, error, hint, children, className }: {
  label: string; htmlFor: string; error?: string; hint?: string; children: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-sm text-fg">{label}</label>
      {children}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && <p className="text-xs text-critical" role="alert">{error}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Layout */
export function Panel({ title, actions, children, className, bodyClassName, id }: {
  title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; bodyClassName?: string; id?: string;
}) {
  return (
    <section className={cn("border border-line bg-surface", className)} aria-labelledby={title && id ? `${id}-title` : undefined}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          {title && <h2 id={id ? `${id}-title` : undefined} className="text-[18px] font-medium leading-tight">{title}</h2>}
          {actions}
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: {
  title: string; description?: React.ReactNode; actions?: React.ReactNode; eyebrow?: string;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
      <div>
        {eyebrow && <p className="font-mono-label mb-1 text-muted">{eyebrow}</p>}
        <h1 className="text-[28px] font-medium leading-tight">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="border border-line bg-surface p-4">
      <p className="font-mono-label text-muted">{label}</p>
      <p className="mt-2 text-2xl font-medium">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Chips */
const SEVERITY_STYLE: Record<string, string> = {
  critical: "border-critical/50 bg-critical/10 text-critical",
  high: "border-high/50 bg-high/10 text-high",
  medium: "border-medium/50 bg-medium/10 text-medium",
  low: "border-low/50 bg-low/10 text-low",
};

export function SeverityChip({ severity }: { severity: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs capitalize", SEVERITY_STYLE[severity])}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
      {severity}
    </span>
  );
}

export function Chip({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "accent"; className?: string }) {
  const tones = {
    neutral: "border-line text-muted",
    ok: "border-low/50 text-low",
    warn: "border-high/50 text-high",
    bad: "border-critical/50 text-critical",
    accent: "border-accent/60 text-accent",
  };
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs", tones[tone], className)}>{children}</span>;
}

export function StatusChip({ status }: { status: string }) {
  const tone = status === "resolved" || status === "indexed" || status === "succeeded" ? "ok"
    : status === "open" || status === "failed" || status === "not_resolved" ? "bad"
      : status === "in_progress" || status === "processing" || status === "running" || status === "queued" ? "warn" : "neutral";
  return <Chip tone={tone} className="capitalize">{status.replaceAll("_", " ")}</Chip>;
}

export function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("font-mono text-[13px]", className)}>{children}</span>;
}

/* ------------------------------------------------------------------ Data states */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse bg-raised", className)} aria-hidden />;
}

export function LoadingState({ label = "Loading", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="space-y-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <Inbox className="h-6 w-6 text-muted" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-md text-sm text-muted">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = "Could not load data" }: { error: unknown; onRetry?: () => void; title?: string }) {
  const message = error instanceof ApiError ? error.message : "Unexpected error.";
  return (
    <div role="alert" className="flex flex-col items-start gap-3 border border-critical/40 bg-critical/5 p-4">
      <div className="flex items-center gap-2 text-sm font-medium text-critical">
        <AlertTriangle className="h-4 w-4" aria-hidden /> {title}
      </div>
      <p className="text-sm text-muted">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RotateCw className="h-3.5 w-3.5" aria-hidden /> Retry
        </Button>
      )}
    </div>
  );
}

export function Notice({ tone = "neutral", title, children }: { tone?: "neutral" | "warn" | "bad" | "ok"; title?: string; children: React.ReactNode }) {
  const tones = { neutral: "border-line bg-raised", warn: "border-high/40 bg-high/5", bad: "border-critical/40 bg-critical/5", ok: "border-low/40 bg-low/5" };
  return (
    <div className={cn("border p-3 text-sm", tones[tone])} role={tone === "bad" ? "alert" : undefined}>
      {title && <p className="mb-1 font-medium">{title}</p>}
      <div className="text-muted">{children}</div>
    </div>
  );
}

/** Wraps a TanStack query result with the four required states. */
export function QueryState<T>({ query, empty, emptyTitle = "No records", emptyDescription, children, loadingRows }: {
  query: { data: T | undefined; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  empty?: (d: T) => boolean; emptyTitle?: string; emptyDescription?: string; children: (d: T) => React.ReactNode; loadingRows?: number;
}) {
  if (query.isLoading) return <LoadingState rows={loadingRows} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  if (query.data === undefined) return null;
  if (empty?.(query.data)) return <EmptyState title={emptyTitle} description={emptyDescription} />;
  return <>{children(query.data)}</>;
}

/* ------------------------------------------------------------------ Drawer / Dialog */
export function Drawer({ open, onOpenChange, title, description, children, width = "max-w-xl" }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: React.ReactNode; width?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <DialogPrimitive.Content className={cn("fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-surface shadow-none focus:outline-none", width)}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div>
              <DialogPrimitive.Title className="text-[18px] font-medium">{title}</DialogPrimitive.Title>
              {description ? <DialogPrimitive.Description className="text-sm text-muted">{description}</DialogPrimitive.Description>
                : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close panel"><X className="h-4 w-4" /></Button>
            </DialogPrimitive.Close>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Modal({ open, onOpenChange, title, description, children }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[12vh] z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 border border-line bg-surface p-5 focus:outline-none">
          <DialogPrimitive.Title className="text-[18px] font-medium">{title}</DialogPrimitive.Title>
          {description ? <DialogPrimitive.Description className="mt-1 text-sm text-muted">{description}</DialogPrimitive.Description>
            : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
          <div className="mt-4">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/* ------------------------------------------------------------------ Tabs / Tooltip */
export const Tabs = TabsPrimitive.Root;
export function TabsList({ children }: { children: React.ReactNode }) {
  return <TabsPrimitive.List className="mb-4 flex gap-1 border-b border-line">{children}</TabsPrimitive.List>;
}
export function TabsTrigger({ value, children }: { value: string; children: React.ReactNode }) {
  return (
    <TabsPrimitive.Trigger value={value} className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted transition-colors duration-150 hover:text-fg data-[state=active]:border-accent data-[state=active]:text-fg">
      {children}
    </TabsPrimitive.Trigger>
  );
}
export const TabsContent = TabsPrimitive.Content;

export function Tip({ label, children, side = "right" }: { label: string; children: React.ReactNode; side?: "right" | "bottom" | "top" | "left" }) {
  return (
    <TooltipPrimitive.Root delayDuration={200}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={6} className="z-50 rounded-[4px] border border-line bg-raised px-2 py-1 text-xs text-fg">
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
export const TooltipProvider = TooltipPrimitive.Provider;

/* ------------------------------------------------------------------ Table */
export function Table({ children, caption }: { children: React.ReactNode; caption?: string }) {
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full border-collapse text-[14px]">
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  );
}
export function Th({ children, className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return <th scope="col" className={cn("border-b border-line px-3 py-2 text-left font-mono-label font-normal text-muted", className)} {...props}>{children}</th>;
}
export function Td({ children, className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("border-b border-line px-3 py-2.5 align-top", className)} {...props}>{children}</td>;
}
