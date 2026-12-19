import { useEffect, useRef, useState } from "react";
import { IconArrowLeft, IconChevronRight, IconPlus } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import {
  newProjectSchema, projectKinds, type JoinMode, type MemberMode, type MyProjects, type MyStudios,
  type ProjectAccess, type ProjectDetail, type ProjectGameLink, type ProjectKind, type ProjectPublication, type ProjectSummary, type UserView,
} from "@zm/platform-contracts";
import { currentPath, Link, navigate, paths, type Route } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { ProjectPages, Publication } from "./ProjectPages";
import { ApplicationConversation, ApplicationLink } from "./ApplicationConversation";
import { ParticipationControl, RequestNumber, ReviewRequest } from "./Participation";
import { ReceivedFeedback } from "./ProjectFeedback";
import { NewsEditor, NewsReader } from "./ProjectNews";
import { Outputs } from "./ProjectOutputs";
import { StudioGame } from "./StudioGame";
import { Collaborators } from "./Collaboration";
import { Activity, ProjectTasks, TaskPage } from "./ProjectTasks";
import { AdmissionFields, AdmissionPanel, modes } from "./ProjectAdmission";
import type { MyActivity, TaskDiscussion } from "@zm/platform-contracts";
import { kinds, icons } from "./project-kinds";
import desk from "./studio-desk.svg";
import "./Projects.css";

interface Controls { busy: boolean; run: RunAction }
type ProjectRoute = Extract<Route, { name: "news" | "activity" | "task" | "projects" | "new-project" | "project"
  | "application" | "publication" | "collaborators" | "proposal" }>;
const base = "/me/projects";

// The parent is keyed by account and URL. Keep an unsaved draft mounted while refreshing.
function useProjectData<T extends { userId?: string } | ProjectPublication>(path: string | null, revision: number, userId?: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!path) return;
    let active = true;
    void api<T>(path).then(next => {
      if (!active) return;
      if ("userId" in next && next.userId !== userId) throw new Error("계정이 바뀌었습니다. 다시 로그인해 주세요.");
      setData(next);
      setError("");
    }).catch(e => {
      if (active) { setError(errorMessage(e)); setData(undefined); }
    });
    return () => { active = false; };
  }, [path, userId, revision, attempt]);
  const status = error ? <div className="pr-actions"><span role="alert">{error}</span>
    <button onClick={() => retry(attempt + 1)}>다시 시도</button></div> : <p role="status">프로젝트를 불러오는 중입니다.</p>;
  return { data, status, reload: () => retry(n => n + 1) };
}

export function Projects({ route, user, ready, revision, ...controls }: Controls & {
  route: ProjectRoute; user: UserView | null; ready: boolean; revision: number;
}): React.JSX.Element {
  const userId = user?.status === "active" && !user.requiresReauth ? user.id : undefined;
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!["task", "activity", "project", "collaborators"].includes(route.name)) return;
    const check = () => setRefresh(n => n + 1);
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [route.name]);
  const activity = useProjectData<MyActivity>(userId && route.name === "activity" ? base + "/activity" : null,
    revision + refresh, userId);
  const task = useProjectData<TaskDiscussion>(userId && route.name === "task"
    ? `${base}/${route.id}/tasks/${route.taskId}` : null, revision + refresh, userId);
  const list = useProjectData<MyProjects>(userId && route.name === "projects" ? base : null, revision, userId);
  const studios = useProjectData<MyStudios>(userId && route.name === "new-project" ? "/me/studios" : null, revision, userId);
  const detail = useProjectData<ProjectDetail>(userId && (route.name === "project" || route.name === "collaborators")
    ? base + "/" + route.id : null, revision + refresh, userId);
  const published = useProjectData<ProjectPublication>(route.name === "publication"
    ? paths.publication(route.id, route.section) : null, revision);
  const page = published.data;
  const access = useProjectData<ProjectAccess>(userId && page && !page.ended
    ? `${base}/${page.id}/access/${page.section}` : null, revision, userId);

  if (!ready) return <p role="status">계정을 확인하고 있습니다.</p>;
  if (route.name === "publication") {
    if (!page) return published.status;
    const hasResult = page.section === "intro" && (page.game || page.externalUrl || !!page.outputs?.length);
    return <Publication {...controls} page={page} kind={kinds[page.kind]} access={access.data} readerId={userId} revision={revision}
      fallback={!user ? (page.section === "recruit" || page.studioName || hasResult ? <Link className="button" to={paths.login(currentPath())}>
        {page.section === "recruit" ? "로그인하고 지원하기" : hasResult ? "로그인하고 의견 보내기" : "로그인하고 참여 조건 보기"}</Link> : null)
        : !userId ? <Link to={paths.account()}>계정 확인</Link> : access.status} />;
  }
  if (!userId) return <section className="pr"><h1>{route.name === "news" ? "구독 소식" :
    route.name === "activity" || route.name === "task" ? "내 활동" : "내 프로젝트"}</h1>
    <Link className="button primary" to={user ? paths.account() : paths.login(currentPath())}>{user ? "계정 확인" : "로그인"}</Link>
  </section>;
  if (route.name === "news") return <NewsReader userId={userId} postId={route.id} revision={revision} />;
  if (route.name === "activity") return activity.data ? <Activity {...controls} data={activity.data} reload={activity.reload} /> : activity.status;
  if (route.name === "task") return task.data ? <TaskPage {...controls} data={task.data} reload={task.reload} />
    : <section className="pr"><Link className="pr-back" to={paths.activity()}>내 활동으로</Link>{task.status}</section>;
  if (route.name === "collaborators") return !detail.data ? detail.status : detail.data.canManage
    ? <Collaborators {...controls} project={detail.data} revision={refresh + revision} />
    : <p role="alert">프로젝트를 관리하는 사람만 동료를 찾을 수 있습니다.</p>;
  if (route.name === "application" || route.name === "proposal")
    return <ApplicationConversation {...controls} userId={userId} revision={revision} projectId={route.id}
      proposal={route.name === "proposal"} threadId={route.name === "proposal" ? route.proposalId : route.applicationId} />;
  if (route.name === "projects") return list.data ? <ProjectList {...list.data} {...controls} /> : list.status;
  return <div className={route.name === "new-project" ? "pr pr-create" : "pr"}>
    <Link className="pr-back" to={paths.projects()}><IconArrowLeft size={18} />내 프로젝트</Link>
    {route.name === "new-project" ? (studios.data ? <CreateProject {...controls} studios={studios.data.studios} /> : studios.status)
      : detail.data ? <Project {...controls} project={detail.data} /> : detail.status}
  </div>;
}

function ProjectList({ projects, sentApplications, joinRequests = [], busy, run }: MyProjects & Controls) {
  const create = <Link className="button primary" to={paths.newProject()}><IconPlus size={19} />프로젝트 만들기</Link>;
  const empty = !projects.length && !sentApplications.length && !joinRequests.length;
  return <section className="pr">
    <div className="pr-title"><h1>내 프로젝트</h1>{!empty && create}</div>
    {joinRequests.length > 0 && <section className="pr-sent-list">
      <h2>내 참여 신청 <span>{joinRequests.length}</span></h2>
      {joinRequests.map(r => <div className="pr-request" key={r.id}>
        <div><strong>{r.projectName}</strong><small>{r.studioName ?? "개인 프로젝트"}</small></div>
        {r.applicationId ? <Link to={paths.application(r.projectId, r.applicationId)}>지원 대화 보기</Link>
          : r.proposalId ? <Link to={paths.proposal(r.projectId, r.proposalId)}>제안 대화 보기</Link>
          : r.via && <Link to={paths.publication(r.projectId, r.via)}>{r.via === "intro" ? "소개 보기" : "모집 글 보기"}</Link>}
        {r.state === "pending" ? <ParticipationControl projectId={r.projectId} busy={busy} run={run}
          participation={{ state: "pending", id: r.id }} /> : <p>참여 신청 거절됨</p>}
      </div>)}
    </section>}
    {sentApplications.length > 0 && <section className="pr-sent-list">
      <h2>보낸 지원 <span>{sentApplications.length}</span></h2>
      {sentApplications.map(a => <ApplicationLink key={a.id} entry={a} projectId={a.projectId}
        title={a.projectName} context={a.studioName ?? "개인 프로젝트"} />)}
    </section>}
    {(sentApplications.length > 0 || joinRequests.length > 0) && projects.length > 0 && <h2>관리하거나 참여하는 프로젝트</h2>}
    {empty ? <div className="pr-panel pr-empty">
      <img alt="" src={desk} width="280" height="140" />
      <h2>첫 프로젝트를 시작해 보세요</h2>
      <p>혼자 시작해 동료를 구하거나, 운영하는 스튜디오에서 팀 프로젝트를 열 수 있어요.</p>
      {create}
    </div> : projects.length > 0 && <ul className="pr-list">{projects.map(p => {
      const Icon = icons[p.kind];
      return <li key={p.id}><Link to={paths.project(p.id)}>
        <Icon className="pr-kind" aria-label={kinds[p.kind]} />
        <span><strong>{p.name}</strong><small>{p.studio?.name ?? "개인"} · {p.participantCount}명 참여</small></span>
        <span className="pr-state">{p.recruit && <b>모집 중</b>}{p.canManage && "관리 · "}{p.participant ? "참여 중" : "미참여"}</span>
        <IconChevronRight size={18} />
      </Link></li>;
    })}</ul>}
  </section>;
}

function CreateProject({ studios, busy, run }: Controls & Pick<MyStudios, "studios">) {
  const teams = studios.filter(s => s.role === "admin");
  const [studioId, setStudio] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ProjectKind>("game");
  const [member, setMember] = useState<MemberMode>("free");
  const [external, setExternal] = useState<JoinMode | null>(null);
  const request = useRef<{ body: string; id: string } | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  const parsed = newProjectSchema.safeParse({ name, kind, requestId, ...(studioId ? {
    owner: "studio", studioId, memberMode: member, external: external ? { allowed: true, mode: external } : { allowed: false },
  } : { owner: "personal" }) });
  const error = name && !parsed.success ? parsed.error.issues[0]?.message : null;
  return <div>
    <h1>프로젝트 만들기</h1>
    <p>소개와 모집 글은 처음에 비공개로 저장합니다. 나중에 각각 공개할 수 있어요.</p>
    <form className="pr-panel" onSubmit={event => {
      event.preventDefault();
      if (busy || !parsed.success) return;
      const body = JSON.stringify(parsed.data);
      if (request.current?.body !== body) request.current = { body, id: request.current ? crypto.randomUUID() : requestId };
      const input = { ...parsed.data, requestId: request.current.id };
      void run(async () => {
        const created = await api<ProjectSummary>(base, "POST", input);
        navigate(paths.project(created.id));
      }, "프로젝트를 만들었습니다.");
    }}>
      <fieldset disabled={busy}>
        <div className="pr-fields">
          <label>운영 주체<select value={studioId} onChange={e => setStudio(e.target.value)}>
            <option value="">개인</option>
            {teams.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
          <label>프로젝트 종류<select value={kind} onChange={e => setKind(e.target.value as ProjectKind)}>
            {projectKinds.map(k => <option key={k} value={k}>{kinds[k]}</option>)}
          </select></label>
        </div>
        {!teams.length && <p>팀으로 시작하려면 <Link to={paths.profile()}>내 프로필에서 스튜디오 만들기</Link></p>}
        <div className="profile-field">
          <label htmlFor="pr-name">프로젝트 이름</label><span aria-hidden="true">{[...name.trim()].length} / 60</span>
          <input id="pr-name" required value={name} placeholder="예) 달빛 퍼즐" aria-invalid={!!error}
            onChange={e => setName(e.target.value)} />
        </div>
        {error && <p role="alert">{error}</p>}
        {studioId && <div className="pr-settings">
          <AdmissionFields member={member} setMember={setMember} external={external} setExternal={setExternal} />
        </div>}
        <div className="pr-actions"><button className="primary" disabled={!parsed.success}>프로젝트 만들기</button></div>
      </fieldset>
    </form>
  </div>;
}

function Transfer({ project: p, run, busy }: Controls & { project: ProjectDetail }) {
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const path = `/me/projects/${p.id}/transfer`;
  return <details className="pr-transfer" open={!!p.transfer}>
    <summary>스튜디오에 운영 맡기기</summary>
    {p.transfer ? <>
      <p><strong>{p.transfer.studio}</strong> 관리자의 수락을 기다리고 있습니다. 수락 전까지는 직접 운영합니다.</p>
      <button disabled={busy} onClick={() => void run(async () => {
        await api(path, "POST", { action: "cancel", id: p.transfer!.id });
      }, "운영 요청을 취소했습니다.")}>운영 요청 취소</button>
    </> : <form onSubmit={e => {
      e.preventDefault();
      void run(async () => {
        await api(path, "POST", { action: "request", studioId: number.trim(), name: name.trim() });
        setName(""); setNumber("");
      }, "스튜디오에 운영을 요청했습니다.");
    }}>
      <p>관리자가 수락하면 이 프로젝트의 운영 권한이 넘어갑니다. 참여자와 작업 기록은 남고, 대기 중인 참여 신청은 끝납니다.</p>
      {p.kind === "game" && <p>개인 게임은 소개에서 분리됩니다. 게임 주소와 소유권은 그대로입니다.</p>}
      <p>관리자에게 프로필의 ‘구성원과 권한’에 있는 번호와 이름을 받아 주세요.</p>
      <label>스튜디오 번호<input type="text" required value={number} maxLength={40}
        onChange={e => setNumber(e.target.value)} /></label>
      <label>맡길 스튜디오 이름<input type="text" required value={name} maxLength={80}
        onChange={e => setName(e.target.value)} /></label>
      <button disabled={busy || !name.trim() || !number.trim()}>운영 요청 보내기</button>
    </form>}
  </details>;
}

function Project({ project: p, ...controls }: Controls & { project: ProjectDetail }) {
  const studio = p.studio;
  return <>
    <div className="pr-title"><h1>{p.name}</h1>
      {p.canManage && <Link className="button" to={paths.collaborators(p.id)}>동료 찾아 제안하기</Link>}
    </div>
    <p>{kinds[p.kind]} · {studio?.name ?? "개인 프로젝트"}</p>
    {studio && p.admission && <AdmissionPanel key={p.id+p.admission.revision} data={p.admission}
      studio={studio} projectId={p.id} {...controls} />}
    <div className="pr-grid">
      <div>{p.work && <ProjectTasks projectId={p.id} work={p.work} {...controls} />}
        {p.outputs && <Outputs project={p} outputs={p.outputs} {...controls} />}
        {p.pages ? <ProjectPages key={p.id} project={p} pages={p.pages} {...controls} />
        : <section className="pr-panel"><h2>공개한 글</h2>
          {!p.intro && !p.recruit && <p>아직 공개한 글이 없습니다.</p>}
          <div className="pr-actions">
            {p.intro && <Link className="button" to={paths.publication(p.id, "intro")}>소개 보기</Link>}
            {p.recruit && <Link className="button" to={paths.publication(p.id, "recruit")}>모집 글 보기</Link>}
          </div>
        </section>}
      </div>
      <aside>
        {studio && p.teamGame && <StudioGame game={p.teamGame} project={p.id} studio={studio.name} {...controls} />}
        {!!p.pendingRequests?.length && <section>
          <h2>참여 신청 <span>{p.pendingRequests.length}</span></h2>
          {p.pendingRequests.map(r => <div className="pr-review" key={r.id}>
            <strong>{r.name ?? "활동명 미설정"}{p.participation?.state === "pending" && p.participation.id === r.id && " (나)"}</strong>
            <small>{!studio ? "공동 작업 신청자" : r.member ? "스튜디오 구성원" : "외부 신청자"} · {new Date(r.createdAt).toLocaleString("ko-KR")}</small>
            <RequestNumber id={r.id} />
            {r.applicationId && <Link to={paths.application(p.id, r.applicationId)}>지원 대화 보기</Link>}
            {r.proposalId && <Link to={paths.proposal(p.id, r.proposalId)}>제안 대화 보기</Link>}
            <ReviewRequest projectId={p.id} id={r.id} {...controls} />
          </div>)}
        </section>}
        {p.canManage && <NewsEditor project={p} {...controls} />}
        {p.feedbackCount !== undefined && <ReceivedFeedback projectId={p.id} userId={p.userId} count={p.feedbackCount} />}
        {p.gameLink && <GameLink key={p.gameLink.revision} id={p.id} link={p.gameLink} {...controls} />}
        <section><h2>내 참여 상태</h2>
          <p>{!studio ? (p.canManage ? "개인 운영자" : "공동 작업자") : !p.member ? "외부 참여자" : p.canManage ? "스튜디오 관리자" : "스튜디오 구성원"}
            {" · "}<strong>{p.participant ? "참여 중" : "미참여"}</strong></p>
          <dl>
            <dt>참여 인원</dt><dd>{p.participantCount}명</dd>
            {studio && <>
              <dt>스튜디오 구성원</dt><dd>{modes[studio.memberMode]}</dd>
              <dt>외부 참여</dt><dd>{studio.externalMode ? modes[studio.externalMode] : "허용 안 함"}</dd>
            </>}
          </dl>
          <ParticipationControl projectId={p.id} participation={p.participation} {...controls} />
          {p.member && !p.participant && studio?.memberMode === "free" &&
            <button disabled={controls.busy} onClick={() => void controls.run(async () => {
              await api(`${base}/${p.id}/join`, "POST", {});
            }, "프로젝트에 참여했습니다.")}>참여하기</button>}
          {!studio && p.canManage && <Transfer project={p} {...controls} />}
        </section>
        {!!p.proposals?.length && <section><h2>보낸 제안 <span>{p.proposals.length}</span></h2>
          {p.proposals.map(a => <ApplicationLink proposal key={a.id} entry={a} projectId={p.id} title={a.name ?? "활동명 미설정"} />)}
        </section>}
        {p.applications && <section><h2>받은 지원 <span>{p.applications.length}</span></h2>
          {!p.applications.length && <p>모집 글로 받은 지원이 여기에 표시됩니다.</p>}
          {p.applications.map(a => <ApplicationLink key={a.id} entry={a} projectId={p.id} title={a.name ?? "활동명 미설정"} />)}
        </section>}
      </aside>
    </div>
  </>;
}

function GameLink({ id, link, busy, run }: Controls & { id: string; link: ProjectGameLink }) {
  const [choice, select] = useState(link.gameId ?? "");
  const unavailable = !!link.gameId && !link.choices.some(game => game.id === link.gameId);
  return <section className="pr-link">
    <h2>게임 연결</h2>
    {link.choices.length === 0 && !link.gameId ? <p><Link to={paths.myGames()}>내 게임</Link>에서 게임을 공개한 뒤 소개에 연결할 수 있어요.</p>
      : <form onSubmit={event => {
        event.preventDefault();
        if (busy || choice === (link.gameId ?? "")) return;
        void run(async () => {
          await api(`${base}/${id}/game`, "PUT", { gameId: choice || null, revision: link.revision });
        }, choice ? "프로젝트에 게임을 연결했습니다." : "게임 연결을 해제했습니다.");
      }}>
        <label>소개에 표시할 게임<select disabled={busy} value={choice} onChange={event => select(event.target.value)}>
          <option value="">연결 안 함</option>
          {unavailable && <option value={link.gameId!} disabled>현재 볼 수 없는 게임</option>}
          {link.choices.map(game => <option key={game.id} value={game.id}>{game.name}</option>)}
        </select></label>
        <p>소개와 게임이 모두 공개 중일 때만 방문자에게 게임 링크가 보입니다.</p>
        <button disabled={busy || choice === (link.gameId ?? "")}>{choice || !link.gameId ? "연결 저장" : "연결 해제"}</button>
      </form>}
  </section>;
}
