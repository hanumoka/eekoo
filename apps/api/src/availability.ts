import type { PoolClient } from "pg";
import { z } from "zod";
import { appAvailabilities } from "@zm/platform-contracts";
import { ensure, reasonSchema } from "./common.js";
import { audit } from "./db.js";
import { endRunGrants, isPublicGame, requireApp } from "./apps.js";

const revisionSchema = z.number().int().nonnegative();

export async function changeAvailability(db:PoolClient, id:string, actor:string, body:unknown) {
  // DEC-0253: one stop kind. The former kinds are refused rather than mapped, because a caller
  // asking for the old "normal" stop expects running plays to continue, which no longer holds.
  const requested = z.object({ status: z.unknown() }).passthrough().safeParse(body);
  ensure(
    !requested.success ||
      !["normal_suspended", "emergency_suspended"].includes(String(requested.data.status)),
    400,
    "STOP_KIND_REMOVED",
    "운영자 중지는 한 종류입니다. 중지는 stopped, 해제는 allowed로 요청하세요.",
  );
  // DEC-0255 1: a stop without a reason is refused and changes nothing. Unstopping keeps its
  // reason too, so the history says why the game came back.
  const data = z
    .object({
      status: z.enum(appAvailabilities),
      reason: reasonSchema,
      revision: revisionSchema,
    })
    .strict()
    .parse(body);
  const app = await requireApp(db, id);
  ensure(
    app.revision === data.revision && app.closure !== "closed",
    409,
    "REVISION_CONFLICT",
  );
  ensure(
    app.availability !== data.status,
    409,
    data.status === "stopped" ? "ALREADY_STOPPED" : "NOT_STOPPED",
    data.status === "stopped" ? "이미 중지된 게임입니다." : "중지된 게임이 아닙니다.",
  );
  await db.query(
    "UPDATE apps SET availability=$1,revision=revision+1 WHERE id=$2",
    [data.status, app.id],
  );
  if (data.status === "stopped") {
    await db.query(
      "INSERT INTO project_news_stops(game_id,project_id) SELECT game_id,id FROM projects WHERE game_id=$1",
      [app.id],
    );
  } else {
    await db.query("DELETE FROM project_news_stops WHERE game_id=$1", [app.id]);
    // An operator may lift a rights stop from either the case or the normal game screen.
    await db.query(`WITH lifted AS (
      UPDATE rights_cases SET stopped=false,revision=revision+1 WHERE app_id=$1 AND stopped RETURNING id,email
    ) INSERT INTO rights_mail(case_id,recipient,subject,content)
      SELECT id,email,'Eekoo 게임 중지 해제','게임 중지를 해제했습니다.' FROM lifted`,[id]);
  }
  // DEC-0253 2: no new grants (checked on every launch, preview and grant use), issued grants end
  // now and open play screens close at their next check. Nothing is deleted (DEC-0253 4).
  const revokedSessions =
    data.status === "stopped" ? await endRunGrants(db, app.id) : 0;
  await audit(db, actor, "app.availability", app.id, { ...data, revokedSessions });
  // DEC-0254 5, DEC-0259 5: unstopping changes nothing else. The game is public again only if the
  // current publication conditions hold (owner still publishing, released version, not deleted).
  return { ok: true, availability: data.status, public: await isPublicGame(db, app.id) };
}
