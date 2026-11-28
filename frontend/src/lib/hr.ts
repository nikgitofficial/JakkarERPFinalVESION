export const EMPLOYMENT = { PROBATIONARY: "Probationary", REGULAR: "Regular", CONTRACTUAL: "Contractual", PROJECT: "Project-based", SEASONAL: "Seasonal", CASUAL: "Casual", PART_TIME: "Part-time" } as const;
export const SEPARATION = { RESIGNED: "Resigned", TERMINATED: "Terminated", RETIRED: "Retired", END_OF_CONTRACT: "End of contract" } as const;
export const CIVIL = { SINGLE: "Single", MARRIED: "Married", WIDOWED: "Widowed", SEPARATED: "Separated", ANNULLED: "Annulled" } as const;
export const RELATION = { SIBLING: "Sibling", CHILD: "Child", SPOUSE: "Spouse", PARENT: "Parent", OTHER: "Other" } as const;
export const EDU_LEVEL = { ELEMENTARY: "Elementary", HIGH_SCHOOL: "High school", SENIOR_HIGH: "Senior high", VOCATIONAL: "Vocational", COLLEGE: "College", MASTERS: "Master's", DOCTORATE: "Doctorate" } as const;
/** The usual 201-file requirements in a Philippine company. */
export const DOC_TYPES = ["Resume", "Application form", "Birth certificate (PSA)", "NBI clearance", "Police clearance", "Barangay clearance", "Medical / pre-employment exam", "Diploma", "Transcript of records",
  "Certificate of employment (previous)", "SSS E-1 / ID", "PhilHealth MDR", "Pag-IBIG MID", "TIN / BIR 2316 (previous employer)", "Marriage certificate", "Employment contract", "Job offer", "ID photos"];

export const rateLabel = { MONTHLY: "Monthly salary", DAILY: "Daily rate", HOURLY: "Hourly rate" } as const;
export const statusTone = (s: string) => (s === "ACTIVE" ? "good" : "bad") as "good" | "bad";

const groups = (d: string, sizes: number[]) => { const out: string[] = []; let i = 0; for (const n of sizes) { if (i >= d.length) break; out.push(d.slice(i, i + n)); i += n; } return out.join("-"); };
/** Government numbers are stored as digits and shown the way the agencies print them. */
export const fmtTin = (v?: string | null) => (v ? groups(v, [3, 3, 3, 3]) : "—");
export const fmtSss = (v?: string | null) => (v ? groups(v, [2, 7, 1]) : "—");
export const fmtPhilhealth = (v?: string | null) => (v ? groups(v, [2, 9, 1]) : "—");
export const fmtPagibig = (v?: string | null) => (v ? groups(v, [4, 4, 4]) : "—");

export interface Employee {
  id: string; employee_no: string; full_name: string; age: number; status: "ACTIVE" | "RESIGNED" | "TERMINATED" | "RETIRED" | "END_OF_CONTRACT";
  last_name: string; first_name: string; middle_name: string | null; suffix: string | null; birthdate: string; birthplace: string | null; sex: "MALE" | "FEMALE";
  civil_status: keyof typeof CIVIL; citizenship: string; religion: string | null; blood_type: string | null; mobile_no: string | null; email: string | null;
  address: string | null; city: string | null; province: string | null; zip: string | null; permanent_address: string | null;
  father_name: string | null; mother_maiden_name: string | null; spouse_name: string | null; spouse_occupation: string | null;
  emergency_name: string | null; emergency_relation: string | null; emergency_phone: string | null; emergency_address: string | null;
  tin: string | null; sss_no: string | null; philhealth_no: string | null; pagibig_no: string | null; umid_no: string | null;
  department_id: string | null; position_id: string | null; branch_id: string | null; supervisor_id: string | null;
  department_name: string | null; position_name: string | null; branch_name: string | null; supervisor_name: string | null;
  employment_status: keyof typeof EMPLOYMENT; date_hired: string; regularization_date: string | null; separation_date: string | null; separation_reason: string | null;
  pay_type: "MONTHLY" | "DAILY" | "HOURLY"; basic_rate: number; hours_per_day: number; days_per_year: number; allowance_monthly: number;
  pay_frequency: "SEMI_MONTHLY" | "MONTHLY" | "WEEKLY"; pay_method: "CASH" | "BANK" | "CHEQUE"; bank_name: string | null; bank_account_no: string | null;
  has_pin: boolean; pin_set_at: string | null;
  shift_start: string; shift_end: string; break_minutes: number;
  deduct_sss: boolean; deduct_philhealth: boolean; deduct_pagibig: boolean; minimum_wage_earner: boolean; sss_amount: number | null; philhealth_amount: number | null; pagibig_amount: number | null; tax_amount: number | null; notes: string | null;
  monthly_salary: number; semi_monthly_salary: number; daily_rate: number; hourly_rate: number;
}
export const FREQ = { SEMI_MONTHLY: "Twice a month", MONTHLY: "Monthly", WEEKLY: "Weekly" } as const;
