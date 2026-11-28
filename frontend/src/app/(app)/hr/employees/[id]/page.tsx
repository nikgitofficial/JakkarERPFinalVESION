"use client";
import { useParams } from "next/navigation";
import { EmployeeWorkspace } from "@/components/EmployeeWorkspace";
export default function EmployeePage() { const { id } = useParams<{ id: string }>(); return <EmployeeWorkspace id={id} />; }
