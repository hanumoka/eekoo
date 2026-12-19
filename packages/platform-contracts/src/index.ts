import { z } from "zod";
export * from "./workspace.js";
export * from "./projects.js";
export * from "./rights.js";

export const appTypeSchema = z.enum(["default", "developer"]);
export const appCategories = ["productivity", "education", "tools", "games"] as const;
export type AppType = z.infer<typeof appTypeSchema>;

export const permissions = [
  "local-storage",
  "app-identity",
  "external-api",
  "cloud-storage",
] as const;
/** Shared origin rules for manifests and game upload requests. */
function checkApiOrigins(
  v: { permissions: readonly string[]; apiOrigins: readonly string[] },
  ctx: z.RefinementCtx,
): void {
  if (v.permissions.includes("external-api") !== v.apiOrigins.length > 0)
    ctx.addIssue({
      code: "custom",
      message: "external-api 권한과 apiOrigins를 함께 선언하세요.",
    });
  for (const origin of v.apiOrigins) {
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      !["https:", "http:"].includes(url.protocol)
    )
      ctx.addIssue({
        code: "custom",
        message: "apiOrigins에는 경로 없는 HTTP(S) origin만 허용합니다.",
      });
  }
}
/** Legacy app-platform manifest. The CLI project format still uses it; game uploads do not read it (DEC-0264). */
export const manifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    appId: z.string().uuid(),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    name: z.string().min(1).max(60),
    description: z.string().min(1).max(2000),
    category: z.enum(appCategories),
    entry: z.literal("index.html"),
    permissions: z
      .array(z.enum(permissions))
      .max(4)
      .refine((v) => new Set(v).size === v.length),
    apiOrigins: z.array(z.string().url()).max(5),
    privacyNotice: z.string().min(1).max(2000),
  })
  .strict()
  .superRefine(checkApiOrigins);
/**
 * Per-version run metadata. For game versions the server builds this record from the
 * upload request (DEC-0264): `version` is the server-assigned number ("1", "2", …).
 */
export type AppManifest = z.infer<typeof manifestSchema>;

/** The only required file in a game bundle; it must sit at the ZIP root (DEC-0264). */
export const GAME_ENTRY = "index.html";
const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];
/**
 * Rights confirmation wording for game uploads (DEC-0265). When the wording changes, add a new
 * version id instead of editing an existing one: stored versions keep the id they were shown.
 */
export const RIGHTS_TEXTS = {
  "game-rights-v1": "이 게임과 그 안의 그림·소리·코드를 공개할 권리가 있습니다",
} as const;
export type RightsTextVersion = keyof typeof RIGHTS_TEXTS;
export const RIGHTS_TEXT_VERSION: RightsTextVersion = "game-rights-v1";
/**
 * Owner's self-confirmation that a game version has no paid sale, payment feature, ad SDK or ad
 * monetization (DEC-0252, DEC-0237, DEC-0238). Required on upload while game version review is
 * off; a version without it cannot be published by its owner. It is not a platform check.
 * Same wording-version rule as RIGHTS_TEXTS.
 */
export const NO_PAYMENTS_OR_ADS_TEXTS = {
  "game-no-payments-ads-v1":
    "이 버전에는 유료 판매·결제 기능과 광고 SDK·광고 수익화가 없습니다",
} as const;
export type NoPaymentsOrAdsTextVersion = keyof typeof NO_PAYMENTS_OR_ADS_TEXTS;
export const NO_PAYMENTS_OR_ADS_TEXT_VERSION: NoPaymentsOrAdsTextVersion =
  "game-no-payments-ads-v1";
/** Operator setting for per-version game review (DEC-0252). First release default: off. */
export interface GameReviewSettingView {
  enabled: boolean;
  updatedAt: string | null;
}
/**
 * Length cap for the plain-text game page items (controls, update notes). DEC-0268 leaves length
 * and format open; this matches the existing description cap and allows no markup.
 */
export const GAME_TEXT_MAX = 2000;
/** Game metadata sent with each new version (DEC-0264). The ZIP's manifest.json is never read. */
export const gameVersionInputSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().min(1).max(2000),
    /** Existing store filter; not part of DEC-0264, kept optional so current filters keep working. */
    category: z.enum(appCategories).default("games"),
    permissions: z
      .array(z.enum(permissions))
      .max(4)
      .refine((v) => new Set(v).size === v.length)
      .default([]),
    apiOrigins: z.array(z.string().url().max(200)).max(5).default([]),
    privacyNotice: z.string().trim().max(2000).default(""),
    /** Required on every new version; the server rejects anything but `true` (DEC-0265). */
    rightsConfirmed: z.literal(true),
    /**
     * DEC-0252 self-confirmation. The server requires `true` while review is off and records it
     * whenever it is sent, so a version uploaded while review is on can still be self-published later.
     */
    noPaymentsOrAdsConfirmed: z.literal(true).optional(),
    /**
     * What changed in this version (DEC-0268 1-5, 2). Kept per version; the game page shows the
     * notes of the public version only. Plain text.
     */
    updateNotes: z.string().trim().max(GAME_TEXT_MAX).default(""),
  })
  .strict()
  .superRefine((v, ctx) => {
    checkApiOrigins(v, ctx);
    for (const origin of v.apiOrigins) {
      const url = new URL(origin);
      if (
        url.protocol !== "https:" &&
        !(url.protocol === "http:" && loopbackHosts.includes(url.hostname))
      )
        ctx.addIssue({
          code: "custom",
          message:
            "외부 서버 주소는 HTTPS여야 합니다. 시험 환경은 loopback HTTP만 허용합니다.",
        });
    }
  });
export type GameVersionInput = z.input<typeof gameVersionInputSchema>;
export type GameVersionMetadata = z.output<typeof gameVersionInputSchema>;
/** Per-version game bundle limits. Values are operational settings (DEC-0263). */
export interface GameBundleLimits {
  /** Uploaded ZIP size in bytes. */
  zipBytes: number;
  /** Sum of uncompressed file sizes in bytes. */
  expandedBytes: number;
  /** Largest single uncompressed file in bytes. */
  fileBytes: number;
  /** Number of files (directories excluded). */
  files: number;
  /** Path length including the file name, in characters. */
  pathLength: number;
}
const MB = 1024 * 1024;
/** DEC-0263 defaults. The API reads overrides from its environment at start-up. */
export const GAME_BUNDLE_LIMITS: GameBundleLimits = {
  zipBytes: 500 * MB,
  expandedBytes: 500 * MB,
  fileBytes: 200 * MB,
  files: 1000,
  pathLength: 240,
};
export interface GameUploadTicket {
  uploadId: string;
  expiresAt: string;
  limits: GameBundleLimits;
}
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };
export function trialAccountEmail(subject: string, provider: string): string {
  const name = subject === "owner" ? "admin" : subject;
  return `${name}${provider === "github" ? "+github" : ""}@test.com`;
}
export interface UserView {
  id: string;
  status: "active" | "suspended";
  operator: boolean;
  developer: boolean;
  providers: string[];
  emailAddress?: string;
  csrf: string;
  requiresReauth?: boolean;
  /** Public creator name (DEC-0280); null until the member registers a first game. */
  creatorName: string | null;
  profileName: string | null;
}
/**
 * `GET /me/withdrawal`: what the withdrawal confirmation screen shows (DEC-0272 4). Withdrawal
 * deletes every game of the member, public or not; the count is sent back on confirmation.
 */
export interface WithdrawalPreview {
  studioGamesToKeep?: number;
  gamesToDelete: number;
  /** Omitted for members who do not belong to any studio. */
  studios?: StudioWithdrawal[];
  personalProjects?: number;
}
export interface StudioView {
  id: string;
  name: string;
  role: "admin" | "member";
  memberCount: number;
  revision: number;
}
export interface MyStudios {
  userId: string;
  studios: StudioView[];
  contact?: string;
  invitations?: { id: string; studioId: string; name: string }[];
}
export interface StudioPeople {
  transfers: { id: string; project: string; name: string; owner: string | null; participants: number }[];
  userId: string;
  members: { id: string; name: string|null; role: StudioView["role"]; self: boolean }[];
  invitations: { id: string; name: string|null }[];
  succession: { id: string; sender: string; successor: string } | null;
}
export interface StudioWithdrawal {
  id: string;
  name: string;
  effect: "leave" | "end" | "transfer";
}
/** DEC-0280 6: the implementation sets the length cap. Counted in Unicode code points. */
export const CREATOR_NAME_MAX = 40;
/**
 * Control characters, line/paragraph separators and bidirectional overrides would let a name
 * break the card layout or disguise itself, so they are refused.
 */
const CREATOR_NAME_FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u;
export const profileNameSchema = z.string().trim().min(1, "활동명을 입력해 주세요.")
  .refine(name => [...name].length <= 40, "활동명은 40자까지 입력할 수 있습니다.")
  .refine(name => !CREATOR_NAME_FORBIDDEN.test(name), "활동명에는 줄바꿈이나 제어 문자를 쓸 수 없습니다.");
export const studioNameSchema = z.string().trim().min(1, "스튜디오 이름을 입력해 주세요.")
  .refine(name => [...name].length <= 40, "스튜디오 이름은 40자까지 입력할 수 있습니다.")
  .refine(name => !CREATOR_NAME_FORBIDDEN.test(name), "스튜디오 이름에는 줄바꿈이나 제어 문자를 쓸 수 없습니다.");
/**
 * Minimal creator name rules (DEC-0280 6): trim, not empty, at most CREATOR_NAME_MAX characters,
 * no control characters. Duplicates and banned words are not checked (DEC-0280 7).
 * Returns the trimmed name, or the problem as a Korean message.
 */
export function checkCreatorName(
  value: unknown,
): { ok: true; name: string } | { ok: false; message: string } {
  if (typeof value !== "string")
    return { ok: false, message: "제작자 이름을 입력해 주세요." };
  const name = value.trim();
  if (!name) return { ok: false, message: "제작자 이름을 입력해 주세요." };
  if ([...name].length > CREATOR_NAME_MAX)
    return {
      ok: false,
      message: `제작자 이름은 ${CREATOR_NAME_MAX}자 이하로 입력해 주세요.`,
    };
  if (CREATOR_NAME_FORBIDDEN.test(name))
    return {
      ok: false,
      message: "제작자 이름에 줄바꿈이나 제어 문자는 쓸 수 없습니다.",
    };
  return { ok: true, name };
}
export interface AppView {
  id: string;
  appType: AppType;
  name: string;
  description: string;
  category: string;
  version: string;
  manifest: AppManifest;
  available?: boolean;
  unavailableReason?: string;
}
/**
 * One game in the public list (DEC-0234, DEC-0269). Public fields only: no owner ID, permissions,
 * external origins or review data. The creator name is public (DEC-0280 4).
 */
export interface PublicGameSummary {
  id: string;
  name: string;
  /** The owner's current creator name; null only for games registered before DEC-0280. */
  creatorName: string | null;
  /** Server-numbered version currently public (DEC-0264). */
  version: string;
  /** When the game last became public; the list is ordered by this, newest first. */
  publishedAt: string;
  /**
   * Cover image (DEC-0268 1-1), or null. A same-origin API path that serves the image only while
   * the game is public, so a stopped or deleted game's images are not served (DEC-0254).
   */
  coverUrl: string | null;
}
/** Public game page. Unavailable games answer 404 GAME_UNAVAILABLE without any game data (DEC-0254). */
export interface PublicGameView extends PublicGameSummary {
  credits?: {name:string;work:string}[];
  studioEnded?: boolean;
  original?: {id: string; name: string};
  studioGames?: {id: string; name: string}[];
  projectId?: string;
  description: string;
  /** Screenshot URLs in upload order (DEC-0268 1-3). Same rule as `coverUrl`. */
  screenshots: string[];
  /** How to play, as the owner wrote it (DEC-0268 1-4). Plain text; empty when not written. */
  controls: string;
  /** Update notes of the public version only (DEC-0268 1-5). Empty when not written. */
  updateNotes: string;
}
/**
 * Game page images (zm-docs DEC-0268): one cover and screenshots up to an operator-set count.
 * Raster formats only; the server checks the file signature, never the name or declared type alone.
 * SVG is refused because it can carry scripts.
 */
export const GAME_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type GameImageType = (typeof GAME_IMAGE_TYPES)[number];
export const gameImageKinds = ["cover", "screenshot"] as const;
export type GameImageKind = (typeof gameImageKinds)[number];
/**
 * DEC-0263 covers asset files and game bundles, not page images, and DEC-0268 leaves image size
 * open. These are conservative implementation caps, not a product decision.
 */
export const GAME_IMAGE_LIMITS = {
  /** Bytes of one uploaded image. */
  bytes: 5 * 1024 * 1024,
  /** Largest width or height in pixels, so a small file cannot expand into a huge picture. */
  side: 4096,
} as const;
/** DEC-0268 1-3: the screenshot count is an operator setting; the first value is 5. */
export const SCREENSHOT_LIMIT_DEFAULT = 5;
/** Range an operator may set. The upper bound only keeps the setting sane. */
export const SCREENSHOT_LIMIT_RANGE = { min: 1, max: 20 } as const;
export interface ScreenshotLimitSettingView {
  limit: number;
  updatedAt: string | null;
}
/** One page image as its owner sees it in game management. */
export interface GameImageView {
  id: string;
  kind: GameImageKind;
  type: GameImageType;
  bytes: number;
  width: number;
  height: number;
  /** Owner-only URL; works in any game state but deleted. */
  url: string;
}
/** `GET /developer/apps/:id/page`: the game page items the owner edits (S13, S14). */
export interface GamePageItemsView {
  controls: string;
  cover: GameImageView | null;
  screenshots: GameImageView[];
  screenshotLimit: number;
}
/**
 * Operator game stop (zm-docs DEC-0253): one kind only. `stopped` ends new launches and owner
 * previews, revokes issued run grants and closes running play screens. The former
 * `normal_suspended`/`emergency_suspended` values are migrated to `stopped` and refused as input.
 */
export const appAvailabilities = ["allowed", "stopped"] as const;
export type AppAvailability = (typeof appAvailabilities)[number];
/** One operator stop/unstop or account suspend/unsuspend record; operators only. */
export interface OperatorHistoryEntry {
  status: string;
  reason: string;
  actorId: string | null;
  at: string;
}
/** A game as the operator screen finds it (DEC-0253, DEC-0255). Never sent to other members. */
export interface OperatorGameView {
  id: string;
  name: string;
  ownerId: string | null;
  studioName?: string;
  ownerCreatorName: string | null;
  published: boolean;
  closed: boolean;
  availability: AppAvailability;
  /** Shown in the public list and page right now (published, not stopped, released version). */
  public: boolean;
  revision: number;
  stopReason: string | null;
  history: OperatorHistoryEntry[];
}
/** A member as the operator screen finds it (DEC-0271). */
export interface OperatorMemberView {
  emailAddress: string | null;
  id: string;
  profileName: string | null;
  status: "active" | "suspended";
  operator: boolean;
  creatorName: string | null;
  suspendReason: string | null;
  history: OperatorHistoryEntry[];
}
export interface AppSessionView {
  id: string;
  appId: string;
  appUserId: string;
  versionId: string;
  expiresAt: string;
  documentUrl: string;
  manifest: AppManifest;
  isPreview?: boolean;
}
export interface AppConsentView {
  appId: string;
  name: string;
  revokedAt: string | null;
  available: boolean;
  unavailableReason?: string;
}
export interface DeveloperProfileView {
  status: "none" | "approved" | "revoked";
  reason: string;
}
export const sdkMethods = [
  "runtime.ready",
  "runtime.close",
  "storage.get",
  "storage.set",
  "storage.remove",
  "cloud.get",
  "cloud.put",
  "cloud.remove",
  "cloud.list",
  "identity.getAppUser",
  "auth.createCode",
] as const;
export const rpcRequestSchema = z
  .object({
    id: z.string().min(1).max(100),
    method: z.enum(sdkMethods),
    params: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type RpcRequest = z.infer<typeof rpcRequestSchema>;
export interface RpcResponse {
  id: string;
  result?: JsonValue;
  error?: { code: string; message: string };
}
export const TEST_LIMITS = {
  zipBytes: 5 * 1024 * 1024,
  expandedBytes: 20 * 1024 * 1024,
  files: 256,
  messageBytes: 65536,
  localBytes: 1048576,
  sessionSeconds: 3600,
  codeSeconds: 60,
  statusLinkSeconds: 86400,
} as const;

/** Trial limits; not production capacity commitments. Deleted keys count until an explicit reset. */
export const CLOUD_LIMITS = { spaceBytes: 5 * 1024 * 1024, recordBytes: 32 * 1024, keys: 500, requestsPerMinute: 120, receipts: 5000 } as const;
const cloudKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/);
const cloudWrite = {
  key: cloudKey, generation: z.string().uuid(), expectedRevision: z.number().int().min(0).max(2147483646),
  requestId: z.string().uuid(),
};
export const cloudSchemas = {
  "cloud.get": z.object({ key: cloudKey }).strict(),
  "cloud.put": z.object({ ...cloudWrite, value: z.json(), schemaVersion: z.number().int().min(1).max(1000000) }).strict(),
  "cloud.remove": z.object(cloudWrite).strict(),
  "cloud.list": z.object({ cursor: cloudKey.optional(), limit: z.number().int().min(1).max(50).optional() }).strict(),
};
export type CloudMethod = keyof typeof cloudSchemas;
export type CloudPut = Omit<z.infer<typeof cloudSchemas["cloud.put"]>, "key">;
export type CloudRemove = Omit<z.infer<typeof cloudSchemas["cloud.remove"]>, "key">;
export type CloudWriteResult = { generation: string; revision: number; exists: boolean; schemaVersion: number; updatedAt: string | null };
export type CloudRecord = CloudWriteResult & { value: JsonValue };
export type CloudList = { generation: string; keys: string[]; nextCursor: string | null };
