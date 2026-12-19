import { randomUUID, createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import type { Request } from "express";
import type {
  AppAvailability,
  AppManifest,
  AppSessionView,
  AppView,
  AppType,
  PublicGameSummary,
  PublicGameView,
} from "@zm/platform-contracts";
import { z } from "zod";
import { audit, one } from "./db.js";
import { ensure, hash, secret, equal } from "./common.js";
import { challenge, type Actor } from "./auth.js";
import type { Config } from "./config.js";
import { queueDeletedGameFiles } from "./game-files.js";
import { publicImageUrl } from "./game-images.js";

export interface AppRow {
  id: string;
  owner_id: string | null;
  studio_project_id: string | null;
  name: string;
  published: boolean;
  availability: AppAvailability;
  current_version_id: string | null;
  revision: number;
  closure: string;
  app_type: AppType;
  /** Set when the owner deleted the game (DEC-0258); such a game is gone for every request. */
  deleted_at: Date | null;
}
export interface VersionRow {
  id: string;
  app_id: string;
  manifest: AppManifest;
  consent_hash: string;
  validation_status: string;
  review_status: string;
  no_payments_ads_confirmed_by: string | null;
  published_without_review_at: Date | null;
}
/**
 * SQL condition (alias `v`) for a version that may serve the public: it passed the bundle check and
 * was either approved by an operator or published by its owner while review was off (DEC-0252).
 */
export const RELEASED_VERSION_SQL =
  "(v.validation_status='passed' AND (v.review_status='approved' OR v.published_without_review_at IS NOT NULL))";
/** DEC-0252: operator setting; a missing row means the first-release default, off. */
export async function gameReviewEnabled(db: PoolClient): Promise<boolean> {
  const row = await one<{ value: unknown }>(
    db,
    "SELECT value FROM platform_settings WHERE key='game_version_review'",
  );
  return row?.value === true;
}
/**
 * Checks that the owner may publish `versionId` now and records how it was cleared.
 * Review on: operator approval (DEC-0180). Review off: the owner's upload-time confirmation of no
 * paid sale/ads (DEC-0252 4). A version an operator rejected is not self-published either.
 */
export async function clearForPublication(
  db: PoolClient,
  appId: string,
  versionId: string,
  reviewOn: boolean,
): Promise<void> {
  const version = await one<VersionRow>(
    db,
    "SELECT * FROM versions WHERE id=$1 AND app_id=$2",
    [versionId, appId],
  );
  if (reviewOn) {
    ensure(
      version?.validation_status === "passed" &&
        version.review_status === "approved",
      409,
      "VERSION_NOT_APPROVED",
    );
    return;
  }
  ensure(
    version?.validation_status === "passed",
    409,
    "VERSION_NOT_READY",
    "파일 검사를 통과한 버전만 공개할 수 있습니다.",
  );
  ensure(
    version.no_payments_ads_confirmed_by,
    409,
    "NO_PAYMENTS_OR_ADS_CONFIRMATION_REQUIRED",
    "올릴 때 유료 판매·광고 없음을 확인한 버전만 공개할 수 있습니다. 확인과 함께 새 버전을 올려 주세요.",
  );
  ensure(
    version.review_status !== "rejected",
    409,
    "VERSION_REJECTED",
    "운영자가 반려한 버전은 공개할 수 없습니다.",
  );
  await db.query(
    "UPDATE versions SET published_without_review_at=COALESCE(published_without_review_at,now()) WHERE id=$1",
    [version.id],
  );
}
export interface SessionRow {
  id: string;
  user_id: string;
  app_id: string;
  app_user_id: string;
  version_id: string;
  fingerprint: string;
  status: string;
  expires_at: Date;
  manifest: AppManifest;
  is_preview: boolean;
}
export async function requireApp(db: PoolClient, id: string): Promise<AppRow> {
  const app = await one<AppRow>(
    db,
    "SELECT * FROM apps WHERE id=$1 FOR UPDATE",
    [id],
  );
  // A deleted game cannot be run, edited, published or stopped again (DEC-0258 7, DEC-0259 6).
  ensure(app && !app.deleted_at, 404, "APP_NOT_FOUND");
  return app;
}
export async function owned(
  db: PoolClient,
  id: string,
  a: Actor,
  level: "publish" | "admin" = "publish",
): Promise<AppRow> {
  const app = await requireApp(db, id);
  if (app.studio_project_id) {
    ensure(await one(db,`SELECT 1 FROM studio_game_roles WHERE project_id=$1 AND user_id=$2
      AND (admin OR ($3 AND can_publish))`,[app.studio_project_id,a.id,level==="publish"]),
      403,"STUDIO_GAME_FORBIDDEN",level==="admin"?"스튜디오 관리자만 변경할 수 있습니다.":"현재 관리 권한을 확인해 주세요.");
    return app;
  }
  ensure(app.owner_id === a.id, 403, "OWNER_REQUIRED");
  return app;
}
export async function currentVersion(
  db: PoolClient,
  app: AppRow,
  launch = false,
): Promise<VersionRow> {
  ensure(
    app.current_version_id && app.closure !== "closed",
    404,
    "APP_UNAVAILABLE",
  );
  if (launch)
    ensure(
      app.published && app.availability === "allowed",
      403,
      "NEW_LAUNCH_BLOCKED",
    );
  const version = await one<VersionRow>(
    db,
    "SELECT * FROM versions WHERE id=$1 AND app_id=$2",
    [app.current_version_id, app.id],
  );
  ensure(
    version?.validation_status === "passed" &&
      (version.review_status === "approved" ||
        version.published_without_review_at !== null),
    404,
    "RELEASE_NOT_READY",
  );
  return version;
}
export async function store(
  db: PoolClient,
  q = "",
  category = "",
  userId?: string,
  appId?: string,
  appType = "",
): Promise<AppView[]> {
  const available = `(a.published AND a.availability='allowed' AND a.closure<>'closed' AND a.deleted_at IS NULL AND ${RELEASED_VERSION_SQL})`;
  const rows = (
    await db.query<{ id: string; app_type: AppType; manifest: AppManifest; available: boolean }>(
      `SELECT a.id,a.app_type,v.manifest,${available} AS available
       FROM apps a JOIN versions v ON v.id=a.current_version_id
       WHERE a.deleted_at IS NULL AND ($3::uuid IS NOT NULL OR ${available})
       AND ($1='' OR strpos(lower(v.manifest->>'name'),lower($1))>0 OR strpos(lower(v.manifest->>'description'),lower($1))>0)
       AND ($2='' OR v.manifest->>'category'=$2)
       AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM my_apps m WHERE m.app_id=a.id AND m.user_id=$3)
         OR (a.app_type='default' AND a.published AND a.closure<>'closed'
             AND ${RELEASED_VERSION_SQL}
             AND NOT EXISTS(SELECT 1 FROM hidden_default_apps h WHERE h.app_id=a.id AND h.user_id=$3)))
       AND ($4::uuid IS NULL OR a.id=$4) AND ($5='' OR a.app_type=$5)
       ORDER BY CASE WHEN a.app_type='default' THEN 0 ELSE 1 END,v.manifest->>'name',a.id LIMIT 200`,
      [q.slice(0, 100), category, userId ?? null, appId ?? null, appType],
    )
  ).rows;
  return rows.map((r) => ({
    id: r.id,
    appType: r.app_type,
    name: r.manifest.name,
    description: r.manifest.description,
    category: r.manifest.category,
    version: r.manifest.version,
    manifest: r.manifest,
    available: r.available,
    ...(!r.available
      ? { unavailableReason: "현재 새 실행을 할 수 없는 앱입니다." }
      : {}),
  }));
}
/** A game the public may see: a published, not stopped, not closed, not deleted member game with a released version. */
export const PUBLIC_GAME_SQL = `(a.app_type='developer' AND a.published AND a.availability='allowed' AND a.closure<>'closed' AND a.deleted_at IS NULL AND ${RELEASED_VERSION_SQL})`;
const GAME_UNAVAILABLE = "이용할 수 없는 게임입니다.";
/** Whether the public list and page show this game now; checked again when an operator unstops it (DEC-0254 5). */
export async function isPublicGame(db: PoolClient, id: string): Promise<boolean> {
  return Boolean(
    await one(
      db,
      `SELECT 1 FROM apps a JOIN versions v ON v.id=a.current_version_id WHERE a.id=$1 AND ${PUBLIC_GAME_SQL}`,
      [id],
    ),
  );
}
/**
 * Ends every issued run grant of a game: play sessions, exchanged app tokens and unused
 * authorization codes. Open play screens close at their next check (DEC-0253 2, DEC-0258 4).
 */
export async function endRunGrants(db: PoolClient, appId: string): Promise<number> {
  const sessions = await db.query(
    "UPDATE app_sessions SET status='revoked' WHERE app_id=$1 AND status='active'",
    [appId],
  );
  await db.query(
    "DELETE FROM app_tokens WHERE session_id IN(SELECT id FROM app_sessions WHERE app_id=$1)",
    [appId],
  );
  await db.query(
    "DELETE FROM auth_codes WHERE session_id IN(SELECT id FROM app_sessions WHERE app_id=$1)",
    [appId],
  );
  return sessions.rowCount ?? 0;
}
/**
 * Deletes one game at once, in the caller's transaction (DEC-0258 3-5): every read path treats it as
 * gone, issued run grants end so open play screens close, and the bundle file cleanup of every
 * version is queued without waiting. Used by the owner's delete and by withdrawal (DEC-0272 2).
 */
export async function deleteGameNow(
  db: PoolClient,
  appId: string,
): Promise<{ revokedSessions: number; versions: number }> {
  await db.query(
    "UPDATE apps SET deleted_at=now(),published=false,revision=revision+1 WHERE id=$1",
    [appId],
  );
  const revokedSessions = await endRunGrants(db, appId);
  await db.query("UPDATE projects SET game_id=NULL,game_revision=game_revision+1 WHERE game_id=$1 AND studio_id IS NOT NULL",[appId]);
  await db.query("DELETE FROM version_uploads WHERE app_id=$1", [appId]);
  const versions = await queueDeletedGameFiles(db, appId);
  return { revokedSessions, versions };
}
interface PublicGameRow {
  original_game_id: string | null;
  studio_ended: boolean;
  id: string;
  manifest: AppManifest;
  published_at: Date | null;
  creator_name: string | null;
  cover_id: string | null;
  controls: string;
  /** Notes of the public version `v` only (DEC-0268 1-5); other versions' notes are never read here. */
  update_notes: string;
}
/**
 * Columns for PublicGameRow; the creator name is read live, so a rename shows everywhere (DEC-0280 3).
 * Page items come from the game and its public version only (DEC-0268 4).
 */
const PUBLIC_GAME_COLUMNS =
  `a.id,v.manifest,a.published_at,coalesce(team.name,u.creator_name) AS creator_name,
   a.original_game_id,team.ended_at IS NOT NULL AS studio_ended,a.controls,v.update_notes,
   (SELECT i.id FROM game_images i WHERE i.app_id=a.id AND i.kind='cover') AS cover_id
   FROM apps a JOIN versions v ON v.id=a.current_version_id LEFT JOIN users u ON u.id=a.owner_id
   LEFT JOIN projects gp ON gp.id=a.studio_project_id LEFT JOIN studios team ON team.id=gp.studio_id`;
function publicSummary(row: PublicGameRow): PublicGameSummary {
  return {
    id: row.id,
    name: row.manifest.name,
    creatorName: row.creator_name,
    version: row.manifest.version,
    publishedAt: (row.published_at ?? new Date(0)).toISOString(),
    coverUrl: row.cover_id ? publicImageUrl(row.id, row.cover_id) : null,
  };
}
/**
 * Public games (DEC-0380): search only the current public version's title and description, newest first,
 * no category or sort option. Stopped, unpublished and closed games never appear (DEC-0254).
 */
export async function publicGames(
  db: PoolClient,
  q: string,
): Promise<PublicGameSummary[]> {
  const rows = await db.query<PublicGameRow>(
    `SELECT ${PUBLIC_GAME_COLUMNS}
     WHERE ${PUBLIC_GAME_SQL} AND ($1='' OR strpos(lower(v.manifest->>'name'),lower($1))>0
       OR strpos(lower(v.manifest->>'description'),lower($1))>0)
     ORDER BY a.published_at DESC NULLS LAST,a.id LIMIT 200`,
    [q.trim().slice(0, 100)],
  );
  return rows.rows.map(publicSummary);
}
/**
 * Public game page. Missing, malformed, unpublished, stopped and closed games all get the same
 * answer, so the response never tells which one it was (DEC-0254 2-3).
 */
export async function publicGame(
  db: PoolClient,
  id: string,
): Promise<PublicGameView> {
  const parsed = z.string().uuid().safeParse(id);
  const row = parsed.success
    ? await one<PublicGameRow>(
        db,
        `SELECT ${PUBLIC_GAME_COLUMNS} WHERE a.id=$1 AND ${PUBLIC_GAME_SQL}`,
        [parsed.data],
      )
    : undefined;
  ensure(row, 404, "GAME_UNAVAILABLE", GAME_UNAVAILABLE);
  const screenshots = (
    await db.query<{ id: string }>(
      "SELECT id FROM game_images WHERE app_id=$1 AND kind='screenshot' ORDER BY created_at,id",
      [row.id],
    )
  ).rows.map((image) => publicImageUrl(row.id, image.id));
  const project = await one<{ id: string }>(db,
    `SELECT p.id FROM projects p JOIN project_pages intro ON intro.project_id=p.id
     JOIN apps a ON a.id=p.game_id AND (a.owner_id=p.owner_id OR a.studio_project_id=p.id)
     LEFT JOIN users u ON u.id=p.owner_id
     WHERE p.game_id=$1 AND u.status IS DISTINCT FROM 'withdrawn' AND intro.section='intro' AND intro.published`, [row.id]);
  const related = (await db.query<{id:string;name:string}>(`
    SELECT a.id,v.manifest->>'name' AS name FROM apps a JOIN versions v ON v.id=a.current_version_id
    WHERE (a.id=$2 OR a.original_game_id=$1) AND ${PUBLIC_GAME_SQL} ORDER BY a.name,a.id`,[row.id,row.original_game_id])).rows;
  const credits=(await db.query<{name:string;work:string}>(`SELECT c.display_name AS name,c.work FROM apps a
    JOIN game_credits c ON c.version_id=a.current_version_id JOIN users u ON u.id=c.user_id
    WHERE a.id=$1 AND c.choice='accepted' AND u.status='active' ORDER BY c.display_name,c.id`,[row.id])).rows;
  return {
    ...publicSummary(row),
    ...(credits.length && {credits}),
    ...(row.studio_ended && { studioEnded:true }),
    ...(related.length ? row.original_game_id ? {original:related[0]!} : {studioGames:related} : {}),
    ...(project && { projectId: project.id }),
    description: row.manifest.description,
    screenshots,
    controls: row.controls,
    updateNotes: row.update_notes,
  };
}
export async function validSession(
  db: PoolClient,
  id: string,
  userId?: string,
): Promise<SessionRow> {
  const session = await one<SessionRow>(
    db,
    `SELECT s.*,v.manifest FROM app_sessions s JOIN versions v ON v.id=s.version_id JOIN users u ON u.id=s.user_id
      JOIN apps a ON a.id=s.app_id LEFT JOIN consents c ON c.user_id=s.user_id AND c.app_id=s.app_id
      JOIN web_sessions w ON w.hash=s.web_hash WHERE s.id=$1 AND s.status='active' AND s.expires_at>now()
      AND w.expires_at>now() AND NOT w.restricted AND u.status='active' AND a.availability='allowed'
      AND a.closure<>'closed' AND a.deleted_at IS NULL AND
      ((NOT s.is_preview AND c.revoked_at IS NULL AND c.fingerprint=s.fingerprint)
        OR (s.is_preview AND (u.operator OR a.owner_id=u.id OR EXISTS (
          SELECT 1 FROM studio_game_roles g WHERE g.project_id=a.studio_project_id AND g.user_id=u.id))))`,
    [id],
  );
  ensure(
    session && (!userId || session.user_id === userId),
    403,
    "SESSION_INACTIVE",
    "실행 권한이 종료되었습니다.",
  );
  return session;
}
export function documentGrant(session: SessionRow, cfg: Config): string {
  const expires = Math.floor(session.expires_at.getTime() / 1000);
  const payload = `${session.id}:${session.version_id}:${expires}`;
  return `${expires}.${createHmac("sha256", cfg.assetSecret).update(payload).digest("base64url")}`;
}
export function sessionView(session: SessionRow, cfg: Config): AppSessionView {
  return {
    id: session.id,
    appId: session.app_id,
    appUserId: session.app_user_id,
    versionId: session.version_id,
    expiresAt: session.expires_at.toISOString(),
    manifest: session.manifest,
    isPreview: session.is_preview,
    documentUrl: `${cfg.assetOrigin}/apps/${session.id}/${session.version_id}/${documentGrant(session, cfg)}/index.html?instance=${session.id}`,
  };
}
export async function launch(
  db: PoolClient,
  a: Actor,
  appId: string,
  cfg: Config,
): Promise<AppSessionView> {
  const app = await requireApp(db, appId);
  const version = await currentVersion(db, app, true);
  const consent = await one(
    db,
    "SELECT 1 FROM consents WHERE user_id=$1 AND app_id=$2 AND fingerprint=$3 AND revoked_at IS NULL",
    [a.id, appId, version.consent_hash],
  );
  ensure(consent, 409, "CONSENT_REQUIRED");
  await db.query(
    "INSERT INTO app_users(id,user_id,app_id) VALUES($1,$2,$3) ON CONFLICT(user_id,app_id,is_preview) DO NOTHING",
    [randomUUID(), a.id, appId],
  );
  const appUser = await one<{ id: string }>(
    db,
    "SELECT id FROM app_users WHERE user_id=$1 AND app_id=$2 AND NOT is_preview",
    [a.id, appId],
  );
  ensure(appUser, 500, "APP_USER_MISSING");
  const id = randomUUID();
  await db.query(
    "INSERT INTO app_sessions(id,user_id,web_hash,app_id,app_user_id,version_id,fingerprint,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+$8*interval '1 second')",
    [
      id,
      a.id,
      a.sessionHash,
      appId,
      appUser.id,
      version.id,
      version.consent_hash,
      cfg.sessionSeconds,
    ],
  );
  await audit(db, a.id, "app.launched", appId, {
    sessionId: id,
    versionId: version.id,
  });
  return sessionView(await validSession(db, id, a.id), cfg);
}
export async function preview(
  db: PoolClient,
  a: Actor,
  versionId: string,
  cfg: Config,
): Promise<AppSessionView> {
  const version = await one<VersionRow>(
    db,
    "SELECT * FROM versions WHERE id=$1",
    [versionId],
  );
  ensure(version, 404, "VERSION_NOT_FOUND");
  const app = await requireApp(db, version.app_id);
  // DEC-0252 3: only the owner previews unpublished versions. Operators preview others' versions
  // only while review is on, because reviewing needs it.
  ensure(
    a.id === app.owner_id || (app.studio_project_id && await one(db,
      "SELECT 1 FROM studio_game_roles WHERE project_id=$1 AND user_id=$2",[app.studio_project_id,a.id]))
      || (a.operator && (await gameReviewEnabled(db))),
    404,
    "VERSION_NOT_FOUND",
  );
  ensure(version.validation_status === "passed", 409, "VERSION_NOT_READY");
  // DEC-0253 3, DEC-0259 3: an operator stop blocks every version of the game, owner previews included.
  ensure(
    app.availability === "allowed" && app.closure !== "closed",
    409,
    "PREVIEW_BLOCKED",
  );
  await db.query(
    "INSERT INTO app_users(id,user_id,app_id,is_preview) VALUES($1,$2,$3,true) ON CONFLICT(user_id,app_id,is_preview) DO NOTHING",
    [randomUUID(), a.id, app.id],
  );
  const appUser = await one<{ id: string }>(
    db,
    "SELECT id FROM app_users WHERE user_id=$1 AND app_id=$2 AND is_preview",
    [a.id, app.id],
  );
  ensure(appUser, 500, "APP_USER_MISSING");
  const id = randomUUID();
  await db.query(
    "INSERT INTO app_sessions(id,user_id,web_hash,app_id,app_user_id,version_id,fingerprint,expires_at,is_preview) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '15 minutes',true)",
    [
      id,
      a.id,
      a.sessionHash,
      app.id,
      appUser.id,
      version.id,
      version.consent_hash,
    ],
  );
  await audit(db, a.id, "version.previewed", version.id, {
    permissions: version.manifest.permissions,
    notice: version.consent_hash,
  });
  return sessionView(await validSession(db, id, a.id), cfg);
}
export async function appCredential(
  db: PoolClient,
  req: Request,
): Promise<string> {
  const header = req.headers.authorization ?? "";
  ensure(header.startsWith("Basic "), 401, "APP_CREDENTIAL_REQUIRED");
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  ensure(colon > 0, 401, "APP_CREDENTIAL_INVALID");
  const id = z.string().uuid().safeParse(decoded.slice(0, colon));
  ensure(id.success, 401, "APP_CREDENTIAL_INVALID");
  const value = await one<{ hash: string }>(
    db,
    "SELECT hash FROM app_credentials WHERE app_id=$1",
    [id.data],
  );
  ensure(
    value && equal(value.hash, hash(decoded.slice(colon + 1))),
    401,
    "APP_CREDENTIAL_INVALID",
  );
  return id.data;
}
export async function exchange(
  db: PoolClient,
  req: Request,
  cfg: Config,
): Promise<object> {
  const appId = await appCredential(db, req);
  const data = z
    .object({
      code: z.string().min(20).max(200),
      verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
    })
    .strict()
    .parse(req.body);
  const code = await one<{ session_id: string; challenge: string }>(
    db,
    "SELECT session_id,challenge FROM auth_codes WHERE hash=$1 AND expires_at>now() FOR UPDATE",
    [hash(data.code)],
  );
  ensure(
    code && equal(code.challenge, challenge(data.verifier)),
    401,
    "CODE_INVALID",
  );
  const session = await validSession(db, code.session_id);
  ensure(session.app_id === appId, 401, "CODE_INVALID");
  await db.query("DELETE FROM auth_codes WHERE hash=$1", [hash(data.code)]);
  const token = secret();
  const expiresAt = new Date(
    Math.min(
      session.expires_at.getTime(),
      Date.now() + cfg.sessionSeconds * 1000,
    ),
  );
  await db.query(
    "INSERT INTO app_tokens(hash,session_id,expires_at) VALUES($1,$2,$3)",
    [hash(token), session.id, expiresAt],
  );
  return {
    token,
    appUserId: session.app_user_id,
    expiresAt: expiresAt.toISOString(),
    isPreview: session.is_preview,
  };
}
export async function introspect(
  db: PoolClient,
  req: Request,
): Promise<object> {
  const appId = await appCredential(db, req);
  const data = z
    .object({ token: z.string().max(200) })
    .strict()
    .parse(req.body);
  const token = await one<{ session_id: string }>(
    db,
    "SELECT t.session_id FROM app_tokens t JOIN app_sessions s ON s.id=t.session_id WHERE t.hash=$1 AND t.expires_at>now() AND s.app_id=$2",
    [hash(data.token), appId],
  );
  if (!token) return { active: false };
  try {
    const session = await validSession(db, token.session_id);
    return {
      active: true,
      appUserId: session.app_user_id,
      isPreview: session.is_preview,
    };
  } catch {
    return { active: false };
  }
}
