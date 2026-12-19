import { useEffect, useState, type ReactNode } from "react";
import { IconChevronRight, IconDeviceGamepad2, IconFolder, IconNews, IconPlayerPlayFilled, IconUsers } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import type { NewsFeed, ProjectSearchItem, PublicGameSummary, UserView } from "@zm/platform-contracts";
import { Link, paths } from "@zm/ui/router";
import { GameCover } from "./GameCover";
import { useNews } from "./ProjectNews";
import { icons, kinds } from "./project-kinds";
import desk from "./studio-desk.svg";
import "./Home.css";

type Props = { revision: number; user: UserView | null; ready: boolean };

// The three public lists fail independently. Discard old results when returning to a restored tab.
function usePublicList<T>(url: string, revision: number) {
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([url, revision, retry]);
  const [result, setResult] = useState<{ key: string; items?: T[]; error?: string }>();
  useEffect(() => {
    let active = true;
    void api<T[]>(url).then(items => { if (active) setResult({ key, items }); })
      .catch(e => { if (active) setResult({ key, error: errorMessage(e) }); });
    return () => { active = false; };
  }, [key, url]);
  const current = result?.key === key ? result : undefined;
  const status = current?.error ? <div className="home-status" role="alert">{current.error}
    <button onClick={() => setRetry(n => n + 1)}>다시 시도</button></div>
    : <p className="home-status" role="status">불러오는 중입니다…</p>;
  return { items: current?.items, status };
}

function Heading({ title, to, children }: { title: string; to: string; children?: ReactNode }) {
  return <div className="home-heading">
    <h2>{children}{title}</h2>
    <Link to={to} aria-label={title + " 모두 보기"}>모두 보기<IconChevronRight size={16} aria-hidden="true" /></Link>
  </div>;
}

function Cover({ game }: { game: PublicGameSummary }) {
  return game.coverUrl ? <img className="game-thumb" src={game.coverUrl} alt="" /> : <GameCover className="game-thumb" />;
}

function Feature({ game, intro, user, ready }: Pick<Props, "user" | "ready"> & {
  game: PublicGameSummary; intro?: ProjectSearchItem;
}) {
  const blocked = user && (user.status !== "active" || user.requiresReauth);
  const detail = paths.game(game.id);
  return <article className="home-feature">
    <Link className="home-art" to={detail} aria-label={game.name + " 게임 소개"}>
      <Cover game={game} />
      <div className="home-caption">
        <strong>{game.name}</strong>
        {intro && <span>{intro.content}</span>}
      </div>
    </Link>
    <div className="home-actions">
      <div className="home-byline">
        <IconDeviceGamepad2 size={24} aria-hidden="true" />
        <div>{game.creatorName && <strong>{game.creatorName}</strong>}<span>버전 {game.version} · 무료</span></div>
      </div>
      {blocked || !ready ? <Link className="button" to={detail}>게임 소개</Link>
        : <Link className="button primary" to={user ? paths.play(game.id) : paths.login(detail)}>
          <IconPlayerPlayFilled size={16} aria-hidden="true" />{user ? "플레이" : "로그인 후 플레이"}</Link>}
    </div>
  </article>;
}

function ProjectRows({ items, recruit = false }: { items: ProjectSearchItem[]; recruit?: boolean }) {
  if (!items.length) return <p className="home-status">{recruit ? "아직 모집 중인 글이 없습니다." : "아직 공개된 소개가 없습니다."}</p>;
  return <ul className="home-rows">
    {items.map(item => {
      const Icon = icons[item.kind];
      return <li key={item.id}>
        <Link to={paths.publication(item.id, recruit ? "recruit" : "intro")}>
          <span className={"home-symbol kind-" + item.kind}><Icon size={23} aria-hidden="true" /></span>
          <div>
            <span className="home-meta">{item.studioName && item.studioName + " · "}{kinds[item.kind]}{item.ended && " · 팀 활동 종료"}</span>
            <strong>{item.name}</strong>
            {recruit && item.roles?.length ? <span className="home-role">{item.roles.map(r => r.name).join(" · ")} 모집</span>
              : <span className="home-summary">{item.content}</span>}
          </div>
          <IconChevronRight size={18} aria-hidden="true" />
        </Link>
      </li>;
    })}
  </ul>;
}

function Subscriptions({ userId, revision }: { userId: string; revision: number }) {
  const { data, status } = useNews<NewsFeed>("/me/projects/news", userId, revision, true);
  return <section className="home-news">
    <Heading title="구독 소식" to={paths.news()}><IconNews aria-hidden="true" /></Heading>
    {!data ? status : !data.items.length ? <p className="home-status">구독한 프로젝트의 새 글이 여기에 표시됩니다.</p>
      : <ul className="home-rows">{data.items.slice(0, 3).map(post =>
        <li key={post.id}><Link to={paths.news(post.id)}>
          <div><span className="home-meta">{post.project.name}</span><strong>{post.title}</strong></div>
          <IconChevronRight size={18} aria-hidden="true" />
        </Link></li>)}</ul>}
  </section>;
}

export function Home({ user, ready, revision }: Props) {
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const reload = () => setRefresh(value => value + 1);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) reload(); };
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", reload);
    };
  }, []);
  const games = usePublicList<PublicGameSummary>("/games", revision + refresh);
  const projects = usePublicList<ProjectSearchItem>("/projects?section=intro", revision + refresh);
  const recruits = usePublicList<ProjectSearchItem>("/projects?section=recruit", revision + refresh);
  const [featured, ...others] = games.items ?? [];
  const covered = new Set(games.items?.slice(0, 4).map(game => game.id));
  const moreProjects = projects.items?.filter(p => !p.game || !covered.has(p.game.id));
  const hiring = new Set(recruits.items?.slice(0, 4).map(item => item.id));
  const introductions = (moreProjects?.length ? moreProjects : projects.items)?.slice()
    .sort((a, b) => Number(hiring.has(a.id)) - Number(hiring.has(b.id)));
  return <div className="home">
    <h1 className="sr-only">Eekoo에서 게임과 프로젝트 둘러보기</h1>
    <section className="home-lead">
      <Heading title="최근 공개한 게임" to={paths.list()} />
      {!games.items ? games.status : featured
        ? <Feature game={featured} intro={projects.items?.find(p => p.game?.id === featured.id)} user={user} ready={ready} />
        : <div className="home-status home-empty">
          <img alt="" src={desk} width="224" height="112" />
          <p>아직 공개된 게임이 없습니다.</p>
          {projects.items?.length ? <Link to={paths.publicProjects()}>프로젝트 둘러보기</Link>
            : <Link to={paths.myGames()}>내 게임으로 이동</Link>}
        </div>}
    </section>
    <section className="home-hiring">
      <Heading title="팀원 모집" to={paths.recruit()}><IconUsers aria-hidden="true" /></Heading>
      {recruits.items ? <ProjectRows items={recruits.items.slice(0, 4)} recruit /> : recruits.status}
    </section>
    {others.length > 0 && <section className="home-more">
      <Heading title="다른 게임도 즐겨 보세요" to={paths.list()} />
      <ul>{others.slice(0, 3).map(game => <li key={game.id}>
        <Link to={paths.game(game.id)}><Cover game={game} /><strong>{game.name}</strong>
          {game.creatorName && <span className="home-meta">{game.creatorName}</span>}</Link>
      </li>)}</ul>
    </section>}
    <section className="home-projects">
      <Heading title="프로젝트 둘러보기" to={paths.publicProjects()}><IconFolder aria-hidden="true" /></Heading>
      {introductions ? <ProjectRows items={introductions.slice(0, 3)} /> : projects.status}
    </section>
    {ready && user?.status === "active" && !user.requiresReauth && <Subscriptions userId={user.id} revision={revision} />}
  </div>;
}
