import { useEffect, useState } from "react";
import { IconArrowLeft, IconBell, IconBellCheck, IconChevronDown, IconChevronRight, IconEyeOff,
  IconNews, IconPencil, IconRefresh } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import { createNewsSchema, type ManagedNews, type NewsFeed, type NewsProject, type ProjectDetail,
  type Subscription } from "@zm/platform-contracts";
import { currentPath, Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { icons, kinds } from "./project-kinds";
import "./ProjectNews.css";

type Controls = { busy: boolean; run: RunAction };
const base = "/me/projects/";
const date = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" });
function Posted({ value }: { value: string }) {
  return <time dateTime={value}>{date.format(new Date(value))}</time>;
}

// Invalidate the previous response on navigation, identity changes and restored tabs.
// Opening an article always asks the server again, even if the list included a preview.
export function useNews<T extends { userId: string }>(url: string, userId: string, revision: number, watch = false) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  const key = JSON.stringify([url, userId, revision, attempt]);
  const reload = () => setAttempt(n => n + 1);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await api<T>(url);
        if (data.userId !== userId) throw new Error("계정이 바뀌었습니다. 다시 로그인해 주세요.");
        if (active) setResult({ key, data });
      } catch (e) {
        if (active) setResult({ key, error: errorMessage(e) });
      }
    };
    void load();
    const restore = (event: PageTransitionEvent) => { if (event.persisted) reload(); };
    const refresh = () => { if (!document.hidden) reload(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", restore);
    const timer = watch ? window.setInterval(() => { if (!document.hidden) void load(); }, 30000) : undefined;
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", restore);
      window.clearInterval(timer);
    };
  }, [key, url, userId, watch]);
  const current = result?.key === key ? result : undefined;
  const status = current?.error ? <div className="pr-actions"><span role="alert">{current.error}</span>
    <button onClick={reload}>다시 시도</button></div> : <p role="status">불러오는 중입니다.</p>;
  return { data: current?.data, status, reload };
}

export function Subscribe(props: Controls & { projectId: string; userId: string | undefined; revision: number }) {
  return <div className="pn-subscribe">{props.userId ? <SubscriptionButton {...props} userId={props.userId} />
    : <Link className="button" to={paths.login(currentPath())}><IconBell size={18} aria-hidden="true" />로그인하고 구독하기</Link>}
  </div>;
}

function SubscriptionButton({ projectId, userId, revision, busy, run }: Controls & {
  projectId: string; userId: string; revision: number;
}) {
  const url = base + projectId + "/subscription";
  const { data, status } = useNews<Subscription>(url, userId, revision);
  if (!data) return status;
  const on = data.subscribed;
  const Bell = on ? IconBellCheck : IconBell;
  return <>
    <button disabled={busy} onClick={() => void run(async () => {
      await api(url, "PUT", { subscribed: !on });
    }, on ? "구독을 해제했습니다." : "구독 소식에서 이 프로젝트의 새 글을 볼 수 있습니다.")}>
      <Bell size={18} aria-hidden="true" />{on ? "구독 해제" : "프로젝트 구독"}</button>
    {on ? <Link to={paths.news()}>구독 소식 보기<IconChevronRight size={17} aria-hidden="true" /></Link>
      : <small>프로젝트에 참여하지 않아도 소식을 볼 수 있어요.</small>}
  </>;
}

function ProjectLabel({ project }: { project: NewsProject }) {
  const Icon = icons[project.kind];
  return <span className="pn-source"><Icon size={19} aria-hidden="true" /><span>{project.name}</span></span>;
}

function PageButtons({ next, before, change }: {
  next: string | null; before: string | null; change: (value: string | null) => void;
}) {
  if (!next && !before) return null;
  return <div className="pr-actions">
    {before && <button onClick={() => change(null)}>최신 소식</button>}
    {next && <button onClick={() => change(next)}>이전 소식</button>}
  </div>;
}

export function NewsReader({ userId, postId, revision }: { userId: string; postId: string | undefined; revision: number }) {
  const [projects, showProjects] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const path = base + "news" + (postId ? "/" + postId : before ? "?before=" + before : "");
  const { data, status, reload } = useNews<NewsFeed>(path, userId, revision, true);
  const article = data?.items[0];
  if (postId) return <section className="pr pn pn-article">
    <Link className="pr-back" to={paths.news()}><IconArrowLeft size={18} aria-hidden="true" />구독 소식으로</Link>
    {article ? <article>
      <Link to={paths.publication(article.project.id, "intro")}><ProjectLabel project={article.project} /></Link>
      <h1>{article.title}</h1>
      <p>{article.project.studioName ?? "개인 프로젝트"} · <Posted value={article.createdAt} /></p>
      <div className="pr-body">{article.content}</div>
      <Link className="button" to={paths.publication(article.project.id, "intro")}>프로젝트 소개 보기</Link>
    </article> : status}
  </section>;
  const empty = !data?.projects.length;
  return <section className="pr pn">
    <div className="pr-title"><h1>구독 소식</h1>
      <button className="small" onClick={() => { setBefore(null); reload(); }}><IconRefresh size={17} aria-hidden="true" />새로고침</button>
    </div>
    <div className="pn-tabs">
      <button aria-pressed={!projects} onClick={() => showProjects(false)}>새 소식</button>
      <button aria-pressed={projects} onClick={() => showProjects(true)}>구독 중{data && <span> {data.projects.length}</span>}</button>
    </div>
    {!data ? status : empty || (!projects && !data.items.length) ? <div className="pr-empty">
      <IconNews size={38} aria-hidden="true" />
      <h2>{empty ? "관심 있는 프로젝트를 구독해 보세요" : "아직 볼 수 있는 소식이 없어요"}</h2>
      <p>{empty ? "프로젝트 소개에서 구독하면 제작자가 공개한 글이 여기에 모입니다." : "제작자가 공개한 소식을 이곳에서 확인할 수 있어요."}</p>
      <Link className="button" to={paths.publicProjects()}>프로젝트 둘러보기</Link>
    </div> : projects ? data.projects.map(project =>
      <Link className="pn-row pn-project" key={project.id} to={paths.publication(project.id, "intro")}>
        <span><ProjectLabel project={project} /><small>{kinds[project.kind]} · {project.studioName ?? "개인 프로젝트"}</small></span>
        <IconChevronRight size={20} aria-hidden="true" /></Link>)
      : data.items.map(post => <Link className="pn-row" key={post.id} to={paths.news(post.id)}>
        <span className="pn-summary">
          <span className="pn-meta"><ProjectLabel project={post.project} /><Posted value={post.createdAt} /></span>
          <strong>{post.title}</strong>
          <span className="pn-excerpt">{post.content}</span>
        </span>
        <IconChevronRight size={20} aria-hidden="true" /></Link>)}
    {!projects && data && <PageButtons before={before} next={data.next} change={value => {
      setBefore(value); window.scrollTo(0, 0);
    }} />}
  </section>;
}

export function NewsEditor({ project, ...controls }: Controls & { project: ProjectDetail }) {
  const [open, setOpen] = useState<boolean | null>(null);
  return <section className="pr-inbox pn-editor">
    <h2><button className="pr-disclose" aria-expanded={!!open} onClick={() => setOpen(!open)}>
      <IconPencil size={18} aria-hidden="true" />프로젝트 소식<IconChevronDown size={18} aria-hidden="true" /></button></h2>
    <div hidden={!open}>{open !== null && <EditorBody project={project} {...controls} />}</div>
  </section>;
}

function EditorBody({ project, busy, run }: Controls & { project: ProjectDetail }) {
  const [before, setBefore] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const input = createNewsSchema.safeParse({ title, content, requestId });
  const path = base + project.id + "/news";
  const { data, status, reload } = useNews<ManagedNews>(path + (before ? "?before=" + before : ""),
    project.userId, (project.pages?.intro.revision ?? 0) + (project.gameLink?.revision ?? 0));
  const reset = () => { setBefore(null); reload(); };
  return <>
    <form onSubmit={event => {
      event.preventDefault();
      if (!input.success || busy) return;
      void run(async () => {
        await api(path, "POST", input.data);
        setTitle(""); setContent(""); setRequestId(crypto.randomUUID());
        reset();
      }, "소식을 공개했습니다.");
    }}>
      <p>{!project.intro ? "프로젝트 소개를 먼저 공개해 주세요." :
        data && !data.deliverable ? "지금은 구독자에게 소식이 보이지 않습니다. 게임의 공개 상태를 확인해 주세요." :
        "공개한 글은 이 프로젝트의 구독자가 읽을 수 있습니다."}</p>
      <label>소식 제목<input type="text" value={title} disabled={busy} required placeholder="어떤 점이 달라졌나요?"
        onChange={e => { setTitle(e.target.value); setRequestId(crypto.randomUUID()); }} /></label>
      <label>소식 내용<textarea value={content} disabled={busy} rows={4} required
        onChange={e => { setContent(e.target.value); setRequestId(crypto.randomUUID()); }} /></label>
      {title && content && !input.success && <p role="alert">{input.error.issues[0]?.message}</p>}
      <div className="pr-title"><small>{[...content].length} / 2,000</small>
        <button className="primary" disabled={busy || !project.intro || !input.success || !data?.deliverable}>소식 공개</button></div>
    </form>
    {!data ? status : data.items.map(post => <div key={post.id} className="pn-entry">
      <div className="pr-title"><small><Posted value={post.createdAt} /></small>
        <button className="small" disabled={busy || (!post.published && !data.deliverable)} onClick={() => void run(async () => {
          try { await api(path + "/" + post.id, "PUT", { revision: post.revision, published: !post.published }); }
          finally { reload(); }
        }, post.published ? "소식을 비공개로 바꿨습니다." : "소식을 다시 공개했습니다.")}>
          {post.published ? "비공개로 변경" : "다시 공개"}</button></div>
      {!post.published && <small><IconEyeOff size={16} aria-hidden="true" /> 비공개</small>}
      <details><summary>{post.title}</summary><div className="pr-body">{post.content}</div></details>
    </div>)}
    {data && <PageButtons next={data.next} before={before} change={setBefore} />}
  </>;
}
