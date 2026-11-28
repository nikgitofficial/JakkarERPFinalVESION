"use client";
import { useParams } from "next/navigation";
import { ReconciliationSheet } from "@/components/ReconciliationSheet";

export default function ReconcileTrip() {
  const { tripId } = useParams<{ tripId: string }>();
  return <ReconciliationSheet tripId={tripId} />;
}
