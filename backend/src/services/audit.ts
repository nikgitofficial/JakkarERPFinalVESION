import { currentRequestId } from "../lib/context";

type Db = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> };

export interface AuditEntry {
  user: { id: string; name: string } | null;
  action: string;          // e.g. "return.create", "trip.close"
  entityType: string;      // e.g. "return", "credit_note", "trip"
  entityId?: string | null;
  summary?: string | null;
  data?: Record<string, unknown> | null;
}

/** Writes one audit row. Call it with the transaction client so the record commits or rolls back with the change. */
export async function audit(db: Db, e: AuditEntry): Promise<void> {
  await db.query(
    `insert into audit_log (actor_id, actor_name, action, entity_type, entity_id, summary, data, request_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [e.user?.id ?? null, e.user?.name ?? null, e.action, e.entityType, e.entityId ?? null,
     e.summary ?? null, e.data ? JSON.stringify(e.data) : null, currentRequestId()]);
}
