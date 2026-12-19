import { useEffect, useRef, useState } from "react";
import { IconArrowUpRight, IconDeviceGamepad2, IconSearch, IconUsers, IconX } from "@tabler/icons-react";
import type { ProjectSearchItem, RecruitmentRole, ProjectSection, PublicGameSummary, PublicStudio } from "@zm/platform-contracts";
import { api, errorMessage } from "@zm/api-client";
import { Link, navigate, paths, type DiscoveryMode } from "@zm/ui/router";
import { GameCover } from "./GameCover";
import { icons, kinds } from "./project-kinds";
import desk from "./studio-desk.svg";
import "./Discovery.css";

interface Results { projects: ProjectSearchItem[]; games: PublicGameSummary[]; studios: PublicStudio[] }
const destinations = {
  list: paths.explore, games: paths.list, "public-projects": paths.publicProjects,
  recruit: paths.recruit, studios: paths.studios,
};
const titles = {
  games: "게임", "public-projects": "프로젝트", studios: "스튜디오", recruit: "팀원 모집",
};
const purposes = [
  { section: "intro", title: "즐기고 써 보기", Icon: IconDeviceGamepad2 },
  { section: "recruit", title: "동료를 만나 함께 만들기", Icon: IconUsers },
] as const;

function searchUrl(mode: DiscoveryMode, section: ProjectSection, q: string, roleId = "") {
  const params = new URLSearchParams();
  if (mode === "list" && section === "recruit") params.set("section", section);
  if (section === "recruit" && roleId) params.set("roleId", roleId);
  if (q) params.set("q", q);
  return destinations[mode]() + (params.size ? "?" + params.toString() : "");
}

// Use one result per purpose and query. Don't show stale hits while the next request is pending.
export function GameList({ revision, mode }: { revision: number; mode: DiscoveryMode }): React.JSX.Element {
  const params = new URLSearchParams(location.search);
  const recruit = mode === "recruit" || (mode === "list" && params.get("section") === "recruit");
  const title = mode === "list" ? (recruit ? "함께할 프로젝트 찾기" : "프로젝트와 게임 찾기") : titles[mode];
  const label = recruit ? "모집 글 검색" : mode === "list" ? "프로젝트 소개와 게임 검색" : title + " 검색";
  const section = recruit ? "recruit" : "intro";
  const input = useRef<HTMLInputElement>(null);
  const text = (params.get("q") ?? "").slice(0, 100);
  const q = text.trim();
  const [retry, setRetry] = useState(0);
  const roleId = recruit ? params.get("roleId") ?? "" : "";
  const key = JSON.stringify([mode, section, q, roleId, revision, retry]);
  const [response, setResponse] = useState<{ key: string; data?: Results; error?: string }>();
  useEffect(() => {
    let current = true;
    setResponse(undefined);
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ section, q });
      if (roleId) query.set("roleId", roleId);
      const term = new URLSearchParams({ q });
      const projects = mode === "games" || mode === "studios" ? [] : api<ProjectSearchItem[]>("/projects?" + query);
      const games = mode === "games" || (mode === "list" && !recruit) ? api<PublicGameSummary[]>("/games?" + term) : [];
      const studios = mode === "studios" ? api<PublicStudio[]>("/studios?" + term) : [];
      void Promise.all([projects, games, studios]).then(([projects, games, studios]) => {
        if (current) setResponse({ key, data: { projects, games, studios } });
      }).catch(e => { if (current) setResponse({ key, error: errorMessage(e) }); });
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [key, mode, q, section, recruit, roleId]);
  const result = response?.key === key ? response : null;
  const change = (value: string) => navigate(searchUrl(mode, section, value, roleId), true);
  const clear = () => { change(""); input.current?.focus(); };
  return <div className="discover">
    <h1>{title}</h1>
    {mode === "list" && <nav aria-label="검색 목적">
      {purposes.map(({ section: value, title, Icon }) =>
        <Link key={value} to={searchUrl(mode, value, text, roleId)} ariaCurrent={section === value}>
          <Icon aria-hidden="true" />{title}
        </Link>)}
    </nav>}
    {mode === "studios" && <p>소개나 모집 글을 공개한 스튜디오입니다.</p>}
    <div className="discover-filters">
      {recruit && <RoleFilter revision={revision} selected={roleId}
        onChange={id => navigate(searchUrl(mode, "recruit", text, id))} />}
      <form role="search" onSubmit={e => e.preventDefault()}>
        <IconSearch aria-hidden="true" />
        <input ref={input} type="search" aria-label={label}
          placeholder={mode === "studios" ? "스튜디오 이름으로 찾기" : recruit ? "함께할 일로 찾기" : "이름이나 소개 글로 찾기"}
          maxLength={100} value={text} onChange={e => change(e.target.value)} />
        {text && <button type="button" onClick={clear} aria-label="검색어 지우기"><IconX size={19} /></button>}
      </form>
    </div>
    {!result ? <p role="status">찾는 중입니다…</p>
      : result.data ? <Matches {...result.data} mode={mode} section={section} q={q} filtered={!!q || !!roleId}
          clear={() => { navigate(searchUrl(mode, section, ""), true); input.current?.focus(); }} />
      : <div role="alert"><p>{result.error}</p><button onClick={() => setRetry(retry + 1)}>다시 시도</button></div>}
  </div>;
}

function RoleFilter({ revision, selected, onChange }: {
  revision: number; selected: string; onChange: (id: string) => void;
}) {
  const [roles, setRoles] = useState<RecruitmentRole[]>();
  const [failed, setFailed] = useState(false);
  const [retry, retryLoad] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    void api<RecruitmentRole[]>("/recruitment-roles").then(list => {
      if (current) setRoles(list);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [revision, retry]);
  if (!selected && !roles?.length && !failed) return null;
  return <div className="discover-roles">
    <select aria-label="공통 역할" value={selected} onChange={e => onChange(e.target.value)}>
      <option value="">전체 역할</option>
      {selected && !roles?.some(r => r.id === selected) &&
        <option value={selected} disabled>{roles ? "사용할 수 없는 역할" : "선택한 역할"}</option>}
      {roles?.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
    </select>
    {failed && <div role="alert">역할을 불러오지 못했습니다.
      <button onClick={() => retryLoad(retry + 1)}>다시 시도</button></div>}
  </div>;
}

function Excerpt({ text, q }: { text: string; q: string }) {
  const pos = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (pos < 0) return <p>{text}</p>;
  // Keep the matching phrase visible even when the author wrote a long introduction.
  const before = Array.from(text.slice(0, pos));
  return <p>{before.length > 20 && "…"}{before.slice(-20).join("")}
    <mark>{text.slice(pos, pos + q.length)}</mark>{text.slice(pos + q.length)}</p>;
}

function Matches({ projects, games, studios, mode, section, q, filtered, clear }: Results & {
  mode: DiscoveryMode;
  section: ProjectSection; q: string; filtered: boolean; clear: () => void;
}) {
  const recruit = section === "recruit";
  const label = recruit ? "모집 중인 글" : "프로젝트 소개";
  if (mode === "studios" && studios.length) return <section>
    <div className="discover-heading"><h2>활동 중인 스튜디오 <span>{studios.length}</span></h2></div>
    <ul className="studio-directory">{studios.map(studio =>
      <li key={studio.projects[0]?.id}>
        <h3><IconUsers aria-hidden="true" />{studio.name}</h3>
        {studio.projects.map(project => <div key={project.id}>
          <span><small>{kinds[project.kind]}</small>{project.name}</span>
          {project.intro && <Link to={paths.publication(project.id, "intro")}
            aria-label={project.name + " 소개"}>소개</Link>}
          {project.recruit && <Link to={paths.publication(project.id, "recruit")}
            aria-label={project.name + " 모집 글"}>모집 글</Link>}
        </div>)}
      </li>)}</ul>
  </section>;
  const subject = recruit ? "모집 글이" : mode === "studios" ? "스튜디오가" :
    mode === "public-projects" ? "프로젝트 소개가" : mode === "list" && filtered ? "공개 소개나 게임이" : "게임이";
  const prefix = filtered ? "조건에 맞는" : recruit ? "아직 모집 중인" : "아직 공개된";
  if (!projects.length && !games.length) return <div className="discover-empty">
    {!filtered && <img alt="" width="224" height="112" src={desk} />}
    <h2 role="status">{prefix} {subject} 없습니다.</h2>
    {filtered ? <button onClick={clear}>전체 보기</button> : mode === "games" ?
      <Link className="button" to={paths.myGames()}>내 게임으로 이동</Link> : mode !== "studios" && <>
      <p>{recruit ? "프로젝트에서 함께할 일을 적고 동료를 모집해 보세요." : "완성한 결과물이 없어도 프로젝트를 먼저 소개할 수 있어요."}</p>
      <Link className="button" to={paths.projects()}>내 프로젝트로 이동</Link>
    </>}
  </div>;
  return <>
    <span role="status" className="sr-only">{mode !== "games" && `${label} ${projects.length}건 `}
      {(mode === "games" || (mode === "list" && !recruit)) && `공개 게임 ${games.length}건`}</span>
    {(projects.length > 0 || recruit) && <section>
      <div className="discover-heading">
        <h2>{label} <span>{projects.length}</span></h2>
        {recruit && <Link to={paths.projects()}>내 프로젝트에서 모집하기</Link>}
      </div>
      <ul aria-label={label} className="discover-projects">
        {projects.map(item => {
          const Icon = icons[item.kind];
          return <li key={item.id}>
            <Link to={paths.publication(item.id, section)}>
              <span className="discover-meta"><Icon size={19} aria-hidden="true" />{kinds[item.kind]}
                {item.studioName && ` · ${item.studioName}`}{item.ended && " · 팀 활동 종료"}
                {item.game && <b>플레이 가능</b>}
                {item.hasExternalLink && <b>외부 링크</b>}
              </span>
              <strong>{item.name}</strong>
              {item.roles && item.roles.length > 0 && <span className="discover-tags">
                {item.roles.map(role => <span key={role.id}>{role.name}</span>)}
              </span>}
              <Excerpt text={item.content} q={q} />
              <IconArrowUpRight className="discover-go" size={20} aria-hidden="true" />
            </Link>
          </li>;
        })}
      </ul>
    </section>}
    {mode === "list" && !recruit && !games.length && !q && <p>아직 공개된 게임이 없습니다.</p>}
    {games.length > 0 && <section>
      <div className="discover-heading"><h2>공개 게임 <span>{games.length}</span></h2><span>최근 공개순</span></div>
      <ul className="game-grid" aria-label="공개 게임 목록">
        {games.map(game => <li key={game.id}>
          <Link to={paths.game(game.id)} className="game-card">
            {game.coverUrl ? <img className="game-thumb" src={game.coverUrl} alt="" loading="lazy" decoding="async" />
              : <GameCover className="game-thumb" />}
            <strong className="game-card-name">{game.name}</strong>
            {game.creatorName && <span className="game-card-creator">{game.creatorName}</span>}
            <span className="game-card-meta">버전 {game.version} · <span className="free">무료</span></span>
          </Link>
        </li>)}
      </ul>
    </section>}
  </>;
}
