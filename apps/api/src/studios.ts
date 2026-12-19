import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { studioNameSchema, type MyStudios, type StudioView, type StudioWithdrawal } from "@zm/platform-contracts";
import { ensure, hash, idSchema } from "./common.js";
import { audit, one } from "./db.js";

const createInput = z.object({ name: studioNameSchema, requestId: idSchema }).strict();
const renameInput = z.object({ name: studioNameSchema, revision: z.number().int().nonnegative() }).strict();
export const withdrawalStudios = z.array(z.object({
  id: idSchema,
  name: studioNameSchema,
  effect: z.enum(["end", "leave", "transfer"]),
}).strict());

// All calls run inside the same transaction as the session and permission checks.
// A studio role belongs to one membership. Neither developer nor operator grants it.
async function memberships(db: PoolClient, userId: string, id?: string) {
  return (await db.query<StudioView & { admins: number }>(
    `SELECT s.id, s.name, s.revision, me.role, count(*)::int AS "memberCount",
            count(*) FILTER (WHERE m.role='admin')::int AS admins
       FROM studio_members me
       JOIN studios s ON s.id=me.studio_id
       JOIN studio_members m ON m.studio_id=s.id
      WHERE me.user_id=$1 AND s.ended_at IS NULL AND ($2::uuid IS NULL OR s.id=$2)
      GROUP BY s.id, me.role
      ORDER BY s.created_at DESC, s.id`,
    [userId, id ?? null],
  )).rows;
}

function view({ id, name, revision, role, memberCount }: StudioView): StudioView {
  return { id, name, revision, role, memberCount };
}

export async function myStudios(db: PoolClient, userId: string): Promise<MyStudios> {
  const contact = await one<{ address:string }>(db, "SELECT address FROM studio_contacts WHERE user_id=$1",[userId]);
  const invitations = (await db.query<NonNullable<MyStudios["invitations"]>[number]>(`
    SELECT i.id,s.id AS "studioId",s.name FROM studio_invitations i JOIN studios s ON s.id=i.studio_id
    WHERE i.user_id=$1 AND s.ended_at IS NULL ORDER BY s.name,i.id`,[userId])).rows;
  return { userId, studios: (await memberships(db, userId)).map(view),
    ...(contact ? { contact: contact.address } : {}), ...(invitations.length ? { invitations } : {}) };
}

async function current(db: PoolClient, userId: string, id: string): Promise<StudioView> {
  const [row] = await memberships(db, userId, id);
  ensure(row, 404, "STUDIO_NOT_FOUND", "소속된 스튜디오를 찾을 수 없습니다.");
  return view(row);
}

export async function createStudio(db: PoolClient, userId: string, body: unknown): Promise<StudioView> {
  const { name, requestId } = createInput.parse(body);
  const key = `studio:create:${requestId}`;
  const signature = hash(name);
  const previous = await one<{ signature: string; result: { id: string } }>(
    db, "SELECT signature,result FROM idempotency_results WHERE user_id=$1 AND key=$2", [userId, key],
  );
  if (previous) {
    ensure(previous.signature === signature, 409, "IDEMPOTENCY_CONFLICT", "다른 이름으로 이미 처리한 요청입니다.");
    // A retry cannot restore a membership, old name or role.
    return current(db, userId, previous.result.id);
  }

  const id = randomUUID();
  await db.query("INSERT INTO studios(id,name) VALUES($1,$2)", [id, name]);
  await db.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'admin')", [id, userId]);
  await db.query("INSERT INTO idempotency_results(user_id,key,signature,result) VALUES($1,$2,$3,$4)",
    [userId, key, signature, { id }]);
  await audit(db, userId, "studio.created", id);
  return current(db, userId, id);
}

export async function renameStudio(db: PoolClient, userId: string, id: string, body: unknown): Promise<StudioView> {
  const { name, revision } = renameInput.parse(body);
  const studio = await current(db, userId, id);
  ensure(studio.role === "admin", 403, "STUDIO_ADMIN_REQUIRED", "이 스튜디오의 관리자만 이름을 변경할 수 있습니다.");
  ensure(studio.revision === revision, 409, "REVISION_CONFLICT");
  if (studio.name === name) return studio;
  await db.query("UPDATE studios SET name=$1,revision=revision+1 WHERE id=$2", [name, id]);
  await audit(db, userId, "studio.renamed", id);
  return { ...studio, name, revision: revision + 1 };
}

export async function studioEffects(db: PoolClient, userId: string): Promise<StudioWithdrawal[]> {
  return (await memberships(db, userId)).map(({ id, name, role, memberCount, admins }) => ({
    id, name,
    effect: memberCount === 1 ? "end" : role === "admin" && admins === 1 ? "transfer" : "leave",
  }));
}

// Preserve public results and credit history. Invalidate all private activity and pending actions.
export async function endStudio(db: PoolClient, userId: string, studioId: string) {
  await db.query("UPDATE studios SET ended_at=now(),revision=revision+1 WHERE id=$1", [studioId]);
  await db.query("DELETE FROM studio_invitations WHERE studio_id=$1",[studioId]);
  await db.query("DELETE FROM project_transfers WHERE studio_id=$1",[studioId]);
  await db.query(`UPDATE project_invitations i SET status='closed',closed_at=now(),close_reason='studio_ended'
    FROM projects p WHERE p.studio_id=$1 AND i.project_id=p.id AND i.status='pending'`, [studioId]);
  await db.query(`UPDATE project_join_requests r SET status='closed',closed_at=now(),close_reason='studio_ended'
    FROM projects p WHERE p.studio_id=$1 AND p.id=r.project_id AND r.status='pending'`, [studioId]);
  await db.query("DELETE FROM studio_members WHERE studio_id=$1",[studioId]);
  await audit(db,userId,"studio.ended",studioId);
}

// DEC-0325/0326. Recompute at confirmation, before deleting any games or ending any team.
export async function withdrawFromStudios(db: PoolClient, userId: string, seen: StudioWithdrawal[] = []): Promise<void> {
  const effects = await studioEffects(db, userId);
  ensure(!effects.some(team => team.effect === "transfer"), 409, "STUDIO_TRANSFER_REQUIRED",
    "다른 구성원이 있는 스튜디오의 관리자 권한을 먼저 넘겨야 합니다.");
  ensure(effects.length === seen.length && effects.every(({ id, name, effect }, i) =>
    id === seen[i]?.id && name === seen[i]?.name && effect === seen[i]?.effect),
    409, "WITHDRAWAL_STUDIOS_CHANGED", "소속이나 스튜디오 정보가 바뀌었습니다. 탈퇴 화면을 다시 확인해 주세요.");
  await db.query("DELETE FROM studio_contacts WHERE user_id=$1", [userId]);
  await db.query("DELETE FROM studio_invitations WHERE user_id=$1", [userId]);
  for (const team of effects) {
    if (team.effect === "end") await endStudio(db,userId,team.id);
  }
  await db.query("DELETE FROM studio_members WHERE user_id=$1", [userId]);
}
