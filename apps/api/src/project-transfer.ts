import { z } from "zod";
import type { PoolClient } from "pg";
import type { ProjectDetail, StudioPeople } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { audit, one } from "./db.js";

const request = z.discriminatedUnion("action", [
  z.object({ action: z.literal("request"), studioId: idSchema, name: z.string().trim().min(1).max(80) }).strict(),
  z.object({ action: z.literal("cancel"), id: idSchema }).strict(),
]);

export async function pendingTransfer(db: PoolClient, project: string) {
  return await one<NonNullable<ProjectDetail["transfer"]>>(db, `
    SELECT t.id,s.name AS studio FROM project_transfers t JOIN studios s ON s.id=t.studio_id
    WHERE t.project_id=$1 AND s.ended_at IS NULL`, [project]) ?? undefined;
}

export async function incomingTransfers(db: PoolClient, studio: string) {
  return (await db.query<StudioPeople["transfers"][number]>(`
    SELECT t.id,p.id AS project,p.name,u.profile_name AS owner,
      (SELECT count(*)::int FROM project_participants pp WHERE pp.project_id=p.id) AS participants
    FROM project_transfers t JOIN projects p ON p.id=t.project_id
    JOIN users u ON u.id=p.owner_id AND u.status='active'
    WHERE t.studio_id=$1 ORDER BY p.name,t.id`, [studio])).rows;
}

export async function transferRequest(db: PoolClient, project: string, user: string, body: unknown) {
  const input = request.parse(body);
  const owned = await one<{ game_revision: number }>(db,
    "SELECT game_revision FROM projects WHERE id=$1 AND owner_id=$2 FOR UPDATE", [project,user]);
  ensure(owned, 404, "PROJECT_NOT_FOUND", "개인 운영자만 변경할 수 있습니다.");
  if (input.action === "cancel") {
    ensure(await one(db, "DELETE FROM project_transfers WHERE id=$1 AND project_id=$2 RETURNING id",
      [input.id,project]), 404, "TRANSFER_NOT_FOUND", "이미 처리한 요청입니다.");
    await audit(db,user,"project.transfer_cancelled",project);
    return { cancelled: true };
  }
  ensure(await one(db,"SELECT id FROM studios WHERE id=$1 AND name=$2 AND ended_at IS NULL",
    [input.studioId,input.name]), 404, "STUDIO_NOT_FOUND", "활동 중인 스튜디오의 번호와 이름을 확인해 주세요.");
  const entry = await one<{id: string}>(db, `INSERT INTO project_transfers(project_id,studio_id,game_revision)
    VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [project,input.studioId,owned.game_revision]);
  ensure(entry,409,"TRANSFER_PENDING","먼저 보낸 요청을 취소한 뒤 다시 보내 주세요.");
  await audit(db,user,"project.transfer_requested",project,{studio:input.studioId});
  return entry;
}

// Invoked by the current administrator in the same transaction as the authority check.
export async function replyToTransfer(db: PoolClient, studio: string, user: string, id: string, accept: boolean) {
  const entry = await one<{project_id:string; game_revision:number}>(db,`
    DELETE FROM project_transfers WHERE id=$1 AND studio_id=$2 RETURNING project_id,game_revision`,[id,studio]);
  ensure(entry,404,"TRANSFER_NOT_FOUND","이미 처리했거나 취소한 요청입니다.");
  const project = entry.project_id;
  if (accept) {
    // Never move an app. The old link identifies a possible original for a separate team registration.
    ensure(await one(db,`UPDATE projects p SET owner_id=NULL,studio_id=$2,member_mode='free',
        original_game_id=p.game_id,game_id=NULL,game_revision=game_revision+1
      FROM users u WHERE p.id=$1 AND u.id=p.owner_id AND u.status='active'
        AND p.game_revision=$3 RETURNING p.id`,[project,studio,entry.game_revision]),
      409,"TRANSFER_STALE","운영자나 게임 연결이 바뀌었습니다. 기존 요청을 거절하고 새 요청을 받아 주세요.");
    // A reader on an old page has not seen the new recipient of an application or feedback.
    await db.query("UPDATE project_pages SET revision=revision+1 WHERE project_id=$1",[project]);
    await db.query(`UPDATE project_join_requests SET status='closed',closed_at=now(),close_reason='transfer'
      WHERE project_id=$1 AND status='pending'`,[project]);
  }
  await audit(db,user,accept ? "project.transferred" : "project.transfer_declined",project,{studio});
  return { accepted: accept, project };
}
