"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ReturnForm, ReturnMode } from "@/components/ReturnForm";
import { PageHeader, Skeleton } from "@/components/ui";
import { useAuth } from "@/lib/auth";

const titles: Record<ReturnMode, string> = { truck: "Goods back on the truck", customer: "Customer return", "write-off": "Write off stock" };

function Body() {
  const sp = useSearchParams();
  const { can } = useAuth();
  const k = sp.get("kind");
  const mode: ReturnMode = k === "customer" ? "customer" : k === "write-off" ? "write-off" : "truck";
  const allowed = mode === "write-off" ? can("warehouse", "management") : can("warehouse", "logistics");
  return (
    <>
      <Link href="/returns" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All returns</Link>
      <PageHeader title={titles[mode]} />
      {allowed ? <ReturnForm key={mode} mode={mode} />
        : <p className="panel p-6 text-sm text-ink-soft">Your role can't record this. Ask the warehouse{mode === "write-off" ? " or management" : " or logistics"} team.</p>}
    </>
  );
}

export default function NewReturnPage() {
  return <Suspense fallback={<Skeleton rows={6} />}><Body /></Suspense>;
}
