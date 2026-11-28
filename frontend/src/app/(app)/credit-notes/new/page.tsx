"use client";
import Link from "next/link";
import { Suspense } from "react";
import { CreditNoteForm } from "@/components/CreditNoteForm";
import { PageHeader, Skeleton } from "@/components/ui";
import { useAuth } from "@/lib/auth";

function Body() {
  const { can } = useAuth();
  return (
    <>
      <Link href="/credit-notes" className="mb-3 inline-block text-sm font-bold text-teal-700 hover:underline">All credit notes</Link>
      <PageHeader title="New credit note" />
      {can("finance") ? <CreditNoteForm /> : <p className="panel p-6 text-sm text-ink-soft">Only Finance can issue credit notes.</p>}
    </>
  );
}
export default function NewCreditNotePage() {
  return <Suspense fallback={<Skeleton rows={6} />}><Body /></Suspense>;
}
