"use client";
import { useEffect, useState } from "react";
import { usePending } from "@/lib/api";
import { LogoLoader } from "@/components/ui";

/** Never flashes for fast requests: waits a moment, then shows a red bar for loads and a "Working…" pill for saves. */
export function ActivityBar() {
  const { reads, writes } = usePending();
  const busy = reads + writes > 0;
  const [showBar, setShowBar] = useState(false);
  const [showPill, setShowPill] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShowBar(busy), busy ? 150 : 0); return () => clearTimeout(t); }, [busy]);
  useEffect(() => { const t = setTimeout(() => setShowPill(writes > 0), writes > 0 ? 250 : 0); return () => clearTimeout(t); }, [writes]);
  return (
    <>
      <div aria-hidden className={`pointer-events-none fixed inset-x-0 top-0 z-[70] h-1 overflow-hidden transition-opacity duration-200 ${showBar ? "opacity-100" : "opacity-0"}`}>
        <div className="activity-bar h-full w-1/3 bg-brand" />
      </div>
      {showPill && (
        <div role="status" aria-live="polite" className="fixed left-1/2 top-3 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-full border border-line bg-white py-1.5 pl-2 pr-4 text-sm font-bold text-ink shadow-panel">
          <LogoLoader size="sm" label="Working" />Working…
        </div>
      )}
    </>
  );
}
