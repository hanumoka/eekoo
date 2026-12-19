import type { PoolClient } from "pg";
import type {
  AppAvailability,
  OperatorGameView,
  OperatorHistoryEntry,
  OperatorMemberView,
} from "@zm/platform-contracts";
import { RELEASED_VERSION_SQL } from "./apps.js";

/** Operator lookups (zm-docs DEC-0253, DEC-0255, DEC-0271). Callers check the operator role first. */
const SEARCH_LIMIT = 50;
const HISTORY_LIMIT = 20;
interface HistoryRow {
  target_id: string;
  status: string | null;
  reason: string | null;
  actor_id: string | null;
  created_at: Date;
}
/** Stop/unstop or suspend/unsuspend records from the audit log, newest first, per target. */
async function history(
  db: PoolClient,
  action: "app.availability" | "user.availability",
  ids: string[],
): Promise<Map<string, OperatorHistoryEntry[]>> {
  const result = new Map<string, OperatorHistoryEntry[]>();
  if (ids.length === 0) return result;
  const rows = await db.query<HistoryRow>(
    `SELECT target_id,detail->>'status' AS status,detail->>'reason' AS reason,actor_id,created_at FROM (
       SELECT e.*,row_number() OVER(PARTITION BY target_id ORDER BY created_at DESC,id DESC) AS n
       FROM audit_events e WHERE action=$1 AND target_id=ANY($2::text[])) h
     WHERE n<=$3 ORDER BY created_at DESC,id DESC`,
    [action, ids, HISTORY_LIMIT],
  );
  for (const row of rows.rows) {
    const list = result.get(row.target_id) ?? [];
    list.push({
      status: row.status ?? "",
      reason: row.reason ?? "",
      actorId: row.actor_id,
      at: row.created_at.toISOString(),
    });
    result.set(row.target_id, list);
  }
  return result;
}
interface GameRow {
  id: string;
  name: string;
  owner_id: string | null;
  studio_name: string | null;
  creator_name: string | null;
  published: boolean;
  closed: boolean;
  availability: AppAvailability;
  public: boolean;
  revision: number;
}
/**
 * Member games found by exact ID or by part of the name (registered or current version name).
 * Deleted games are gone for operators too (DEC-0258).
 */
export async function operatorGames(
  db: PoolClient,
  query: string,
): Promise<OperatorGameView[]> {
  const q = query.trim().slice(0, 100);
  const rows = (
    await db.query<GameRow>(
      `SELECT a.id,COALESCE(v.manifest->>'name',a.name) AS name,a.owner_id,u.creator_name,s.name AS studio_name,a.published,
         a.closure='closed' AS closed,a.availability,a.revision,
         COALESCE(a.published AND a.availability='allowed' AND a.closure<>'closed' AND ${RELEASED_VERSION_SQL},false) AS public
       FROM apps a LEFT JOIN users u ON u.id=a.owner_id LEFT JOIN versions v ON v.id=a.current_version_id
       LEFT JOIN projects p ON p.id=a.studio_project_id LEFT JOIN studios s ON s.id=p.studio_id
       WHERE a.deleted_at IS NULL AND a.app_type='developer'
         AND ($1='' OR a.id::text=lower($1) OR strpos(lower(a.name),lower($1))>0
           OR strpos(lower(COALESCE(v.manifest->>'name','')),lower($1))>0)
       ORDER BY lower(COALESCE(v.manifest->>'name',a.name)),a.id LIMIT ${SEARCH_LIMIT}`,
      [q],
    )
  ).rows;
  const records = await history(db, "app.availability", rows.map((row) => row.id));
  return rows.map((row) => {
    const entries = records.get(row.id) ?? [];
    return {
      id: row.id,
      name: row.name,
      ownerId: row.owner_id,
      ...(row.studio_name && {studioName:row.studio_name}),
      ownerCreatorName: row.creator_name,
      published: row.published,
      closed: row.closed,
      availability: row.availability,
      public: row.public,
      revision: row.revision,
      // The reason of the stop in force; the owner sees the same one (DEC-0255 2).
      stopReason:
        row.availability === "stopped"
          ? (entries.find((entry) => entry.status !== "allowed")?.reason ?? null)
          : null,
      history: entries,
    };
  });
}
interface MemberRow {
  account_email: string | null;
  id: string;
  profile_name: string | null;
  status: "active" | "suspended";
  operator: boolean;
  creator_name: string | null;
}
/**
 * Find members by ID, email login address, profile name or creator name. Omit withdrawn accounts.
 */
export async function operatorMembers(
  db: PoolClient,
  query: string,
): Promise<OperatorMemberView[]> {
  const q = query.trim().slice(0, 200);
  const rows = (
    await db.query<MemberRow>(
      `SELECT u.id,u.status,u.operator,u.creator_name,u.profile_name,u.account_email FROM users u
       WHERE u.status<>'withdrawn' AND ($1='' OR u.id::text=lower($1)
         OR strpos(lower(COALESCE(u.creator_name,'')),lower($1))>0
         OR strpos(lower(COALESCE(u.profile_name,'')),lower($1))>0
         OR u.account_email=lower($1))
       ORDER BY u.created_at,u.id LIMIT ${SEARCH_LIMIT}`,
      [q],
    )
  ).rows;
  const records = await history(db, "user.availability", rows.map((row) => row.id));
  return rows.map((row) => {
    const entries = records.get(row.id) ?? [];
    return {
      id: row.id,
      status: row.status,
      operator: row.operator,
      profileName: row.profile_name,
      emailAddress: row.account_email,
      creatorName: row.creator_name,
      suspendReason:
        row.status === "suspended"
          ? (entries.find((entry) => entry.status === "suspended")?.reason ?? null)
          : null,
      history: entries,
    };
  });
}
