"use client";
import { Suspense } from "react";
import { SoForm } from "@/components/SoForm";
import { PageHeader } from "@/components/ui";

export default function NewBooking() {
  return (
    <>
      <PageHeader title="New booking" subtitle="Enter what the customer wants in the unit they buy. Prices come from their price level." />
      <Suspense><SoForm /></Suspense>
    </>
  );
}
