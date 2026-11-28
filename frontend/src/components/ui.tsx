"use client";
import clsx from "clsx";
import { Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/Logo";
import { Packaging, breakdown, nf } from "@/lib/units";

export function Button({ variant = "primary", loading, className, children, onClick, ...p }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger"; loading?: boolean }) {
  // If the click handler is async, the button spins and ignores extra clicks until it finishes: no handler has to remember to do it.
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const spinning = loading || busy;
  return (
    <button
      {...p}
      aria-busy={spinning || undefined}
      onClick={onClick && (async (e) => {
        if (busy) return;
        const r = (onClick as (e: React.MouseEvent<HTMLButtonElement>) => unknown)(e);
        if (r instanceof Promise) {
          setBusy(true);
          try { await r; } finally { if (alive.current) setBusy(false); }
        }
      })}
      disabled={p.disabled || spinning}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-teal text-white hover:bg-teal-700",
        variant === "ghost" && "border border-line bg-white text-ink hover:bg-paper",
        variant === "danger" && "border-2 border-red-700 bg-white text-red-700 hover:bg-red-50", // outlined, so it never looks like the solid red primary button
        className,
      )}
    >
      {spinning && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

const control = "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-teal";

export function Field({ label, hint, error, children }:
  { label: string; hint?: React.ReactNode; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-bold">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-red-600">{error}</span>
        : hint ? <span className="mt-1 block text-xs text-ink-soft">{hint}</span> : null}
    </label>
  );
}
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={clsx(control, p.className)} />;
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={clsx(control, p.className)} />;

export function Modal({ title, onClose, children, wide }:
  { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy/50 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        className={clsx("max-h-[92vh] w-full overflow-y-auto rounded-2xl bg-white shadow-pop", wide ? "max-w-xl" : "max-w-md")}>
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="font-serif text-xl font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-ink-soft hover:bg-paper"><X className="h-5 w-5" /></button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

export function Badge({ tone = "neutral", children }:
  { tone?: "neutral" | "good" | "warn" | "bad" | "info"; children: React.ReactNode }) {
  return (
    <span className={clsx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold",
      tone === "neutral" && "bg-paper text-ink-soft",
      tone === "good" && "bg-logistics/10 text-logistics",
      tone === "warn" && "bg-van-50 text-van",
      tone === "bad" && "bg-red-50 text-red-600",
      tone === "info" && "bg-warehouse-50 text-warehouse")}>{children}</span>
  );
}

export function PageHeader({ title, subtitle, actions }:
  { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-serif text-3xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 max-w-xl text-sm text-ink-soft">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="font-bold">{title}</p>
      {hint && <p className="mt-1 text-sm text-ink-soft">{hint}</p>}
    </div>
  );
}

export const ErrorNote = ({ message }: { message: string }) =>
  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{message}</div>;

/** The logo, gently pulsing inside a soft ring. Used wherever something is loading. */
export function LogoLoader({ size = "md", label = "Loading" }: { size?: "sm" | "md" | "lg"; label?: string }) {
  const box = size === "lg" ? "h-20 w-20" : size === "sm" ? "h-9 w-9" : "h-14 w-14";
  const mark = size === "lg" ? "h-11" : size === "sm" ? "h-5" : "h-8";
  return (
    <div role="status" aria-label={label} className={clsx("relative grid place-items-center", box)}>
      <span className="absolute inset-0 animate-ping rounded-full bg-brand/15" aria-hidden />
      <span className="absolute inset-0 rounded-full border-2 border-line border-t-brand animate-spin" aria-hidden />
      <LogoMark className={clsx(mark, "animate-pulse rounded-sm")} />
    </div>
  );
}

/** Placeholder rows with the logo on top, shown while a table or panel waits for its data. */
export const Skeleton = ({ rows = 5, logo = true }: { rows?: number; logo?: boolean }) => (
  <div className="space-y-3 p-4" aria-busy="true" aria-live="polite">
    {logo && <div className="flex justify-center pb-1 pt-2"><LogoLoader /></div>}
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="flex items-center gap-3">
        <div className="h-9 flex-1 animate-pulse rounded-md bg-line/50" style={{ animationDelay: `${i * 90}ms`, maxWidth: `${100 - (i % 3) * 8}%` }} />
        <div className="hidden h-9 w-24 animate-pulse rounded-md bg-line/50 sm:block" style={{ animationDelay: `${i * 90 + 45}ms` }} />
      </div>
    ))}
  </div>
);

/** Whole-page placeholder: title, stat cards and a table, with the logo in the middle of the table. */
export function PageSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-6">
      <div className="space-y-2">
        <div className="h-8 w-56 animate-pulse rounded-md bg-line/70" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded-md bg-line/50" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="panel space-y-3 p-4">
            <div className="h-3 w-20 animate-pulse rounded bg-line/70" style={{ animationDelay: `${i * 100}ms` }} />
            <div className="h-7 w-28 animate-pulse rounded bg-line/50" style={{ animationDelay: `${i * 100}ms` }} />
          </div>
        ))}
      </div>
      <div className="panel"><Skeleton rows={6} /></div>
    </div>
  );
}

/** The signature element: a PCS quantity shown as whole BOX, PACK and loose PCS. */
export function Qty({ pcs, packaging, tone = "ink" }: { pcs: number; packaging: Packaging; tone?: "ink" | "low" | "out" }) {
  const b = breakdown(pcs, packaging);
  const cell = (n: number, u: string) => (
    <span className={clsx("inline-flex items-baseline gap-1 rounded-md px-2 py-0.5",
      n === 0 ? "text-ink-faint" : "bg-paper font-bold text-ink")}>
      <span className="tabular-nums">{nf.format(n)}</span><span className="text-[11px] font-bold text-ink-soft">{u}</span>
    </span>
  );
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1">{cell(b.box, "BOX")}{cell(b.pack, "PACK")}{cell(b.pcs, "PCS")}</div>
      <span className={clsx("text-xs tabular-nums", tone === "ink" && "text-ink-soft", tone === "low" && "font-bold text-van", tone === "out" && "font-bold text-red-600")}>
        {nf.format(pcs)} PCS total
      </span>
    </div>
  );
}

const poTone = { DRAFT: "neutral", SENT: "info", ORDERED: "info", PARTIAL: "warn", RECEIVED: "good", CLOSED: "neutral", CANCELLED: "bad" } as const;
const poLabel = { DRAFT: "RFQ", SENT: "RFQ sent", ORDERED: "Purchase order", PARTIAL: "Partly received", RECEIVED: "Received", CLOSED: "Closed short", CANCELLED: "Cancelled" } as const;
export type PoStatus = keyof typeof poTone;
export const PoBadge = ({ status }: { status: PoStatus }) => <Badge tone={poTone[status]}>{poLabel[status]}</Badge>;

export type BillingStatus = "NOTHING" | "TO_BILL" | "BILLED" | null;
const billTone = { NOTHING: "neutral", TO_BILL: "warn", BILLED: "good" } as const;
const billLabel = { NOTHING: "Nothing to bill", TO_BILL: "Waiting bill", BILLED: "Fully billed" } as const;
export const BillingBadge = ({ status }: { status: BillingStatus }) => status ? <Badge tone={billTone[status]}>{billLabel[status]}</Badge> : <span className="text-ink-faint">—</span>;
