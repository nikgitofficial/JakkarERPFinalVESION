"use client";
import { Suspense } from "react";
import { PoForm } from "@/components/PoForm";
import { PageHeader } from "@/components/ui";

export default function NewPo() {
  return (
    <>
      <PageHeader title="New purchase order" subtitle="Record the quantity, unit and price agreed with the supplier so Receiving knows what to expect." />
      <Suspense><PoForm /></Suspense>
    </>
  );
}
