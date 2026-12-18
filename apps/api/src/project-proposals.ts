import type { PoolClient } from "pg";
import { z } from "zod";
import { collaborationSchema, proposalSchema, type Candidate, type Candidates, type Collaboration } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { one } from "./db.js";

const preference = `id AS "userId",collaboration_address IS NOT NULL AS enabled,
  collaboration_work AS work,collaboration_revision AS revision`;
export async function collaboration(db: PoolClient, userId: string, method: string, body: unknown) {
  if (method === "GET") return one<Collaboration>(db, `SELECT ${preference} FROM users WHERE id=$1`, [userId]);
  ensure(method === "PUT", 404, "NOT_FOUND");
  const { enabled, work, revision } = collaborationSchema.parse(body);
  const saved = await one<Collaboration>(db, `UPDATE users SET collaboration_work=$2,
    collaboration_address=CASE WHEN $3 THEN gen_random_uuid() END,collaboration_revision=collaboration_revision+1
    WHERE id=$1 AND collaboration_revision=$4 RETURNING ${preference}`, [userId, work, enabled, revision]);
  ensure(saved, 409, "REVISION_CONFLICT", "다른 화면에서 설정을 바꿨습니다. 최신 설정을 다시 확인해 주세요.");
  return saved;
}

// Project management rights are checked by projectRequest. Search and sending must agree even
// if a recipient opts out, joins, or changes what they want to work on between the two requests.
const eligible = `FROM users u JOIN projects p ON p.id=$1
  LEFT JOIN studio_members m ON m.studio_id=p.studio_id AND m.user_id=u.id
  WHERE u.status='active' AND u.collaboration_address IS NOT NULL
    AND u.id IS DISTINCT FROM p.owner_id AND m.role IS DISTINCT FROM 'admin'
    AND (p.studio_id IS NULL OR m.user_id IS NOT NULL OR p.external_mode IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM project_participants pp WHERE pp.project_id=p.id AND pp.user_id=u.id)
    AND NOT EXISTS (SELECT 1 FROM project_proposals sent WHERE sent.project_id=p.id AND sent.user_id=u.id)`;

export async function candidates(db: PoolClient, projectId: string, userId: string, q: unknown, before: unknown): Promise<Candidates> {
  const search = z.string().trim().max(100).default("").parse(q);
  const cursor = idSchema.optional().parse(before);
  const { rows } = await db.query<Candidate>(`SELECT u.collaboration_address AS id,u.profile_name AS name,
      u.collaboration_work AS work,u.portfolio_id AS "memberId" ${eligible}
    AND ($2::uuid IS NULL OR u.collaboration_address<$2)
    AND (strpos(lower(u.collaboration_work),lower($3))>0 OR strpos(lower(u.profile_name),lower($3))>0)
    ORDER BY u.collaboration_address DESC LIMIT 21`, [projectId, cursor ?? null, search]);
  return { userId, items: rows.slice(0, 20), before: rows.length > 20 ? rows[19]!.id : null };
}

export async function propose(db: PoolClient, projectId: string, body: unknown) {
  const { candidateId, message, requestId } = proposalSchema.parse(body);
  const previous = await one<{ id: string; same: boolean }>(db,
    `SELECT id,candidate_id=$3 AND message=$4 AS same FROM project_proposals WHERE project_id=$1 AND request_id=$2`,
    [projectId, requestId, candidateId, message]);
  if (previous) {
    ensure(previous.same, 409, "IDEMPOTENCY_CONFLICT", "다른 제안에 사용한 요청입니다.");
    return { id: previous.id };
  }
  const sent = await one<{ id: string }>(db, `INSERT INTO project_proposals(project_id,user_id,candidate_id,message,request_id)
    SELECT p.id,u.id,u.collaboration_address,$3,$4 ${eligible}
    AND u.collaboration_address=$2 ON CONFLICT DO NOTHING RETURNING id`, [projectId, candidateId, message, requestId]);
  ensure(sent, 409, "CANDIDATE_UNAVAILABLE", "지금은 이 회원에게 새 제안을 보낼 수 없습니다. 검색 결과를 다시 확인해 주세요.");
  return sent;
}
