import type { PoolClient } from "pg";
import { z } from "zod";
import type { StudioPeople, StudioView } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { audit, one } from "./db.js";
import { endStudio } from "./studios.js";
import { incomingTransfers, replyToTransfer } from "./project-transfer.js";

const request = z.discriminatedUnion("action", [
  z.object({ action: z.literal("transfer"), id: idSchema, accept: z.boolean() }).strict(),
  z.object({ action: z.literal("invite"), address: idSchema }).strict(),
  z.object({ action: z.literal("cancel"), id: idSchema }).strict(),
  z.object({ action: z.literal("nominate"), member: idSchema }).strict(),
  z.object({ action: z.literal("revoke"), id: idSchema }).strict(),
  z.object({ action: z.literal("succeed"), id: idSchema, accept: z.boolean() }).strict(),
  z.object({ action: z.literal("leave"), membership: idSchema }).strict(),
  z.object({ action: z.literal("end"), name: z.string(), revision: z.number().int().nonnegative() }).strict(),
]);

async function roster(db: PoolClient, userId: string, id: string, admin: boolean): Promise<StudioPeople> {
  const members = (await db.query<StudioPeople["members"][number]>(`
    SELECT m.id,u.profile_name AS name,m.user_id=$2 AS self,m.role
    FROM studio_members m JOIN users u ON u.id=m.user_id
    WHERE m.studio_id=$1 ORDER BY m.role,u.profile_name,m.id`,[id,userId])).rows;
  const invitations = admin ? (await db.query<StudioPeople["invitations"][number]>(`
    SELECT i.id,u.profile_name AS name FROM studio_invitations i JOIN users u ON u.id=i.user_id
    WHERE i.studio_id=$1 ORDER BY i.id`,[id])).rows : [];
  const succession = await one<NonNullable<StudioPeople["succession"]>>(db,`
    SELECT h.id,h.sender_id AS sender,h.successor_id AS successor FROM studio_successions h
    JOIN studio_members m ON m.id=h.sender_id AND m.role='admin' AND m.studio_id=h.studio_id
    JOIN studio_members b ON b.id=h.successor_id AND b.studio_id=h.studio_id
    WHERE h.studio_id=$1 AND $2 IN (m.user_id,b.user_id)`,[id,userId]);
  return { userId, members, invitations, succession: succession ?? null,
    transfers: admin ? await incomingTransfers(db, id) : [] };
}

// A contact only addresses one invitation. It grants neither membership nor a directory lookup.
async function contact(db: PoolClient, userId: string, body: unknown) {
  const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(body);
  await db.query("DELETE FROM studio_contacts WHERE user_id=$1", [userId]);
  if (!enabled) return { enabled };
  return one(db,"INSERT INTO studio_contacts(user_id) VALUES($1) RETURNING address",[userId]);
}

async function reply(db: PoolClient, userId: string, studio: string, body: unknown) {
  const { id, accept } = z.object({ id:idSchema, accept:z.boolean() }).strict().parse(body);
  const invitation = await one(db,`DELETE FROM studio_invitations i USING studios s
    WHERE i.studio_id=s.id AND s.ended_at IS NULL AND i.id=$1 AND i.studio_id=$2 AND i.user_id=$3
    RETURNING i.id`,[id,studio,userId]);
  ensure(invitation,404,"UNKNOWN_INVITATION","지금 응답할 수 없는 초대입니다.");
  if (accept) {
    const joined = await one(db,`INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')
      ON CONFLICT DO NOTHING RETURNING id`,[studio,userId]);
    ensure(joined,409,"ALREADY_JOINED","이미 소속된 스튜디오입니다.");
  }
  await audit(db,userId,accept ? "studio.joined" : "studio.declined",studio,{id});
  return { accepted:accept };
}

export async function studioActions(db: PoolClient, userId: string, method: string, route: string[], body: unknown) {
  if (method==="POST" && route.length===1 && route[0]==="contact") return contact(db,userId,body);
  ensure(route.length===2,404,"STUDIO_NOT_FOUND");
  const studio = idSchema.parse(route[0]);
  if (route[1]==="reply" && method==="POST") return reply(db,userId,studio,body);
  ensure(route[1]==="people",404,"STUDIO_NOT_FOUND");
  const team = await one<Pick<StudioView,"name"|"revision"|"role"> & { id:string }>(db,`
    SELECT s.name,s.revision,m.id,m.role FROM studios s JOIN studio_members m ON s.id=m.studio_id
    WHERE s.id=$1 AND s.ended_at IS NULL AND m.user_id=$2`,[studio,userId]);
  ensure(team,404,"STUDIO_NOT_FOUND","현재 소속된 스튜디오만 볼 수 있습니다.");
  const admin = team.role==="admin";
  if (method==="GET") return roster(db,userId,studio,admin);
  const input = request.parse(body);
  if (input.action==="succeed") {
    const change = await one<{ sender:string }>(db,`DELETE FROM studio_successions h USING studio_members m
      WHERE h.id=$1 AND h.studio_id=$2 AND h.successor_id=$3 AND h.sender_id=m.id
        AND m.studio_id=$2 AND m.role='admin' RETURNING h.sender_id AS sender`,[input.id,studio,team.id]);
    ensure(change && !admin,404,"STALE_SUCCESSION","유효한 후임 지명이 없습니다.");
    if (input.accept) {
      await db.query(`UPDATE studio_members SET role=CASE WHEN id=$1 THEN 'admin' ELSE 'member' END
        WHERE studio_id=$2 AND id IN ($1,$3)`,[team.id,studio,change.sender]);
      await db.query("UPDATE studios SET revision=revision+1 WHERE id=$1",[studio]);
    }
    await audit(db,userId,input.accept ? "studio.transferred" : "studio.transfer_declined",studio,{id:input.id});
    return { accepted:input.accept };
  }
  if (input.action==="leave") {
    ensure(input.membership===team.id,409,"REJOINED","현재 소속을 다시 확인해 주세요.");
    if (admin) {
      const other = await one(db,"SELECT 1 FROM studio_members WHERE studio_id=$1 AND role='admin' AND id<>$2",[studio,team.id]);
      ensure(other,409,"TRANSFER_REQUIRED","다른 구성원에게 관리자 권한을 넘기거나 스튜디오 해산을 선택해 주세요.");
    }
    await db.query("DELETE FROM project_participants pp USING projects p WHERE p.id=pp.project_id AND p.studio_id=$1 AND pp.user_id=$2",[studio,userId]);
    await db.query("DELETE FROM studio_members WHERE id=$1",[team.id]);
    await audit(db,userId,"studio.left",studio);
    return { left:true };
  }
  ensure(admin,403,"STUDIO_ADMIN_REQUIRED","현재 스튜디오 관리자만 변경할 수 있습니다.");
  switch (input.action) {
    case "transfer":
      return replyToTransfer(db, studio, userId, input.id, input.accept);
    case "invite": {
      const target = await one<{ id:string }>(db,`DELETE FROM studio_contacts c USING users u
        WHERE c.address=$1 AND u.id=c.user_id AND u.status='active'
          AND NOT EXISTS (SELECT 1 FROM studio_members WHERE studio_id=$2 AND user_id=c.user_id)
        RETURNING c.user_id AS id`,[input.address,studio]);
      ensure(target,409,"INVALID_ADDRESS","초대 번호를 확인해 주세요. 사용한 번호나 현재 구성원의 번호는 쓸 수 없습니다.");
      const invite = await one<{id:string}>(db,`INSERT INTO studio_invitations(studio_id,user_id)
        VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id`,[studio,target.id]);
      ensure(invite,409,"ALREADY_INVITED","이미 보낸 초대가 있습니다.");
      await audit(db,userId,"studio.invited",studio,{id:invite.id});
      return invite;
    }
    case "cancel":
      ensure(await one(db,"DELETE FROM studio_invitations WHERE studio_id=$1 AND id=$2 RETURNING id",[studio,input.id]),
        404,"INVITATION_NOT_FOUND","이미 처리된 초대입니다.");
      break;
    case "nominate": {
      const record = await one<{id:string}>(db,`INSERT INTO studio_successions(studio_id,sender_id,successor_id)
        SELECT m.studio_id,$1,m.id FROM studio_members m JOIN users u ON u.id=m.user_id AND u.status='active'
        WHERE m.studio_id=$2 AND m.id=$3 AND m.role='member' AND m.id<>$1
        ON CONFLICT DO NOTHING RETURNING id`,[team.id,studio,input.member]);
      ensure(record,409,"SUCCESSION_INVALID","다른 구성원 한 명만 지명할 수 있습니다. 기존 지명이 있는지 확인해 주세요.");
      await audit(db,userId,"studio.nominated",studio,{id:record.id});
      return record;
    }
    case "revoke":
      ensure(await one(db,"DELETE FROM studio_successions WHERE id=$1 AND studio_id=$2 AND sender_id=$3 RETURNING id",
        [input.id,studio,team.id]),404,"STALE_SUCCESSION","이미 처리된 지명입니다.");
      break;
    case "end":
      ensure(team.name===input.name && team.revision===input.revision,409,"STUDIO_CHANGED","현재 스튜디오 이름과 권한을 다시 확인해 주세요.");
      await endStudio(db,userId,studio);
      return { ended:true };
  }
  await audit(db,userId,"studio."+input.action,studio,{id:input.id});
  return { ok:true };
}
