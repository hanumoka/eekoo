import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, unlink, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PoolClient } from "pg";
import type { Request, Response } from "express";
import { z } from "zod";
import { GameBundleError, limitError, readGameBundle } from "@zm/cli";
import {
  appAvailabilities,
  appTypeSchema,
  checkCreatorName,
  profileNameSchema,
  projectSections,
  trialAccountEmail,
  gameVersionInputSchema,
  GAME_ENTRY,
  GAME_IMAGE_TYPES,
  GAME_TEXT_MAX,
  gameImageKinds,
  NO_PAYMENTS_OR_ADS_TEXT_VERSION,
  SCREENSHOT_LIMIT_RANGE,
  RIGHTS_TEXT_VERSION,
  type AppManifest,
  type GamePageItemsView,
  type GameReviewSettingView,
  type GameBundleLimits,
  type GameUploadTicket,
  type GameVersionMetadata,
} from "@zm/platform-contracts";
import { Database, one, audit } from "./db.js";
import { readWorkspace, writeWorkspace } from "./workspace.js";
import { EmailAuth, isEmailRoute } from "./email-auth.js";
import { mailboxUrl } from "./mail.js";
import { cloudRequest, clearCloud } from "./cloud.js";
import { operatorGames, operatorMembers } from "./operator.js";
import { teamCredits, anonymizeGameCredits } from "./game-credits.js";
import { changeNotes, confirmDistribution, keptTeamGames, registerStudioGame, studioRole } from "./studio-games.js";
import {
  createStudio, myStudios, renameStudio, studioEffects, withdrawalStudios, withdrawFromStudios,
} from "./studios.js";
import { studioActions } from "./studio-people.js";
import { personalProjectCount, projectRequest, publicProjectPage, searchProjects, withdrawFromProjects } from "./projects.js";
import { myPortfolio, portfolioView } from "./project-outputs.js";
import { collaboration } from "./project-proposals.js";
import { activeRoles, allRoles, manageRole } from "./recruitment-roles.js";
import {
  checkImage,
  gameImagePath,
  gameImages,
  imageView,
  readImageBody,
  screenshotLimit,
  sendImage,
} from "./game-images.js";
import type { Config } from "./config.js";
import {
  ApiError,
  ensure,
  hash,
  secret,
  cookie,
  equal,
  idSchema,
  reasonSchema,
  camel,
  fingerprint,
} from "./common.js";
import {
  actor,
  actorByHash,
  userView,
  issueSession,
  resolveIdentity,
  linkIdentity,
  recentAuth,
  testLoginSchema,
  providerConfig,
  oauthIdentity,
  checkAccountEmail,
  challenge,
  nativeReturn,
  nativeBinding,
  revokePendingIdentityProofs,
  type OAuthState,
  type Actor,
} from "./auth.js";
import {
  type AppRow,
  store,
  publicGames,
  publicGame,
  requireApp,
  owned,
  currentVersion,
  launch,
  preview,
  validSession,
  RELEASED_VERSION_SQL,
  gameReviewEnabled,
  clearForPublication,
  sessionView,
  exchange,
  introspect,
  endRunGrants,
  deleteGameNow,
  isPublicGame,
} from "./apps.js";

const reviewSchema = z
  .object({
    decision: z.enum(["approved", "changes_requested", "rejected"]),
    reason: reasonSchema,
  })
  .strict();
const applicationSchema = z
  .object({
    displayName: z.string().trim().min(1).max(60),
    email: z.string().email().max(200),
    description: reasonSchema,
  })
  .strict();
const revisionSchema = z.number().int().nonnegative();
/** How long an upload ticket accepts its ZIP. The ticket is single use. */
const UPLOAD_TICKET_SECONDS = 3600;
const uploadPathPattern =
  /^\/developer\/apps\/[^/]+\/version-uploads\/[^/]+$/;
const imageUploadPattern = /^\/developer\/apps\/[^/]+\/images$/;
/** Plain-text game page item (controls); same cap as the other game texts. */
const controlsSchema = z.string().trim().max(GAME_TEXT_MAX);
/** Upload metadata kept on a ticket; confirmations are stored in their own columns. */
type UploadInput = Omit<
  GameVersionMetadata,
  "rightsConfirmed" | "noPaymentsOrAdsConfirmed"
>;
/** Games a withdrawal deletes: every game of the member not deleted yet, locked (DEC-0272 2). */
async function withdrawalGames(
  db: PoolClient,
  userId: string,
): Promise<Array<{ id: string; published: boolean; availability: string }>> {
  return (
    await db.query<{ id: string; published: boolean; availability: string }>(
      "SELECT id,published,availability FROM apps WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY id FOR UPDATE",
      [userId],
    )
  ).rows;
}
/** Stores a member's public creator name after the DEC-0280 6 minimal rules. */
async function setCreatorName(
  db: PoolClient,
  userId: string,
  value: string,
  source: "registration" | "account",
): Promise<string> {
  const checked = checkCreatorName(value);
  if (!checked.ok) throw new ApiError(400, "CREATOR_NAME_INVALID", checked.message);
  await db.query("UPDATE users SET creator_name=$1 WHERE id=$2", [checked.name, userId]);
  await audit(db, userId, "user.creator_name_set", userId, { source });
  return checked.name;
}
/** DEC-0252 operator setting as shown to operators and owners. */
async function reviewSetting(db: PoolClient): Promise<GameReviewSettingView> {
  const row = await one<{ value: unknown; updated_at: Date }>(
    db,
    "SELECT value,updated_at FROM platform_settings WHERE key='game_version_review'",
  );
  return {
    enabled: row?.value === true,
    updatedAt: row ? row.updated_at.toISOString() : null,
  };
}
/** Run metadata for a game version, built from the upload request (DEC-0264). */
function gameManifest(
  app: AppRow,
  sequence: number,
  input: UploadInput,
): AppManifest {
  return {
    schemaVersion: 1,
    appId: app.id,
    version: String(sequence),
    name: app.studio_project_id ? app.name : input.name ?? app.name,
    description: input.description,
    category: input.category,
    entry: GAME_ENTRY,
    permissions: input.permissions,
    apiOrigins: input.apiOrigins,
    privacyNotice: input.privacyNotice,
  };
}
/**
 * Streams the request body to `file` without buffering it, stopping at the ZIP size limit.
 * Returns the SHA-256 of the bytes written.
 */
function receiveFile(
  req: Request,
  file: string,
  limits: GameBundleLimits,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const digest = createHash("sha256");
    const out = createWriteStream(file, { flags: "wx" });
    let bytes = 0;
    let done = false;
    const fail = (error: unknown): void => {
      if (done) return;
      done = true;
      req.pause();
      out.destroy();
      reject(error);
    };
    req.on("data", (chunk: Buffer) => {
      if (done) return;
      bytes += chunk.length;
      if (bytes > limits.zipBytes) {
        fail(bundleError(limitError("zipBytes", limits)));
        return;
      }
      digest.update(chunk);
      if (!out.write(chunk)) {
        req.pause();
        out.once("drain", () => req.resume());
      }
    });
    req.on("end", () => {
      if (!done) out.end();
    });
    req.on("close", () => {
      if (!req.complete)
        fail(new ApiError(400, "UPLOAD_ABORTED", "업로드가 중간에 끊겼습니다."));
    });
    req.on("error", () =>
      fail(new ApiError(400, "UPLOAD_ABORTED", "업로드가 중간에 끊겼습니다.")),
    );
    out.on("error", fail);
    out.on("finish", () => {
      if (done) return;
      done = true;
      resolve(digest.digest("hex"));
    });
  });
}
function bundleError(error: unknown): ApiError {
  if (error instanceof GameBundleError)
    return new ApiError(
      error.code === "BUNDLE_LIMIT_EXCEEDED" ? 413 : 400,
      error.code,
      error.message,
      { ...error.detail },
    );
  return new ApiError(400, "BUNDLE_INVALID", "번들 검사에 실패했습니다.");
}
export class Platform {
  constructor(
    readonly db: Database,
    readonly cfg: Config,
  ) {}
  async handle(req: Request, res: Response): Promise<unknown> {
    const path = req.path.replace(/^\/v1/, "").replace(/\/$/, "") || "/";
    if (isEmailRoute(path)) return new EmailAuth(this.db,this.cfg).handle(req,res,path);
    // The ZIP is checked outside the shared transaction so a large upload never holds the DB lock.
    if (req.method === "PUT" && uploadPathPattern.test(path))
      return this.receiveBundle(req, res, path);
    // Image bodies are read outside the shared transaction too, after the owner check.
    if (req.method === "POST" && imageUploadPattern.test(path))
      return this.receiveImage(req, res, path);
    return this.db.transaction(async (db) => this.route(db, req, res, path));
  }
  /**
   * Step 2 of a game version upload: the ZIP for a ticket made in step 1.
   * 1) ticket check, 2) body to a private temp file, 3) bundle check, 4) numbered version row.
   */
  private async receiveBundle(
    req: Request,
    res: Response,
    path: string,
  ): Promise<unknown> {
    const segments = path.split("/").filter(Boolean);
    const appId = idSchema.parse(segments[2]);
    const uploadId = idSchema.parse(segments[4]);
    const limits = this.cfg.gameLimits;
    // A refused body is never read to the end; closing the connection stops the sender.
    res.set("Connection", "close");
    const ticketFor = async (db: PoolClient): Promise<{ a: Actor; app: AppRow }> => {
      const a = await actor(db, req);
      const app = await owned(db, appId, a);
      ensure(app.closure === "open", 409, "APP_CLOSING");
      return { a, app };
    };
    await this.db.transaction(async (db) => {
      const { a, app } = await ticketFor(db);
      ensure(
        await one(
          db,
          "SELECT 1 FROM version_uploads WHERE id=$1 AND app_id=$2 AND user_id=$3 AND expires_at>now()",
          [uploadId, app.id, a.id],
        ),
        404,
        "UPLOAD_NOT_FOUND",
        "업로드 번호가 없거나 만료되었습니다. 게임 정보를 다시 보내 주세요.",
      );
    });
    ensure(req.is("application/zip"), 415, "ZIP_REQUIRED", "ZIP 파일을 보내 주세요.");
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limits.zipBytes)
      throw bundleError(limitError("zipBytes", limits));
    const incoming = join(this.cfg.files, "incoming", `${randomUUID()}.zip`);
    await mkdir(join(this.cfg.files, "incoming"), { recursive: true });
    let stored = "";
    try {
      const digest = await receiveFile(req, incoming, limits);
      await readGameBundle(incoming, { limits }).catch((error: unknown) => {
        throw bundleError(error);
      });
      return await this.db.transaction(async (db) => {
        const { a, app } = await ticketFor(db);
        const ticket = await one<{
          input: UploadInput;
          rights_confirmed_by: string;
          rights_confirmed_at: Date;
          rights_text_version: string;
          no_payments_ads_confirmed_by: string | null;
          no_payments_ads_confirmed_at: Date | null;
          no_payments_ads_text_version: string | null;
        }>(
          db,
          "DELETE FROM version_uploads WHERE id=$1 AND app_id=$2 AND user_id=$3 RETURNING input,rights_confirmed_by,rights_confirmed_at,rights_text_version,no_payments_ads_confirmed_by,no_payments_ads_confirmed_at,no_payments_ads_text_version",
          [uploadId, app.id, a.id],
        );
        ensure(ticket, 409, "UPLOAD_CONSUMED", "이미 처리했거나 취소된 업로드입니다.");
        ensure(
          ticket.rights_confirmed_by && ticket.rights_text_version,
          409,
          "RIGHTS_CONFIRMATION_REQUIRED",
          "권리 확인이 없는 업로드입니다. 게임 정보를 다시 보내 주세요.",
        );
        const next = await one<{ sequence: number }>(
          db,
          "SELECT COALESCE(MAX(sequence),0)+1 AS sequence FROM versions WHERE app_id=$1",
          [app.id],
        );
        const sequence = next!.sequence;
        const manifest = gameManifest(app, sequence, ticket.input);
        const versionId = randomUUID();
        await mkdir(join(this.cfg.files, "uploads"), { recursive: true });
        stored = join(this.cfg.files, "uploads", `${versionId}.zip`);
        await rename(incoming, stored);
        await db.query(
          "INSERT INTO versions(id,app_id,version,sequence,manifest,hash,consent_hash,rights_confirmed_by,rights_confirmed_at,rights_text_version,no_payments_ads_confirmed_by,no_payments_ads_confirmed_at,no_payments_ads_text_version,update_notes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
          [
            versionId,
            app.id,
            manifest.version,
            sequence,
            manifest,
            digest,
            fingerprint(manifest),
            ticket.rights_confirmed_by,
            ticket.rights_confirmed_at,
            ticket.rights_text_version,
            ticket.no_payments_ads_confirmed_by,
            ticket.no_payments_ads_confirmed_at,
            ticket.no_payments_ads_text_version,
            // DEC-0268 2: written with each new version; tickets made before this field carry none.
            ticket.input.updateNotes ?? "",
          ],
        );
        await db.query("INSERT INTO bundle_jobs(id,version_id) VALUES($1,$2)", [
          randomUUID(),
          versionId,
        ]);
        await audit(db, a.id, "version.uploaded", versionId, {
          hash: digest,
          sequence,
          rightsTextVersion: ticket.rights_text_version,
          noPaymentsOrAdsTextVersion: ticket.no_payments_ads_text_version,
        });
        res.removeHeader("Connection");
        return camel(
          (await one(db, "SELECT * FROM versions WHERE id=$1", [versionId]))!,
        );
      });
    } catch (error) {
      if (stored) await unlink(stored).catch(() => undefined);
      throw error;
    } finally {
      await unlink(incoming).catch(() => undefined);
    }
  }
  /**
   * Game page image upload (DEC-0268 1-2): `POST /developer/apps/:id/images?kind=cover|screenshot
   * &rightsConfirmed=true` with the picture as the body. 1) owner and request checks, 2) body up to
   * the size cap, 3) content check (format by signature, pixel size), 4) count check, file and row in
   * one transaction. A new cover replaces the old one.
   */
  private async receiveImage(
    req: Request,
    res: Response,
    path: string,
  ): Promise<unknown> {
    const appId = idSchema.parse(path.split("/").filter(Boolean)[2]);
    const kind = z.enum(gameImageKinds).parse(req.query.kind);
    // A refused body is never read to the end; closing the connection stops the sender.
    res.set("Connection", "close");
    const check = async (db: PoolClient): Promise<{ a: Actor; app: AppRow }> => {
      const a = await actor(db, req);
      const app = await owned(db, appId, a);
      ensure(app.closure === "open", 409, "APP_CLOSING");
      return { a, app };
    };
    await this.db.transaction(check);
    // DEC-0265 2 read conservatively: a page image is a picture of the game, so it carries the same
    // rights confirmation, checked by the server and kept with the image.
    ensure(
      req.query.rightsConfirmed === "true",
      400,
      "RIGHTS_CONFIRMATION_REQUIRED",
      "게임과 그 안의 그림·소리·코드를 공개할 권리가 있는지 확인해 주세요.",
    );
    ensure(
      (GAME_IMAGE_TYPES as readonly string[]).includes(String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase()),
      415,
      "IMAGE_TYPE_UNSUPPORTED",
      "PNG, JPEG, WebP 그림 파일만 올릴 수 있습니다.",
    );
    const data = await readImageBody(req);
    const image = checkImage(data);
    const imageId = randomUUID();
    const file = gameImagePath(this.cfg.files, appId, imageId);
    let written = false;
    try {
      return await this.db.transaction(async (db) => {
        const { a, app } = await check(db);
        const replaced: string[] = [];
        if (kind === "screenshot") {
          const { limit } = await screenshotLimit(db);
          const count = await one<{ n: number }>(
            db,
            "SELECT count(*)::int AS n FROM game_images WHERE app_id=$1 AND kind='screenshot'",
            [app.id],
          );
          if ((count?.n ?? 0) >= limit)
            throw new ApiError(
              409,
              "SCREENSHOT_LIMIT_REACHED",
              `스크린샷은 최대 ${limit}장까지 올릴 수 있습니다. 다른 스크린샷을 지운 뒤 올려 주세요.`,
              { limit: String(limit) },
            );
        } else {
          for (const row of (
            await db.query<{ id: string }>(
              "DELETE FROM game_images WHERE app_id=$1 AND kind='cover' RETURNING id",
              [app.id],
            )
          ).rows)
            replaced.push(row.id);
        }
        await db.query(
          "INSERT INTO game_images(id,app_id,kind,type,bytes,width,height,sha256,rights_confirmed_by,rights_confirmed_at,rights_text_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),$10)",
          [imageId, app.id, kind, image.type, data.length, image.width, image.height, hash(data), a.id, RIGHTS_TEXT_VERSION],
        );
        await mkdir(join(this.cfg.files, "game-images", app.id), { recursive: true });
        await writeFile(file, data, { flag: "wx" });
        written = true;
        // The old cover file goes in the same transaction; if removal fails nothing changes.
        for (const id of replaced) await rm(gameImagePath(this.cfg.files, app.id, id), { force: true });
        await audit(db, a.id, "app.image_added", app.id, {
          imageId,
          kind,
          type: image.type,
          bytes: data.length,
          rightsTextVersion: RIGHTS_TEXT_VERSION,
          replaced,
        });
        res.removeHeader("Connection");
        return imageView({ id: imageId, app_id: app.id, kind, type: image.type, bytes: data.length, width: image.width, height: image.height });
      });
    } catch (error) {
      if (written) await unlink(file).catch(() => undefined);
      throw error;
    }
  }
  private async route(
    db: PoolClient,
    req: Request,
    res: Response,
    path: string,
  ): Promise<unknown> {
    const method = req.method;
    const body: unknown = req.body;
    const segments = path.split("/").filter(Boolean);
    const redirect = (url: string, status = 302): void => {
      res.locals.redirect = url;
      res.locals.redirectStatus = status;
    };
    const setSession = (userId: string, provider: string): Promise<void> =>
      issueSession(
        db,
        userId,
        provider,
        res,
        this.cfg,
        hash(cookie(req, "zm_session")),
      );
    const at = (n: number): string => idSchema.parse(segments[n]);
    if (method === "GET" && path === "/health")
      return { ok: true, mode: "local-test", testAuth: this.cfg.testAuth, mailMode: "capture", mailboxUrl: this.cfg.testAuth ? mailboxUrl(this.cfg) : undefined };
    if (method === "POST" && path === "/auth/native/exchange") {
      const data = z
        .object({
          code: z.string().max(200),
          verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
        })
        .strict()
        .parse(body);
      const entry = await one<{
        user_id: string;
        provider: string;
        challenge: string;
        provider_subject: string | null;
        source_session: string | null;
      }>(
        db,
        "SELECT * FROM native_codes WHERE hash=$1 AND expires_at>now() FOR UPDATE",
        [hash(data.code)],
      );
      ensure(
        entry && equal(entry.challenge, challenge(data.verifier)),
        401,
        "NATIVE_CODE_INVALID",
      );
      await nativeBinding(db, entry);
      await db.query("DELETE FROM native_codes WHERE hash=$1", [
        hash(data.code),
      ]);
      const ticket = secret();
      await db.query(
        "INSERT INTO native_bootstraps(hash,user_id,provider,provider_subject,source_session,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '60 seconds')",
        [
          hash(ticket),
          entry.user_id,
          entry.provider,
          entry.provider_subject,
          entry.source_session,
        ],
      );
      return { bootstrapTicket: ticket };
    }
    if (method === "POST" && path === "/auth/native/bootstrap") {
      const data = z
        .object({ ticket: z.string().max(200) })
        .strict()
        .parse(body);
      const entry = await one<{
        user_id: string;
        provider: string;
        provider_subject: string | null;
        source_session: string | null;
      }>(
        db,
        "DELETE FROM native_bootstraps WHERE hash=$1 AND expires_at>now() RETURNING *",
        [hash(data.ticket)],
      );
      ensure(entry, 401, "BOOTSTRAP_INVALID");
      await nativeBinding(db, entry);
      const user = await one<{ status: string }>(
        db,
        "SELECT status FROM users WHERE id=$1",
        [entry.user_id],
      );
      ensure(user && user.status !== "withdrawn", 401, "ACCOUNT_UNAVAILABLE");
      await setSession(entry.user_id, entry.provider);
      redirect(this.cfg.webOrigin, 303);
      return undefined;
    }
    if (path.startsWith("/test/")) {
      ensure(this.cfg.testAuth, 404, "NOT_FOUND");
      ensure(
        !req.headers.origin || req.headers.origin === this.cfg.webOrigin,
        403,
        "ORIGIN_DENIED",
      );
      if (method === "POST" && path === "/test/login") {
        const data = testLoginSchema.parse(body);
        const id = await resolveIdentity(
          db,
          data.provider,
          `trial:${data.subject}`,
          data.ageConfirmed,
          trialAccountEmail(data.subject, data.provider),
          data.subject === "owner",
        );
        const user = await one<{ status: string }>(
          db,
          "SELECT status FROM users WHERE id=$1",
          [id],
        );
        ensure(user?.status === "active", 403, "ACCOUNT_SUSPENDED");
        await setSession(id, data.provider);
        return { ok: true };
      }
    }
    if (method === "GET" && path === "/auth/native/start") {
      const ticket = z.string().min(20).max(200).parse(req.query.ticket);
      const entry = await one<{
        user_id: string;
        session_hash: string;
        provider: string;
        intent: string;
        challenge: string;
      }>(
        db,
        "DELETE FROM native_starts WHERE hash=$1 AND expires_at>now() RETURNING *",
        [hash(ticket)],
      );
      ensure(entry, 401, "NATIVE_START_INVALID");
      const a = await actorByHash(
        db,
        entry.session_hash,
        entry.intent === "reauth",
      );
      ensure(a.id === entry.user_id, 401, "NATIVE_START_INVALID");
      const providerCfg = providerConfig(entry.provider, this.cfg),
        state = secret(),
        verifier = secret();
      await db.query(
        "INSERT INTO oauth_states(hash,provider,intent,user_id,session_hash,verifier,native_challenge,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '5 minutes')",
        [
          hash(state),
          entry.provider,
          entry.intent,
          a.id,
          a.sessionHash,
          verifier,
          entry.challenge,
        ],
      );
      res.cookie("zm_oauth", state, {
        httpOnly: true,
        sameSite: "lax",
        secure: this.cfg.webOrigin.startsWith("https:"),
        maxAge: 300000,
        path: "/v1/auth",
      });
      const url = new URL(providerCfg.authorize);
      url.search = new URLSearchParams({
        client_id: providerCfg.clientId,
        redirect_uri: providerCfg.callback,
        response_type: "code",
        scope: entry.provider === "google" ? "openid" : "read:user",
        state,
        code_challenge: challenge(verifier),
        code_challenge_method: "S256",
        ...(entry.intent === "reauth" && entry.provider === "google"
          ? { prompt: "select_account" }
          : {}),
      }).toString();
      redirect(url.toString());
      return undefined;
    }
    if (method === "GET" && segments[0] === "auth") {
      const provider = z.enum(["google", "github"]).parse(segments[1]);
      const providerCfg = providerConfig(provider, this.cfg);
      if (segments[2] === "start") {
        const intent = z
          .enum(["signin", "link", "reauth"])
          .parse(req.query.intent ?? "signin");
        const nativeChallenge =
          req.query.platform === "android"
            ? z
                .string()
                .regex(/^[A-Za-z0-9_-]{43}$/)
                .parse(req.query.challenge)
            : null;
        if (nativeChallenge) {
          ensure(
            req.query.redirectUri === "zmos://auth",
            400,
            "REDIRECT_NOT_ALLOWED",
          );
          ensure(intent === "signin", 409, "NATIVE_LINK_NOT_READY");
        }
        const a =
          intent !== "signin"
            ? await actor(db, req, intent === "reauth")
            : null;
        const state = secret(),
          verifier = secret();
        await db.query(
          "INSERT INTO oauth_states(hash,provider,intent,user_id,session_hash,verifier,native_challenge,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '5 minutes')",
          [
            hash(state),
            provider,
            intent,
            a?.id ?? null,
            a?.sessionHash ?? null,
            verifier,
            nativeChallenge,
          ],
        );
        res.cookie("zm_oauth", state, {
          httpOnly: true,
          sameSite: "lax",
          secure: this.cfg.webOrigin.startsWith("https:"),
          maxAge: 300000,
          path: "/v1/auth",
        });
        const url = new URL(providerCfg.authorize);
        url.search = new URLSearchParams({
          client_id: providerCfg.clientId,
          redirect_uri: providerCfg.callback,
          response_type: "code",
          scope: intent === "signin"
            ? (provider === "google" ? "openid email" : "read:user user:email")
            : (provider === "google" ? "openid" : "read:user"),
          state,
          code_challenge: challenge(verifier),
          code_challenge_method: "S256",
          ...(intent === "reauth" && provider === "google"
            ? { prompt: "select_account" }
            : {}),
        }).toString();
        redirect(url.toString());
        return undefined;
      }
      if (segments[2] === "callback") {
        const state = z.string().min(20).max(200).parse(req.query.state);
        ensure(
          equal(cookie(req, "zm_oauth"), state),
          401,
          "OAUTH_STATE_INVALID",
        );
        const entry = await one<OAuthState>(
          db,
          "DELETE FROM oauth_states WHERE hash=$1 AND provider=$2 AND expires_at>now() RETURNING *",
          [hash(state), provider],
        );
        ensure(entry, 401, "OAUTH_STATE_INVALID");
        const { subject, verifiedEmail } = await oauthIdentity(
          provider,
          z.string().max(2048).parse(req.query.code),
          entry.verifier,
          this.cfg,
        );
        res.clearCookie("zm_oauth", { path: "/v1/auth" });
        if (entry.intent !== "signin") {
          const a = entry.native_challenge
            ? await actorByHash(
                db,
                entry.session_hash ?? "",
                entry.intent === "reauth",
              )
            : await actor(db, req, entry.intent === "reauth");
          ensure(
            a.id === entry.user_id && a.sessionHash === entry.session_hash,
            401,
            "OAUTH_SESSION_CHANGED",
          );
          if (entry.intent === "link")
            await linkIdentity(db, a, provider, subject);
          else {
            const identity = await one(
              db,
              "SELECT 1 FROM identities WHERE provider=$1 AND subject=$2 AND user_id=$3",
              [provider, subject, a.id],
            );
            ensure(identity, 403, "REAUTH_IDENTITY_MISMATCH");
            await db.query(
              "UPDATE web_sessions SET reauth_at=now(),reauth_provider=$1 WHERE hash=$2",
              [provider, a.sessionHash],
            );
            if (
              a.restricted &&
              a.status === "active" &&
              !entry.native_challenge
            )
              await setSession(a.id, provider);
          }
          redirect(
            entry.native_challenge
              ? await nativeReturn(
                  db,
                  a.id,
                  provider,
                  entry.native_challenge,
                  a.sessionHash,
                )
              : `${this.cfg.webOrigin}/?auth=complete`,
          );
          return undefined;
        }
        const identity = await one<{ user_id: string; status: string; account_email: string | null }>(
          db,
          "SELECT i.user_id,u.status,u.account_email FROM identities i JOIN users u ON u.id=i.user_id WHERE provider=$1 AND subject=$2",
          [provider, subject],
        );
        if (!identity || identity.status === "withdrawn") {
          const email = await checkAccountEmail(db, await verifiedEmail());
          const proof = secret();
          await db.query(
            "INSERT INTO enrollment_proofs(hash,provider,subject,native_challenge,verified_email,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '5 minutes')",
            [hash(proof), provider, subject, entry.native_challenge, email],
          );
          res.cookie("zm_enrollment", proof, {
            httpOnly: true,
            sameSite: "strict",
            secure: this.cfg.webOrigin.startsWith("https:"),
            maxAge: 300000,
            path: "/v1/enrollment",
          });
          redirect(`${this.cfg.webOrigin}/?enrollment=required`);
          return undefined;
        }
        if (!identity.account_email) {
          const email = await checkAccountEmail(db, await verifiedEmail(), identity.user_id);
          await db.query("UPDATE users SET account_email=$1 WHERE id=$2", [email, identity.user_id]);
        }
        if (entry.native_challenge)
          redirect(
            await nativeReturn(
              db,
              identity.user_id,
              provider,
              entry.native_challenge,
            ),
          );
        else {
          await setSession(identity.user_id, provider);
          redirect(this.cfg.webOrigin);
        }
        return undefined;
      }
    }
    if (path === "/enrollment") {
      ensure(
        !req.headers.origin || req.headers.origin === this.cfg.webOrigin,
        403,
        "ORIGIN_DENIED",
      );
      const proof = await one<{
        provider: string;
        subject: string;
        verified_email: string | null;
        native_challenge: string | null;
      }>(
        db,
        "SELECT provider,subject,native_challenge,verified_email FROM enrollment_proofs WHERE hash=$1 AND expires_at>now()",
        [hash(cookie(req, "zm_enrollment"))],
      );
      ensure(proof, 401, "ENROLLMENT_PROOF_REQUIRED");
      if (method === "GET") return { required: true, provider: proof.provider, email: proof.verified_email };
      if (method === "POST") {
        z.object({ ageConfirmed: z.literal(true) })
          .strict()
          .parse(body);
        const id = await resolveIdentity(
          db,
          proof.provider,
          proof.subject,
          true,
          proof.verified_email,
        );
        await db.query("DELETE FROM enrollment_proofs WHERE hash=$1", [
          hash(cookie(req, "zm_enrollment")),
        ]);
        res.clearCookie("zm_enrollment", { path: "/v1/enrollment" });
        if (proof.native_challenge)
          return {
            ok: true,
            redirectUrl: await nativeReturn(
              db,
              id,
              proof.provider,
              proof.native_challenge,
            ),
          };
        await setSession(id, proof.provider);
        return { ok: true };
      }
    }
    if (method === "GET" && path === "/store/apps")
      return store(
        db,
        String(req.query.q ?? ""),
        String(req.query.category ?? ""),
        undefined, undefined, String(req.query.appType ?? ""),
      );
    if (
      method === "GET" &&
      segments[0] === "store" &&
      segments[1] === "apps" &&
      segments.length === 3
    ) {
      const id = at(2);
      const app = (await store(db, "", "", undefined, id))[0];
      ensure(app, 404, "APP_NOT_FOUND");
      return app;
    }
    if (method === "GET" && path === "/recruitment-roles") return activeRoles(db);
    if (method === "GET" && segments[0] === "portfolios" && segments.length === 2)
      return portfolioView(db, at(1), true);
    if (method === "GET" && path === "/projects")
      return searchProjects(db, z.enum(projectSections).parse(req.query.section ?? "intro"), String(req.query.q ?? ""),
        z.string().uuid().optional().parse(req.query.roleId));
    if (method === "GET" && segments[0] === "projects" && segments.length === 3)
      return publicProjectPage(db, at(1), z.enum(projectSections).parse(segments[2]));
    // DEC-0234: the public game list and game page need no login and return public fields only.
    if (method === "GET" && path === "/games")
      return publicGames(db, String(req.query.q ?? ""));
    if (method === "GET" && segments[0] === "games" && segments.length === 2)
      return publicGame(db, segments[1] ?? "");
    // DEC-0268 4, DEC-0254 2: a page image is served only while its game is public. Any other case,
    // including an unknown image, gets the same answer as an unavailable game page.
    if (method === "GET" && segments[0] === "games" && segments[2] === "images" && segments.length === 4) {
      const unavailable = (): ApiError => new ApiError(404, "GAME_UNAVAILABLE", "이용할 수 없는 게임입니다.");
      const appId = idSchema.safeParse(segments[1]), imageId = idSchema.safeParse(segments[3]);
      if (!appId.success || !imageId.success || !(await isPublicGame(db, appId.data))) throw unavailable();
      await sendImage(db, res, this.cfg.files, appId.data, imageId.data, unavailable);
      return undefined;
    }
    if (method === "POST" && path === "/app-auth/exchange")
      return exchange(db, req, this.cfg);
    if (method === "POST" && path === "/app-auth/introspect")
      return introspect(db, req);
    if (method === "GET" && path === "/withdrawal-status") {
      const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
      const row = await one<{ id: string; platform_status: string }>(
        db,
        "SELECT id,platform_status FROM withdrawals WHERE secret_hash=$1 AND expires_at>now()",
        [hash(token)],
      );
      if (!row) {
        ensure(
          await one(
            db,
            "SELECT 1 FROM withdrawal_receipts r WHERE r.secret_hash=$1 AND r.expires_at>now() AND NOT EXISTS(SELECT 1 FROM withdrawals w WHERE w.secret_hash=r.secret_hash)",
            [hash(token)],
          ),
          404,
          "STATUS_UNAVAILABLE",
          "조회할 수 없는 링크입니다.",
        );
        return { platformStatus: "not_requested", external: [] };
      }
      const external = (
        await db.query(
          `SELECT d.app_id,d.status,used.app_name FROM deletion_requests d
           LEFT JOIN LATERAL (
             SELECT v.manifest->>'name' AS app_name FROM app_sessions s
             JOIN versions v ON v.id=s.version_id
             WHERE s.app_user_id=d.app_user_id AND s.app_id=d.app_id
             ORDER BY v.created_at DESC,v.id DESC LIMIT 1
           ) used ON true WHERE d.withdrawal_id=$1 ORDER BY d.app_id,d.id`,
          [row.id],
        )
      ).rows.map(camel);
      // DEC-0272 6: the deleted games' file cleanup is reported on its own. It is completed only
      // when every version's cleanup job has confirmed the files are gone.
      const games = await one<{ deleted: number; pending: number }>(
        db,
        `SELECT count(DISTINCT g.app_id)::int AS deleted,
           count(c.id) FILTER (WHERE c.status<>'completed')::int AS pending
         FROM withdrawal_games g LEFT JOIN game_file_cleanups c ON c.app_id=g.app_id
         WHERE g.withdrawal_id=$1`,
        [row.id],
      );
      const deleted = games?.deleted ?? 0;
      return {
        platformStatus: row.platform_status,
        games: {
          deleted,
          fileCleanup:
            deleted === 0 ? "no_games" : (games?.pending ?? 0) > 0 ? "in_progress" : "completed",
        },
        external,
        localDevice: "not_verified",
        otherDevices: "not_verified",
        backups: "not_applicable_in_trial",
      };
    }
    const restrictedAllowed =
      path === "/me" ||
      path === "/logout" ||
      path === "/me/withdrawal" ||
      path === "/me/withdrawal/prepare" ||
      path === "/test/reauth" ||
      (path === "/auth/native/prepare" &&
        z.object({ intent: z.literal("reauth") }).safeParse(body).success);
    const a = await actor(db, req, restrictedAllowed);
    if (method === "GET" && path === "/me") return userView(db, a);
    if (path === "/me/collaboration") return collaboration(db, a.id, method, body);
    if (method === "GET" && segments[0] === "members" && segments.length === 2)
      return portfolioView(db, at(1), false);
    if (segments[0] === "me" && segments[1] === "portfolio")
      return myPortfolio(db, a.id, method, segments.slice(2), body);
    if (method === "PUT" && path === "/me/profile") {
      const { profileName } = z.object({ profileName: profileNameSchema }).strict().parse(body);
      await db.query("UPDATE users SET profile_name=$1 WHERE id=$2", [profileName, a.id]);
      return { profileName };
    }
    if (segments[0] === "me" && segments[1] === "projects")
      return projectRequest(db, a.id, method, segments.slice(2), body, req.query.before, req.query.q);
    if (method === "GET" && path === "/me/studios") return myStudios(db, a.id);
    if (method === "POST" && path === "/me/studios") return createStudio(db, a.id, body);
    if (segments[0] === "me" && segments[1] === "studios" && (method === "GET" || method === "POST"))
      return studioActions(db, a.id, method, segments.slice(2), body);
    if (method === "PUT" && segments[0] === "me" && segments[1] === "studios" && segments.length === 3)
      return renameStudio(db, a.id, at(2), body);
    if (method === "PUT" && path === "/me/creator-name") {
      // DEC-0280 3: every game of this member shows the new name at once.
      const data = z.object({ creatorName: z.string().max(400) }).strict().parse(body);
      return { creatorName: await setCreatorName(db, a.id, data.creatorName, "account") };
    }
    if (method === "GET" && path === "/me/workspace") return readWorkspace(db, a.id, req.query.expectedUserId);
    if (method === "PUT" && path === "/me/workspace") return writeWorkspace(db, a.id, body);
    if (method === "POST" && path === "/auth/native/prepare") {
      const data = z
        .object({
          provider: z.enum(["google", "github"]),
          intent: z.enum(["link", "reauth"]),
          challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        })
        .strict()
        .parse(body);
      providerConfig(data.provider, this.cfg);
      if (data.intent === "link") recentAuth(a);
      const ticket = secret();
      await db.query(
        "INSERT INTO native_starts(hash,user_id,session_hash,provider,intent,challenge,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '60 seconds')",
        [
          hash(ticket),
          a.id,
          a.sessionHash,
          data.provider,
          data.intent,
          data.challenge,
        ],
      );
      return {
        startUrl: `${this.cfg.webOrigin}/v1/auth/native/start?ticket=${encodeURIComponent(ticket)}`,
      };
    }
    if (method === "POST" && path === "/logout") {
      await db.query(
        "UPDATE app_sessions SET status='revoked' WHERE web_hash=$1",
        [a.sessionHash],
      );
      await db.query("DELETE FROM web_sessions WHERE hash=$1", [a.sessionHash]);
      res.clearCookie("zm_session", { path: "/" });
      return { ok: true };
    }
    if (method === "POST" && path === "/test/reauth") {
      ensure(this.cfg.testAuth, 404, "NOT_FOUND");
      const data = z
        .object({ provider: z.enum(["google", "github"]) })
        .strict()
        .parse(body);
      ensure(
        await one(
          db,
          "SELECT 1 FROM identities WHERE user_id=$1 AND provider=$2",
          [a.id, data.provider],
        ),
        403,
        "IDENTITY_MISSING",
      );
      await db.query(
        "UPDATE web_sessions SET reauth_at=now(),reauth_provider=$1 WHERE hash=$2",
        [data.provider, a.sessionHash],
      );
      if (a.restricted && a.status === "active")
        await setSession(a.id, data.provider);
      return { ok: true };
    }
    if (method === "POST" && path === "/test/link") {
      ensure(this.cfg.testAuth, 404, "NOT_FOUND");
      const data = z
        .object({
          provider: z.enum(["google", "github"]),
          subject: z.enum(["owner", "alice", "bob"]),
        })
        .strict()
        .parse(body);
      await linkIdentity(db, a, data.provider, `trial:${data.subject}`);
      return { ok: true };
    }
    if (
      method === "DELETE" &&
      segments[0] === "me" &&
      segments[1] === "login-identities"
    ) {
      const provider = z.enum(["google", "github", "email"]).parse(segments[2]);
      recentAuth(a);
      ensure(a.reauthProvider !== provider, 403, "REAUTH_RETAINED_PROVIDER");
      const providers = (
        await db.query("SELECT provider FROM identities WHERE user_id=$1", [
          a.id,
        ])
      ).rows;
      ensure(providers.length > 1, 409, "LAST_LOGIN_METHOD");
      if (provider === "email") await db.query("DELETE FROM email_credentials WHERE user_id=$1", [a.id]);
      await db.query(
        "DELETE FROM identities WHERE user_id=$1 AND provider=$2",
        [a.id, provider],
      );
      await db.query(
        "UPDATE app_sessions SET status='revoked' WHERE user_id=$1 AND web_hash<>$2",
        [a.id, a.sessionHash],
      );
      await db.query("DELETE FROM web_sessions WHERE user_id=$1 AND hash<>$2", [
        a.id,
        a.sessionHash,
      ]);
      await revokePendingIdentityProofs(db,a.id);
      await audit(db, a.id, "identity.unlinked", a.id, { provider });
      return { ok: true };
    }
    if (method === "GET" && path === "/me/app-consents") {
      const rows = await db.query<{
        app_id: string; name: string; revoked_at: Date | null; available: boolean;
      }>(
        `SELECT c.app_id,COALESCE(v.manifest->>'name',app.name) AS name,c.revoked_at,
          COALESCE(app.published AND app.availability='allowed' AND app.closure<>'closed'
            AND app.deleted_at IS NULL AND ${RELEASED_VERSION_SQL},false) AS available
          FROM consents c JOIN apps app ON app.id=c.app_id
          LEFT JOIN versions v ON v.id=app.current_version_id
          WHERE c.user_id=$1 ORDER BY name,c.app_id`,
        [a.id],
      );
      return rows.rows.map((row) => ({
        appId: row.app_id,
        name: row.name,
        revokedAt: row.revoked_at?.toISOString() ?? null,
        available: row.available,
        ...(!row.available ? { unavailableReason: "현재 새 실행을 할 수 없는 앱입니다." } : {}),
      }));
    }
    if (method === "GET" && path === "/me/apps") return store(db, String(req.query.q ?? ""), String(req.query.category ?? ""), a.id, undefined, String(req.query.appType ?? ""));
    if (method === "POST" && segments[0] === "me" && segments[1] === "apps" && segments[3] === "cloud-clear" && segments.length === 4) {
      const data = z.object({ confirmed: z.literal(true), isPreview: z.boolean().default(false), expectedUserId: idSchema }).strict().parse(body);
      ensure(data.expectedUserId === a.id, 409, "CURRENT_ACCOUNT_CHANGED", "로그인 계정이 바뀌어 삭제하지 않았습니다.");
      return clearCloud(db, a.id, at(2), data.isPreview);
    }
    if (
      segments[0] === "me" &&
      segments[1] === "apps" &&
      segments.length === 3
    ) {
      const appId = at(2);
      if (method === "PUT") {
        await currentVersion(db, await requireApp(db, appId), true);
        await db.query("DELETE FROM hidden_default_apps WHERE user_id=$1 AND app_id=$2", [a.id, appId]);
        await db.query(
          "INSERT INTO my_apps(user_id,app_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [a.id, appId],
        );
        return { ok: true };
      }
      if (method === "DELETE") {
        const app = await requireApp(db, appId);
        if (app.app_type === "default") await db.query("INSERT INTO hidden_default_apps(user_id,app_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [a.id, appId]);
        await db.query("DELETE FROM my_apps WHERE user_id=$1 AND app_id=$2", [
          a.id,
          appId,
        ]);
        return { ok: true };
      }
    }
    if (
      method === "GET" &&
      segments[0] === "apps" &&
      segments[2] === "consent"
    ) {
      const appId = at(1);
      const version = await currentVersion(
        db,
        await requireApp(db, appId),
        true,
      );
      const accepted = Boolean(
        await one(
          db,
          "SELECT 1 FROM consents WHERE user_id=$1 AND app_id=$2 AND fingerprint=$3 AND revoked_at IS NULL",
          [a.id, appId, version.consent_hash],
        ),
      );
      return {
        fingerprint: version.consent_hash,
        manifest: version.manifest,
        accepted,
      };
    }
    if (segments[0] === "me" && segments[1] === "app-consents") {
      const appId = at(2);
      if (method === "PUT") {
        const data = z
          .object({ fingerprint: z.string().length(64) })
          .strict()
          .parse(body);
        const version = await currentVersion(
          db,
          await requireApp(db, appId),
          true,
        );
        ensure(
          data.fingerprint === version.consent_hash,
          409,
          "CONSENT_CHANGED",
        );
        await db.query(
          "UPDATE app_sessions SET status='revoked' WHERE user_id=$1 AND app_id=$2 AND fingerprint<>$3",
          [a.id, appId, data.fingerprint],
        );
        await db.query(
          "INSERT INTO consents(user_id,app_id,fingerprint) VALUES($1,$2,$3) ON CONFLICT(user_id,app_id) DO UPDATE SET fingerprint=$3,revoked_at=NULL",
          [a.id, appId, data.fingerprint],
        );
        await audit(db, a.id, "consent.accepted", appId, {
          fingerprint: data.fingerprint,
        });
        return { ok: true };
      }
      if (method === "DELETE") {
        await db.query(
          "UPDATE consents SET revoked_at=now() WHERE user_id=$1 AND app_id=$2",
          [a.id, appId],
        );
        await db.query(
          "UPDATE app_sessions SET status='revoked' WHERE user_id=$1 AND app_id=$2",
          [a.id, appId],
        );
        await audit(db, a.id, "consent.revoked", appId);
        return { ok: true };
      }
    }
    if (method === "POST" && path === "/app-sessions") {
      const data = z.object({ appId: idSchema, expectedUserId: idSchema.optional() }).strict().parse(body);
      ensure(!data.expectedUserId || data.expectedUserId === a.id, 409, "CURRENT_ACCOUNT_CHANGED", "로그인 계정이 바뀌어 앱을 실행하지 않았습니다.");
      return launch(db, a, data.appId, this.cfg);
    }
    if (method === "POST" && path === "/preview-sessions") {
      const data = z
        .object({ versionId: idSchema, confirmed: z.literal(true) })
        .strict()
        .parse(body);
      return preview(db, a, data.versionId, this.cfg);
    }
    if (
      method === "GET" &&
      segments[0] === "versions" &&
      segments[2] === "bundle"
    ) {
      const version = await one<{ app_id: string }>(
        db,
        "SELECT app_id FROM versions WHERE id=$1",
        [at(1)],
      );
      ensure(version, 404, "NOT_FOUND");
      const app = await requireApp(db, version.app_id);
      ensure(a.operator || app.owner_id === a.id, 404, "NOT_FOUND");
      res.set("Content-Disposition", `attachment; filename="${at(1)}.zip"`);
      return readFile(join(this.cfg.files, "uploads", `${at(1)}.zip`));
    }
    if (segments[0] === "app-sessions" && segments.length >= 2) {
      const sid = at(1);
      if (method === "DELETE" && segments.length === 2) {
        await db.query(
          "UPDATE app_sessions SET status='closed' WHERE id=$1 AND user_id=$2",
          [sid, a.id],
        );
        return { ok: true };
      }
      const session = await validSession(db, sid, a.id);
      if (method === "POST" && segments[2] === "cloud" && segments.length === 3) return cloudRequest(db, session, body);
      if (method === "GET" && segments.length === 2)
        return sessionView(session, this.cfg);
      if (method === "POST" && segments[2] === "authorization-codes") {
        ensure(
          session.manifest.permissions.includes("external-api"),
          403,
          "PERMISSION_DENIED",
        );
        const data = z
          .object({ challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
          .strict()
          .parse(body);
        const code = secret(),
          expiresAt = new Date(Date.now() + this.cfg.codeSeconds * 1000);
        await db.query(
          "INSERT INTO auth_codes(hash,session_id,challenge,expires_at) VALUES($1,$2,$3,$4)",
          [hash(code), sid, data.challenge, expiresAt],
        );
        return { code, expiresAt: expiresAt.toISOString() };
      }
    }
    if (method === "GET" && path === "/developer/profile") {
      return (await one<{status: string; reason: string}>(db,
        "SELECT status,reason FROM developers WHERE user_id=$1", [a.id]))
        ?? { status: "none", reason: "" };
    }
    if (method === "GET" && path === "/developer/application") {
      const row = await one(
        db,
        "SELECT * FROM developer_applications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1",
        [a.id],
      );
      return row ? camel(row) : null;
    }
    if (method === "POST" && path === "/developer/applications") {
      ensure(!a.developer, 409, "ALREADY_DEVELOPER");
      const data = applicationSchema.parse(body);
      const id = randomUUID();
      await db.query(
        "INSERT INTO developer_applications(id,user_id,display_name,email,description,status) VALUES($1,$2,$3,$4,$5,'pending')",
        [id, a.id, data.displayName, data.email, data.description],
      );
      await audit(db, a.id, "developer.applied", id);
      return camel(
        (await one(db, "SELECT * FROM developer_applications WHERE id=$1", [
          id,
        ]))!,
      );
    }
    // Owners need the review mode to know whether a version needs approval before publication.
    if (method === "GET" && path === "/developer/game-version-review")
      return reviewSetting(db);
    // Owners need the screenshot count before they pick files (DEC-0268 1-3).
    if (method === "GET" && path === "/developer/game-screenshot-limit")
      return screenshotLimit(db);
    if (segments[0] === "operator")
      ensure(a.operator, 403, "OPERATOR_REQUIRED");
    if (path === "/operator/recruitment-roles") {
      if (method === "GET") return allRoles(db);
      if (method === "POST") return manageRole(db, a.id, body);
    }
    if (method === "PUT" && segments[0] === "operator" && segments[1] === "recruitment-roles" && segments.length === 3)
      return manageRole(db, a.id, body, at(2));
    if (method === "GET" && path === "/operator/settings/game-version-review")
      return reviewSetting(db);
    if (method === "PUT" && path === "/operator/settings/game-version-review") {
      // DEC-0252 1·7: operator-only switch; applies to publication requests made afterwards.
      const data = z
        .object({ enabled: z.boolean(), reason: reasonSchema })
        .strict()
        .parse(body);
      const previous = await gameReviewEnabled(db);
      await db.query(
        "INSERT INTO platform_settings(key,value,updated_by,updated_at) VALUES('game_version_review',$1,$2,now()) ON CONFLICT(key) DO UPDATE SET value=$1,updated_by=$2,updated_at=now()",
        [JSON.stringify(data.enabled), a.id],
      );
      await audit(db, a.id, "setting.game_version_review", "game_version_review", {
        enabled: data.enabled,
        previous,
        reason: data.reason,
      });
      return reviewSetting(db);
    }
    if (method === "GET" && path === "/operator/settings/game-screenshot-limit")
      return screenshotLimit(db);
    if (method === "PUT" && path === "/operator/settings/game-screenshot-limit") {
      // DEC-0268 1-3: operator setting. It applies to uploads made afterwards; screenshots already
      // stored above a lowered count are kept and still shown.
      const data = z
        .object({
          limit: z.number().int().min(SCREENSHOT_LIMIT_RANGE.min).max(SCREENSHOT_LIMIT_RANGE.max),
          reason: reasonSchema,
        })
        .strict()
        .parse(body);
      const previous = (await screenshotLimit(db)).limit;
      await db.query(
        "INSERT INTO platform_settings(key,value,updated_by,updated_at) VALUES('game_screenshot_limit',$1,$2,now()) ON CONFLICT(key) DO UPDATE SET value=$1,updated_by=$2,updated_at=now()",
        [JSON.stringify(data.limit), a.id],
      );
      await audit(db, a.id, "setting.game_screenshot_limit", "game_screenshot_limit", {
        limit: data.limit,
        previous,
        reason: data.reason,
      });
      return screenshotLimit(db);
    }
    if (method === "GET" && path === "/operator/developer-applications")
      return (
        await db.query(
          "SELECT * FROM developer_applications ORDER BY created_at DESC",
        )
      ).rows.map(camel);
    if (
      method === "POST" &&
      segments[0] === "operator" &&
      segments[1] === "developer-applications" &&
      segments[3] === "decisions"
    ) {
      const id = at(2),
        data = reviewSchema.parse(body);
      const application = await one<{ user_id: string; status: string }>(
        db,
        "SELECT user_id,status FROM developer_applications WHERE id=$1",
        [id],
      );
      ensure(application, 404, "NOT_FOUND");
      ensure(application.status === "pending", 409, "REVIEW_NOT_PENDING");
      await db.query(
        "UPDATE developer_applications SET status=$1,reason=$2 WHERE id=$3",
        [data.decision, data.reason, id],
      );
      if (data.decision === "approved")
        await db.query(
          "INSERT INTO developers(user_id,status,reason) VALUES($1,'approved','') ON CONFLICT(user_id) DO UPDATE SET status='approved',reason=''",
          [application.user_id],
        );
      await audit(db, a.id, "developer.reviewed", id, data);
      return { ok: true };
    }
    if (
      method === "POST" &&
      segments[0] === "operator" &&
      segments[1] === "developers" &&
      segments[3] === "revoke"
    ) {
      const data = z.object({ reason: reasonSchema }).strict().parse(body);
      const revoked = await db.query(
        "UPDATE developers SET status='revoked',reason=$2 WHERE user_id=$1 RETURNING user_id",
        [at(2), data.reason],
      );
      ensure(revoked.rowCount === 1, 404, "DEVELOPER_NOT_FOUND");
      await audit(db, a.id, "developer.revoked", at(2), data);
      return { ok: true };
    }
    if (method === "GET" && path === "/developer/apps")
      // Deleted games leave the owner's list (DEC-0258). A stopped game carries the reason of the
      // latest stop record (a former stop kind too), which only the owner and operators see (DEC-0255 2-3).
      return (
        await db.query(
          `SELECT apps.id,apps.app_type,apps.owner_id,apps.name,apps.published,apps.availability,apps.current_version_id,
            apps.revision,apps.controls,apps.studio_project_id,role.studio_name,role.admin AS studio_admin,
            role.can_publish IS FALSE AS preview_only,closure='requested' AS closure_requested,closure='closed' AS closed,
            CASE WHEN availability<>'allowed' AND role.can_publish IS NOT FALSE THEN (SELECT e.detail->>'reason' FROM audit_events e
              WHERE e.action='app.availability' AND e.target_id=apps.id::text AND e.detail->>'status'<>'allowed'
              ORDER BY e.created_at DESC,e.id DESC LIMIT 1) END AS stop_reason
           FROM apps LEFT JOIN studio_game_roles role ON role.project_id=apps.studio_project_id AND role.user_id=$1
           WHERE (apps.owner_id=$1 OR role.user_id IS NOT NULL) AND apps.deleted_at IS NULL ORDER BY apps.name`,
          [a.id],
        )
      ).rows.map(camel);
    if (method === "POST" && path === "/developer/apps") {
      const data = z
        .object({
          name: z.string().trim().min(1).max(60),
          creatorName: z.string().max(400).optional(),
          studioProjectId: idSchema.optional(),
          originalGameId: idSchema.optional(),
          // DEC-0268 2: written on game registration (S13) or later in game management (S14).
          controls: controlsSchema.optional(),
        })
        .strict()
        .parse(body);
      // Ordered against a withdrawal of the same member, which locks this row first (DEC-0272 2).
      ensure(
        await one(db, "SELECT 1 FROM users WHERE id=$1 AND status='active' FOR NO KEY UPDATE", [a.id]),
        401,
        "LOGIN_REQUIRED",
        "로그인이 필요합니다.",
      );
      if (data.studioProjectId) {
        ensure(data.creatorName===undefined,400,"PERSONAL_NAME_NOT_ALLOWED");
        return registerStudioGame(db,a.id,data.studioProjectId,data.name,data.controls??"",data.originalGameId);
      }
      ensure(!data.originalGameId,400,"STUDIO_PROJECT_REQUIRED");
      // DEC-0280 1: the first game needs a creator name. A member who already has one keeps it;
      // renaming is done on the account screen.
      const member = await one<{ creator_name: string | null }>(
        db,
        "SELECT creator_name FROM users WHERE id=$1",
        [a.id],
      );
      if (!member?.creator_name) {
        ensure(
          data.creatorName !== undefined,
          400,
          "CREATOR_NAME_REQUIRED",
          "처음 게임을 올릴 때 제작자 이름이 필요합니다.",
        );
        await setCreatorName(db, a.id, data.creatorName, "registration");
      }
      const id = randomUUID();
      await db.query("INSERT INTO apps(id,owner_id,name,controls) VALUES($1,$2,$3,$4)", [
        id,
        a.id,
        data.name,
        data.controls ?? "",
      ]);
      await audit(db, a.id, "app.created", id);
      return camel((await one(db, "SELECT * FROM apps WHERE id=$1", [id]))!);
    }
    if (
      method === "DELETE" &&
      segments[0] === "developer" &&
      segments[1] === "apps" &&
      segments.length === 3
    ) {
      // DEC-0258: the owner deletes a public, owner-stopped or operator-stopped game at once after
      // confirming on screen. No waiting period and no restore.
      const data = z
        .object({ confirmed: z.literal(true), revision: revisionSchema })
        .strict()
        .parse(body);
      const app = await owned(db, at(2), a, "admin");
      ensure(app.revision === data.revision, 409, "REVISION_CONFLICT");
      // 4) No new launches, and issued run grants end now: open play screens close at their next check.
      // 5-6) Bundle file cleanup of every version starts without waiting; nothing else is removed.
      const { revokedSessions, versions } = await deleteGameNow(db, app.id);
      await audit(db, a.id, "app.deleted", app.id, {
        published: app.published,
        availability: app.availability,
        revokedSessions,
        versions,
      });
      return { ok: true };
    }
    if (
      method === "PUT" &&
      segments[0] === "developer" &&
      segments[1] === "apps" &&
      segments[3] === "info" &&
      segments.length === 4
    ) {
      // DEC-0259 1·3: the owner edits the game name and description in any state but deleted.
      // The name and description are game-wide, so every version shows the edit; files, permissions
      // and the consent fingerprint do not change. While unpublished or stopped the game is hidden,
      // so the edit is not public until that ends (DEC-0259 4).
      const data = z
        .object({
          name: z.string().trim().min(1).max(60),
          description: z.string().trim().min(1).max(2000),
          // DEC-0268 1-4: game-wide controls text; left as is when not sent.
          controls: controlsSchema.optional(),
          revision: revisionSchema,
        })
        .strict()
        .parse(body);
      const app = await owned(db, at(2), a);
      ensure(app.closure === "open", 409, "APP_CLOSING");
      ensure(app.revision === data.revision, 409, "REVISION_CONFLICT");
      if (app.studio_project_id && app.current_version_id && app.name!==data.name)
        await owned(db,app.id,a,"admin");
      await db.query("UPDATE apps SET name=$1,controls=COALESCE($3,controls),revision=revision+1 WHERE id=$2", [
        data.name,
        app.id,
        data.controls ?? null,
      ]);
      await db.query(
        "UPDATE versions SET manifest=jsonb_set(jsonb_set(manifest,'{name}',to_jsonb($1::text)),'{description}',to_jsonb($2::text)) WHERE app_id=$3",
        [data.name, data.description, app.id],
      );
      await audit(db, a.id, "app.info_edited", app.id, {
        previousName: app.name,
      });
      return { ok: true };
    }
    if (
      segments[0] === "developer" &&
      segments[1] === "apps" &&
      segments.length >= 4
    ) {
      if (method==="GET" && segments[3]==="versions" && segments.length===4) {
        const item=await requireApp(db,at(2));
        if (item.studio_project_id) {
          const role=await studioRole(db,item.studio_project_id,a.id);
          ensure(role,403,"PREVIEW_FORBIDDEN","현재 이 프로젝트에서 시험할 수 없습니다.");
          // Do not expose confirmation records, uploader accounts or the operator's private review to testers.
          return (await db.query(`SELECT v.id,v.app_id,v.manifest,v.validation_status,v.review_status,
            CASE WHEN $2 THEN v.reason END AS reason,CASE WHEN $2 THEN v.validation_error END AS validation_error,
            CASE WHEN $2 THEN v.update_notes END AS update_notes,v.notes_revision,
            v.no_payments_ads_confirmed_by IS NOT NULL AS no_payments_or_ads_confirmed,
            EXISTS(SELECT 1 FROM studio_releases r WHERE r.version_id=v.id) AS previously_released
            FROM versions v WHERE v.app_id=$1 ORDER BY v.sequence DESC`,[item.id,role.can_publish])).rows.map(camel);
        }
      }
      const app = await owned(db, at(2), a);
      if (segments[3]==="versions" && segments[5]==="credits")
        return teamCredits(db,app,at(4),method,segments.slice(6),body);
      if (method === "PUT" && segments[3]==="versions" && segments[5]==="notes" && segments.length===6)
        return changeNotes(db,app,a.id,at(4),body);
      if (method === "GET" && segments[3] === "page" && segments.length === 4) {
        // DEC-0268 2: the items the owner edits, in any state but deleted.
        const images = await gameImages(db, app.id);
        const controls = await one<{ controls: string }>(db, "SELECT controls FROM apps WHERE id=$1", [app.id]);
        const cover = images.find((row) => row.kind === "cover");
        const items: GamePageItemsView = {
          controls: controls?.controls ?? "",
          cover: cover ? imageView(cover) : null,
          screenshots: images.filter((row) => row.kind === "screenshot").map(imageView),
          screenshotLimit: (await screenshotLimit(db)).limit,
        };
        return items;
      }
      if (segments[3] === "images" && segments.length === 5) {
        const imageId = at(4);
        if (method === "GET") {
          // Owner-only view of an image, also while the game is unpublished or stopped (DEC-0259).
          await sendImage(db, res, this.cfg.files, app.id, imageId, () => new ApiError(404, "IMAGE_NOT_FOUND", "그림을 찾지 못했습니다."));
          return undefined;
        }
        if (method === "DELETE") {
          const removed = await one<{ kind: string }>(
            db,
            "DELETE FROM game_images WHERE id=$1 AND app_id=$2 RETURNING kind",
            [imageId, app.id],
          );
          ensure(removed, 404, "IMAGE_NOT_FOUND", "그림을 찾지 못했습니다.");
          // Removed in the same transaction: if the file cannot be removed, the row stays too.
          await rm(gameImagePath(this.cfg.files, app.id, imageId), { force: true });
          await audit(db, a.id, "app.image_removed", app.id, { imageId, kind: removed.kind });
          return { ok: true };
        }
      }
      if (segments[3] === "versions") {
        if (method === "GET" && segments.length===4)
          return (
            await db.query(
              "SELECT * FROM versions WHERE app_id=$1 ORDER BY created_at DESC",
              [app.id],
            )
          ).rows.map(camel);
        if (method === "POST")
          throw new ApiError(
            410,
            "UPLOAD_FLOW_CHANGED",
            "게임 정보를 먼저 보내 업로드 번호를 받은 뒤 ZIP을 올리세요.",
          );
      }
      if (
        method === "POST" &&
        segments[3] === "version-uploads" &&
        segments.length === 4
      ) {
        ensure(app.closure === "open", 409, "APP_CLOSING");
        // DEC-0265: checked here for every client, whatever the screen did.
        ensure(
          typeof body === "object" &&
            body !== null &&
            (body as { rightsConfirmed?: unknown }).rightsConfirmed === true,
          400,
          "RIGHTS_CONFIRMATION_REQUIRED",
          "게임과 그 안의 그림·소리·코드를 공개할 권리가 있는지 확인해 주세요.",
        );
        // DEC-0252 4: while review is off the owner confirms no paid sale/ads on every upload.
        // While review is on it is optional; if sent it is kept so the version can be
        // self-published should review be turned off later.
        const noPaymentsOrAds =
          (body as { noPaymentsOrAdsConfirmed?: unknown })
            .noPaymentsOrAdsConfirmed === true;
        ensure(
          noPaymentsOrAds || (await gameReviewEnabled(db)),
          400,
          "NO_PAYMENTS_OR_ADS_CONFIRMATION_REQUIRED",
          "이 버전에 유료 판매·결제 기능과 광고 SDK·광고 수익화가 없는지 확인해 주세요.",
        );
        const {
          rightsConfirmed: _confirmed,
          noPaymentsOrAdsConfirmed: _noPaymentsOrAds,
          ...input
        } = gameVersionInputSchema.parse(body);
        await db.query("DELETE FROM version_uploads WHERE expires_at<now()");
        const id = randomUUID();
        const expiresAt = new Date(Date.now() + UPLOAD_TICKET_SECONDS * 1000);
        await db.query(
          "INSERT INTO version_uploads(id,app_id,user_id,input,expires_at,rights_confirmed_by,rights_confirmed_at,rights_text_version,no_payments_ads_confirmed_by,no_payments_ads_confirmed_at,no_payments_ads_text_version) VALUES($1,$2,$3,$4,$5,$3,now(),$6,CASE WHEN $7 THEN $3::uuid END,CASE WHEN $7 THEN now() END,CASE WHEN $7 THEN $8 END)",
          [
            id,
            app.id,
            a.id,
            input,
            expiresAt,
            RIGHTS_TEXT_VERSION,
            noPaymentsOrAds,
            NO_PAYMENTS_OR_ADS_TEXT_VERSION,
          ],
        );
        await audit(db, a.id, "version.upload_prepared", id, {
          appId: app.id,
          noPaymentsOrAdsConfirmed: noPaymentsOrAds,
        });
        const ticket: GameUploadTicket = {
          uploadId: id,
          expiresAt: expiresAt.toISOString(),
          limits: this.cfg.gameLimits,
        };
        return ticket;
      }
      if (method === "POST" && segments[3] === "releases") {
        const data = z
          .object({ versionId: idSchema, revision: revisionSchema, distributionConfirmed:z.literal(true).optional() })
          .strict()
          .parse(body);
        ensure(
          app.availability === "allowed" && app.closure === "open",
          409,
          "PUBLICATION_BLOCKED",
        );
        const key = z
          .string()
          .min(8)
          .max(100)
          .optional()
          .parse(req.headers["idempotency-key"]);
        const signature = hash(JSON.stringify({ path, body: data }));
        if (key) {
          const previous = await one<{ signature: string; result: unknown }>(
            db,
            "SELECT signature,result FROM idempotency_results WHERE user_id=$1 AND key=$2",
            [a.id, key],
          );
          if (previous) {
            ensure(
              previous.signature === signature,
              409,
              "IDEMPOTENCY_CONFLICT",
            );
            return previous.result;
          }
        }
        ensure(app.revision === data.revision, 409, "REVISION_CONFLICT");
        const reviewOn = await gameReviewEnabled(db);
        await clearForPublication(db, app.id, data.versionId, reviewOn);
        await confirmDistribution(db,app,a.id,data.versionId,data.distributionConfirmed);
        await db.query(
          // DEC-0269: the list orders by when the game became public; a new version keeps it.
          "UPDATE apps SET current_version_id=$1,published=true,published_at=CASE WHEN published AND published_at IS NOT NULL THEN published_at ELSE now() END,revision=revision+1 WHERE id=$2",
          [data.versionId, app.id],
        );
        await audit(db, a.id, "app.released", app.id, {
          versionId: data.versionId,
          review: reviewOn ? "on" : "off",
        });
        if (key)
          await db.query(
            "INSERT INTO idempotency_results(user_id,key,signature,result) VALUES($1,$2,$3,$4)",
            [a.id, key, signature, { ok: true }],
          );
        return { ok: true };
      }
      if (method === "PUT" && segments[3] === "publication") {
        // DEC-0257: the owner stops publication (running plays continue, no new launches) and
        // publishes again. DEC-0259 2: publishing again may pick a version; the default is the
        // version that was public when publication stopped.
        const data = z
          .object({ published: z.boolean(), revision: revisionSchema, versionId: idSchema.optional(), distributionConfirmed:z.literal(true).optional() })
          .strict()
          .parse(body);
        ensure(app.revision === data.revision, 409, "REVISION_CONFLICT");
        ensure(data.published || !data.versionId, 400, "VERSION_NOT_EXPECTED");
        const reviewOn = await gameReviewEnabled(db);
        let versionId = app.current_version_id;
        if (data.published) {
          // DEC-0257 7: an operator stop refuses the owner's request to publish again.
          ensure(
            app.availability === "allowed" && app.closure === "open",
            409,
            "PUBLICATION_BLOCKED",
          );
          // Publishing again is a new publication request: the current review mode and the
          // version's upload confirmations are checked again before anything becomes public.
          versionId = data.versionId ?? (await currentVersion(db, app)).id;
          await clearForPublication(db, app.id, versionId, reviewOn);
          await confirmDistribution(db,app,a.id,versionId,data.distributionConfirmed);
        }
        await db.query(
          "UPDATE apps SET published=$1,current_version_id=$3,published_at=CASE WHEN $1 AND NOT published THEN now() ELSE published_at END,revision=revision+1 WHERE id=$2",
          [data.published, app.id, versionId],
        );
        await audit(db, a.id, "app.publication", app.id, {
          ...data,
          ...(data.published ? { versionId, review: reviewOn ? "on" : "off" } : {}),
        });
        return { ok: true };
      }
      if (method === "POST" && segments[3] === "closure-requests") {
        ensure(!app.studio_project_id,403,"PERSONAL_GAME_REQUIRED");
        ensure(app.closure !== "closed", 409, "ALREADY_CLOSED");
        await db.query(
          "UPDATE apps SET closure='requested',revision=revision+1 WHERE id=$1",
          [app.id],
        );
        await audit(db, a.id, "app.closure_requested", app.id);
        return { ok: true };
      }
      if (method === "POST" && segments[3] === "credentials") {
        if (app.studio_project_id) await owned(db,app.id,a,"admin");
        ensure(app.closure === "open", 409, "APP_CLOSING");
        const value = secret();
        await db.query(
          "INSERT INTO app_credentials(app_id,hash) VALUES($1,$2) ON CONFLICT(app_id) DO UPDATE SET hash=$2",
          [app.id, hash(value)],
        );
        await db.query(
          "DELETE FROM app_tokens WHERE session_id IN(SELECT id FROM app_sessions WHERE app_id=$1)",
          [app.id],
        );
        await audit(db, a.id, "app.credential_rotated", app.id);
        return { appId: app.id, secret: value };
      }
    }
    if (
      method === "POST" &&
      segments[0] === "developer" &&
      segments[1] === "versions" &&
      segments[3] === "submit"
    ) {
      const id = at(2);
      const version = await one<{
        app_id: string;
        validation_status: string;
        review_status: string;
      }>(db, "SELECT * FROM versions WHERE id=$1", [id]);
      ensure(version, 404, "NOT_FOUND");
      await owned(db, version.app_id, a);
      ensure(
        version.validation_status === "passed" &&
          ["not_submitted", "changes_requested", "rejected"].includes(
            version.review_status,
          ),
        409,
        "VERSION_NOT_SUBMITTABLE",
      );
      await db.query(
        "UPDATE versions SET review_status='in_review',reason='' WHERE id=$1",
        [id],
      );
      await audit(db, a.id, "version.submitted", id);
      return { ok: true };
    }
    if (method === "GET" && path === "/operator/reviews")
      return (
        await db.query(
          "SELECT * FROM versions WHERE review_status='in_review' ORDER BY created_at",
        )
      ).rows.map(camel);
    if (
      method === "POST" &&
      segments[0] === "operator" &&
      segments[1] === "versions" &&
      segments[3] === "decisions"
    ) {
      const data = reviewSchema.parse(body),
        id = at(2);
      const version = await one<{
        app_id: string;
        review_status: string;
        validation_status: string;
      }>(db, "SELECT * FROM versions WHERE id=$1", [id]);
      ensure(
        version?.review_status === "in_review" &&
          version.validation_status === "passed",
        409,
        "REVIEW_NOT_PENDING",
      );
      const app = await requireApp(db, version.app_id);
      await db.query(
        "UPDATE versions SET review_status=$1,reason=$2 WHERE id=$3",
        [data.decision, data.reason, id],
      );
      await audit(db, a.id, "version.reviewed", id, {
        ...data,
        selfReview: app.owner_id === a.id,
      });
      return { ok: true };
    }
    if (method === "PUT" && segments[0] === "operator" && segments[1] === "apps" && segments[3] === "app-type" && segments.length === 4) {
      const data = z.object({ appType: appTypeSchema, reason: reasonSchema, revision: revisionSchema }).strict().parse(body);
      const app = await requireApp(db, at(2));
      ensure(app.revision === data.revision && app.closure !== "closed", 409, "REVISION_CONFLICT");
      await db.query("UPDATE apps SET app_type=$1,revision=revision+1 WHERE id=$2", [data.appType, app.id]);
      await audit(db, a.id, "app.type_changed", app.id, { ...data, previousAppType: app.app_type });
      return { ok: true };
    }
    if (method === "GET" && path === "/operator/apps")
      return (
        await db.query(
          "SELECT *,closure='requested' AS closure_requested,closure='closed' AS closed FROM apps ORDER BY name",
        )
      ).rows.map(camel);
    if (method === "GET" && path === "/operator/games")
      return operatorGames(db, String(req.query.q ?? ""));
    if (
      method === "PUT" &&
      segments[0] === "operator" &&
      segments[1] === "apps" &&
      segments[3] === "availability" &&
      segments.length === 4
    ) {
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
      const app = await requireApp(db, at(2));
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
      }
      // DEC-0253 2: no new grants (checked on every launch, preview and grant use), issued grants end
      // now and open play screens close at their next check. Nothing is deleted (DEC-0253 4).
      const revokedSessions =
        data.status === "stopped" ? await endRunGrants(db, app.id) : 0;
      await audit(db, a.id, "app.availability", app.id, { ...data, revokedSessions });
      // DEC-0254 5, DEC-0259 5: unstopping changes nothing else. The game is public again only if the
      // current publication conditions hold (owner still publishing, released version, not deleted).
      return { ok: true, availability: data.status, public: await isPublicGame(db, app.id) };
    }
    if (
      method === "POST" &&
      segments[0] === "operator" &&
      segments[1] === "apps" &&
      segments[3] === "closure-confirmations"
    ) {
      const data = z.object({ reason: reasonSchema }).strict().parse(body);
      const app = await requireApp(db, at(2));
      ensure(app.closure === "requested", 409, "OWNER_CLOSURE_REQUIRED");
      await db.query(
        "UPDATE apps SET closure='closed',published=false,revision=revision+1 WHERE id=$1",
        [app.id],
      );
      await db.query(
        "UPDATE app_sessions SET status='revoked' WHERE app_id=$1",
        [app.id],
      );
      await audit(db, a.id, "app.closure_confirmed", app.id, data);
      return { ok: true };
    }
    if (method === "GET" && path === "/operator/members")
      return operatorMembers(db, String(req.query.q ?? ""));
    if (method === "GET" && path === "/operator/users")
      return (
        await db.query(
          "SELECT u.id,u.status,u.operator,COALESCE(d.status='approved',false) AS developer FROM users u LEFT JOIN developers d ON d.user_id=u.id WHERE u.status<>'withdrawn'",
        )
      ).rows;
    if (
      method === "PUT" &&
      segments[0] === "operator" &&
      segments[1] === "users" &&
      segments[3] === "availability"
    ) {
      const data = z
          .object({
            status: z.enum(["active", "suspended"]),
            reason: reasonSchema,
          })
          .strict()
          .parse(body),
        id = at(2);
      const target = await one<{ operator: boolean; status: string }>(
        db,
        "SELECT operator,status FROM users WHERE id=$1",
        [id],
      );
      ensure(target && target.status !== "withdrawn", 404, "NOT_FOUND");
      // DEC-0271 1: each record in the history is a real change with its reason.
      ensure(
        target.status !== data.status,
        409,
        data.status === "suspended" ? "ALREADY_SUSPENDED" : "NOT_SUSPENDED",
        data.status === "suspended" ? "이미 이용 정지된 계정입니다." : "이용 정지된 계정이 아닙니다.",
      );
      if (target.operator && data.status === "suspended") {
        const count = await one<{ count: string }>(
          db,
          "SELECT count(*) FROM users WHERE operator AND status='active'",
        );
        ensure(Number(count?.count) > 1, 409, "LAST_OPERATOR");
      }
      await db.query("UPDATE users SET status=$1 WHERE id=$2", [
        data.status,
        id,
      ]);
      if (data.status === "suspended") {
        await revokePendingIdentityProofs(db,id);
        await db.query(
          "UPDATE app_sessions SET status='revoked' WHERE user_id=$1",
          [id],
        );
        await db.query(
          "UPDATE web_sessions SET restricted=true WHERE user_id=$1",
          [id],
        );
      }
      // DEC-0271 3-5: the member's data and games are untouched. Their public games stay public and
      // playable by others; an operator stops a game separately, and unsuspending lifts no game stop.
      await audit(db, a.id, "user.availability", id, data);
      return { ok: true };
    }
    // DEC-0256: no game reports in the first release. The virtual-OS app report routes (report,
    // my reports, the operator report queue and its decisions) are gone; every report row was about
    // a game. Old rows stay in `reports` untouched and are not shown.
    if (method === "POST" && path === "/me/withdrawal/prepare") {
      z.object({}).strict().parse(body);
      recentAuth(a);
      const id = randomUUID(),
        lookupSecret = secret();
      await db.query(
        "INSERT INTO withdrawal_receipts(id,user_id,secret_hash,expires_at) VALUES($1,$2,$3,now()+$4*interval '1 second')",
        [id, a.id, hash(lookupSecret), this.cfg.statusSeconds],
      );
      return { receiptId: id, lookupSecret };
    }
    if (method === "GET" && path === "/me/withdrawal") {
      ensure(req.query.expectedUserId === undefined || req.query.expectedUserId === a.id, 409,
        "CURRENT_ACCOUNT_CHANGED", "로그인 계정이 바뀌었습니다. 현재 계정으로 다시 확인해 주세요.");
      const studios = await studioEffects(db, a.id);
      const personalProjects = await personalProjectCount(db, a.id);
      const studioGamesToKeep=await keptTeamGames(db,a.id);
      // DEC-0272 4: the confirmation screen shows how many games the withdrawal deletes. Suspended
      // members reach this through the restricted session too (DEC-0272 7).
      return {
        ...(studios.length ? { studios } : {}),
        ...(personalProjects ? { personalProjects } : {}),
        ...(studioGamesToKeep ? { studioGamesToKeep } : {}),
        gamesToDelete:
          (
            await one<{ n: number }>(
              db,
              "SELECT count(*)::int AS n FROM apps WHERE owner_id=$1 AND deleted_at IS NULL",
              [a.id],
            )
          )?.n ?? 0,
      };
    }
    if (method === "POST" && path === "/me/withdrawal") {
      const data = z
        .object({
          confirmed: z.literal(true),
          receiptId: idSchema,
          // The count the screen showed. When given it must still be true, so a game added in
          // another tab is never deleted without being counted on the confirmation screen.
          gamesToDelete: z.number().int().nonnegative().optional(),
          studioGamesToKeep: z.number().int().nonnegative().optional(),
          studios: withdrawalStudios.optional(),
          personalProjects: z.number().int().nonnegative().optional(),
        })
        .strict()
        .parse(body);
      recentAuth(a);
      ensure(
        !a.operator,
        409,
        "OPERATOR_TRANSFER_REQUIRED",
        "운영자 역할을 먼저 정리해야 합니다.",
      );
      // The member row lock orders this against game registration, and the game row locks order it
      // against every owner change, so no game of a withdrawn member is left undeleted.
      const member = await one<{ status: string }>(
        db,
        "SELECT status FROM users WHERE id=$1 FOR UPDATE",
        [a.id],
      );
      ensure(member && member.status !== "withdrawn", 401, "LOGIN_REQUIRED", "로그인이 필요합니다.");
      const receipt = await one<{ secret_hash: string; expires_at: Date }>(
        db,
        "SELECT secret_hash,expires_at FROM withdrawal_receipts WHERE id=$1 AND user_id=$2 AND expires_at>now()",
        [data.receiptId, a.id],
      );
      ensure(receipt, 409, "WITHDRAWAL_RECEIPT_REQUIRED");
      ensure((data.studioGamesToKeep??0)===await keptTeamGames(db,a.id),409,"WITHDRAWAL_GAMES_CHANGED",
        "직접 공개한 팀 게임 수를 다시 확인해 주세요.");
      await withdrawFromStudios(db, a.id, data.studios);
      await withdrawFromProjects(db, a.id, data.personalProjects);
      await anonymizeGameCredits(db,a.id);
      // DEC-0272 2-3: the withdrawal deletes every personal game regardless of publication status.
      const games = await withdrawalGames(db, a.id);
      ensure(
        data.gamesToDelete === undefined || data.gamesToDelete === games.length,
        409,
        "WITHDRAWAL_GAMES_CHANGED",
        "함께 삭제될 게임 수가 바뀌었습니다. 탈퇴 화면을 다시 확인해 주세요.",
      );
      const id = randomUUID();
      await db.query(
        "INSERT INTO withdrawals(id,user_id,secret_hash,expires_at) VALUES($1,$2,$3,$4)",
        [id, a.id, receipt.secret_hash, receipt.expires_at],
      );
      await db.query(
        "INSERT INTO deletion_requests(id,withdrawal_id,app_id,app_user_id) SELECT gen_random_uuid(),$1,au.app_id,au.id FROM app_users au WHERE au.user_id=$2 AND EXISTS(SELECT 1 FROM app_sessions s JOIN versions v ON v.id=s.version_id WHERE s.app_user_id=au.id AND v.manifest->'permissions' ? 'external-api')",
        [id, a.id],
      );
      // Same steps as the owner's delete (DEC-0258), in this transaction: if any step fails, the
      // member is not withdrawn and no game is deleted.
      for (const game of games) {
        const result = await deleteGameNow(db, game.id);
        await db.query(
          "INSERT INTO withdrawal_games(withdrawal_id,app_id) VALUES($1,$2)",
          [id, game.id],
        );
        await audit(db, a.id, "app.deleted", game.id, {
          published: game.published,
          availability: game.availability,
          withdrawal: id,
          ...result,
        });
      }
      await db.query("UPDATE users SET status='withdrawn' WHERE id=$1", [a.id]);
      await db.query("DELETE FROM email_credentials WHERE user_id=$1", [a.id]);
      await revokePendingIdentityProofs(db,a.id);
      await db.query(
        "UPDATE app_sessions SET status='revoked' WHERE user_id=$1",
        [a.id],
      );
      await db.query("DELETE FROM web_sessions WHERE user_id=$1", [a.id]);
      // DEC-0272 7: a suspended member may withdraw; it is recorded, never an unsuspension.
      await audit(db, a.id, "user.withdrawn", id, {
        previousStatus: member.status,
        deletedGames: games.length,
      });
      res.clearCookie("zm_session", { path: "/" });
      return { status: "withdrawn", deletedGames: games.length };
    }
    if (method === "GET" && path === "/developer/deletion-requests")
      return (
        await db.query(
          "SELECT d.id,d.app_id,d.app_user_id,d.status,d.note FROM deletion_requests d JOIN apps a ON a.id=d.app_id WHERE a.owner_id=$1",
          [a.id],
        )
      ).rows.map(camel);
    if (
      method === "POST" &&
      segments[0] === "developer" &&
      segments[1] === "deletion-requests" &&
      segments[3] === "results"
    ) {
      const data = z
        .object({
          status: z.enum([
            "processing",
            "developer_reported_completed",
            "needs_attention",
          ]),
          note: reasonSchema,
        })
        .strict()
        .parse(body);
      const request = await one<{ app_id: string }>(
        db,
        "SELECT app_id FROM deletion_requests WHERE id=$1",
        [at(2)],
      );
      ensure(request, 404, "NOT_FOUND");
      // Reporting external deletion stays possible after the owner deleted the game itself.
      ensure(
        await one(db, "SELECT 1 FROM apps WHERE id=$1 AND owner_id=$2", [request.app_id, a.id]),
        403,
        "OWNER_REQUIRED",
      );
      await db.query(
        "UPDATE deletion_requests SET status=$1,note=$2 WHERE id=$3",
        [data.status, data.note, at(2)],
      );
      await audit(db, a.id, "deletion.developer_report", at(2), {
        status: data.status,
      });
      return { ok: true };
    }
    throw new ApiError(404, "NOT_FOUND", "지원하지 않는 경로입니다.");
  }
}
