"use client";
import { useApi } from "./api";
import { COMPANY_ADDRESS, COMPANY_NAME } from "./print";

export interface CompanySettings {
  legal_name: string; trade_name: string | null; tin: string | null; branch_code: string; rdo_code: string | null; address: string | null;
  phone: string | null; email: string | null; tax_type: "VAT" | "NON_VAT"; vat_rate: number; percentage_tax_rate: number; income_tax_rate: number;
  atp_no: string | null; atp_date: string | null; series_from: string | null; series_to: string | null; invoice_footer: string | null;
}

/** The registered company details, kept in Accounting → Company & tax. Used on every printout. */
export function useCompany() {
  const { data } = useApi<CompanySettings>("/accounting/company");
  return {
    name: data?.legal_name && !/^jakkar erp$/i.test(data.legal_name.trim()) ? data.legal_name : COMPANY_NAME,
    address: data?.address?.trim() ? data.address : COMPANY_ADDRESS,
    tin: data?.tin ? `${data.tin}` : undefined,
    settings: data ?? null,
  };
}
