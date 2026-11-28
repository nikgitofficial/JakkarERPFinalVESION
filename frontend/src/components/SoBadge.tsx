import { Badge } from "@/components/ui";

const tone = { DRAFT: "neutral", APPROVED: "good", REJECTED: "bad" } as const;
const label = { DRAFT: "Draft", APPROVED: "Approved", REJECTED: "Rejected" } as const;
export type SoStatus = keyof typeof tone;
export const SoBadge = ({ status }: { status: SoStatus }) => <Badge tone={tone[status]}>{label[status]}</Badge>;
