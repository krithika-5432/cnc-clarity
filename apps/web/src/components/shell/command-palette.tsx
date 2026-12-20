"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { getJson } from "@/lib/api";
import { cn } from "@/lib/utils";

import { ALL_PAGES } from "./nav";

interface SearchResult {
  machines: { id: string; machine_code: string; machine_name: string; controller_brand: string }[];
  alarm_codes: { alarm_code: string; controller_brand: string; occurrences: number }[];
  incidents: { id: string; incident_number: number; alarm_code: string }[];
}

interface Item { group: string; label: string; hint?: string; href: string }

export function CommandPalette({ permissions }: { permissions: string[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const term = q.trim();
  const search = useQuery({
    queryKey: ["palette", term],
    queryFn: () => getJson<SearchResult>("/search", { q: term }),
    enabled: open && term.length >= 1,
    staleTime: 30_000,
  });

  const items: Item[] = useMemo(() => {
    const pages = ALL_PAGES.filter((p) => !("permission" in p) || !p.permission || permissions.includes(p.permission))
      .filter((p) => !term || p.label.toLowerCase().includes(term.toLowerCase()))
      .map((p) => ({ group: "Pages", label: p.label, href: p.href }));
    const r = search.data;
    if (!r || !term) return pages;
    return [
      ...pages,
      ...r.machines.map((m) => ({ group: "Machines", label: `${m.machine_code} - ${m.machine_name}`, hint: m.controller_brand, href: `/history?machine_id=${m.id}` })),
      ...r.alarm_codes.map((a) => ({ group: "Alarm codes", label: a.alarm_code, hint: `${a.controller_brand} · ${a.occurrences} records`, href: `/history?alarm_code=${encodeURIComponent(a.alarm_code)}&controller_brand=${a.controller_brand}` })),
      ...r.incidents.map((i) => ({ group: "Incidents", label: `#${i.incident_number}`, hint: i.alarm_code, href: `/history?incident=${i.id}` })),
    ];
  }, [term, search.data, permissions]);

  const go = (item: Item | undefined) => {
    if (!item) return;
    setOpen(false);
    setQ("");
    router.push(item.href);
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="flex h-8 w-full max-w-xs items-center gap-2 rounded-[4px] border border-line px-3 text-xs text-muted hover:text-fg" aria-label="Open command palette (Ctrl+K)">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden md:inline">Search pages, machines, alarms</span>
          <kbd className="ml-auto hidden font-mono text-[10px] md:inline">Ctrl K</kbd>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <Dialog.Content className="fixed left-1/2 top-[14vh] z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 border border-line bg-surface focus:outline-none">
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Dialog.Description className="sr-only">Search application pages, registered machines, alarm codes and incident numbers.</Dialog.Description>
          <div className="flex items-center gap-2 border-b border-line px-4">
            <Search className="h-4 w-4 text-muted" aria-hidden />
            <input
              autoFocus
              value={q}
              onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                if (e.key === "Enter") go(items[active]);
              }}
              placeholder="Type a page, machine code, alarm code or incident number"
              className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted"
              role="combobox"
              aria-expanded
              aria-controls="palette-results"
              aria-activedescendant={items[active] ? `palette-${active}` : undefined}
            />
          </div>
          <ul id="palette-results" role="listbox" className="max-h-80 overflow-y-auto py-2">
            {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">{search.isLoading ? "Searching" : "No matches"}</li>}
            {items.map((it, idx) => (
              <li
                key={`${it.group}-${it.href}-${idx}`}
                id={`palette-${idx}`}
                role="option"
                aria-selected={idx === active}
                onMouseEnter={() => setActive(idx)}
                onClick={() => go(it)}
                className={cn("flex cursor-pointer items-center justify-between gap-3 px-4 py-2 text-sm", idx === active && "bg-raised")}
              >
                <span><span className="font-mono-label mr-3 text-muted">{it.group}</span>{it.label}</span>
                {it.hint && <span className="text-xs text-muted">{it.hint}</span>}
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
