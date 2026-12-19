import { z } from "zod";

export const projectKinds = ["game", "web", "tool", "other"] as const;
export type ProjectKind = (typeof projectKinds)[number];
export const projectSections = ["intro", "recruit"] as const;
export type ProjectSection = (typeof projectSections)[number];

const joinMode = z.enum(["free", "approval", "invite"]);
export type JoinMode = z.infer<typeof joinMode>;
export type MemberMode = JoinMode | "automatic";
export const admissionSettings = z.object({
  revision: z.number().int().nonnegative(), memberMode: z.union([joinMode, z.literal("automatic")]),
  externalMode: joinMode.nullable(),
}).strict();
export interface ProjectInvitation {
  id: string; projectId: string; projectName: string; studioName: string; member: boolean;
}
export interface AdmissionPerson {
  id: string; name: string | null; self: boolean; member: boolean;
  action: "invite" | "cancel" | "remove" | "restore";
  applicationId: string | null; proposalId: string | null;
}
export interface ProjectAdmission {
  revision: number; people: AdmissionPerson[];
}
const projectName = z.string().trim().min(1, "프로젝트 이름을 입력해 주세요.")
  .refine(value => [...value].length <= 60, "프로젝트 이름은 60자까지 입력할 수 있습니다.")
  .refine(value => !/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u.test(value), "줄바꿈이나 제어 문자를 뺀 이름을 입력해 주세요.");
const projectFields = { name: projectName, kind: z.enum(projectKinds), requestId: z.string().uuid() };

export const newProjectSchema = z.discriminatedUnion("owner", [
  z.object({ ...projectFields, owner: z.literal("personal") }).strict(),
  z.object({
    ...projectFields, owner: z.literal("studio"), studioId: z.string().uuid(),
    memberMode: z.union([joinMode, z.literal("automatic")]).default("free"),
    external: z.discriminatedUnion("allowed", [
      z.object({ allowed: z.literal(false) }).strict(),
      z.object({ allowed: z.literal(true), mode: joinMode }).strict(),
    ]).default({ allowed: false }),
  }).strict(),
]);

const plainText = (limit: number) => z.string().trim()
  .refine(value => !value.includes("\0"), "허용되지 않는 문자가 있습니다.")
  .refine(value => [...value].length <= limit, `${limit}자까지 입력할 수 있습니다.`);
export const roleNameSchema = z.string()
  .refine(value => !/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u.test(value), "줄바꿈이나 제어 문자를 뺀 이름을 입력해 주세요.")
  .transform(value => value.normalize("NFC").trim().replace(/\s+/gu, " "))
  .refine(value => /[^\p{Cf}\s]/u.test(value) && [...value].length <= 32, "역할 이름을 1~32자로 입력해 주세요.");
export interface RecruitmentRole { id: string; name: string }
export interface ManagedRole extends RecruitmentRole { active: boolean; revision: number }
export type RoleChoice = RecruitmentRole & { active: boolean };


// The same parser runs in the editor and at the API boundary. Render only the normalized destination.
export const externalUrlSchema = z.string().trim().transform((raw, ctx) => {
  const authority = /^https:\/\/([^/?#]+)/i.exec(raw)?.[1];
  if (authority && !authority.includes("@") && raw.length <= 2048 &&
      !/[\s\\\p{Cc}\p{Cf}]/u.test(raw) && URL.canParse(raw)) {
    const url = new URL(raw);
    if (url.protocol === "https:" && url.hostname && !url.username && !url.password && url.href.length <= 2048)
      return url.href;
  }
  ctx.addIssue({ code: "custom", message: "로그인 정보와 공백이 없는 https:// 주소를 2,048자 이내로 입력해 주세요." });
  return z.NEVER;
});

export const maxRecruitmentRoles = 3;
export const projectPageSchema = z.object({
  content: plainText(2000), published: z.boolean(), revision: z.number().int().nonnegative(),
  externalLink: z.object({ url: externalUrlSchema, published: z.boolean() }).strict().nullable().optional(),
  roleIds: z.array(z.string().uuid().toLowerCase())
    .max(maxRecruitmentRoles, `역할은 최대 ${maxRecruitmentRoles}개까지 선택할 수 있습니다.`)
    .refine(ids => ids.length === new Set(ids).size, "같은 역할은 한 번만 선택해 주세요.").optional(),
}).strict().refine(page => !page.published || page.content.length > 0, "공개할 내용을 입력해 주세요.");
export const projectApplicationSchema = z.object({
  message: plainText(500).refine(value => !!value, "함께하고 싶은 일을 입력해 주세요."),
  revision: z.number().int().nonnegative(),
}).strict();
export const projectFeedbackSchema = z.object({
  requestId: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  gameId: z.string().uuid().nullable(),
  outputId: z.string().uuid().optional(), // No game or output selects the introduction's published external link.
  message: plainText(500).refine(value => /[^\p{Cf}\s]/u.test(value), "의견을 입력해 주세요."),
}).strict().refine(value => !value.gameId || !value.outputId, "의견을 보낼 대상을 하나만 선택해 주세요.");
export interface FeedbackInbox {
  userId: string;
  items: { id: string; result: string; message: string; createdAt: string }[];
  next: string | null;
}

const resultText = (limit: number) => plainText(limit).refine(value => /[^\p{Cf}\s]/u.test(value),
  "내용을 입력해 주세요.");
export const createOutputSchema = z.object({
  requestId: z.string().uuid(),
  title: resultText(80).refine(value => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value), "결과물 이름은 한 줄로 입력해 주세요."),
  description: resultText(600),
  url: externalUrlSchema.nullable(),
}).strict();
export const contributionSchema = z.object({
  requestId: z.string().uuid(), taskId: z.string().uuid().nullable(), work: resultText(200),
}).strict();
export interface OutputSummary { id: string; title: string; description: string; url: string | null }
export interface ProjectOutput extends OutputSummary {
  published: boolean; revision: number;
  contributions: { name: string | null; self: boolean; work: string; taskId: string | null }[];
}
export interface PortfolioItem {
  projectId: string; projectName: string; studioName: string | null; kind: "web" | "tool";
  outputId: string; output: string; work: string;
}
export interface MyContribution extends PortfolioItem {
  id: string; selected: boolean; revision: number; available: boolean;
}
// Fixed task descriptions contain no account identifiers or free-form names after withdrawal.
export const creditTasks = [
  "게임 기획","레벨 설계","시나리오 작성","게임 프로그래밍","서버 개발","화면 개발","도구 제작",
  "배경 그리기","캐릭터 그리기","배경·캐릭터 그리기","화면 디자인","모델링","애니메이션 제작",
  "음악 작곡","효과음 제작","녹음","번역","시험·오류 확인","프로젝트 관리","자료 제작","기타 제작 지원",
] as const;
export type CreditTask=typeof creditTasks[number];
export interface CreditRoster {
  periods: {id:string; name:string|null; withdrawn:boolean; from:string; until:string}[];
  records: ({work:string} | {id:string; name:string|null; work:string; retained:CreditTask; revision:number})[];
}
export interface GameContribution {game:string;version:string;work:string}
export interface MyGameContribution extends GameContribution {
  id:string; name:string; choice:"pending"|"accepted"|"hidden"; revision:number;
  selected:boolean; released:boolean; available:boolean;
}
export interface MyPortfolio {
  games?: MyGameContribution[];
  userId: string; memberId: string; shareId: string | null; revision: number;
  contributions: MyContribution[];
}
export interface PortfolioView { name: string | null; items: PortfolioItem[]; games?: GameContribution[] }

export const createNewsSchema = z.object({
  requestId: z.string().uuid(),
  title: plainText(80).refine(value => /[^\p{Cf}\s]/u.test(value) && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value),
    "제목을 한 줄로 입력해 주세요."),
  content: plainText(2000).refine(value => /[^\p{Cf}\s]/u.test(value), "소식 내용을 입력해 주세요."),
}).strict();
export interface Subscription { userId: string; subscribed: boolean }
export interface NewsProject { id: string; name: string; kind: ProjectKind; studioName: string | null }
interface NewsText { id: string; title: string; content: string; createdAt: string }
export interface NewsFeed {
  userId: string;
  projects: NewsProject[];
  items: (NewsText & { project: NewsProject })[];
  next: string | null;
}
export interface ManagedNews {
  userId: string;
  deliverable: boolean;
  items: (NewsText & { published: boolean; revision: number })[];
  next: string | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  kind: ProjectKind;
  studio: { id: string; name: string; memberMode: MemberMode; externalMode: JoinMode | null } | null;
  canManage: boolean;
  participant: boolean;
  member: boolean;
  participantCount: number;
  intro: boolean;
  recruit: boolean;
}
export const applicationReplySchema = z.object({
  requestId: z.string().uuid(),
  message: plainText(500).refine(value => /[^\p{Cf}\s]/u.test(value), "답장을 입력해 주세요."),
}).strict();
export const taskStates = ["todo", "doing", "done"] as const;
export type TaskState = (typeof taskStates)[number];
export const createTaskSchema = z.object({
  requestId: z.string().uuid(),
  title: plainText(80).refine(value => /[^\p{Cf}\s]/u.test(value) && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value),
    "작업 이름을 한 줄로 입력해 주세요."),
  description: plainText(1000).default(""),
  assigneeId: z.string().uuid(),
}).strict();
const taskRevision = z.number().int().nonnegative();
export const updateTaskSchema = z.union([
  z.object({ revision: taskRevision, state: z.enum(taskStates) }).strict(),
  z.object({ revision: taskRevision, assigneeId: z.string().uuid() }).strict(),
]);
export interface TaskMember { id: string; name: string | null; self: boolean }
export interface ProjectTask {
  id: string; projectId: string; title: string; state: TaskState; assigneeId: string | null;
  revision: number; replyCount: number; updatedAt: string;
}
export interface ProjectWork { members: TaskMember[]; tasks: ProjectTask[] }
export interface MyActivity {
  invitations?: ProjectInvitation[];
  userId: string; projects: ProjectSummary[]; tasks: ProjectTask[]; sentApplications: SentApplication[];
  receivedProposals: ReceivedProposal[];
}
export interface TaskDiscussion {
  userId: string; projectName: string; studioName: string | null; members: TaskMember[];
  task: ProjectTask & { description: string; canAssign: boolean };
  replies: { position: number; authorId: string | null; message: string; createdAt: string }[];
}
export const collaborationSchema = z.object({
  enabled: z.boolean(), work: plainText(100), revision: z.number().int().nonnegative(),
}).strict();
export const proposalSchema = z.object({
  candidateId: z.string().uuid(), requestId: z.string().uuid(),
  message: plainText(500).refine(text => /[^\p{Cf}\s]/u.test(text), "함께할 일을 입력해 주세요."),
}).strict();
export type Collaboration = z.infer<typeof collaborationSchema> & { userId: string };
export interface Candidate { id: string; name: string | null; work: string; memberId: string }
export interface Candidates { userId: string; items: Candidate[]; before: string | null }
export type ApplicationSide = "applicant" | "manager" | "recipient";
export interface ApplicationSummary {
  id: string;
  message: string;
  createdAt: string;
  replyCount: number;
  lastFrom: ApplicationSide | null;
}
export interface SentApplication extends ApplicationSummary {
  projectId: string;
  projectName: string;
  studioName: string | null;
}
export interface ReceivedApplication extends ApplicationSummary { name: string | null }
export type ReceivedProposal = SentApplication;
export type SentProposal = ReceivedApplication;
export interface ApplicationReply {
  position: number;
  side: ApplicationSide;
  message: string;
  createdAt: string;
}
export interface ApplicationDiscussion extends SentApplication {
  userId: string;
  side: ApplicationSide;
  name: string | null;
  recruiting: boolean;
  intro?: boolean;
  replies: ApplicationReply[];
  participation: Participation;
}
export type Participation = { state: "available" | "declined" | "joined" }
  | { state: "pending"; id: string } | null;
export interface PendingJoinRequest {
  proposalId?: string | null;
  id: string; name: string | null; member: boolean; createdAt: string; applicationId: string | null;
}
export interface MyJoinRequest {
  proposalId?: string | null;
  id: string; projectId: string; projectName: string; studioName: string | null;
  state: "pending" | "declined"; applicationId: string | null; via: ProjectSection | null;
}
export interface MyProjects {
  userId: string; projects: ProjectSummary[]; sentApplications: SentApplication[]; joinRequests: MyJoinRequest[];
}
export type ProjectPage = z.infer<typeof projectPageSchema>;
export interface TeamGame {
  game: {id: string; name: string} | null;
  canPublish: boolean;
  candidates?: {id: string; name: string | null; publisher: boolean}[];
  original?: {id: string; name: string};
}
export interface ProjectDetail extends ProjectSummary {
  teamGame?: TeamGame;
  transfer?: { id: string; studio: string };
  admission?: ProjectAdmission;
  userId: string;
  outputs?: ProjectOutput[];
  work?: ProjectWork;
  participation: Participation;
  pendingRequests?: PendingJoinRequest[];
  feedbackCount?: number;
  pages?: Record<ProjectSection, ProjectPage>;
  roleChoices?: RoleChoice[];
  applications?: ReceivedApplication[];
  proposals?: SentProposal[];
  gameLink?: ProjectGameLink;
}
export interface ProjectPublication {
  id: string;
  outputs?: OutputSummary[];
  name: string;
  kind: ProjectKind;
  studioName: string | null;
  ended: boolean;
  section: ProjectSection;
  content: string;
  revision: number;
  linked: boolean;
  roles?: RecruitmentRole[];
  game: ProjectGame | null;
  externalUrl: string | null;
}
export interface ProjectAccess {
  userId: string;
  participation: Participation;
  participant: boolean;
  canManage: boolean;
  canJoin: boolean;
  applied: boolean;
  applicationId: string | null;
}

export interface ProjectGame { id: string; name: string }
export interface ProjectGameLink {
  gameId: string | null;
  revision: number;
  choices: ProjectGame[];
}
export interface PublicStudio {
  name: string;
  projects: { id: string; name: string; kind: ProjectKind; intro: boolean; recruit: boolean }[];
}
export type ProjectSearchItem = Pick<ProjectPublication, "id" | "name" | "kind" | "studioName" | "ended" | "content" | "game" | "roles">
  & { hasExternalLink: boolean };
