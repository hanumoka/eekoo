import type { PoolClient } from "pg";
import { z } from "zod";
import { contributionSchema, createOutputSchema, type MyContribution, type MyPortfolio, type OutputSummary,
  type PortfolioItem, type PortfolioView, type ProjectOutput, type ProjectSummary } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { one } from "./db.js";
import { chooseCredit, myGameCredits, profileGames } from "./game-credits.js";

const version = z.number().int().nonnegative();
const conflict = "다른 화면에서 바뀌었습니다. 최신 내용을 확인해 주세요.";
const missing = "지금 볼 수 없는 결과물입니다.";
export function supportsOutputs(p: Pick<ProjectSummary, "kind">) {
  return p.kind === "web" || p.kind === "tool";
}

// Called only for a published introduction. Omit the whole internal contribution list.
export async function publishedOutputs(db: PoolClient, projectId: string) {
  return (await db.query<OutputSummary>(`SELECT id,title,description,url FROM project_outputs
    WHERE project_id=$1 AND published ORDER BY created_at DESC,id`, [projectId])).rows;
}

export async function projectOutputs(db: PoolClient, p: ProjectSummary, userId: string) {
  return (await db.query<ProjectOutput>(`SELECT o.id,o.title,o.description,o.url,o.published,o.revision,
    coalesce((SELECT json_agg(json_build_object('name',u.profile_name,'self',coalesce(c.user_id=$2,false),
      'work',c.work,'taskId',CASE WHEN $3 THEN c.task_id END) ORDER BY c.created_at,c.id)
      FROM project_contributions c LEFT JOIN users u ON u.id=c.user_id WHERE c.output_id=o.id),'[]') AS contributions
    FROM project_outputs o WHERE o.project_id=$1 ORDER BY o.created_at DESC,o.id`,
    [p.id, userId, p.participant])).rows;
}

export async function outputRequest(db: PoolClient, userId: string, p: ProjectSummary, method: string,
  route: string[], body: unknown) {
  ensure(supportsOutputs(p) && (p.canManage || p.participant), 404, "OUTPUT_NOT_FOUND", missing);
  if (!route.length && method === "POST") {
    const data = createOutputSchema.parse(body);
    const values = [p.id, data.requestId, data.title, data.description, data.url];
    const result = await one(db, `INSERT INTO project_outputs(project_id,request_id,title,description,url)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`, values);
    if (result) return result;
    const previous = await one(db, `SELECT id FROM project_outputs WHERE project_id=$1 AND request_id=$2
      AND title=$3 AND description=$4 AND url IS NOT DISTINCT FROM $5`, values);
    ensure(previous, 409, "IDEMPOTENCY_CONFLICT");
    return previous;
  }
  const outputId = idSchema.parse(route[0]);
  if (route.length === 1 && method === "PUT") {
    ensure(p.canManage, 403, "PROJECT_MANAGER_REQUIRED", "프로젝트 관리자만 결과물을 공개할 수 있습니다.");
    const input = z.object({ published: z.boolean(), revision: version }).strict().parse(body);
    ensure(!input.published || p.intro, 409, "INTRO_REQUIRED", "프로젝트 소개를 먼저 공개해 주세요.");
    const updated = await one(db, `UPDATE project_outputs SET published=$3,revision=revision+1
      WHERE project_id=$1 AND id=$2 AND revision=$4 RETURNING published,revision`,
      [p.id, outputId, input.published, input.revision]);
    ensure(updated, 409, "REVISION_CONFLICT", conflict);
    return updated;
  }
  if (route.length === 2 && route[1] === "contributions" && method === "POST") {
    ensure(p.participant, 403, "PARTICIPATION_REQUIRED", "참여자만 본인이 한 일을 기록할 수 있습니다.");
    const data = contributionSchema.parse(body);
    ensure(await one(db, "SELECT 1 FROM project_outputs WHERE project_id=$1 AND id=$2", [p.id, outputId]),
      404, "OUTPUT_NOT_FOUND", missing);
    const values = [userId, data.requestId, outputId, data.work, data.taskId];
    const previous = await one<{ id: string; same: boolean }>(db, `SELECT id,
      (output_id=$3 AND work=$4 AND task_id IS NOT DISTINCT FROM $5) AS same FROM project_contributions
      WHERE user_id=$1 AND request_id=$2`, values);
    if (previous) {
      ensure(previous.same, 409, "IDEMPOTENCY_CONFLICT");
      return { id: previous.id };
    }
    if (data.taskId) {
      const assigned = await one(db, `SELECT 1 FROM project_tasks t JOIN project_participants m
        ON m.id=t.assignee_id AND m.project_id=t.project_id
        WHERE t.id=$1 AND t.project_id=$2 AND m.user_id=$3 AND t.state='done'`, [data.taskId, p.id, userId]);
      ensure(assigned, 409, "TASK_UNAVAILABLE", "이 프로젝트에서 본인이 맡아 완료한 작업을 선택해 주세요.");
    }
    return one(db, `INSERT INTO project_contributions(user_id,request_id,output_id,work,task_id)
      VALUES($1,$2,$3,$4,$5) RETURNING id`, values);
  }
  ensure(false, 404, "OUTPUT_NOT_FOUND", missing);
}

// Use the same current conditions for selection, member profiles and anonymous links.
// Work is an explicitly written contribution, never the task title, notes or replies.
const available = "(i.published AND o.published AND owner.status IS DISTINCT FROM 'withdrawn')";
const source = `FROM project_contributions c
  JOIN project_outputs o ON o.id=c.output_id
  JOIN projects p ON p.id=o.project_id AND p.kind IN ('web','tool')
  JOIN project_pages i ON i.project_id=p.id AND i.section='intro'
  LEFT JOIN users owner ON owner.id=p.owner_id
  LEFT JOIN studios s ON s.id=p.studio_id`;
const fields = `p.id AS "projectId",p.name AS "projectName",s.name AS "studioName",p.kind,o.id AS "outputId",o.title AS output,c.work`;

export async function portfolioView(db: PoolClient, key: string, shared: boolean): Promise<PortfolioView> {
  const profile = await one<{ id: string; name: string | null }>(db, `SELECT id,profile_name AS name FROM users
    WHERE ${shared ? "portfolio_share_id" : "portfolio_id"}=$1 AND status='active'`, [key]);
  ensure(profile, 404, "PORTFOLIO_NOT_FOUND", "지금 열 수 없는 포트폴리오입니다.");
  const items = (await db.query<PortfolioItem>(`SELECT ${fields} ${source}
    WHERE c.user_id=$1 AND c.selected AND ${available} ORDER BY c.created_at DESC,c.id`, [profile.id])).rows;
  const games=await profileGames(db,profile.id);
  return { name: profile.name, items, ...(games.length?{games}:{}) };
}

export async function myPortfolio(db: PoolClient, userId: string, method: string, route: string[], body: unknown) {
  if (method === "GET" && !route.length) {
    const profile = await one<Omit<MyPortfolio, "contributions">>(db, `SELECT id AS "userId",portfolio_id AS "memberId",
      portfolio_share_id AS "shareId",portfolio_revision AS revision FROM users WHERE id=$1`, [userId]);
    ensure(profile, 404, "PROFILE_NOT_FOUND");
    const { rows } = await db.query<MyContribution>(`SELECT ${fields},c.id,c.selected,c.revision,${available} AS available
      ${source} WHERE c.user_id=$1 ORDER BY c.created_at DESC,c.id`, [userId]);
    const games=await myGameCredits(db,userId);
    return { ...profile, contributions: rows, ...(games.length?{games}:{}) } satisfies MyPortfolio;
  }
  if (method==="PUT" && route[0]==="games" && route.length===2)
    return chooseCredit(db,userId,idSchema.parse(route[1]),body);
  if (method === "PUT" && route.length === 1 && route[0] === "sharing") {
    const { enabled, revision } = z.object({ enabled: z.boolean(), revision: version }).strict().parse(body);
    const result = await one(db, `UPDATE users SET portfolio_share_id=CASE WHEN $2
      THEN coalesce(portfolio_share_id,gen_random_uuid()) ELSE NULL END,portfolio_revision=portfolio_revision+1
      WHERE id=$1 AND portfolio_revision=$3 RETURNING portfolio_share_id AS "shareId",portfolio_revision AS revision`,
      [userId, enabled, revision]);
    ensure(result, 409, "REVISION_CONFLICT", conflict);
    return result;
  }
  if (method === "PUT" && route.length === 2 && route[0] === "contributions") {
    const { selected, revision } = z.object({ selected: z.boolean(), revision: version }).strict().parse(body);
    const id = idSchema.parse(route[1]);
    const own = await one<{ available: boolean; revision: number }>(db,
      `SELECT ${available} AS available,c.revision ${source} WHERE c.user_id=$1 AND c.id=$2`, [userId, id]);
    ensure(own, 404, "CONTRIBUTION_NOT_FOUND", "내가 기록한 기여를 찾을 수 없습니다.");
    ensure(own.revision === revision, 409, "REVISION_CONFLICT", conflict);
    ensure(!selected || own.available, 409, "OUTPUT_PRIVATE", "소개와 해당 결과물을 모두 공개한 뒤 표시할 수 있습니다.");
    const changed = await one(db, `UPDATE project_contributions SET selected=$3,revision=revision+1
      WHERE user_id=$1 AND id=$2 AND revision=$4 RETURNING selected,revision`, [userId, id, selected, revision]);
    ensure(changed, 409, "REVISION_CONFLICT", conflict);
    return changed;
  }
  ensure(false, 404, "PORTFOLIO_NOT_FOUND");
}
