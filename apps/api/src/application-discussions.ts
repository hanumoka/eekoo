import type { PoolClient } from "pg";
import { z } from "zod";
import {
  applicationReplySchema, type ApplicationDiscussion, type ApplicationReply,
  type ReceivedApplication, type SentApplication,
} from "@zm/platform-contracts";
import { ensure } from "./common.js";
import { one } from "./db.js";
import { participation } from "./project-approval.js";

const summary = `a.id,a.message,a.created_at AS "createdAt",
  coalesce(last_reply.position,0) AS "replyCount",last_reply.side AS "lastFrom"`;
// Only these fixed identifiers enter the queries. Each direction has its own IDs and replies.
const sources = {
  applications: { table: "project_applications", replies: "application_replies", key: "application_id", side: "applicant" },
  proposals: { table: "project_proposals", replies: "proposal_replies", key: "proposal_id", side: "recipient" },
};
type Kind = keyof typeof sources;
const latest = (kind: Kind) => `LEFT JOIN LATERAL (
    SELECT position,side,created_at FROM ${sources[kind].replies} WHERE ${sources[kind].key}=a.id ORDER BY position DESC LIMIT 1
  ) last_reply ON true`;
const recentFirst = "ORDER BY coalesce(last_reply.created_at,a.created_at) DESC,a.id";
const project = `p.id AS "projectId",p.name AS "projectName",s.name AS "studioName"`;
const source = (kind: Kind) => `FROM ${sources[kind].table} a
  JOIN projects p ON p.id=a.project_id
  LEFT JOIN studios s ON s.id=p.studio_id
  LEFT JOIN users creator ON creator.id=p.owner_id
  ${latest(kind)}`;
const active = "s.ended_at IS NULL AND creator.status IS DISTINCT FROM 'withdrawn'";

// Sent applications do not make the applicant a participant or grant access to project details.
export async function memberThreads(db: PoolClient, userId: string, kind: Kind) {
  return (await db.query<SentApplication>(
    `SELECT ${summary},${project} ${source(kind)} WHERE a.user_id=$1 AND ${active} ${recentFirst}`, [userId])).rows;
}

// The project detail handler has already verified management rights.
export async function managerThreads(db: PoolClient, projectId: string, kind: Kind) {
  return (await db.query<ReceivedApplication>(
    `SELECT ${summary},u.profile_name AS name FROM ${sources[kind].table} a JOIN users u ON u.id=a.user_id
      ${latest(kind)} WHERE a.project_id=$1 ${recentFirst}`, [projectId])).rows;
}

// Check the specific application, its project and the caller on every read and write.
// Closing the public posting stops new applications but does not publish or erase this discussion.
async function authorized(db: PoolClient, userId: string, projectId: string, kind: Kind, threadId: string) {
  const row = await one<Omit<ApplicationDiscussion, "userId" | "replies" | "participation"> & { memberId: string }>(db,
    `SELECT ${summary},${project},u.profile_name AS name,page.published AS recruiting,a.user_id AS "memberId",
       ${kind === "proposals" ? "intro.published AS intro," : ""}
       CASE WHEN a.user_id=$1 THEN '${sources[kind].side}' ELSE 'manager' END AS side
     ${source(kind)}
     JOIN users u ON u.id=a.user_id
     JOIN project_pages intro ON intro.project_id=p.id AND intro.section='intro'
     JOIN project_pages page ON page.project_id=p.id AND page.section='recruit'
     WHERE a.id=$3 AND p.id=$2 AND ${active}
       AND (a.user_id=$1 OR p.owner_id=$1 OR EXISTS (
         SELECT 1 FROM studio_members m WHERE m.studio_id=s.id AND m.user_id=$1 AND m.role='admin'
       ))`, [userId, projectId, threadId]);
  if (kind === "proposals") ensure(row, 404, "PROPOSAL_NOT_FOUND", "지금 볼 수 없는 제안입니다.");
  ensure(row, 404, "APPLICATION_NOT_FOUND", "지금 볼 수 없는 지원입니다.");
  return row;
}

const cursor = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().max(2147483647));
export async function discussion(db: PoolClient, userId: string, projectId: string,
  kind: Kind, threadId: string, before?: unknown): Promise<ApplicationDiscussion> {
  const { memberId, ...entry } = await authorized(db, userId, projectId, kind, threadId);
  const { replies: table, key } = sources[kind];
  const replies = await db.query<ApplicationReply>(
    `SELECT position,side,message,created_at AS "createdAt" FROM ${table}
       WHERE ${key}=$1 AND ($2::integer IS NULL OR position<$2) ORDER BY position DESC LIMIT 30`,
    [threadId, cursor.optional().parse(before) ?? null]);
  return { ...entry, userId, replies: replies.rows.reverse(),
    participation: entry.studioName ? await participation(db, projectId, memberId) : null };
}

export async function replyToThread(db: PoolClient, userId: string, projectId: string,
  kind: Kind, threadId: string, body: unknown) {
  const entry = await authorized(db, userId, projectId, kind, threadId);
  const { replies: table, key } = sources[kind];
  const { message, requestId } = applicationReplySchema.parse(body);
  // The platform transaction serializes writes. A retry of the same send keeps its original position.
  const old = await one<Pick<ApplicationReply, "message" | "position" | "side">>(db,
    `SELECT message,position,side FROM ${table} WHERE ${key}=$1 AND request_id=$2`,
    [threadId, requestId]);
  if (old) {
    ensure(old.message === message && old.side === entry.side, 409, "IDEMPOTENCY_CONFLICT", "다른 답장에 사용한 요청입니다.");
    return { position: old.position };
  }
  const position = entry.replyCount + 1;
  await db.query(`INSERT INTO ${table}(${key},position,side,message,request_id) VALUES($1,$2,$3,$4,$5)`,
    [threadId, position, entry.side, message, requestId]);
  return { position };
}
