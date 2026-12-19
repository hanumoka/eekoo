import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { GAME_TEXT_MAX, type TeamGame } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { audit, one } from "./db.js";
import { PUBLIC_GAME_SQL, type AppRow } from "./apps.js";

export async function studioRole(db: PoolClient, project: string, actor: string) {
  return one<{admin:boolean; can_publish:boolean}>(db, `SELECT admin,can_publish
    FROM studio_game_roles WHERE project_id=$1 AND user_id=$2`,[project,actor]);
}

export async function studioGamePanel(db: PoolClient, project: string, user: string): Promise<TeamGame | undefined> {
  const role=await studioRole(db,project,user);
  if (!role) return;
  const game=await one<NonNullable<TeamGame["game"]>>(db,
    "SELECT id,name FROM apps WHERE studio_project_id=$1 AND deleted_at IS NULL",[project]);
  const candidates=role.admin ? (await db.query<NonNullable<TeamGame["candidates"]>[number]>(`
    SELECT pp.id,u.profile_name AS name,x.participant_id IS NOT NULL AS publisher
    FROM project_participants pp JOIN studio_game_roles g ON g.project_id=pp.project_id AND g.user_id=pp.user_id
    JOIN users u ON u.id=pp.user_id LEFT JOIN project_publishers x ON x.participant_id=pp.id
    WHERE pp.project_id=$1 AND NOT g.admin AND u.status='active' ORDER BY u.profile_name,pp.id`,[project])).rows : undefined;
  const original=role.can_publish && !game ? await one<NonNullable<TeamGame["original"]>>(db,`
    SELECT a.id,v.manifest->>'name' AS name FROM projects p JOIN apps a ON a.id=p.original_game_id
    JOIN versions v ON v.id=a.current_version_id WHERE p.id=$1 AND ${PUBLIC_GAME_SQL}`,[project]) : undefined;
  return {game:game??null,canPublish:role.can_publish,candidates,original};
}

export async function setPublisher(db:PoolClient,project:string,user:string,body:unknown) {
  const {id,enabled}=z.object({id:idSchema,enabled:z.boolean()}).strict().parse(body);
  ensure((await studioRole(db,project,user))?.admin,403,"STUDIO_ADMIN_REQUIRED","스튜디오 관리자만 지정할 수 있습니다.");
  const person=await one<{membership:string}>(db,`
    SELECT m.id AS membership FROM project_participants pp JOIN projects p ON p.id=pp.project_id
    JOIN studio_members m ON m.studio_id=p.studio_id AND m.user_id=pp.user_id
    JOIN users u ON u.id=m.user_id AND u.status='active'
    WHERE pp.id=$1 AND pp.project_id=$2 AND m.role='member'`,[id,project]);
  ensure(person,409,"PUBLISHER_UNAVAILABLE","현재 참여 중인 내부 구성원을 선택해 주세요.");
  const result=enabled
    ? await db.query("INSERT INTO project_publishers(participant_id,membership_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[id,person.membership])
    : await db.query("DELETE FROM project_publishers WHERE participant_id=$1",[id]);
  ensure(result.rowCount,409,"PUBLISHER_CHANGED","공개 담당자 목록을 새로고침해 주세요.");
  await audit(db,user,enabled?"project.publisher_added":"project.publisher_removed",project,{id});
  return {enabled};
}

export async function registerStudioGame(db:PoolClient, user:string, project:string, name:string, controls:string, original?:string) {
  ensure((await studioRole(db,project,user))?.can_publish,403,"PUBLISHER_REQUIRED",
    "현재 스튜디오 관리자와 이 프로젝트의 공개 담당자만 등록할 수 있습니다.");
  const source=await one<{original_game_id:string|null}>(db,"SELECT original_game_id FROM projects WHERE id=$1 FOR UPDATE",[project]);
  ensure(source,404,"PROJECT_NOT_FOUND");
  if (original) {
    ensure(!source.original_game_id || source.original_game_id===original,409,"ORIGINAL_CHANGED","전환 전 연결한 원작을 확인해 주세요.");
    ensure(await one(db,`SELECT 1 FROM apps a JOIN versions v ON v.id=a.current_version_id
      WHERE a.id=$1 AND a.owner_id IS NOT NULL AND ${PUBLIC_GAME_SQL}`,[original]),404,"ORIGINAL_NOT_FOUND","공개 중인 개인 게임을 확인해 주세요.");
  }
  const id=randomUUID();
  ensure(await one(db,`INSERT INTO apps(id,studio_project_id,name,controls,original_game_id)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,[id,project,name,controls,source.original_game_id??original??null]),
    409,"GAME_EXISTS","이 프로젝트에 이미 등록된 팀 게임이 있습니다.");
  await db.query("UPDATE projects SET game_id=$1,game_revision=game_revision+1 WHERE id=$2",[id,project]);
  await audit(db,user,"studio.game_created",id,{project});
  return {id,name,studioProjectId:project};
}

export async function confirmDistribution(db:PoolClient,app:AppRow,user:string,version:string,confirmed?:boolean) {
  if (!app.studio_project_id) return;
  ensure(confirmed,400,"DISTRIBUTION_REQUIRED","팀을 떠난 뒤에도 스튜디오가 이 버전을 배포할 수 있는지 확인해 주세요.");
  await db.query(`INSERT INTO studio_releases(app_id,version_id,actor_id,wording)
    VALUES($1,$2,$3,'studio-distribution-v1')`,[app.id,version,user]);
}

export async function keptTeamGames(db:PoolClient,user:string) {
  return (await one<{n:number}>(db,`SELECT count(DISTINCT r.app_id)::int AS n FROM studio_releases r
    JOIN apps a ON a.id=r.app_id WHERE r.actor_id=$1 AND a.deleted_at IS NULL`,[user]))!.n;
}

export async function changeNotes(db:PoolClient,app:AppRow,user:string,version:string,body:unknown) {
  const data=z.object({notes:z.string().trim().max(GAME_TEXT_MAX),revision:z.number().int().nonnegative()}).strict().parse(body);
  ensure(await one(db,`UPDATE versions SET update_notes=$3,notes_revision=notes_revision+1
    WHERE id=$1 AND app_id=$2 AND notes_revision=$4 RETURNING id`,[version,app.id,data.notes,data.revision]),
    409,"NOTES_CHANGED","선택한 버전과 최신 업데이트 내용을 확인해 주세요.");
  await audit(db,user,"version.notes_changed",version,{app:app.id});
  const current=app.published && app.availability==="allowed" && app.current_version_id
    ? await one<{version:string}>(db,"SELECT version FROM versions WHERE id=$1",[app.current_version_id]) : null;
  return { currentVersion: current?.version??null };
}
