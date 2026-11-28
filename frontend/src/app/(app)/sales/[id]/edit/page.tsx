"use client";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { SoForm, SoInitial } from "@/components/SoForm";
import { ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";

export default function EditBooking() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useApi<{ order: any; lines: any[] }>(`/sales/orders/${id}`);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Skeleton />;
  if (data.order.status !== "DRAFT") return <ErrorNote message="Only draft bookings can be edited." />;
  const so: SoInitial = { ...data.order, lines: data.lines };
  return (
    <>
      <PageHeader title={`Edit ${data.order.so_no}`} />
      <Suspense><SoForm so={so} /></Suspense>
    </>
  );
}
