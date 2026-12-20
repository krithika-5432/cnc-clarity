"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Play, X } from "lucide-react";
import { useState } from "react";

// One-minute walkthrough of the signed-in console, recorded from the real running stack with
// scripts/record-demo.mjs and cut with scripts/edit-demo.py (LLM wait shortened, footage sped up 1.3x).
export function WatchDemo({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className={className}>
        <Play className="mr-2 h-4 w-4" aria-hidden /> Watch Demo
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-5xl -translate-x-1/2 -translate-y-1/2 border border-line bg-surface focus:outline-none"
          aria-describedby="demo-desc"
        >
          <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
            <div>
              <Dialog.Title className="font-medium">CNC Clarity walkthrough</Dialog.Title>
              <p id="demo-desc" className="text-xs text-muted">
                One minute across every console page. Recorded on the running app with synthetic demo data; the wait for the local model is shortened.
              </p>
            </div>
            <Dialog.Close
              aria-label="Close video"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-[4px] text-muted transition-colors duration-150 hover:bg-raised hover:text-fg"
            >
              <X className="h-5 w-5" aria-hidden />
            </Dialog.Close>
          </div>
          {open && (
            <video
              className="block aspect-video w-full bg-black"
              src="/videos/cnc-clarity-demo.mp4"
              poster="/videos/cnc-clarity-demo-poster.jpg"
              controls
              autoPlay
              playsInline
              preload="metadata"
            >
              Your browser cannot play this video.
            </video>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
