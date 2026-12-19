import type { PoolClient } from "pg";
import { z } from "zod";
import { admissionSettings, type AdmissionPerson, type ProjectAdmission, type ProjectInvitation } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { audit, one } from "./db.js";

// Addresses are scoped to a membership, conversation, invitation or participation.
// No directory of accounts, emails or platform user IDs is sent to the browser.
async function people(db: PoolClient, projectId: string, userId: string) {
  return (await db.query<AdmissionPerson & { account: string }>(`
    WITH related AS (
      SELECT user_id FROM studio_members WHERE studio_id=(SELECT studio_id FROM projects WHERE id=$1)
      UNION SELECT user_id FROM project_participants WHERE project_id=$1
      UNION SELECT user_id FROM project_applications WHERE project_id=$1
      UNION SELECT user_id FROM project_proposals WHERE project_id=$1
      UNION SELECT user_id FROM project_invitations WHERE project_id=$1 AND status='pending'
    )
    SELECT coalesce(pp.id,i.id,m.id,a.id,pr.id) AS id,u.id AS account,u.profile_name AS name,u.id=$2 AS self,
      m.id IS NOT NULL AS member,a.id AS "applicationId",pr.id AS "proposalId",
      CASE WHEN pp.id IS NOT NULL THEN 'remove' WHEN i.id IS NOT NULL THEN 'cancel'
        WHEN m.id IS NOT NULL AND p.member_mode='automatic' THEN 'restore' ELSE 'invite' END AS action
    FROM related r JOIN users u ON u.id=r.user_id JOIN projects p ON p.id=$1
    LEFT JOIN studio_members m ON m.studio_id=p.studio_id AND m.user_id=r.user_id
    LEFT JOIN project_participants pp ON pp.project_id=p.id AND pp.user_id=r.user_id
    LEFT JOIN project_applications a ON a.project_id=p.id AND a.user_id=r.user_id
    LEFT JOIN project_proposals pr ON pr.project_id=p.id AND pr.user_id=r.user_id
    LEFT JOIN project_invitations i ON i.project_id=p.id AND i.user_id=r.user_id AND i.status='pending'
    WHERE pp.id IS NOT NULL OR i.id IS NOT NULL OR (u.status='active' AND
      CASE WHEN m.id IS NOT NULL THEN p.member_mode IN ('invite','automatic') ELSE p.external_mode='invite' END)
    ORDER BY pp.id IS NOT NULL,i.id IS NULL,u.profile_name,id`, [projectId, userId])).rows;
}

export async function projectAdmission(db: PoolClient, projectId: string, userId: string): Promise<ProjectAdmission> {
  const policy = await one<{ revision: number }>(db,
    "SELECT admission_revision AS revision FROM projects WHERE id=$1", [projectId]);
  ensure(policy, 404, "PROJECT_NOT_FOUND");
  const entries = await people(db, projectId, userId);
  return { revision: policy.revision, people: entries.map(({ account: _account, ...person }) => person) };
}

export async function receivedInvitations(db: PoolClient, userId: string) {
  return (await db.query<ProjectInvitation>(`SELECT i.id,i.project_id AS "projectId",i.member,
      p.name AS "projectName",s.name AS "studioName"
    FROM project_invitations i JOIN projects p ON p.id=i.project_id
    JOIN studios s ON s.id=p.studio_id AND s.ended_at IS NULL
    WHERE i.user_id=$1 AND i.status='pending' ORDER BY i.created_at DESC,i.id`, [userId])).rows;
}

export async function respondToInvitation(db: PoolClient, projectId: string, userId: string, id: string, body: unknown) {
  const { accept } = z.object({ accept: z.boolean() }).strict().parse(body);
  const row = await one(db, `SELECT 1 FROM project_invitations i
    JOIN projects p ON p.id=i.project_id JOIN studios s ON s.id=p.studio_id AND s.ended_at IS NULL
    JOIN users u ON u.id=i.user_id AND u.status='active'
    LEFT JOIN studio_members m ON m.user_id=i.user_id AND m.studio_id=s.id
    WHERE i.id=$1 AND p.id=$2 AND i.user_id=$3 AND i.status='pending'
      AND i.member=(m.id IS NOT NULL)
      AND (CASE WHEN i.member THEN p.member_mode ELSE p.external_mode END)='invite'
      AND NOT EXISTS (SELECT 1 FROM project_participants WHERE project_id=p.id AND user_id=i.user_id)
    FOR UPDATE OF i`, [id, projectId, userId]);
  ensure(row, 404, "INVITATION_UNAVAILABLE", "지금 응답할 수 없는 초대입니다. 내 활동을 새로고침해 주세요.");
  const status = accept ? "accepted" : "declined";
  if (accept) await db.query("INSERT INTO project_participants(project_id,user_id) VALUES($1,$2)", [projectId, userId]);
  await db.query("UPDATE project_invitations SET status=$2,closed_at=now() WHERE id=$1", [id, status]);
  await audit(db, userId, "project.invitation." + status, projectId, { id });
  return { status };
}

const change = z.object({
  revision: z.number().int().nonnegative(), action: z.enum(["invite", "cancel", "remove", "restore"]), id: idSchema,
}).strict();

// The platform transaction holds a write lock through permission checks, triggers and audit.
export async function manageAdmission(db: PoolClient, projectId: string, userId: string, method: string, body: unknown) {
  const policy = await one<{ revision: number; automatic: boolean }>(db, `
    SELECT p.admission_revision AS revision,p.member_mode='automatic' AS automatic
    FROM projects p JOIN studios s ON s.id=p.studio_id AND s.ended_at IS NULL
    JOIN studio_members m ON m.studio_id=s.id AND m.role='admin' AND m.user_id=$2
    WHERE p.id=$1 FOR UPDATE OF p`, [projectId, userId]);
  ensure(policy, 404, "PROJECT_NOT_FOUND", "현재 스튜디오 관리자만 참여 조건을 관리할 수 있습니다.");
  const input = method === "PUT" ? admissionSettings.parse(body) : change.parse(body);
  ensure(policy.revision === input.revision, 409, "REVISION_CONFLICT", "참여 조건이 변경됐습니다. 새로고침해 주세요.");
  if ("memberMode" in input) {
    const result = await db.query(`UPDATE projects SET member_mode=$2,external_mode=$3,admission_revision=admission_revision+1
      WHERE id=$1 AND (member_mode IS DISTINCT FROM $2 OR external_mode IS DISTINCT FROM $3)`,
    [projectId, input.memberMode, input.externalMode]);
    if (result.rowCount) await audit(db, userId, "project.admission.updated", projectId, input);
    return { revision: input.revision + (result.rowCount ?? 0) };
  }
  const { id, action } = input;
  const target = (await people(db, projectId, userId)).find(p => p.id === id && p.action === action);
  ensure(target, 409, "ADMISSION_CHANGED", "대상이나 참여 상태가 바뀌었습니다. 다시 확인해 주세요.");
  const pair = [projectId, target.account];
  if (action === "invite") {
    const invite = await one<{id: string}>(db, `INSERT INTO project_invitations(project_id,user_id,member)
      VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [...pair, target.member]);
    ensure(invite, 409, "INVITATION_PENDING", "이미 보낸 초대입니다.");
    await audit(db, userId, "project.invitation.sent", projectId, { id: invite.id });
    return invite;
  }
  if (action === "cancel") {
    await db.query("UPDATE project_invitations SET status='cancelled',closed_at=now() WHERE id=$1", [id]);
  } else if (action === "remove") {
    if (policy.automatic && target.member) {
      await db.query("INSERT INTO project_auto_exclusions(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING", pair);
    }
    await db.query("DELETE FROM project_participants WHERE project_id=$1 AND user_id=$2", pair);
  } else {
    await db.query("DELETE FROM project_auto_exclusions WHERE project_id=$1 AND user_id=$2", pair);
    await db.query("INSERT INTO project_participants(project_id,user_id) VALUES($1,$2)", pair);
  }
  await audit(db, userId, "project.admission." + action, projectId, { id });
  return { action };
}
