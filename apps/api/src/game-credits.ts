import { z } from "zod";
import type { PoolClient } from "pg";
import { creditTasks, type CreditRoster, type GameContribution, type MyGameContribution } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { one } from "./db.js";
import { PUBLIC_GAME_SQL, type AppRow } from "./apps.js";

const revision = z.number().int().nonnegative();
const work = z.string().trim().min(1).max(240);
const confirmed = { work, retained:z.enum(creditTasks), newWorkConfirmed:z.literal(true) };
const register = z.object({ ...confirmed, period:idSchema, workedOn:z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const edit = z.object({ ...confirmed, revision }).strict();
const changed="기여 기록이 바뀌었습니다. 최신 설명과 공개 상태를 다시 확인해 주세요.";

// Work must have happened during this participation period and before that version was uploaded.
// Keep dates in the same time zone on the management screen and at the write boundary.
const periods = `SELECT h.id,u.profile_name AS name,h.user_id IS NULL AS withdrawn,
    to_char(h.joined_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS "from",
    to_char(least(h.left_at,v.created_at) AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS until
  FROM project_work_periods h JOIN versions v ON v.id=$2
  LEFT JOIN users u ON u.id=h.user_id
  WHERE h.project_id=$1 AND h.joined_at<=v.created_at`;

export async function teamCredits(db:PoolClient,app:AppRow,version:string,method:string,tail:string[],body:unknown) {
  // The caller checks project-specific publishing rights in the same transaction.
  ensure(app.studio_project_id && await one(db,"SELECT 1 FROM versions WHERE id=$1 AND app_id=$2",[version,app.id]),
    404,"VERSION_NOT_FOUND","이 팀 게임의 버전을 선택해 주세요.");
  const params=[app.studio_project_id,version];
  if (method==="GET" && !tail.length) {
    const history=await db.query<CreditRoster["periods"][number]>(periods+" ORDER BY h.joined_at DESC,h.id",params);
    const roster=await db.query<{id:string;name:string|null;work:string;retained:typeof creditTasks[number];revision:number;anonymous:boolean}>(`
      SELECT c.id,u.profile_name AS name,c.work,c.retained_work AS retained,c.revision,c.user_id IS NULL AS anonymous
      FROM game_credits c LEFT JOIN users u ON u.id=c.user_id WHERE c.version_id=$1 ORDER BY c.id`,[version]);
    return {periods:history.rows,records:roster.rows.map(({anonymous,...r})=>anonymous?{work:r.work}:r)} satisfies CreditRoster;
  }
  if (method==="POST" && !tail.length) {
    const input=register.parse(body);
    const day=new Date(input.workedOn+"T00:00:00Z");
    ensure(!Number.isNaN(day.getTime()) && day.toISOString().startsWith(input.workedOn),400,"INVALID_DATE","작업 날짜를 확인해 주세요.");
    const entry=await one<{user_id:string|null}>(db,`SELECT h.user_id FROM (${periods}) d
      JOIN project_work_periods h ON h.id=d.id WHERE d.id=$3 AND $4 BETWEEN d."from" AND d.until`,
      [...params,input.period,input.workedOn]);
    ensure(entry,409,"WORK_PERIOD_REQUIRED","그 버전을 올리기 전 프로젝트에 참여한 날짜를 선택해 주세요.");
    const inserted=await one(db,`INSERT INTO game_credits(version_id,user_id,work,retained_work)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
      [version,entry.user_id,entry.user_id?input.work:input.retained,input.retained]);
    ensure(inserted,409,"DUPLICATE_CREDIT","이 버전에 이미 등록했습니다. 기존 작업 설명을 수정해 주세요.");
    return {saved:true};
  }
  if (method==="PUT" && tail.length===1) {
    const input=edit.parse(body);
    const id=idSchema.parse(tail[0]);
    const row=await one<{revision:number;user_id:string|null;work:string}>(db,
      "SELECT revision,user_id,work FROM game_credits WHERE version_id=$1 AND id=$2",[version,id]);
    ensure(row,404,"CREDIT_NOT_FOUND");
    if (!row.user_id) {
      // A withdrawal may have finished while the manager had this form open.
      await db.query("UPDATE game_credits SET work=$2,retained_work=$2 WHERE id=$1",[id,input.retained]);
      return {saved:true};
    }
    ensure(row.revision===input.revision,409,"CREDIT_CHANGED",changed);
    await db.query(`UPDATE game_credits SET work=$2,retained_work=$3,revision=revision+1,
      selected=selected AND work=$2,choice=CASE WHEN work=$2 THEN choice ELSE 'pending' END WHERE id=$1`,
      [id,input.work,input.retained]);
    return {saved:true};
  }
  ensure(false,404,"CREDIT_NOT_FOUND");
}

const source=`FROM game_credits c JOIN versions contributed ON contributed.id=c.version_id
  JOIN apps a ON a.id=contributed.app_id LEFT JOIN versions v ON v.id=a.current_version_id
  JOIN users u ON u.id=c.user_id AND u.status='active'`;
const released=`EXISTS(SELECT 1 FROM studio_releases r WHERE r.version_id=c.version_id)`;
const visible=`(${released} AND ${PUBLIC_GAME_SQL})`;
const fields=`a.name AS game,contributed.version,c.work`;

export async function profileGames(db:PoolClient,user:string) {
  return (await db.query<GameContribution>(`SELECT ${fields} ${source}
    JOIN projects p ON p.id=a.studio_project_id
    JOIN project_pages i ON i.project_id=p.id AND i.section='intro' AND i.published
    WHERE c.user_id=$1 AND c.selected AND c.choice='accepted' AND ${visible}
    ORDER BY a.name,contributed.sequence DESC,c.id`,[user])).rows;
}
export async function myGameCredits(db:PoolClient,user:string) {
  return (await db.query<MyGameContribution>(`SELECT ${fields},c.id,c.choice,c.revision,c.selected,
      coalesce(c.display_name,u.profile_name,'') AS name,${released} AS released,
      (${visible} AND EXISTS(SELECT 1 FROM project_pages i WHERE i.project_id=a.studio_project_id
        AND i.section='intro' AND i.published)) AS available
    ${source} WHERE c.user_id=$1 AND a.deleted_at IS NULL ORDER BY a.name,contributed.sequence DESC,c.id`,[user])).rows;
}
const decision=z.discriminatedUnion("action",[
  z.object({action:z.literal("accept"),revision,name:z.string().trim().min(1).max(40),work}).strict(),
  z.object({action:z.literal("hide"),revision}).strict(),
  z.object({action:z.literal("profile"),revision,selected:z.boolean()}).strict(),
]);

export async function chooseCredit(db:PoolClient,user:string,id:string,body:unknown) {
  const data=decision.parse(body);
  const own=await one<{revision:number;choice:string;work:string;released:boolean}>(db,`
    SELECT c.revision,c.choice,c.work,${released} AS released ${source}
      WHERE c.id=$1 AND c.user_id=$2 AND a.deleted_at IS NULL`,[id,user]);
  ensure(own,404,"CREDIT_NOT_FOUND","본인의 기여 기록을 확인해 주세요.");
  ensure(own.revision===data.revision,409,"CREDIT_CHANGED",changed);
  if (data.action==="profile") {
    ensure(!data.selected || (own.choice==="accepted" && own.released),409,"CREDIT_HIDDEN",
      "공개한 적이 있는 버전에서 이름 공개에 동의한 뒤 선택해 주세요.");
    await db.query("UPDATE game_credits SET selected=$2,revision=revision+1 WHERE id=$1",[id,data.selected]);
  } else if (data.action==="accept") {
    ensure(own.work===data.work,409,"CREDIT_CHANGED",changed);
    await db.query("UPDATE game_credits SET display_name=$2,choice='accepted',revision=revision+1 WHERE id=$1",[id,data.name]);
  } else {
    await db.query("UPDATE game_credits SET choice='hidden',selected=false,revision=revision+1 WHERE id=$1",[id]);
  }
  return {saved:true};
}

export async function anonymizeGameCredits(db:PoolClient,user:string) {
  await db.query(`UPDATE game_credits SET user_id=NULL,display_name=NULL,work=retained_work,choice='hidden',
    selected=false,revision=0 WHERE user_id=$1`,[user]);
  await db.query("UPDATE project_work_periods SET user_id=NULL WHERE user_id=$1",[user]);
}
