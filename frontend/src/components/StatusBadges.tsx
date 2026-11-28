import { Badge } from "@/components/ui";

// ---- Invoices ----
const invTone = { OPEN: "info", PARTIAL: "warn", PAID: "good", CREDITED: "good", VOID: "neutral" } as const;
const invLabel = { OPEN: "Open", PARTIAL: "Partly paid", PAID: "Paid", CREDITED: "Credited", VOID: "Void" } as const;
export type InvStatus = keyof typeof invTone;
export const InvBadge = ({ status }: { status: InvStatus }) => <Badge tone={invTone[status]}>{invLabel[status]}</Badge>;

// ---- Payments ----
const payTone = { POSTED: "good", VOID: "bad" } as const;
const payLabel = { POSTED: "Posted", VOID: "Void" } as const;
export type PayStatus = keyof typeof payTone;
export const PayBadge = ({ status }: { status: PayStatus }) => <Badge tone={payTone[status]}>{payLabel[status]}</Badge>;

export type PayMethod = "CASH" | "CHEQUE" | "BANK_TRANSFER";
export const methodLabel: Record<PayMethod, string> = { CASH: "Cash", CHEQUE: "Cheque", BANK_TRANSFER: "Bank transfer" };

// ---- Returns ----
export type ReturnKind = "TRUCK_RETURN" | "CUSTOMER_RETURN" | "WRITE_OFF";
const kindTone = { TRUCK_RETURN: "info", CUSTOMER_RETURN: "warn", WRITE_OFF: "bad" } as const;
export const kindLabel: Record<ReturnKind, string> = { TRUCK_RETURN: "Back on the truck", CUSTOMER_RETURN: "Customer return", WRITE_OFF: "Write-off" };
export const ReturnKindBadge = ({ kind }: { kind: ReturnKind }) => <Badge tone={kindTone[kind]}>{kindLabel[kind]}</Badge>;

export type Disposition = "GOOD" | "DAMAGED" | "EXPIRED" | "WRITTEN_OFF";
const dispTone = { GOOD: "good", DAMAGED: "bad", EXPIRED: "warn", WRITTEN_OFF: "neutral" } as const;
export const dispositionLabel: Record<Disposition, string> = { GOOD: "Good condition", DAMAGED: "Damaged", EXPIRED: "Expired", WRITTEN_OFF: "Written off" };
export const DispositionBadge = ({ value }: { value: Disposition }) => <Badge tone={dispTone[value]}>{dispositionLabel[value]}</Badge>;

// ---- Credit notes ----
const cnTone = { POSTED: "good", VOID: "bad" } as const;
export type CreditStatus = keyof typeof cnTone;
export const CreditBadge = ({ status }: { status: CreditStatus }) => <Badge tone={cnTone[status]}>{status === "POSTED" ? "Posted" : "Void"}</Badge>;
