import type { PoolClient } from "pg";
import { z } from "zod";
import type { MakerReview, RightsGame, RightsReview } from "@zm/platform-contracts";
import { ensure, hash, idSchema, reasonSchema, secret } from "./common.js";
import { one } from "./db.js";
import { changeAvailability } from "./availability.js";

const fields=z.object({
  email:z.string().trim().email().max(254), work:reasonSchema, reason:reasonSchema,
  url:z.string().trim().max(512).optional(), game:z.string().trim().max(160).optional(),
  creator:z.string().trim().max(160).optional(),
}).strict();
const revision=z.number().int().nonnegative();

export async function submitRights(db:PoolClient,origin:string,body:unknown) {
  const parsed=fields.safeParse(body);
  ensure(parsed.success,400,"FORM_REQUIRED","회신 이메일, 문제가 된 작업, 이의 사유를 확인해 주세요.");
  const input=parsed.data;
  if(input.url) {
    let link:URL|undefined;
    try { link=new URL(input.url); } catch { /* handled below */ }
    ensure(link && link.origin===origin && !link.username && !link.password &&
      /^\/games\/[^/]+$/.test(link.pathname) && idSchema.safeParse(link.pathname.split("/")[2]).success,
      400,"GAME_LINK","게임 소개의 공유 주소를 입력해 주세요.");
  } else ensure(input.game && input.creator,400,"GAME_REQUIRED","주소가 없으면 게임 이름과 제작자 또는 스튜디오 이름을 적어 주세요.");
  const target=input.url || input.game+" · "+input.creator;
  // No account or game lookup. A private game and a nonexistent game have identical responses.
  const token=secret();
  await db.query(`WITH c AS (INSERT INTO rights_cases(email,target,work,reason,token_hash)
    VALUES($1,$2,$3,$4,$5) RETURNING id,email)
    INSERT INTO rights_mail(case_id,recipient,subject,content,link)
    SELECT id,email,'Eekoo 배포 권한 이의 확인','회신 주소를 확인하면 접수됩니다.',$6 FROM c`,
    [input.email,target,input.work,input.reason,hash(token),origin+"/rights#verify="+token]);
  return {state:"pending"};
}

export async function confirmRights(db:PoolClient,body:unknown) {
  const {token}=z.object({token:z.string().min(20).max(200)}).strict().parse(body);
  const result=await db.query(`UPDATE rights_cases SET verified_at=coalesce(verified_at,now())
    WHERE token_hash=$1 AND (verified_at IS NOT NULL OR created_at>now()-interval '15 minutes')`,[hash(token)]);
  ensure(result.rowCount,400,"LINK_EXPIRED","확인 링크가 유효하지 않습니다. 양식을 다시 제출해 주세요.");
  return {state:"confirmed"};
}

const gameSql=`SELECT a.id,a.name,coalesce(s.name,u.creator_name) AS creator,a.revision,
  s.ended_at IS NOT NULL AS ended,a.availability<>'allowed' AS stopped,
  (SELECT json_agg(json_build_object('id',v.id,'label',v.version) ORDER BY v.sequence DESC)
    FROM versions v WHERE v.app_id=a.id) AS versions
  FROM apps a LEFT JOIN users u ON u.id=a.owner_id LEFT JOIN projects p ON p.id=a.studio_project_id
  LEFT JOIN studios s ON s.id=p.studio_id WHERE a.deleted_at IS NULL AND a.closure<>'closed'
  AND EXISTS(SELECT 1 FROM versions WHERE app_id=a.id)`;
const shared=`c.id,c.outcome,c.asked_at AS "askedAt",
  c.asked_at+interval '336 hours' AS due,v.version`;
const pending=`FROM rights_replies r JOIN rights_mail m ON m.id=r.mail_id WHERE m.case_id=c.id AND r.attached_at IS NULL`;
const reviewSql=`SELECT ${shared},c.revision,c.email,c.target,c.work,c.reason,c.verified_at AS "verifiedAt",
  c.app_id AS "gameId",c.version_id AS "versionId",c.evidence_at+interval '336 hours' AS "evidenceDue",
  c.attached_at AS "attachedAt",c.answered_at AS "answeredAt",c.stopped,
  (c.closed_at IS NULL AND c.evidence_at IS NOT NULL AND c.attached_at IS NULL
    AND c.evidence_at+interval '336 hours'<=now()) AS overdue,
  (c.closed_at IS NULL AND c.asked_at IS NOT NULL AND c.answered_at IS NULL
    AND c.asked_at+interval '336 hours'<=now()) AS "makerOverdue",
  coalesce((SELECT json_agg(json_build_object('id',r.id,'mail',m.content,'content',r.content,
    'at',r.arrived_at) ORDER BY r.arrived_at) ${pending}),'[]') AS replies,
  coalesce((SELECT json_agg(json_build_object('kind',kind,'content',content,'at',created_at)
    ORDER BY id) FROM rights_events WHERE case_id=c.id),'[]') AS history
  FROM rights_cases c LEFT JOIN versions v ON v.id=c.version_id WHERE c.verified_at IS NOT NULL`;

async function record(db:PoolClient,id:string,user:string,kind:string,content:string) {
  await db.query("INSERT INTO rights_events(case_id,actor_id,kind,content) VALUES($1,$2,$3,$4)",[id,user,kind,content]);
  await db.query("UPDATE rights_cases SET revision=revision+1 WHERE id=$1",[id]);
  return {ok:true};
}

async function notifyCreator(db:PoolClient,id:string) {
  await db.query(`INSERT INTO rights_mail(case_id,recipient,subject,content)
    SELECT DISTINCT c.id,u.account_email,'Eekoo 게임 관리','새 요청이나 안내가 있습니다. 게임 관리 화면을 확인해 주세요.'
    FROM rights_cases c JOIN apps a ON a.id=c.app_id
    JOIN users u ON (u.id=a.owner_id OR EXISTS(SELECT 1 FROM studio_game_roles g
      WHERE g.project_id=a.studio_project_id AND g.user_id=u.id AND g.can_publish))
    WHERE c.id=$1 AND u.status='active' AND u.account_email IS NOT NULL AND a.deleted_at IS NULL`,[id]);
}

// Keep the maker projection independent of the operator record and the private mail thread.
export async function makerRights(db:PoolClient,game:string,user:string,method:string,tail:string[],body:unknown) {
  if(method==="GET" && !tail.length) return (await db.query<MakerReview>(`SELECT ${shared},
    (SELECT count(*)::integer FROM rights_events WHERE case_id=c.id AND kind IN ('ask','answer','missing','insufficient','additional')) AS revision,
    (SELECT json_agg(json_build_object('kind',kind,'content',content,'at',created_at) ORDER BY id)
     FROM rights_events WHERE case_id=c.id AND kind IN ('ask','answer','missing','insufficient','additional')) AS history
    FROM rights_cases c JOIN versions v ON v.id=c.version_id
    WHERE c.app_id=$1 AND (c.asked_at IS NOT NULL OR EXISTS(
      SELECT 1 FROM rights_events WHERE case_id=c.id AND kind='insufficient')) ORDER BY c.verified_at DESC`,[game])).rows;
  ensure(method==="POST" && tail.length===1,404,"NOT_FOUND");
  const id=idSchema.parse(tail[0]);
  const data=z.object({action:z.enum(["answer","additional"]),content:reasonSchema,revision}).strict().parse(body);
  const c=await one<RightsReview>(db,reviewSql+" AND c.id=$1 AND c.app_id=$2",[id,game]);
  ensure(c,404,"NOT_FOUND");
  ensure(!data.content.normalize("NFKC").includes("@"),400,"PRIVATE_EMAIL","답변에 연락처를 포함하지 마세요.");
  if(data.action==="answer") {
    ensure(c.askedAt,404,"NOT_FOUND");
    // Only changes visible to the maker invalidate an open reply, never a stop or a private email.
    const visible=c.history.filter(h=>["ask","answer","missing","insufficient","additional"].includes(h.kind));
    ensure(visible.length===data.revision && !c.outcome && !c.answeredAt,409,"ANSWER_CHANGED","현재 요청을 다시 확인해 주세요.");
    await db.query("UPDATE rights_cases SET answered_at=now() WHERE id=$1",[id]);
  } else {
    // Both sides can provide new material even if the other party has just reopened the case.
    ensure(c.outcome!=="missing" && c.history.some(h=>h.kind==="insufficient"),409,"NO_NOTICE");
    await db.query("UPDATE rights_cases SET closed_at=NULL,outcome=NULL,answered_at=now() WHERE id=$1",[id]);
  }
  return record(db,id,user,data.action,data.content);
}

const action=z.discriminatedUnion("action",[
  z.object({action:z.literal("match"),revision,game:idSchema,version:idSchema}).strict(),
  z.object({action:z.literal("attach"),revision,reply:idSchema,checked:z.literal(true)}).strict(),
  z.object({action:z.enum(["ask","request"]),revision,content:reasonSchema}).strict(),
  z.object({action:z.enum(["missing","insufficient"]),revision,content:reasonSchema,checked:z.literal(true)}).strict(),
  z.object({action:z.enum(["stop","lift"]),revision,content:reasonSchema,gameRevision:revision,checked:z.literal(true)}).strict(),
]);
export async function operatorRights(db:PoolClient,user:string,method:string,tail:string[],body:unknown) {
  if(method==="GET" && !tail.length) return {
    reviews:(await db.query<RightsReview>(reviewSql+" ORDER BY c.verified_at DESC")).rows,
    games:(await db.query<RightsGame>(gameSql+" ORDER BY a.name,a.id")).rows,
  };
  ensure(method==="POST" && tail.length===1,404,"NOT_FOUND");
  const id=idSchema.parse(tail[0]);
  const data=action.parse(body);
  const c=await one<RightsReview>(db,reviewSql+" AND c.id=$1",[id]);
  ensure(c,404,"NOT_FOUND");
  ensure(c.revision===data.revision,409,"CASE_CHANGED","새 답변이나 조치가 있습니다. 새로고침하고 다시 확인해 주세요.");
  const mail=(message:string,reply=false)=>db.query(`INSERT INTO rights_mail(case_id,recipient,subject,content,can_reply)
    VALUES($1,$2,'Eekoo 배포 권한 이의',$3,$4)`,[id,c.email,message,reply]);
  if(data.action==="attach") {
    const reply=c.replies.find(r=>r.id===data.reply);
    ensure(reply,409,"REPLY_NOT_FOUND");
    await db.query("UPDATE rights_replies SET attached_at=now() WHERE id=$1",[reply.id]);
    await db.query("UPDATE rights_cases SET attached_at=now(),outcome=NULL,closed_at=NULL WHERE id=$1",[id]);
    return record(db,id,user,"attach",reply.content);
  }
  ensure(!c.outcome || data.action==="lift",409,"CASE_CLOSED","검토를 마쳤습니다. 새 자료가 오면 다시 검토할 수 있습니다.");
  if(data.action==="match") {
    const target=await one<RightsGame>(db,gameSql+" AND a.id=$1",[data.game]);
    const version=target?.versions.find(v=>v.id===data.version);
    ensure(!c.gameId && target && version,409,"CHECK_TARGET","게임과 버전을 다시 확인해 주세요.");
    await db.query("UPDATE rights_cases SET app_id=$2,version_id=$3 WHERE id=$1",[id,target.id,version.id]);
    return record(db,id,user,"match",target.name+" · "+version.label);
  }
  if(data.action==="request") {
    ensure(!c.evidenceDue,409,"ALREADY_REQUESTED");
    await mail("추가 자료를 14일 안에 답장으로 보내 주세요. "+data.content,true);
    await db.query("UPDATE rights_cases SET evidence_at=now() WHERE id=$1",[id]);
    return record(db,id,user,data.action,data.content);
  }
  // These texts may reach a developer. Never forward the intake fields or a reply address.
  ensure(!data.content.normalize("NFKC").includes("@"),400,"PRIVATE_EMAIL","전달할 내용에 이메일 주소를 포함하지 마세요.");
  const game=c.gameId?await one<RightsGame>(db,gameSql+" AND a.id=$1",[c.gameId]):undefined;
  if(data.action==="missing" || data.action==="insufficient") {
    ensure(!c.replies.length,409,"REPLY_WAITING","도착한 답장을 먼저 확인해 주세요.");
    const missing=data.action==="missing";
    if(missing) {
      ensure(c.overdue && !c.attachedAt,409,"WAITING_EVIDENCE","자료 요청 후 14일이 지났고 답변이 없는지 확인해 주세요.");
    } else {
      ensure(game && !game.stopped && (!c.evidenceDue || c.attachedAt) &&
        (game.ended || c.makerOverdue || c.answeredAt),409,"WAITING_RESPONSE","게임 상태와 양쪽 답변, 기한을 확인해 주세요.");
    }
    await db.query("UPDATE rights_cases SET outcome=$2,closed_at=now() WHERE id=$1",[id,data.action]);
    const result=(missing?"자료 부족으로 검토를 마쳤습니다. ":"중지 근거 부족으로 검토를 마치고 공개 상태를 유지합니다. ")+data.content;
    await mail(result+" 새 자료를 답장으로 보내시면 같은 건을 다시 검토합니다.",true);
    if(!missing || c.askedAt) await notifyCreator(db,id);
    return record(db,id,user,data.action,result+(missing?"":" 새 자료를 게임 관리 화면에서 보내면 다시 검토합니다."));
  }
  ensure(game,409,"CHECK_TARGET","대상 게임과 버전을 확인해 주세요.");
  if(data.action==="ask") {
    ensure(!c.askedAt && !game.ended,409,"NO_REQUEST","이미 요청했거나 활동을 마친 팀입니다.");
    await db.query("UPDATE rights_cases SET asked_at=now() WHERE id=$1",[id]);
    await notifyCreator(db,id);
  } else if(data.action==="stop" || data.action==="lift") {
    const stop=data.action==="stop";
    ensure(stop || c.stopped,409,"NOT_STOPPED");
    await changeAvailability(db,game.id,user,{status:stop?"stopped":"allowed",revision:data.gameRevision,reason:data.content});
    if(stop) {
      await db.query("UPDATE rights_cases SET stopped=true WHERE id=$1",[id]);
      await mail("게임을 중지했습니다. 이의 검토는 계속합니다.");
    }
  }
  return record(db,id,user,data.action,data.content);
}
