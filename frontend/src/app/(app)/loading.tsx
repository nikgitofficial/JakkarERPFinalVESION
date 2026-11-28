import { PageSkeleton } from "@/components/ui";

/** Shown by Next.js while a page of the app is loading, so every link click gets instant feedback. */
export default function Loading() {
  return <PageSkeleton />;
}
