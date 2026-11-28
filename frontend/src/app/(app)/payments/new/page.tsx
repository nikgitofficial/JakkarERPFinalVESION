"use client";
import { Suspense } from "react";
import { PaymentForm } from "@/components/PaymentForm";
import { PageHeader } from "@/components/ui";

export default function NewPayment() {
  return (
    <>
      <PageHeader title="Record payment" subtitle="Enter what the customer paid and apply it to their invoices. The balance updates straight away." />
      <Suspense><PaymentForm /></Suspense>
    </>
  );
}
