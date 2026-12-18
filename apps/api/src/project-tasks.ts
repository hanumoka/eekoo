import type { PoolClient } from "pg";
import { z } from "zod";
import {
  applicationReplySchema, createTaskSchema, updateTaskSchema, type ProjectSummary, type ProjectTask,
  type ProjectWork, type TaskDiscussion, type TaskMember,
} from "@zm/platform-contracts";
import { ensure, hash, idSchema } from "./common.js";
import { one } from "./db.js";

// Every caller has checked active participation, not just studio membership or management.
// The client only sees a participant ID scoped to this project, never a teammate's account ID.
async function members(db: PoolClient, projectId: string, userId: string) {
  return (await db.query<TaskMember>(`SELECT m.id,u.profile_name AS name,m.user_id=$2 AS self
    FROM project_participants m JOIN users u ON u.id=m.user_id AND u.status='active'
    WHERE m.project_id=$1 ORDER BY self DESC,u.profile_name,m.id`, [projectId, userId])).rows;
}

const fields = `t.id,t.project_id AS "projectId",t.title,t.state,t.revision,t.assignee_id AS "assigneeId",
  t.updated_at AS "updatedAt",
  coalesce((SELECT max(position) FROM task_replies WHERE task_id=t.id),0) AS "replyCount"`;

export async function taskList(db: PoolClient, projects: string[], onlyAssignee?: string) {
  return (await db.query<ProjectTask>(`SELECT ${fields} FROM project_tasks t
    WHERE t.project_id=ANY($1::uuid[]) AND ($2::uuid IS NULL OR EXISTS (
      SELECT 1 FROM project_participants m WHERE m.project_id=t.project_id AND m.id=t.assignee_id AND m.user_id=$2))
    ORDER BY t.updated_at DESC,t.id`, [projects, onlyAssignee ?? null])).rows;
}

export async function projectWork(db: PoolClient, projectId: string, userId: string): Promise<ProjectWork> {
  return { members: await members(db, projectId, userId), tasks: await taskList(db, [projectId]) };
}

const cursor = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().max(2147483647));
const unavailable = "지금 열 수 없는 작업입니다.";

// This runs in the platform's serialized write transaction. Posts are idempotent, while
// assignee/state edits compare a revision so a stale tab cannot overwrite a teammate's edit.
export async function taskRequest(db: PoolClient, userId: string, project: ProjectSummary,
  method: string, route: string[], body: unknown, before?: unknown) {
  const people = await members(db, project.id, userId);
  const self = people.find(m => m.self);
  ensure(self, 404, "TASK_NOT_FOUND", unavailable);
  const eligible = (id: string) => ensure(people.some(p => p.id === id),
    409, "ASSIGNEE_UNAVAILABLE", "현재 이 프로젝트에 참여하는 사람을 선택해 주세요.");
  if (!route.length && method === "POST") {
    const input = createTaskSchema.parse(body);
    const digest = hash(JSON.stringify(input));
    const existing = await one<{ id: string; request_hash: string }>(db,
      "SELECT id,request_hash FROM project_tasks WHERE creator_id=$1 AND request_id=$2", [self.id, input.requestId]);
    if (existing) {
      ensure(existing.request_hash === digest, 409, "IDEMPOTENCY_CONFLICT", "이미 다른 작업에 사용한 요청입니다.");
      return { id: existing.id };
    }
    eligible(input.assigneeId);
    return one<{ id: string }>(db, `INSERT INTO project_tasks
      (project_id,creator_id,assignee_id,request_id,request_hash,title,description)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [project.id, self.id, input.assigneeId, input.requestId, digest, input.title, input.description]);
  }

  ensure(route[0], 404, "TASK_NOT_FOUND", unavailable);
  const id = idSchema.parse(route[0]);
  const task = await one<TaskDiscussion["task"]>(db,
    `SELECT ${fields},t.description,
      (t.assignee_id IS NULL OR t.assignee_id=$3 OR t.creator_id IS NOT DISTINCT FROM $3) AS "canAssign"
     FROM project_tasks t WHERE t.project_id=$1 AND t.id=$2`, [project.id, id, self.id]);
  ensure(task, 404, "TASK_NOT_FOUND", unavailable);
  if (route.length === 1 && method === "GET") {
    const replies = await db.query<TaskDiscussion["replies"][number]>(
      `SELECT position,author_id AS "authorId",message,created_at AS "createdAt" FROM task_replies
       WHERE task_id=$1 AND ($2::integer IS NULL OR position<$2) ORDER BY position DESC LIMIT 30`,
      [id, cursor.optional().parse(before) ?? null]);
    return { userId, projectName: project.name, studioName: project.studio?.name ?? null,
      members: people, task, replies: replies.rows.reverse() } satisfies TaskDiscussion;
  }
  if (route.length === 1 && method === "PUT") {
    const input = updateTaskSchema.parse(body);
    ensure(input.revision === task.revision, 409, "REVISION_CONFLICT", "작업이 바뀌었습니다. 최신 내용을 확인해 주세요.");
    if ("state" in input) {
      ensure(task.assigneeId === self.id, 403, "ASSIGNEE_REQUIRED", "담당자만 진행 상태를 바꿀 수 있습니다.");
      await db.query("UPDATE project_tasks SET state=$2, revision=revision+1, updated_at=now() WHERE id=$1", [id, input.state]);
    } else {
      ensure(task.canAssign, 403, "CANNOT_ASSIGN", "작업을 만든 사람이나 담당자만 배정을 바꿀 수 있습니다.");
      eligible(input.assigneeId);
      await db.query("UPDATE project_tasks SET assignee_id=$2, revision=revision+1, updated_at=now() WHERE id=$1",
        [id, input.assigneeId]);
    }
    return { revision: task.revision + 1 };
  }
  if (method === "POST" && route.length === 2 && route[1] === "replies") {
    const { requestId, message } = applicationReplySchema.parse(body);
    const old = await one<{ author_id: string | null; position: number; message: string }>(db,
      "SELECT author_id,position,message FROM task_replies WHERE task_id=$1 AND request_id=$2", [id, requestId]);
    if (old) {
      ensure(old.author_id === self.id && old.message === message, 409, "IDEMPOTENCY_CONFLICT", "이미 다른 답장에 사용한 요청입니다.");
      return { position: old.position };
    }
    const position = task.replyCount + 1;
    await db.query("INSERT INTO task_replies(task_id,position,author_id,message,request_id) VALUES($1,$2,$3,$4,$5)",
      [id, position, self.id, message, requestId]);
    await db.query("UPDATE project_tasks SET updated_at=now() WHERE id=$1", [id]);
    return { position };
  }
  ensure(false, 404, "TASK_NOT_FOUND", unavailable);
}
