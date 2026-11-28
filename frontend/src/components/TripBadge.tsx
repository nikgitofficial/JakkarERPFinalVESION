import { Badge } from "@/components/ui";

const tone = { DRAFT: "neutral", SCHEDULED: "info", LOADING: "warn", DISPATCHED: "warn", COMPLETED: "good", CANCELLED: "bad" } as const;
const label = { DRAFT: "Draft", SCHEDULED: "Scheduled", LOADING: "Loading", DISPATCHED: "On the road", COMPLETED: "Completed", CANCELLED: "Cancelled" } as const;
export type TripStatus = keyof typeof tone;
export const TripBadge = ({ status }: { status: TripStatus }) => <Badge tone={tone[status]}>{label[status]}</Badge>;
