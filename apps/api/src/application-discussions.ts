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
const latest = `LEFT JOIN LATERAL (
    SELECT position,side,created_at FROM application_replies WHERE application_id=a.id ORDER BY position DESC LIMIT 1
  ) last_reply ON true`;
const recentFirst = "ORDER BY coalesce(last_reply.created_at,a.created_at) DESC,a.id";
const project = `p.id AS "projectId",p.name AS "projectName",s.name AS "studioName"`;
const source = `FROM project_applications a
  JOIN projects p ON p.id=a.project_id
  LEFT JOIN studios s ON s.id=p.studio_id
  LEFT JOIN users creator ON creator.id=p.owner_id
  ${latest}`;
const active = "s.ended_at IS NULL AND creator.status IS DISTINCT FROM 'withdrawn'";

// Sent applications do not make the applicant a participant or grant access to project details.
export async function sentApplications(db: PoolClient, userId: string) {
  return (await db.query<SentApplication>(
    `SELECT ${summary},${project} ${source} WHERE a.user_id=$1 AND ${active} ${recentFirst}`, [userId])).rows;
}

// The project detail handler has already verified management rights.
export async function receivedApplications(db: PoolClient, projectId: string) {
  return (await db.query<ReceivedApplication>(
    `SELECT ${summary},u.profile_name AS name FROM project_applications a JOIN users u ON u.id=a.user_id
      ${latest} WHERE a.project_id=$1 ${recentFirst}`, [projectId])).rows;
}

// Check the specific application, its project and the caller on every read and write.
// Closing the public posting stops new applications but does not publish or erase this discussion.
async function authorized(db: PoolClient, userId: string, projectId: string, applicationId: string) {
  const row = await one<Omit<ApplicationDiscussion, "userId" | "replies" | "participation"> & { applicantId: string }>(db,
    `SELECT ${summary},${project},u.profile_name AS name,page.published AS recruiting,a.user_id AS "applicantId",
       CASE WHEN a.user_id=$1 THEN 'applicant' ELSE 'manager' END AS side
     ${source}
     JOIN users u ON u.id=a.user_id
     JOIN project_pages page ON page.project_id=p.id AND page.section='recruit'
     WHERE a.id=$3 AND p.id=$2 AND ${active}
       AND (a.user_id=$1 OR p.owner_id=$1 OR EXISTS (
         SELECT 1 FROM studio_members m WHERE m.studio_id=s.id AND m.user_id=$1 AND m.role='admin'
       ))`, [userId, projectId, applicationId]);
  ensure(row, 404, "APPLICATION_NOT_FOUND", "지금 볼 수 없는 지원입니다.");
  return row;
}

const cursor = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().max(2147483647));
export async function applicationDiscussion(db: PoolClient, userId: string, projectId: string,
  applicationId: string, before?: unknown): Promise<ApplicationDiscussion> {
  const { applicantId, ...entry } = await authorized(db, userId, projectId, applicationId);
  const replies = await db.query<ApplicationReply>(
    `SELECT position,side,message,created_at AS "createdAt" FROM application_replies
       WHERE application_id=$1 AND ($2::integer IS NULL OR position<$2) ORDER BY position DESC LIMIT 30`,
    [applicationId, cursor.optional().parse(before) ?? null]);
  return { ...entry, userId, replies: replies.rows.reverse(),
    participation: entry.studioName ? await participation(db, projectId, applicantId) : null };
}

export async function replyToApplication(db: PoolClient, userId: string, projectId: string,
  applicationId: string, body: unknown) {
  const entry = await authorized(db, userId, projectId, applicationId);
  const { message, requestId } = applicationReplySchema.parse(body);
  // The platform transaction serializes writes. A retry of the same send keeps its original position.
  const old = await one<Pick<ApplicationReply, "message" | "position" | "side">>(db,
    "SELECT message,position,side FROM application_replies WHERE application_id=$1 AND request_id=$2",
    [applicationId, requestId]);
  if (old) {
    ensure(old.message === message && old.side === entry.side, 409, "IDEMPOTENCY_CONFLICT", "다른 답장에 사용한 요청입니다.");
    return { position: old.position };
  }
  const position = entry.replyCount + 1;
  await db.query("INSERT INTO application_replies(application_id,position,side,message,request_id) VALUES($1,$2,$3,$4,$5)",
    [applicationId, position, entry.side, message, requestId]);
  return { position };
}
