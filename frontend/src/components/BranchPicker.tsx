"use client";
import { Building2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useApi } from "@/lib/api";

const KEY = "jakkar_branch";
interface Branch { id: string; code: string; name: string }

/** Branch switcher in the top bar. For now it only labels the session; data is not split by branch yet. */
export function BranchPicker() {
  const { data } = useApi<{ items: Branch[] }>("/setup/branches");
  const [code, setCode] = useState("");
  const branches = (data?.items ?? []).filter((b: any) => b.is_active !== false);
  useEffect(() => { try { setCode(localStorage.getItem(KEY) ?? ""); } catch { /* storage blocked */ } }, []);
  if (!branches.length) return null;
  const current = branches.find((b) => b.code === code) ?? branches[0];
  return (
    <label className="hidden items-center gap-2 rounded-full bg-navy px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-white md:flex">
      <Building2 className="h-4 w-4" aria-hidden />
      <span className="sr-only">Branch</span>
      <select value={current.code} aria-label="Branch" className="cursor-pointer bg-transparent uppercase outline-none"
        onChange={(e) => { setCode(e.target.value); try { localStorage.setItem(KEY, e.target.value); } catch { /* ignore */ } }}>
        {branches.map((b) => <option key={b.id} value={b.code} className="text-ink">{b.name}</option>)}
      </select>
    </label>
  );
}
