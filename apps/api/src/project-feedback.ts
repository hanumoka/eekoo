import type { PoolClient } from "pg";
import { projectFeedbackSchema, type FeedbackInbox, type ProjectPublication } from "@zm/platform-contracts";
import { ensure, idSchema } from "./common.js";
import { one } from "./db.js";

// The caller reloads the public introduction inside the write transaction. Never accept
// a recipient, an arbitrary URL, or a visibility setting from the sender.
export async function sendFeedback(db: PoolClient, userId: string, page: ProjectPublication, body: unknown) {
  const input = projectFeedbackSchema.parse(body);
  ensure(!page.ended, 409, "FEEDBACK_CLOSED", "제작 팀이 활동을 마쳐 의견을 보낼 수 없습니다.");
  ensure(page.revision === input.revision, 409, "FEEDBACK_CHANGED", "소개가 바뀌었습니다. 결과물을 다시 확인해 주세요.");
  const result = input.outputId ? page.outputs?.find(output => output.id === input.outputId)?.title : input.gameId === null
    ? page.externalUrl && new URL(page.externalUrl).host
    : page.game?.id === input.gameId && page.game.name;
  ensure(result, 409, "FEEDBACK_UNAVAILABLE", "지금 공개 중인 결과물에만 의견을 보낼 수 있습니다.");
  const params = [page.id, userId, input.requestId, input.revision, input.gameId, input.message, input.outputId ?? null, result];
  const inserted = await one(db, `INSERT INTO project_feedback
    (project_id,user_id,request_id,intro_revision,game_id,message,output_id,result)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (user_id,request_id) DO NOTHING RETURNING id`, params);
  if (!inserted) {
    const duplicate = await one(db, `SELECT 1 FROM project_feedback
      WHERE project_id=$1 AND user_id=$2 AND request_id=$3 AND intro_revision=$4
        AND game_id IS NOT DISTINCT FROM $5 AND message=$6 AND output_id IS NOT DISTINCT FROM $7`, params.slice(0, 7));
    ensure(duplicate, 409, "FEEDBACK_CONFLICT", "이미 다른 의견을 보낸 요청입니다.");
  }
  return { sent: true };
}

// Only after checking current project management rights. Never send an account identifier
// for the author, or include private feedback in an introduction or application response.
export async function feedbackInbox(db: PoolClient, userId: string, projectId: string, before: unknown): Promise<FeedbackInbox> {
  const cursor = idSchema.optional().parse(before);
  const { rows } = await db.query<FeedbackInbox["items"][number]>(
    `SELECT id,result,message,created_at AS "createdAt" FROM project_feedback
     WHERE project_id=$1 AND ($2::uuid IS NULL OR position <
       (SELECT position FROM project_feedback WHERE project_id=$1 AND id=$2))
     ORDER BY position DESC LIMIT 21`, [projectId, cursor ?? null]);
  return { userId, items: rows.slice(0, 20), next: rows.length > 20 ? rows[19]!.id : null };
}
