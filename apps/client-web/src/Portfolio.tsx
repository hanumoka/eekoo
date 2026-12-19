import { useEffect, useState } from "react";
import { IconArrowLeft, IconArrowUpRight, IconBriefcase, IconChevronRight, IconCopy, IconEye, IconLink, IconLock } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import type { MyPortfolio, PortfolioView, UserView } from "@zm/platform-contracts";
import { currentPath, Link, paths, type Route } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { icons, kinds } from "./project-kinds";
import { CreditChoice } from "./GameCredits";
import "./Portfolio.css";

type Controls = { busy: boolean; run: RunAction };
const mine = "/me/portfolio";

export function Portfolio({ route, user, ready, revision, ...controls }: Controls & {
  route: Extract<Route, { name: "my-portfolio" | "portfolio" | "member" }>;
  user: UserView | null; ready: boolean; revision: number;
}) {
  const [data, setData] = useState<MyPortfolio | PortfolioView>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const shared = route.name === "portfolio";
  const owner = route.name === "my-portfolio";
  const allowed = shared || (ready && user?.status === "active" && !user.requiresReauth);
  const url = route.name === "my-portfolio" ? mine : (shared ? "/portfolios/" : "/members/") + route.id;
  const id = user?.id;
  useEffect(() => {
    if (!allowed) return;
    let sequence = 0;
    const refresh = async () => {
      const request = ++sequence;
      try {
        const view = await api<MyPortfolio | PortfolioView>(url);
        if (sequence !== request) return;
        if ("userId" in view && view.userId !== id) throw new Error("계정이 바뀌었습니다. 다시 로그인해 주세요.");
        setData(view); setError("");
      } catch (e) {
        if (sequence === request) { setData(undefined); setError(errorMessage(e)); }
      }
    };
    const check = () => { if (!document.hidden) void refresh(); };
    const restore = (e: PageTransitionEvent) => { if (e.persisted) check(); };
    void refresh();
    const timer = window.setInterval(check, 30000);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", check);
    return () => {
      sequence++;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", check);
    };
  }, [url, allowed, id, revision, retry]);

  if (!allowed && ready) return <section className="pr pf"><h1>기여와 포트폴리오</h1>
    <div className="pr-actions"><Link className="button primary" to={user ? paths.account() : paths.login(currentPath())}>
      {user ? "계정 확인" : "로그인하고 보기"}</Link></div></section>;
  if (error) return <section className="pr pf"><p role="alert">{error}</p>
    <div className="pr-actions"><button onClick={() => setRetry(n => n + 1)}>다시 시도</button>
      <Link to={paths.publicProjects()}>프로젝트 둘러보기</Link></div></section>;
  if (!data || !allowed) return <p role="status">포트폴리오를 확인하고 있습니다.</p>;
  if ("userId" in data) return owner && data.userId === id
    ? <MyWork data={data} name={user?.profileName} {...controls} /> : null;
  return <Visitor view={data} />;
}

function MyWork({ data, name, busy, run }: Controls & { data: MyPortfolio; name: string | null | undefined }) {
  const visible = [...data.contributions,...(data.games??[])].filter(item => item.selected && item.available).length;
  const share = data.shareId;
  const [copy, setCopy] = useState("");
  return <section className="pr pf">
    <Link className="pr-back" to={paths.profile()}><IconArrowLeft size={18} aria-hidden="true" />내 프로필</Link>
    <div className="pr-title"><h1>기여와 포트폴리오</h1>
      <Link to={paths.member(data.memberId)}><IconEye size={19} aria-hidden="true" />회원에게 보이는 프로필</Link>
    </div>
    <div className="pf-grid">
      <section aria-label="기여 선택">
        <h2>프로필에 표시 중 <span>{visible}</span></h2>
        <p>프로젝트 소개와 결과물이 공개되면 선택한 기여가 표시돼요.</p>
        {data.games?.map(c=><CreditChoice key={c.id+":"+c.revision} item={c} busy={busy} run={run}/>)}
        {!data.contributions.length && !data.games?.length && <div className="pr-empty">
          <IconBriefcase size={36} aria-hidden="true" />
          <h2>아직 기록한 기여가 없어요</h2>
          <p>웹 서비스나 개발 도구의 결과물에 내가 한 일을 남겨 보세요.</p>
          <Link className="button" to={paths.projects()}>내 프로젝트 열기</Link>
        </div>}
        {data.contributions.map(c => {
          const Icon = icons[c.kind];
          return <article className="pf-choice" key={c.id} aria-label={c.output}>
            <div className="pf-label"><Icon size={18} aria-hidden="true" />{c.projectName}</div>
            <h3>{c.output}</h3><div className="pf-work">{c.work}</div>
            <div className="pr-title">
              <small>{!c.available ? c.selected ? "공개 중단으로 숨김 · 표시 선택 유지" : "아직 공개되지 않은 결과물"
                : c.selected ? "프로필에 표시 중" : "프로필에서 숨김"}</small>
              <button disabled={busy || (!c.selected && !c.available)} onClick={() => void run(async () => {
                await api(mine + "/contributions/" + c.id, "PUT", { selected: !c.selected, revision: c.revision });
              }, c.selected ? "프로필과 공유 링크에서 기여를 숨겼습니다." : "프로필에 기여를 표시했습니다.")}>
                {c.selected ? "표시 해제" : "프로필에 표시"}</button>
            </div>
          </article>;
        })}
      </section>
      <aside><div className="pf-sharing">
        <h2>{share ? <IconLink size={21} aria-hidden="true" /> : <IconLock size={21} aria-hidden="true" />}
          {share ? "외부 공유 중" : "외부 공유 꺼짐"}</h2>
        <p>공유 링크를 가진 사람은 로그인 없이 {name ? "활동명 ‘" + name + "’과 " : ""}프로필에 표시한 기여를 볼 수 있습니다.</p>
        {share && <>
          <Link to={paths.portfolio(share)}>공유 화면 보기<IconArrowUpRight size={17} aria-hidden="true" /></Link>
          <button className="primary" onClick={async () => {
            const url = new URL(paths.portfolio(share), location.origin).href;
            try { await navigator.clipboard.writeText(url); setCopy("링크를 복사했습니다."); }
            catch { setCopy(url); }
          }}><IconCopy size={18} aria-hidden="true" />공유 링크 복사</button>
          {copy && <p role="status">{copy}</p>}
          <small>공유를 끄면 이전 링크는 다시 쓸 수 없습니다.</small>
        </>}
        <button className={share ? "" : "primary"} disabled={busy} onClick={() => void run(async () => {
          await api(mine + "/sharing", "PUT", { enabled: !share, revision: data.revision });
          setCopy("");
        }, share ? "기존 공유 링크를 해제했습니다." : "외부 공유 링크를 만들었습니다.")}>
          {share ? "외부 공유 끄기" : "외부 공유 켜기"}</button>
      </div></aside>
    </div>
  </section>;
}

function Visitor({ view }: { view: PortfolioView }) {
  const groups = new Map<string, PortfolioView["items"]>();
  for (const item of view.items) {
    const rows = groups.get(item.projectId) ?? [];
    rows.push(item);
    groups.set(item.projectId, rows);
  }
  return <section className="pr pf pf-view">
    <header><span className="pf-label"><IconBriefcase size={19} aria-hidden="true" />포트폴리오</span>
      <h1>{view.name ? view.name : "프로젝트 기여"}</h1>
      <p>{view.games?.length ? "팀 게임 기여 "+view.games.length+"건" : "프로젝트 "+groups.size+"개"} · 공개한 기여 {view.items.length+(view.games?.length??0)}건</p>
    </header>
    {view.games?.map((c,i)=><article key={i} className="pf-project">
      <div className="pf-label">팀 게임 · 버전 {c.version}</div>
      <h2>{c.game}</h2><div className="pf-work">{c.work}</div>
    </article>)}
    {!groups.size && !view.games?.length && <p className="pr-empty">현재 표시할 기여가 없습니다.</p>}
    {[...groups].map(([id, rows]) => {
      const first = rows[0]!;
      const Icon = icons[first.kind];
      return <article className="pf-project" key={id}>
        <div className="pf-label"><Icon size={19} aria-hidden="true" />{kinds[first.kind]} · {first.studioName ?? "개인 프로젝트"}</div>
        <h2><Link to={paths.publication(id, "intro")}>{first.projectName}<IconArrowUpRight size={22} aria-hidden="true" /></Link></h2>
        {rows.map((c, i) => <Link className="pf-result" key={i} to={paths.output(c.projectId, c.outputId)}>
          <div><h3>{c.output}</h3><div className="pf-work">{c.work}</div></div>
          <IconChevronRight size={20} aria-hidden="true" />
        </Link>)}
      </article>;
    })}
  </section>;
}
