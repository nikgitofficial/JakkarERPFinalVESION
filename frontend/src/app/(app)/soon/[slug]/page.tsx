"use client";
import { Hammer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { navGroups, slugify } from "@/lib/nav";

export default function ComingSoon() {
  const { slug } = useParams<{ slug: string }>();
  const found = navGroups.flatMap((g) => g.items.map((i) => ({ group: g.label, label: i.label }))).find((i) => slugify(i.label) === slug);
  const title = found?.label ?? slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return (
    <>
      <PageHeader title={title} subtitle={found ? `${found.group} screen` : undefined} />
      <div className="panel grid place-items-center gap-3 px-6 py-16 text-center">
        <Hammer className="h-10 w-10 text-van" aria-hidden />
        <h2 className="font-serif text-2xl font-bold">Coming soon</h2>
        <p className="max-w-md text-sm text-ink-soft">This screen is part of the menu but isn&apos;t built yet. It&apos;ll be added in a later round.</p>
        <Link href="/dashboard" className="text-sm font-bold text-teal-700 hover:underline">Back to the dashboard</Link>
      </div>
    </>
  );
}
