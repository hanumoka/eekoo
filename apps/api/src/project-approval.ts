import type { PoolClient } from "pg";
import { z } from "zod";
import { projectSections, type MyJoinRequest, type Participation, type PendingJoinRequest } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { audit, one } from "./db.js";

// A personal project has no studio membership or public join mode.
const activeProject = `(s.ended_at IS NULL AND (p.studio_id IS NOT NULL OR EXISTS (
  SELECT 1 FROM users owner WHERE owner.id=p.owner_id AND owner.status='active'
)))`;
const currentRule = `FROM projects p LEFT JOIN studios s ON s.id=p.studio_id
  JOIN users u ON u.id=$2
  LEFT JOIN studio_members m ON m.studio_id=s.id AND m.user_id=u.id
  LEFT JOIN project_participants pp ON pp.project_id=p.id AND pp.user_id=u.id`;
const approval = `(CASE WHEN p.owner_id IS NOT NULL THEN true
  WHEN m.user_id IS NULL THEN p.external_mode='approval' ELSE p.member_mode='approval' END)`;

// Only called from an already authorized private view of the project or the application.
export async function participation(db: PoolClient, projectId: string, userId: string): Promise<Participation> {
  const row = await one<{ joined: boolean; allowed: boolean; id: string | null; status: string | null }>(db,
    `SELECT pp.user_id IS NOT NULL AS joined, ${approval} AS allowed,r.id,r.status
     ${currentRule}
     LEFT JOIN LATERAL (SELECT id,status FROM project_join_requests
       WHERE project_id=p.id AND user_id=u.id AND member=(m.user_id IS NOT NULL)
       ORDER BY created_at DESC,id DESC LIMIT 1) r ON true
     WHERE p.id=$1 AND ${activeProject}`, [projectId, userId]);
  if (row?.joined) return { state: "joined" };
  if (!row?.allowed) return null;
  if (row.status === "pending" && row.id) return { state: "pending", id: row.id };
  return { state: row.status === "declined" ? "declined" : "available" };
}

export async function myJoinRequests(db: PoolClient, userId: string) {
  return (await db.query<MyJoinRequest>(
    `SELECT r.id,p.id AS "projectId",p.name AS "projectName",s.name AS "studioName",r.status AS state,
       a.id AS "applicationId",pr.id AS "proposalId",CASE WHEN intro.published THEN 'intro' WHEN recruit.published THEN 'recruit' END AS via
     FROM (SELECT DISTINCT ON (project_id) * FROM project_join_requests WHERE user_id=$1
           ORDER BY project_id,created_at DESC,id DESC) r
     JOIN projects p ON p.id=r.project_id LEFT JOIN studios s ON s.id=p.studio_id
     JOIN project_pages intro ON intro.project_id=p.id AND intro.section='intro'
     JOIN project_pages recruit ON recruit.project_id=p.id AND recruit.section='recruit'
     LEFT JOIN project_applications a ON a.project_id=p.id AND a.user_id=r.user_id
     LEFT JOIN project_proposals pr ON pr.project_id=p.id AND pr.user_id=r.user_id
     LEFT JOIN studio_members m ON m.studio_id=s.id AND m.user_id=r.user_id
     WHERE r.status IN ('pending','declined') AND r.member=(m.user_id IS NOT NULL) AND ${activeProject} AND ${approval}
       AND NOT EXISTS (SELECT 1 FROM project_participants pp WHERE pp.project_id=p.id AND pp.user_id=r.user_id)
     ORDER BY r.created_at DESC,r.id`, [userId])).rows;
}

// Only current managers get a queue. Applications are optional and linked by project AND applicant.
export async function pendingRequests(db: PoolClient, projectId: string) {
  return (await db.query<PendingJoinRequest>(
    `SELECT r.id,u.profile_name AS name,r.member,r.created_at AS "createdAt",a.id AS "applicationId",pr.id AS "proposalId"
     FROM project_join_requests r JOIN users u ON u.id=r.user_id
     LEFT JOIN project_applications a ON a.user_id=r.user_id AND a.project_id=r.project_id
     LEFT JOIN project_proposals pr ON pr.user_id=r.user_id AND pr.project_id=r.project_id
     WHERE r.project_id=$1 AND r.status='pending' ORDER BY r.created_at,r.id`, [projectId])).rows;
}

const origin = z.object({ via: z.enum(projectSections).optional(), applicationId: idSchema.optional(), proposalId: idSchema.optional() })
  .strict().refine(input => Object.keys(input).length <= 1);

export async function requestParticipation(db: PoolClient, projectId: string, userId: string, body: unknown) {
  const { via, applicationId, proposalId } = origin.parse(body);
  const row = await one<{ member: boolean; allowed: boolean; joined: boolean }>(db,
    `SELECT m.user_id IS NOT NULL AS member,${approval} AS allowed,pp.user_id IS NOT NULL AS joined
     ${currentRule}
     WHERE p.id=$1 AND u.status='active' AND ${activeProject} AND p.owner_id IS DISTINCT FROM u.id AND (
       ($3::text IS NULL AND $4::uuid IS NULL AND $5::uuid IS NULL AND m.user_id IS NOT NULL)
       OR (p.studio_id IS NOT NULL AND EXISTS (SELECT 1 FROM project_pages WHERE project_id=p.id AND section=$3 AND published))
       OR EXISTS (SELECT 1 FROM project_applications WHERE project_id=p.id AND user_id=u.id AND id=$4)
       OR EXISTS (SELECT 1 FROM project_proposals WHERE project_id=p.id AND user_id=u.id AND id=$5)
     )`, [projectId, userId, via ?? null, applicationId ?? null, proposalId ?? null]);
  ensure(row, 404, "PROJECT_NOT_FOUND", "지금 신청할 수 없는 프로젝트입니다.");
  ensure(row.allowed && !row.joined, 403, "APPROVAL_REQUIRED", "현재 참여 조건을 다시 확인해 주세요.");
  const request = await one<{ id: string }>(db,
    "INSERT INTO project_join_requests(project_id,user_id,member) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
    [projectId, userId, row.member]);
  ensure(request, 409, "JOIN_PENDING", "이미 승인을 기다리고 있습니다.");
  await audit(db, userId, "project.join.requested", projectId, { requestId: request.id });
  return { id: request.id, state: "pending" };
}

const decision = z.enum(["approve", "decline", "cancel"]);
export async function resolveParticipation(db: PoolClient, projectId: string, userId: string, id: string,
  action: string, body: unknown) {
  const choice = decision.parse(action);
  z.object({}).strict().parse(body);
  // The platform transaction serializes the checks, the final decision and the participant insert.
  const target = await one<{ userId: string; member: boolean }>(db,
    `SELECT r.user_id AS "userId",r.member
     FROM project_join_requests r JOIN projects p ON p.id=r.project_id
     LEFT JOIN studios s ON s.id=p.studio_id
     WHERE r.id=$1 AND r.project_id=$2 AND r.status='pending' AND ${activeProject}
       AND CASE WHEN $4 THEN r.user_id=$3 WHEN p.owner_id IS NOT NULL THEN p.owner_id=$3 ELSE EXISTS (
         SELECT 1 FROM studio_members WHERE studio_id=s.id AND user_id=$3 AND role='admin'
       ) END FOR UPDATE OF r`, [id, projectId, userId, choice === "cancel"]);
  ensure(target, 404, "REQUEST_NOT_FOUND", "처리할 수 있는 참여 신청이 없습니다. 새로고침해 주세요.");
  if (choice === "approve") {
    const eligible = await one(db, `SELECT 1 ${currentRule}
      WHERE p.id=$1 AND u.status='active' AND pp.user_id IS NULL AND (m.user_id IS NOT NULL)=$3 AND ${activeProject} AND ${approval}
        AND (p.studio_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM project_applications WHERE project_id=p.id AND user_id=u.id)
          OR EXISTS (SELECT 1 FROM project_proposals WHERE project_id=p.id AND user_id=u.id))`,
    [projectId, target.userId, target.member]);
    ensure(eligible, 409, "JOIN_CONDITIONS_CHANGED", "신청자의 참여 조건이 바뀌었습니다.");
    await db.query("INSERT INTO project_participants(project_id,user_id) VALUES($1,$2)", [projectId, target.userId]);
  }
  const status = choice === "approve" ? "approved" : choice === "decline" ? "declined" : "cancelled";
  await db.query("UPDATE project_join_requests SET status=$2,closed_at=now() WHERE id=$1", [id, status]);
  await audit(db, userId, "project.join." + status, projectId, { requestId: id });
  return { state: status };
}
