"use client";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PoForm, PoInitial } from "@/components/PoForm";
import { ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";

export default function EditPo() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useApi<{ order: any; lines: any[] }>(`/purchasing/orders/${id}`);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Skeleton />;
  if (data.order.status !== "DRAFT" && data.order.status !== "SENT") return <ErrorNote message="Only RFQs that are not confirmed can be edited." />;
  const po: PoInitial = { ...data.order, lines: data.lines };
  return (
    <>
      <PageHeader title={`Edit RFQ ${data.order.po_no}`} />
      <Suspense><PoForm po={po} /></Suspense>
    </>
  );
}
