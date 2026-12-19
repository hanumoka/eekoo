import { createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import type { Config } from "./config.js";
import { ensure } from "./common.js";
import { one } from "./db.js";

// The local trial has a persistent secret outside PostgreSQL. Separate this
// purpose from asset URLs and never store the subject or account ID here.
function fingerprint(cfg: Config, provider: string, subject: string): string {
  return createHmac("sha256", cfg.assetSecret)
    .update(JSON.stringify(["eekoo.reenrollment.v1", provider, subject]))
    .digest("hex");
}

export async function limitSuspendedIdentities(db: PoolClient, cfg: Config, userId: string) {
  const { rows } = await db.query<{provider: string; subject: string}>(
    "SELECT provider,subject FROM identities WHERE user_id=$1", [userId]);
  const keys = rows.map(row => fingerprint(cfg, row.provider, row.subject));
  await db.query(
    `INSERT INTO reenrollment_limits(fingerprint,expires_at)
     SELECT key,now()+interval '2160 hours' FROM unnest($1::text[]) AS input(key)
     ON CONFLICT(fingerprint) DO UPDATE SET expires_at=excluded.expires_at`, [keys]);
}

// Call only after proof of control. An unverified email address must not
// reveal whether the user has a restriction.
export async function checkReenrollment(db: PoolClient, cfg: Config, provider: string, subject: string) {
  const blocked = await one(db,
    "SELECT 1 FROM reenrollment_limits WHERE fingerprint=$1 AND expires_at>now()",
    [fingerprint(cfg, provider, subject)]);
  ensure(!blocked, 403, "REENROLLMENT_RESTRICTED",
    "정지 중 탈퇴한 계정에 연결된 로그인 수단입니다. 탈퇴 후 90일이 지나면 다시 가입할 수 있습니다.");
}
