import { useEffect, useRef, useState } from "react";
import { IconArrowLeft, IconChevronRight, IconPlus, IconDeviceGamepad2, IconWorld, IconTool, IconFolder } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import {
  newProjectSchema, projectKinds, type JoinMode, type MemberMode, type MyProjects, type MyStudios,
  type ProjectAccess, type ProjectDetail, type ProjectKind, type ProjectPublication, type ProjectSummary, type UserView,
} from "@zm/platform-contracts";
import { currentPath, Link, navigate, paths, type Route } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { ProjectPages, Publication } from "./ProjectPages";
import desk from "./studio-desk.svg";
import "./Projects.css";

interface Controls { busy: boolean; run: RunAction }
type ProjectRoute = Extract<Route, { name: "projects" | "new-project" | "project" | "publication" }>;
const kinds = { game: "게임", web: "웹 서비스", tool: "도구", other: "기타" };
const icons = { game: IconDeviceGamepad2, web: IconWorld, tool: IconTool, other: IconFolder };
const modes = { free: "자유 참여", automatic: "자동 참여", approval: "승인제", invite: "초대제" };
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
  return { data, status };
}

export function Projects({ route, user, ready, revision, ...controls }: Controls & {
  route: ProjectRoute; user: UserView | null; ready: boolean; revision: number;
}): React.JSX.Element {
  const userId = user?.status === "active" && !user.requiresReauth ? user.id : undefined;
  const list = useProjectData<MyProjects>(userId && route.name === "projects" ? base : null, revision, userId);
  const studios = useProjectData<MyStudios>(userId && route.name === "new-project" ? "/me/studios" : null, revision, userId);
  const detail = useProjectData<ProjectDetail>(userId && route.name === "project" ? base + "/" + route.id : null, revision, userId);
  const published = useProjectData<ProjectPublication>(route.name === "publication"
    ? paths.publication(route.id, route.section) : null, revision);
  const page = published.data;
  const access = useProjectData<ProjectAccess>(userId && page && !page.ended
    ? `${base}/${page.id}/access/${page.section}` : null, revision, userId);

  if (!ready) return <p role="status">계정을 확인하고 있습니다.</p>;
  if (route.name === "publication") {
    if (!page) return published.status;
    return <Publication {...controls} page={page} kind={kinds[page.kind]} access={access.data}
      fallback={!user ? <Link className="button primary" to={paths.login(currentPath())}>로그인하고 계속하기</Link>
        : !userId ? <Link to={paths.account()}>계정 확인</Link> : access.status} />;
  }
  if (!userId) return <section className="pr"><h1>내 프로젝트</h1>
    <Link className="button primary" to={user ? paths.account() : paths.login(currentPath())}>{user ? "계정 확인" : "로그인"}</Link>
  </section>;
  if (route.name === "projects") return list.data ? <ProjectList projects={list.data.projects} /> : list.status;
  return <div className={route.name === "new-project" ? "pr pr-create" : "pr"}>
    <Link className="pr-back" to={paths.projects()}><IconArrowLeft size={18} />내 프로젝트</Link>
    {route.name === "new-project" ? (studios.data ? <CreateProject {...controls} studios={studios.data.studios} /> : studios.status)
      : detail.data ? <Project {...controls} project={detail.data} /> : detail.status}
  </div>;
}

function ProjectList({ projects }: Pick<MyProjects, "projects">) {
  const create = <Link className="button primary" to={paths.newProject()}><IconPlus size={19} />프로젝트 만들기</Link>;
  return <section className="pr">
    <div className="pr-title"><h1>내 프로젝트</h1>{projects.length > 0 && create}</div>
    {!projects.length ? <div className="pr-panel pr-empty">
      <img alt="" src={desk} width="280" height="140" />
      <h2>첫 프로젝트를 시작해 보세요</h2>
      <p>혼자 시작해 동료를 구하거나, 운영하는 스튜디오에서 팀 프로젝트를 열 수 있어요.</p>
      {create}
    </div> : <ul className="pr-list">{projects.map(p => {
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
          <label>스튜디오 구성원 참여 방식<select value={member} onChange={e => setMember(e.target.value as MemberMode)}>
            {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <p>{member === "automatic" ? "현재 구성원과 나중에 가입하는 구성원이 모두 참여합니다."
            : "관리자도 다른 구성원처럼 참여 절차를 거쳐야 합니다."}</p>
          <label className="pr-check"><input type="checkbox" checked={!!external}
            onChange={e => setExternal(e.target.checked ? "approval" : null)} />스튜디오 외부 참여 허용</label>
          {external && <label>외부 참여 방식<select value={external} onChange={e => setExternal(e.target.value as JoinMode)}>
            <option value="approval">승인제</option><option value="free">자유 참여</option><option value="invite">초대제</option>
          </select></label>}
          {([member, external].some(mode => mode === "approval" || mode === "invite")) &&
            <p>승인제와 초대제는 설정만 저장합니다. 아직 승인하거나 초대할 수 없습니다.</p>}
        </div>}
        <div className="pr-actions"><button className="primary" disabled={!parsed.success}>프로젝트 만들기</button></div>
      </fieldset>
    </form>
  </div>;
}

function Project({ project: p, ...controls }: Controls & { project: ProjectDetail }) {
  const studio = p.studio;
  return <>
    <h1>{p.name}</h1>
    <p>{kinds[p.kind]} · {studio?.name ?? "개인 프로젝트"}</p>
    <div className="pr-grid">
      <div>{p.pages ? <ProjectPages key={p.id} project={p} pages={p.pages} {...controls} />
        : <section className="pr-panel"><h2>공개한 글</h2>
          {!p.intro && !p.recruit && <p>아직 공개한 글이 없습니다.</p>}
          <div className="pr-actions">
            {p.intro && <Link className="button" to={paths.publication(p.id, "intro")}>소개 보기</Link>}
            {p.recruit && <Link className="button" to={paths.publication(p.id, "recruit")}>모집 글 보기</Link>}
          </div>
        </section>}
      </div>
      <aside>
        <section><h2>내 참여 상태</h2>
          <p>{!studio ? "개인 운영자" : !p.member ? "외부 참여자" : p.canManage ? "스튜디오 관리자" : "스튜디오 구성원"}
            {" · "}<strong>{p.participant ? "참여 중" : "미참여"}</strong></p>
          {studio && <dl>
            <dt>참여 인원</dt><dd>{p.participantCount}명</dd>
            <dt>스튜디오 구성원</dt><dd>{modes[studio.memberMode]}</dd>
            <dt>외부 참여</dt><dd>{studio.externalMode ? modes[studio.externalMode] : "허용 안 함"}</dd>
          </dl>}
          {p.member && !p.participant && studio?.memberMode === "free" &&
            <button disabled={controls.busy} onClick={() => void controls.run(async () => {
              await api(`${base}/${p.id}/join`, "POST", {});
            }, "프로젝트에 참여했습니다.")}>참여하기</button>}
        </section>
        {p.applications && <section><h2>받은 지원 <span>{p.applications.length}</span></h2>
          {!p.applications.length && <p>모집 글로 받은 지원이 여기에 표시됩니다.</p>}
          {p.applications.map((a, index) => <div className="pr-response" key={index}>
            <strong>{a.name ?? "활동명 미설정"}</strong><p>{a.message}</p>
          </div>)}
        </section>}
      </aside>
    </div>
  </>;
}
