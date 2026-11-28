-- Monthly amounts HR types for an employee. When set (0 is allowed), payroll uses it instead of the agency tables
-- and the "deduct" tick box is ignored for that item. Null = worked out from the tables. Payslips split a monthly amount across the cut-offs.
alter table employees add column sss_amount numeric(12,2) check (sss_amount is null or sss_amount >= 0);
alter table employees add column philhealth_amount numeric(12,2) check (philhealth_amount is null or philhealth_amount >= 0);
alter table employees add column pagibig_amount numeric(12,2) check (pagibig_amount is null or pagibig_amount >= 0);
alter table employees add column tax_amount numeric(12,2) check (tax_amount is null or tax_amount >= 0);
