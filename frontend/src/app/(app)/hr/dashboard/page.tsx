"use client";
import Link from "next/link";
import { ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { day } from "@/lib/dates";
import { EMPLOYMENT } from "@/lib/hr";
import { peso } from "@/lib/units";

interface Summary {
  headcount: number; separated: number; monthlyPayroll: number; byDepartment: { name: string; n: number }[]; byStatus: { name: string; n: number }[];
  birthdays: { id: string; name: string; date: string; in_days: number }[]; dueRegularization: { id: string; name: string; due: string }[];
  newHires: { id: string; name: string; date: string }[]; missingIds: { id: string; name: string; missing: string[] }[];
}
const Stat = ({ label, value }: { label: string; value: React.ReactNode }) => <div className="panel p-5"><div className="text-sm text-ink-soft">{label}</div><div className="mt-1 text-2xl font-bold tabular-nums">{value}</div></div>;
const Card = ({ title, children, empty }: { title: string; children: React.ReactNode; empty?: boolean }) => (
  <section className="panel p-5"><h2 className="font-bold">{title}</h2>{empty ? <p className="mt-2 text-sm text-ink-soft">Nothing to show.</p> : <ul className="mt-2 divide-y divide-line text-sm">{children}</ul>}</section>);
const Who = ({ id, name }: { id: string; name: string }) => <Link href={`/hr/employees/${id}`} className="font-bold text-teal-700 hover:underline">{name}</Link>;

export default function HrDashboard() {
  const { data, loading, error } = useApi<Summary>("/hr/summary");
  if (loading && !data) return <Skeleton />;
  if (!data) return <ErrorNote message={error ?? "Could not load"} />;
  return (
    <>
      <PageHeader title="HR dashboard" subtitle="Headcount and what needs attention in the next 30 days." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Active employees" value={data.headcount} /><Stat label="Separated" value={data.separated} />
        <Stat label="Monthly basic payroll" value={peso(data.monthlyPayroll)} /><Stat label="Half-month basic payroll" value={peso(data.monthlyPayroll / 2)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Headcount by department" empty={!data.byDepartment.length}>{data.byDepartment.map((d) => <li key={d.name} className="flex justify-between py-2"><span>{d.name}</span><b className="tabular-nums">{d.n}</b></li>)}</Card>
        <Card title="By employment type" empty={!data.byStatus.length}>{data.byStatus.map((d) => <li key={d.name} className="flex justify-between py-2"><span>{EMPLOYMENT[d.name as keyof typeof EMPLOYMENT] ?? d.name}</span><b className="tabular-nums">{d.n}</b></li>)}</Card>
        <Card title="Birthdays in the next 30 days" empty={!data.birthdays.length}>{data.birthdays.map((b) => <li key={b.id} className="flex justify-between py-2"><Who {...b} /><span className="text-ink-soft">{b.in_days === 0 ? "Today" : `in ${b.in_days} day${b.in_days > 1 ? "s" : ""}`} · {new Date(`${b.date}T00:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}</span></li>)}</Card>
        <Card title="Probationary: regularization due" empty={!data.dueRegularization.length}>{data.dueRegularization.map((b) => <li key={b.id} className="flex justify-between py-2"><Who {...b} /><span className="text-ink-soft">{day(b.due)}</span></li>)}</Card>
        <Card title="New hires (30 days)" empty={!data.newHires.length}>{data.newHires.map((b) => <li key={b.id} className="flex justify-between py-2"><Who {...b} /><span className="text-ink-soft">{day(b.date)}</span></li>)}</Card>
        <Card title="Missing government numbers" empty={!data.missingIds.length}>{data.missingIds.slice(0, 12).map((b) => <li key={b.id} className="flex justify-between py-2"><Who {...b} /><span className="text-ink-soft">{b.missing.join(", ")}</span></li>)}</Card>
      </div>
    </>
  );
}
