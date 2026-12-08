import { adminDb } from "./db";

export async function audit(orgId: string | null, actorId: string | null, action: string, target?: { type: string; id: string }, metadata: Record<string, unknown> = {}) {
  await adminDb()`
    insert into public.audit_logs (organization_id, actor_id, action, target_type, target_id, metadata)
    values (${orgId}, ${actorId}, ${action}, ${target?.type ?? null}, ${target?.id ?? null}, ${adminDb().json(metadata as never)})`;
}
