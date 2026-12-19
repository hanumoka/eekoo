import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import {
  maxRecruitmentRoles, newProjectSchema, projectApplicationSchema, projectPageSchema, projectSections,
  type MyProjects, type ProjectAccess, type ProjectDetail, type ProjectPage, type ProjectPublication,
  type ProjectSection, type ProjectSummary, type ProjectGame, type ProjectGameLink, type ProjectSearchItem, type PublicStudio,
} from "@zm/platform-contracts";
import { ensure, hash, idSchema } from "./common.js";
import { audit, one } from "./db.js";
import { PUBLIC_GAME_SQL } from "./apps.js";
import { pendingTransfer, transferRequest } from "./project-transfer.js";
import { setPublisher, studioGamePanel } from "./studio-games.js";
import { editorRoles, roleFields, roleFilter, setRoles } from "./recruitment-roles.js";
import { discussion, managerThreads, memberThreads, replyToThread } from "./application-discussions.js";
import { candidates, propose } from "./project-proposals.js";
import { myJoinRequests, participation, pendingRequests, requestParticipation, resolveParticipation } from "./project-approval.js";
import { manageAdmission, projectAdmission, receivedInvitations, respondToInvitation } from "./project-admission.js";
import { feedbackInbox, sendFeedback } from "./project-feedback.js";
import { projectWork, taskRequest, taskList } from "./project-tasks.js";
import { manageNews, readNews, subscription } from "./project-news.js";
import { outputRequest, projectOutputs, publishedOutputs, supportsOutputs } from "./project-outputs.js";

// Called inside the platform transaction. Only a published page can grant an outsider
// access to a join action. No page text, applicant or account details in this query.
async function visibleProjects(db: PoolClient, userId: string, id?: string, via?: ProjectSection) {
  const rows = await db.query<ProjectSummary>(
    `SELECT p.id,p.name,p.kind,
       CASE WHEN s.id IS NOT NULL THEN json_build_object('id',s.id,'name',s.name,
         'memberMode',p.member_mode,'externalMode',p.external_mode) END AS studio,
       coalesce(p.owner_id=$1 OR m.role='admin',false) AS "canManage",
       m.user_id IS NOT NULL AS member, me.user_id IS NOT NULL AS participant,
       (SELECT count(*)::int FROM project_participants q WHERE q.project_id=p.id) AS "participantCount",
       i.published AS intro,r.published AS recruit
     FROM projects p
       JOIN project_pages i ON i.project_id=p.id AND i.section='intro'
       JOIN project_pages r ON r.project_id=p.id AND r.section='recruit'
       LEFT JOIN users u ON u.id=p.owner_id
       LEFT JOIN studios s ON s.id=p.studio_id
       LEFT JOIN studio_members m ON m.studio_id=s.id AND m.user_id=$1
       LEFT JOIN project_participants me ON me.project_id=p.id AND me.user_id=$1
     WHERE ($2::uuid IS NULL OR p.id=$2)
       AND s.ended_at IS NULL AND u.status IS DISTINCT FROM 'withdrawn'
       AND (p.owner_id=$1 OR m.user_id IS NOT NULL OR me.user_id IS NOT NULL
         OR ($3='intro' AND i.published) OR ($3='recruit' AND r.published))
     ORDER BY p.created_at DESC,p.id`, [userId, id ?? null, via ?? null],
  );
  return rows.rows;
}

async function current(db: PoolClient, userId: string, id: string, via?: ProjectSection) {
  const [project] = await visibleProjects(db, userId, id, via);
  ensure(project && (!via || project[via]), 404, "PROJECT_NOT_FOUND", "프로젝트를 찾을 수 없습니다.");
  return project;
}

export async function myProjects(db: PoolClient, userId: string): Promise<MyProjects> {
  return { userId, projects: await visibleProjects(db, userId), sentApplications: await memberThreads(db, userId, "applications"),
    joinRequests: await myJoinRequests(db, userId) };
}

export async function createProject(db: PoolClient, userId: string, body: unknown): Promise<ProjectSummary> {
  const data = newProjectSchema.parse(body);
  const team = data.owner === "studio" ? data : null;
  if (team) {
    const role = await one(db, `SELECT 1 FROM studio_members m JOIN studios s ON s.id=m.studio_id
      WHERE m.studio_id=$1 AND m.user_id=$2 AND m.role='admin' AND s.ended_at IS NULL`, [team.studioId, userId]);
    ensure(role, 403, "STUDIO_ADMIN_REQUIRED", "이 스튜디오의 관리자만 프로젝트를 만들 수 있습니다.");
  }
  const key = `project:create:${data.requestId}`;
  const signature = hash(JSON.stringify(data));
  const previous = await one<{ signature: string; result: { id: string } }>(db,
    "SELECT signature,result FROM idempotency_results WHERE user_id=$1 AND key=$2", [userId, key]);
  if (previous) {
    ensure(previous.signature === signature, 409, "IDEMPOTENCY_CONFLICT", "다른 내용으로 처리한 요청입니다.");
    return current(db, userId, previous.result.id);
  }
  const id = randomUUID();
  await db.query(`INSERT INTO projects(id,name,kind,owner_id,studio_id,member_mode,external_mode)
    VALUES($1,$2,$3,$4,$5,$6,$7)`, [id, data.name, data.kind, team ? null : userId,
    team?.studioId ?? null, team?.memberMode ?? null, team?.external.allowed ? team.external.mode : null]);
  await db.query("INSERT INTO project_pages(project_id,section) VALUES($1,'intro'),($1,'recruit')", [id]);
  if (!team) {
    await db.query("INSERT INTO project_participants(project_id,user_id) VALUES($1,$2)", [id, userId]);
  } else if (team.memberMode === "automatic") {
    await db.query(`INSERT INTO project_participants(project_id,user_id)
      SELECT $1,user_id FROM studio_members WHERE studio_id=$2`, [id, team.studioId]);
  }
  await db.query("INSERT INTO idempotency_results(user_id,key,signature,result) VALUES($1,$2,$3,$4)",
    [userId, key, signature, { id }]);
  await audit(db, userId, "project.created", id);
  return current(db, userId, id);
}

async function detail(db: PoolClient, userId: string, id: string): Promise<ProjectDetail> {
  const project = await current(db, userId, id);
  const own = { userId, ...project, participation: project.studio ? await participation(db, id, userId) : null,
    teamGame: project.studio && project.kind === "game" ? await studioGamePanel(db,id,userId) : undefined,
    outputs: supportsOutputs(project) && (project.canManage || project.participant)
      ? await projectOutputs(db, project, userId) : undefined,
    work: project.participant ? await projectWork(db, id, userId) : undefined };
  if (!project.canManage) return own;
  const pages = await db.query<ProjectPage & { section: ProjectSection }>(dbPages, [id]);
  const applications = await managerThreads(db, id, "applications");
  const proposals = await managerThreads(db, id, "proposals");
  const bySection = Object.fromEntries(pages.rows.map(({ section, ...page }) => [section, page])) as Record<ProjectSection, ProjectPage>;
  const { roleChoices, roleIds } = await editorRoles(db, id);
  bySection.recruit.roleIds = roleIds;
  const gameLink = project.kind === "game" && !project.studio ? await gameOptions(db, id, userId) : undefined;
  const feedback = await one<{ count: number }>(db, "SELECT count(*)::int AS count FROM project_feedback WHERE project_id=$1", [id]);
  return { ...own, pages: bySection, roleChoices, applications, proposals, gameLink, feedbackCount: feedback?.count ?? 0,
    admission: project.studio ? await projectAdmission(db, id, userId) : undefined,
    transfer: !project.studio ? await pendingTransfer(db, id) : undefined,
    pendingRequests: await pendingRequests(db, id) };
}
const editorFields = `content,published,revision,
  CASE WHEN external_url IS NOT NULL THEN json_build_object('url',external_url,'published',link_published) END AS "externalLink"`;
const dbPages = `SELECT section,${editorFields} FROM project_pages WHERE project_id=$1`;

async function savePage(db: PoolClient, userId: string, id: string, section: ProjectSection, body: unknown) {
  const input = projectPageSchema.parse(body);
  const project = await current(db, userId, id);
  ensure(project.canManage, 403, "PROJECT_MANAGER_REQUIRED", "이 프로젝트를 관리하는 사람만 저장할 수 있습니다.");
  ensure(section === "recruit" || !input.roleIds, 400, "ROLES_ON_RECRUIT_ONLY");
  ensure(section === "intro" || !input.externalLink, 400, "LINK_ON_INTRO_ONLY", "외부 링크는 프로젝트 소개에서만 설정할 수 있습니다.");
  // An omitted field from an older editor keeps the stored link. An explicit null removes it.
  const saved = await one<ProjectPage>(db,
    `UPDATE project_pages SET content=$3, published=$4, revision=revision+1,
       first_published_at=CASE WHEN section='intro' AND $4 THEN coalesce(first_published_at,clock_timestamp()) ELSE first_published_at END,
       external_url=CASE WHEN $6 THEN $7 ELSE external_url END,
       link_published=CASE WHEN $6 THEN $8 ELSE link_published END
     WHERE project_id=$1 AND section=$2 AND revision=$5 RETURNING ${editorFields}`,
    [id, section, input.content, input.published, input.revision, input.externalLink !== undefined,
      input.externalLink?.url ?? null, input.externalLink?.published ?? false]);
  ensure(saved, 409, "REVISION_CONFLICT");
  if (section === "recruit") {
    // Omitting roleIds in an older client must not silently remove existing links.
    if (input.roleIds) await setRoles(db, id, input.roleIds);
    saved.roleIds = input.roleIds ?? (await editorRoles(db, id)).roleIds;
    ensure(saved.roleIds.length <= maxRecruitmentRoles, 400, "TOO_MANY_ROLES",
      `역할을 ${maxRecruitmentRoles}개 이하로 줄여 주세요.`);
  }
  await audit(db, userId, "project.page.saved", id, { section, published: input.published });
  return saved;
}

// Search and shared URLs use the same publication conditions. Game availability is independent.
const publicLink = "page.section='intro' AND page.published AND page.link_published AND page.external_url IS NOT NULL";
const publicFields = (section: ProjectSection) => `p.id,p.name,p.kind,s.name AS "studioName",s.ended_at IS NOT NULL AS ended,page.content,
  CASE WHEN page.section='intro' AND ${PUBLIC_GAME_SQL}
    THEN json_build_object('id',a.id,'name',v.manifest->>'name') END AS game${section === "recruit" ? roleFields : ""}`;
const publicSource = `FROM projects p
  JOIN project_pages page ON page.project_id=p.id
  LEFT JOIN studios s ON s.id=p.studio_id LEFT JOIN users u ON u.id=p.owner_id
  LEFT JOIN apps a ON a.id=p.game_id AND (a.owner_id=p.owner_id OR a.studio_project_id=p.id)
  LEFT JOIN versions v ON v.id=a.current_version_id
  WHERE page.published AND u.status IS DISTINCT FROM 'withdrawn'
    AND (s.ended_at IS NULL OR page.section='intro')`;

// Group by internal identity even for namesakes. Only return projects with a visible page.
export async function searchStudios(db: PoolClient, q: string): Promise<PublicStudio[]> {
  const result = await db.query<PublicStudio>(
    `WITH visible AS (
       SELECT s.id AS team,s.name AS studio,p.id,p.name,p.kind,p.created_at,
         bool_or(page.section='intro') AS intro,bool_or(page.section='recruit') AS recruit
       ${publicSource} AND s.id IS NOT NULL AND s.ended_at IS NULL AND strpos(lower(s.name),lower($1))>0
       GROUP BY s.id,p.id
     )
     SELECT studio AS name,json_agg(json_build_object(
       'id',id,'name',name,'kind',kind,'intro',intro,'recruit',recruit
     ) ORDER BY created_at DESC,id) AS projects
     FROM visible GROUP BY team,studio ORDER BY studio,team LIMIT 200`, [q.trim().slice(0, 100)]);
  return result.rows;
}

export async function searchProjects(db: PoolClient, section: ProjectSection, q: string, roleId?: string): Promise<ProjectSearchItem[]> {
  ensure(section === "recruit" || !roleId, 400, "ROLES_ON_RECRUIT_ONLY");
  const results = await db.query<ProjectSearchItem>(
    `SELECT ${publicFields(section)},(${publicLink}) AS "hasExternalLink" ${publicSource}
       AND page.section=$1 AND ($2='' OR strpos(lower(page.content),lower($2))>0
         OR (page.section='intro' AND strpos(lower(p.name),lower($2))>0))
       ${roleFilter}
     ORDER BY CASE WHEN page.section='intro' AND p.kind IN ('web','tool')
                   THEN coalesce(page.first_published_at,p.created_at) ELSE p.created_at END DESC,p.id LIMIT 200`,
    [section, q.trim().slice(0, 100), roleId ?? null]);
  return results.rows;
}

export async function publicProjectPage(db: PoolClient, id: string, section: ProjectSection): Promise<ProjectPublication> {
  const page = await one<ProjectPublication>(db, `SELECT ${publicFields(section)},page.section,page.revision,
      CASE WHEN ${publicLink} THEN page.external_url END AS "externalUrl",
      (s.ended_at IS NULL AND EXISTS (SELECT 1 FROM project_pages other WHERE other.project_id=p.id
        AND other.section<>page.section AND other.published)) AS linked
    ${publicSource} AND p.id=$1 AND page.section=$2`, [id, section]);
  ensure(page, 404, "PAGE_NOT_PUBLIC", "지금 볼 수 없는 글입니다.");
  if (section === "intro" && supportsOutputs(page)) page.outputs = await publishedOutputs(db, id);
  return page;
}

// Personal projects can point to one of the owner's published games. Linking never transfers ownership.
const availableGames = `FROM apps a JOIN versions v ON v.id=a.current_version_id
  WHERE a.owner_id=$1 AND ${PUBLIC_GAME_SQL}
    AND NOT EXISTS (SELECT 1 FROM projects taken WHERE taken.game_id=a.id AND taken.id<>$2)`;

async function gameOptions(db: PoolClient, id: string, userId: string): Promise<ProjectGameLink> {
  const link = await one<Pick<ProjectGameLink, "gameId" | "revision">>(db,
    'SELECT game_id AS "gameId",game_revision AS revision FROM projects WHERE id=$1 AND owner_id=$2', [id, userId]);
  ensure(link, 404, "PROJECT_NOT_FOUND");
  const choices = await db.query<ProjectGame>(`SELECT a.id,v.manifest->>'name' AS name ${availableGames}
    ORDER BY a.published_at DESC NULLS LAST,a.id`, [userId, id]);
  return { ...link, choices: choices.rows };
}

async function linkGame(db: PoolClient, userId: string, id: string, body: unknown) {
  const { gameId, revision } = z.object({ gameId: idSchema.nullable(), revision: z.number().int().nonnegative() }).strict().parse(body);
  const project = await current(db, userId, id);
  ensure(project.canManage && !project.studio && project.kind === "game", 403,
    "PERSONAL_GAME_REQUIRED", "본인의 개인 게임 프로젝트에서만 연결할 수 있습니다.");
  if (gameId) {
    const game = await one(db, `SELECT a.id ${availableGames} AND a.id=$3`, [userId, id, gameId]);
    ensure(game, 409, "GAME_LINK_UNAVAILABLE", "연결할 수 있는 공개 게임을 다시 선택해 주세요.");
  }
  const saved = await one(db, `UPDATE projects SET game_id=$1,game_revision=game_revision+1
    WHERE id=$2 AND owner_id=$3 AND game_revision=$4 RETURNING game_id AS "gameId",game_revision AS revision`,
    [gameId, id, userId, revision]);
  ensure(saved, 409, "REVISION_CONFLICT");
  await audit(db, userId, "project.game.changed", id, { gameId });
  return saved;
}

function canJoin(p: ProjectSummary): boolean {
  return !p.participant && (p.member ? p.studio?.memberMode : p.studio?.externalMode) === "free";
}

async function access(db: PoolClient, userId: string, id: string, section: ProjectSection): Promise<ProjectAccess> {
  const p = await current(db, userId, id, section);
  const applied = await one<{ id: string }>(db, "SELECT id FROM project_applications WHERE project_id=$1 AND user_id=$2", [id, userId]);
  return { userId, participant: p.participant, canManage: p.canManage, canJoin: canJoin(p),
    participation: p.studio ? await participation(db, id, userId) : null,
    applied: !!applied, applicationId: applied?.id ?? null };
}

async function join(db: PoolClient, userId: string, id: string, body: unknown) {
  const { via } = z.object({ via: z.enum(projectSections).optional() }).strict().parse(body);
  const p = await current(db, userId, id, via);
  ensure(canJoin(p), 403, "FREE_JOIN_REQUIRED", "직접 참여할 수 있는 프로젝트가 아닙니다.");
  await db.query("INSERT INTO project_participants(project_id,user_id) VALUES($1,$2)", [id, userId]);
  await audit(db, userId, "project.joined", id);
  return { participant: true };
}

// Applying for a role does not constitute a request for approval or change participation.
async function apply(db: PoolClient, userId: string, id: string, body: unknown) {
  const data = projectApplicationSchema.parse(body);
  const p = await current(db, userId, id, "recruit");
  ensure(!p.canManage && !p.participant, 403, "ALREADY_INVOLVED", "이미 이 프로젝트를 관리하거나 참여하고 있습니다.");
  const page = await publicProjectPage(db, id, "recruit");
  ensure(page.revision === data.revision, 409, "REVISION_CONFLICT");
  const result = await db.query(`INSERT INTO project_applications(project_id,user_id,message)
    VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [id, userId, data.message]);
  ensure(result.rowCount, 409, "ALREADY_APPLIED", "이미 지원했습니다.");
  return { applied: true };
}

export async function projectRequest(db: PoolClient, userId: string, method: string, route: string[], body: unknown,
  before?: unknown, q?: unknown) {
  if (method === "GET" && route[0] === "news" && route.length <= 2)
    return readNews(db, userId, before, idSchema.optional().parse(route[1]));
  if (method === "GET" && route.length === 1 && route[0] === "activity") {
    const projects = (await visibleProjects(db, userId)).filter(p => p.participant);
    return { userId, projects, tasks: await taskList(db, projects.map(p => p.id), userId),
      invitations: await receivedInvitations(db, userId),
      sentApplications: await memberThreads(db, userId, "applications"),
      receivedProposals: await memberThreads(db, userId, "proposals") };
  }
  if (!route.length) {
    if (method === "GET") return myProjects(db, userId);
    if (method === "POST") return createProject(db, userId, body);
  } else {
    const id = idSchema.parse(route[0]);
    if (route[1] === "publisher" && route.length === 2 && method === "PUT")
      return setPublisher(db,id,userId,body);
    if (route[1] === "transfer" && route.length === 2 && method === "POST")
      return transferRequest(db, id, userId, body);
    if (route[1] === "admission" && route.length === 2 && (method === "PUT" || method === "POST"))
      return manageAdmission(db, id, userId, method, body);
    if (route[1] === "invitations" && route.length === 3 && method === "POST")
      return respondToInvitation(db, id, userId, idSchema.parse(route[2]), body);
    if (route[1] === "outputs")
      return outputRequest(db, userId, await current(db, userId, id), method, route.slice(2), body);
    if (route[1] === "subscription" && route.length === 2 && (method === "GET" || method === "PUT")) {
      const value = method === "PUT" ? z.object({ subscribed: z.boolean() }).strict().parse(body).subscribed : undefined;
      if (value !== false) await publicProjectPage(db, id, "intro");
      return subscription(db, userId, id, value);
    }
    if (route[1] === "news" && route.length <= 3) {
      const project = await current(db, userId, id);
      ensure(project.canManage, 404, "PROJECT_NOT_FOUND", "프로젝트 소식을 관리할 수 없습니다.");
      return manageNews(db, userId, id, method, body, before, idSchema.optional().parse(route[2]));
    }
    if (route[1] === "tasks") {
      const project = await current(db, userId, id);
      ensure(project.participant, 404, "TASK_NOT_FOUND", "현재 참여 중인 프로젝트의 작업만 열 수 있습니다.");
      return taskRequest(db, userId, project, method, route.slice(2), body, before);
    }
    if (method === "POST" && route[1] === "join-requests") {
      if (route.length === 2) return requestParticipation(db, id, userId, body);
      if (route.length === 4 && route[3]) return resolveParticipation(db, id, userId, idSchema.parse(route[2]), route[3], body);
    }
    if (route.length === 2 && (route[1] === "candidates" || route[1] === "proposals")) {
      const project = await current(db, userId, id);
      ensure(project.canManage, 404, "PROJECT_NOT_FOUND", "동료를 찾을 수 없는 프로젝트입니다.");
      if (method === "GET" && route[1] === "candidates") return candidates(db, id, userId, q, before);
      if (method === "POST" && route[1] === "proposals") return propose(db, id, body);
      ensure(false, 404, "NOT_FOUND");
    }
    if ((route[1] === "applications" || route[1] === "proposals") && route[2]) {
      const threadId = idSchema.parse(route[2]);
      if (method === "GET" && route.length === 3) return discussion(db, userId, id, route[1], threadId, before);
      if (method === "POST" && route.length === 4 && route[3] === "replies")
        return replyToThread(db, userId, id, route[1], threadId, body);
    }
    if (route.length === 1 && method === "GET") return detail(db, userId, id);
    if (route.length === 2) {
      if (route[1] === "feedback") {
        if (method === "POST") return sendFeedback(db, userId, await publicProjectPage(db, id, "intro"), body);
        if (method === "GET") {
          const project = await current(db, userId, id);
          ensure(project.canManage, 404, "PROJECT_NOT_FOUND", "받은 의견을 확인할 수 없습니다.");
          return feedbackInbox(db, userId, id, before);
        }
      }
      if (method === "PUT" && route[1] === "game") return linkGame(db, userId, id, body);
      if (method === "PUT") return savePage(db, userId, id, z.enum(projectSections).parse(route[1]), body);
      if (method === "POST" && route[1] === "join") return join(db, userId, id, body);
      if (method === "POST" && route[1] === "applications") return apply(db, userId, id, body);
    }
    if (route.length === 3 && method === "GET" && route[1] === "access")
      return access(db, userId, id, z.enum(projectSections).parse(route[2]));
  }
  ensure(false, 404, "PROJECT_NOT_FOUND", "요청한 경로를 찾을 수 없습니다.");
}

export async function personalProjectCount(db: PoolClient, userId: string) {
  const row = await one<{ count: number }>(db, "SELECT count(*)::int AS count FROM projects WHERE owner_id=$1", [userId]);
  return row?.count ?? 0;
}

export async function withdrawFromProjects(db: PoolClient, userId: string, expected = 0) {
  ensure(await personalProjectCount(db, userId) === expected, 409, "WITHDRAWAL_PROJECTS_CHANGED",
    "개인 프로젝트 수가 바뀌었습니다. 탈퇴 화면을 다시 확인해 주세요.");
  await db.query("DELETE FROM project_applications WHERE user_id=$1 OR project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("DELETE FROM project_proposals WHERE user_id=$1 OR project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("UPDATE users SET collaboration_address=NULL,collaboration_work='' WHERE id=$1", [userId]);
  await db.query("DELETE FROM project_participants WHERE user_id=$1 OR project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("DELETE FROM project_join_requests WHERE user_id=$1 OR project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("DELETE FROM project_invitations WHERE user_id=$1", [userId]);
  await db.query("DELETE FROM project_transfers WHERE project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("DELETE FROM project_auto_exclusions WHERE user_id=$1", [userId]);
  await db.query("DELETE FROM project_subscriptions WHERE user_id=$1 OR project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("DELETE FROM project_news WHERE project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("UPDATE users SET portfolio_share_id=NULL WHERE id=$1", [userId]);
  await db.query("DELETE FROM project_outputs WHERE project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("UPDATE project_contributions SET user_id=NULL,selected=false WHERE user_id=$1", [userId]);
  await db.query("DELETE FROM project_feedback WHERE user_id=$1 OR project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
  await db.query("UPDATE project_pages SET published=false WHERE project_id IN (SELECT id FROM projects WHERE owner_id=$1)", [userId]);
}
