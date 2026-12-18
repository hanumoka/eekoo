import type { PoolClient } from "pg";
import { z } from "zod";
import { createNewsSchema, type ManagedNews, type NewsFeed, type NewsProject, type Subscription } from "@zm/platform-contracts";
import { PUBLIC_GAME_SQL } from "./apps.js";
import { ensure, idSchema } from "./common.js";
import { one } from "./db.js";

export async function subscription(db: PoolClient, userId: string, projectId: string, subscribed?: boolean): Promise<Subscription> {
  const values = [userId, projectId];
  if (subscribed !== undefined) {
    if (subscribed) {
      await db.query("INSERT INTO project_subscriptions(user_id,project_id) VALUES($1,$2) ON CONFLICT DO NOTHING", values);
    } else {
      await db.query("DELETE FROM project_subscriptions WHERE user_id=$1 AND project_id=$2", values);
    }
    return { userId, subscribed };
  }
  return { userId, subscribed: !!await one(db, "SELECT 1 FROM project_subscriptions WHERE user_id=$1 AND project_id=$2", values) };
}

// Evaluate the introduction and the linked game's current release on every read.
// A project with no linked game can publish news before its first release.
const eligible = `FROM projects p
  JOIN project_pages i ON i.project_id=p.id AND i.section='intro' AND i.published
  LEFT JOIN users u ON u.id=p.owner_id
  LEFT JOIN studios s ON s.id=p.studio_id
  LEFT JOIN apps a ON a.id=p.game_id
  LEFT JOIN versions v ON v.id=a.current_version_id
  WHERE u.status IS DISTINCT FROM 'withdrawn' AND (p.game_id IS NULL OR ${PUBLIC_GAME_SQL})
    AND NOT EXISTS (SELECT 1 FROM project_news_stops stop WHERE stop.project_id=p.id)`;
const fields = 'n.id,n.title,n.content,n.created_at AS "createdAt"';
const older = `($2::uuid IS NULL OR n.position < (SELECT position FROM project_news WHERE id=$2))
  ORDER BY n.position DESC LIMIT 21`;
function page<T extends { id: string }>(rows: T[]) {
  return { items: rows.slice(0, 20), next: rows.length > 20 ? rows[19]!.id : null };
}

export async function readNews(db: PoolClient, userId: string, before: unknown, id?: string): Promise<NewsFeed> {
  const projects = (await db.query<NewsProject>(`SELECT p.id,p.name,p.kind,s.name AS "studioName" ${eligible}
    AND EXISTS (SELECT 1 FROM project_subscriptions f WHERE f.user_id=$1 AND f.project_id=p.id)
    ORDER BY p.name,p.id`, [userId])).rows;
  const selected = new Map(projects.map(p => [p.id, p]));
  const { rows } = await db.query<Omit<NewsFeed["items"][number], "project"> & { projectId: string }>(
    `SELECT ${fields},n.project_id AS "projectId" FROM project_news n
     WHERE n.published AND n.project_id=ANY($1::uuid[]) AND ($3::uuid IS NULL OR n.id=$3) AND ${older}`,
    [[...selected.keys()], id ? null : idSchema.optional().parse(before) ?? null, id ?? null]);
  ensure(!id || rows.length, 404, "NEWS_NOT_FOUND", "지금 열 수 없는 소식입니다.");
  return { userId, projects: id ? [] : projects,
    ...page(rows.map(({ projectId, ...post }) => ({ ...post, project: selected.get(projectId)! }))) };
}

// This endpoint is only called after checking the project's current manager.
export async function manageNews(db: PoolClient, userId: string, projectId: string, method: string,
  body: unknown, before: unknown, id?: string) {
  const deliverable = !!await one(db, `SELECT 1 ${eligible} AND p.id=$1`, [projectId]);
  if (!id && method === "GET") {
    const { rows } = await db.query<ManagedNews["items"][number]>(
      `SELECT ${fields},n.published,n.revision FROM project_news n WHERE n.project_id=$1 AND ${older}`,
      [projectId, idSchema.optional().parse(before) ?? null]);
    return { userId, deliverable, ...page(rows) } satisfies ManagedNews;
  }
  if (!id && method === "POST") {
    const input = createNewsSchema.parse(body);
    ensure(deliverable, 409, "NEWS_UNAVAILABLE", "현재 소식을 공개할 수 없습니다.");
    const values = [projectId, input.requestId, input.title, input.content];
    const result = await one<{ id: string }>(db, `INSERT INTO project_news(project_id,request_id,title,content)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, values);
    if (result) return result;
    const previous = await one<{ id: string }>(db, `SELECT id FROM project_news
      WHERE project_id=$1 AND request_id=$2 AND title=$3 AND content=$4`, values);
    ensure(previous, 409, "IDEMPOTENCY_CONFLICT", "다른 소식에 사용한 요청입니다.");
    return previous;
  }
  if (id && method === "PUT") {
    const input = z.object({ published: z.boolean(), revision: z.number().int().nonnegative() }).strict().parse(body);
    ensure(!input.published || deliverable, 409, "NEWS_UNAVAILABLE", "현재 소식을 공개할 수 없습니다.");
    const updated = await one(db, `UPDATE project_news SET published=$3,revision=revision+1
      WHERE project_id=$1 AND id=$2 AND revision=$4 RETURNING published,revision`,
      [projectId, id, input.published, input.revision]);
    ensure(updated, 409, "REVISION_CONFLICT", "소식의 공개 상태를 다시 확인해 주세요.");
    return updated;
  }
  ensure(false, 404, "NEWS_NOT_FOUND");
}
