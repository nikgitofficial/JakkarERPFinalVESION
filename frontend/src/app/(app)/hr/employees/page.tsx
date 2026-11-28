"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { day } from "@/lib/dates";
import { EMPLOYMENT, Employee, statusTone } from "@/lib/hr";
import { peso } from "@/lib/units";

export default function EmployeesPage() {
  const { can } = useAuth();
  const [q, setQ] = useState(""); const [status, setStatus] = useState("ACTIVE"); const [dept, setDept] = useState(""); const [emp, setEmp] = useState("");
  const depts = useApi<{ items: { id: string; name: string }[] }>("/setup/department");
  const params = new URLSearchParams(); if (q.trim()) params.set("q", q.trim()); if (status) params.set("status", status); if (dept) params.set("departmentId", dept); if (emp) params.set("employmentStatus", emp);
  const { data, loading, error } = useApi<{ items: Employee[] }>(`/hr/employees?${params}`);
  return (
    <>
      <PageHeader title="Employees" subtitle="The 201 file of every employee: personal details, government numbers, job and pay."
        actions={can("hr") && <Link href="/hr/new-employee"><Button><Plus className="h-4 w-4" />Add employee</Button></Link>} />
      {error && <div className="mb-4"><ErrorNote message={error} /></div>}
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-xs" aria-label="Search employees" placeholder="Search name, employee no. or TIN" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="max-w-[11rem]" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="ACTIVE">Active</option><option value="INACTIVE">Separated</option><option value="">All</option></Select>
        <Select className="max-w-[13rem]" aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{depts.data?.items.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
        <Select className="max-w-[13rem]" aria-label="Employment status" value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">All employment types</option>{Object.entries(EMPLOYMENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </div>
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No employees found" /> : (
          <table className="w-full min-w-[860px]">
            <thead className="border-b border-line"><tr><th className="th">Employee</th><th className="th">Department / position</th><th className="th">Type</th><th className="th">Hired</th><th className="th text-right">Monthly</th><th className="th text-right">Half month</th><th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((e) => (
                <tr key={e.id} className="hover:bg-paper/60">
                  <td className="td"><Link href={`/hr/employees/${e.id}`} className="font-bold text-teal-700 hover:underline">{e.full_name}</Link><div className="text-xs text-ink-soft">{e.employee_no} · {e.age} yrs</div></td>
                  <td className="td text-sm">{e.department_name ?? "—"}<div className="text-xs text-ink-soft">{e.position_name ?? "—"}</div></td>
                  <td className="td text-sm">{EMPLOYMENT[e.employment_status]}</td>
                  <td className="td text-sm">{day(e.date_hired)}</td>
                  <td className="td text-right tabular-nums">{peso(e.monthly_salary)}</td>
                  <td className="td text-right tabular-nums">{peso(e.semi_monthly_salary)}</td>
                  <td className="td"><Badge tone={statusTone(e.status)}>{e.status === "ACTIVE" ? "Active" : e.status.replace("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
