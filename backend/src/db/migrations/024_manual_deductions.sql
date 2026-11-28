-- HR can type absence and late/undertime deductions by hand instead of taking them from attendance.
-- manual_deductions: when true, those two deductions are 0 unless HR enters an amount.
-- *_manual on a payslip: an amount HR entered (null = use the automatic figure, or 0 when the run is manual).
alter table payroll_periods add column manual_deductions boolean not null default false;
alter table payslips add column absence_manual numeric(12,2) check (absence_manual is null or absence_manual >= 0);
alter table payslips add column late_manual numeric(12,2) check (late_manual is null or late_manual >= 0);
